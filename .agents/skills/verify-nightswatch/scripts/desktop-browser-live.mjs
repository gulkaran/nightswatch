#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { _electron } from "../../../../apps/desktop/node_modules/playwright-core/index.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../../../..");
const DESKTOP_DIR = path.join(REPO_ROOT, "apps/desktop");
const ELECTRON_BIN = createRequire(path.join(DESKTOP_DIR, "package.json"))("electron");

function parseArgs(argv) {
  const out = { outDir: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      out.help = true;
    } else if (arg === "--out-dir") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("Missing value for --out-dir.");
      }
      out.outDir = path.resolve(value);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!out.help && !out.outDir) {
    throw new Error(
      "Usage: node .agents/skills/verify-nightswatch/scripts/desktop-browser-live.mjs --out-dir <dir>",
    );
  }
  return out;
}

function runChecked(command, args, opts = {}) {
  const res = spawnSync(command, args, {
    cwd: opts.cwd ?? REPO_ROOT,
    env: opts.env ?? process.env,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (res.error || res.status !== 0) {
    const tail = [res.stdout, res.stderr].filter(Boolean).join("\n").trim().slice(-2500);
    throw new Error(`${command} ${args.join(" ")} failed (${res.status ?? 1}):\n${tail}`);
  }
  return res.stdout ?? "";
}

async function apiJson(baseUrl, pathname, { method = "GET", token = null, body = null } = {}) {
  const headers = { Connection: "close" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, json, text };
}

async function startAtsFixture(evidenceDir) {
  const child = spawn(
    "node",
    [path.join(SCRIPT_DIR, "ats-fixture-server.mjs"), "--evidence-dir", evidenceDir],
    { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "";
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("ats-fixture-server timeout")), 15_000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
      const line = stdout
        .split("\n")
        .find((entry) => entry.trim().startsWith("{") && entry.trim().endsWith("}"));
      if (line) {
        clearTimeout(timer);
        resolve(JSON.parse(line));
      }
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`ats-fixture-server exited early with ${code}`));
    });
  });
  return { child, ...ready };
}

async function captureComposite(electronApp, page, outPath) {
  const capture = await electronApp.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const mainImg = await win.webContents.capturePage();
    const mainSize = mainImg.getSize();
    const contentSize = win.getContentSize();
    const children = win.contentView.children;
    const childShots = [];
    for (const view of children) {
      if (view && typeof view === "object" && "webContents" in view && view.webContents) {
        const bounds = view.getBounds();
        if (bounds.width > 0 && bounds.height > 0) {
          const img = await view.webContents.capturePage();
          childShots.push({
            bounds,
            dataUrl: img.toDataURL(),
          });
        }
      }
    }
    return {
      mainDataUrl: mainImg.toDataURL(),
      mainSize,
      contentSize,
      childShots,
    };
  });

  if (capture.childShots.length === 0) {
    const raw = capture.mainDataUrl.replace(/^data:image\/png;base64,/, "");
    fs.writeFileSync(outPath, Buffer.from(raw, "base64"));
    return { childViewCount: 0 };
  }

  const composed = await page.evaluate(async (payload) => {
    const loadImg = (src) =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
      });
    const mainImg = await loadImg(payload.mainDataUrl);
    const canvas = document.createElement("canvas");
    canvas.width = mainImg.width;
    canvas.height = mainImg.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(mainImg, 0, 0);
    const scaleX = mainImg.width / payload.contentSize[0];
    const scaleY = mainImg.height / payload.contentSize[1];
    for (const child of payload.childShots) {
      const childImg = await loadImg(child.dataUrl);
      ctx.drawImage(
        childImg,
        Math.round(child.bounds.x * scaleX),
        Math.round(child.bounds.y * scaleY),
        Math.round(child.bounds.width * scaleX),
        Math.round(child.bounds.height * scaleY),
      );
    }
    return canvas.toDataURL("image/png");
  }, capture);

  const raw = composed.replace(/^data:image\/png;base64,/, "");
  fs.writeFileSync(outPath, Buffer.from(raw, "base64"));
  return { childViewCount: capture.childShots.length };
}

async function pollUntil(fn, timeoutMs = 20_000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await delay(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs}ms`);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(
      "Usage: node .agents/skills/verify-nightswatch/scripts/desktop-browser-live.mjs --out-dir <dir>\n",
    );
    return 0;
  }

  fs.mkdirSync(options.outDir, { recursive: true });
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "nw-desktop-browser-run-"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nw-desktop-browser-tmp-"));
  const profileDir = path.join(tmpDir, "electron-profile");

  let ats = null;
  let electronApp = null;

  try {
    const launchOut = runChecked("node", [
      path.join(SCRIPT_DIR, "control-nightswatch.mjs"),
      "launch",
      "--scenario",
      "manual-review",
      "--auth-mode",
      "token",
      "--run-dir",
      runDir,
      "--evidence-dir",
      options.outDir,
    ]);
    const state = JSON.parse(launchOut);
    const doctorOut = runChecked("node", [
      path.join(SCRIPT_DIR, "control-nightswatch.mjs"),
      "doctor",
      "--run-dir",
      runDir,
    ]);
    fs.writeFileSync(path.join(options.outDir, "doctor.json"), doctorOut);
    const token = fs.readFileSync(path.join(state.dataDir, "instance.token"), "utf8").trim();

    assert.equal(
      (
        await apiJson(state.baseUrl, "/api/runtime", {
          method: "PATCH",
          token,
          body: { daemonState: "paused" },
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await apiJson(state.baseUrl, "/api/settings", {
          method: "PATCH",
          token,
          body: { autoPrepare: false, autoSubmit: false },
        })
      ).status,
      200,
    );

    // Verify shared browser context endpoint before launching Electron
    const ctxRes = await apiJson(
      state.baseUrl,
      "/api/applications/app-ramp-senior-fe/browser/context",
      {
        token,
      },
    );
    assert.equal(ctxRes.status, 200);
    assert.equal(ctxRes.json.source, "greenhouse");

    // Start ATS fixture server on loopback
    ats = await startAtsFixture(options.outDir);
    const greenhouseUrl = `${ats.baseUrl}/__fixture/page/greenhouse?variant=confirm`;

    // Launch Electron against the isolated server
    electronApp = await _electron.launch({
      executablePath: ELECTRON_BIN,
      args: [`--user-data-dir=${profileDir}`, DESKTOP_DIR],
      timeout: 30_000,
    });

    const setup = await electronApp.firstWindow();
    await setup.getByLabel("Server URL").fill(state.baseUrl);
    const mainWindowPromise = electronApp.waitForEvent("window", { timeout: 30_000 });
    await setup.getByRole("button", { name: "Connect", exact: true }).click();
    const page = await mainWindowPromise;
    page.setDefaultTimeout(20_000);

    await electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(1400, 880);
    });

    await page.getByLabel("Instance access token").fill(token);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByText(/Ramp/).first().waitFor();

    // Open embedded browser in Answers, navigate to Greenhouse fixture, test occlusion and Autofill
    await page.goto(`${state.baseUrl}/apps/app-ramp-senior-fe/answers`);
    await page.getByRole("button", { name: "Open browser" }).click();
    const browserRegion = page.getByRole("region", { name: "Embedded browser" });
    await browserRegion.waitFor();

    // Verify no Agent auto-submit button exists in the toolbar
    assert.equal(
      await browserRegion.getByRole("button", { name: "Agent", exact: true }).count(),
      0,
    );

    const addressInput = browserRegion.getByLabel("Page address");
    await addressInput.fill(greenhouseUrl);
    await addressInput.press("Enter");
    await delay(1200);

    // Modal occlusion check: open Settings dialog and confirm child WebContentsView is hidden (0 children)
    await page.getByRole("button", { name: "Settings" }).click();
    await page.locator("dialog[open]").waitFor();
    await pollUntil(async () => {
      const count = await electronApp.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.contentView.children.length ?? -1,
      );
      return count === 0;
    });
    const occlusionShot = await captureComposite(
      electronApp,
      page,
      path.join(options.outDir, "02-modal-occlusion.png"),
    );
    assert.equal(occlusionShot.childViewCount, 0);
    await page.keyboard.press("Escape");
    await pollUntil(async () => {
      const count = await electronApp.evaluate(
        ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.contentView.children.length ?? 0,
      );
      return count > 0;
    });

    // Click Autofill and verify live fields filled and settled (aria-busy=false)
    const autofillButton = browserRegion.getByRole("button", { name: /Autofill/ });
    await autofillButton.click();
    await pollUntil(async () => {
      const busy = await autofillButton.getAttribute("aria-busy");
      const text = await autofillButton.textContent();
      return busy !== "true" && text && /\d+\/\d+/.test(text) ? text : null;
    }, 30_000);
    const autofillLabel = (await autofillButton.textContent())?.trim();
    await captureComposite(electronApp, page, path.join(options.outDir, "01-autofilled.png"));

    // Confirm zero unintended employer submissions occurred during autofill
    const submissionsRes = await apiJson(ats.baseUrl, "/__fixture/submissions");
    assert.equal(submissionsRes.json?.length ?? 0, 0);

    // Mark submitted & verify SQLite persistence
    await browserRegion.getByRole("button", { name: "Mark submitted", exact: true }).click();
    await browserRegion.getByText("Submitted", { exact: true }).waitFor();
    await captureComposite(electronApp, page, path.join(options.outDir, "03-marked-submitted.png"));

    const finalApp = await apiJson(state.baseUrl, "/api/applications/app-ramp-senior-fe", {
      token,
    });
    assert.equal(finalApp.status, 200);
    assert.equal(finalApp.json.application.status, "submitted");
    assert.equal(finalApp.json.readOnly, true);

    const summary = {
      ok: true,
      scenario: state.scenario,
      autofillLabel,
      submissionsCount: submissionsRes.json?.length ?? 0,
      finalStatus: finalApp.json.application.status,
      screenshots: ["01-autofilled.png", "02-modal-occlusion.png", "03-marked-submitted.png"],
      completedAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      path.join(options.outDir, "summary.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
    );
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return 0;
  } finally {
    if (electronApp) {
      await electronApp.close().catch(() => {});
    }
    if (ats?.child?.pid) {
      try {
        process.kill(ats.child.pid, "SIGTERM");
      } catch {}
    }
    spawnSync("node", [
      path.join(SCRIPT_DIR, "control-nightswatch.mjs"),
      "stop",
      "--run-dir",
      runDir,
    ]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.stack || error.message : String(error)}\n`,
    );
    process.exit(1);
  });
