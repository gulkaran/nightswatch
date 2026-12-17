#!/usr/bin/env node

// Loads the built extension (apps/extension/dist) unpacked into Chromium, pairs it with a launched
// instance through Settings and the options page, opens a posting, and drives the side panel's
// actions in order. It never submits to an employer: every request other than GET, HEAD, or
// OPTIONS to a host other than the instance is aborted, and a capture listener cancels any form
// submit. With --upload sink, Greenhouse's resume upload to S3 goes to an HTTPS server on loopback
// instead, so the page sees a real upload land and nothing reaches the employer.
// Playwright is not a workspace dependency; pass its module with --playwright or
// NIGHTSWATCH_PLAYWRIGHT.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../../../..");
const EXTENSION_DIST = path.join(REPO_ROOT, "apps/extension/dist");
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const GREENHOUSE_UPLOAD = /^https:\/\/grnhse-[a-z0-9-]+\.s3\.amazonaws\.com\//;
const STEPS = new Set(["autofill", "next", "submit"]);

function usage() {
  process.stderr.write(
    [
      "Usage:",
      "  extension-live.mjs --run-dir <dir> --url <posting or application page> --evidence-dir <dir>",
      "    [--steps autofill,next,submit] [--click <name>,<name>] [--upload sink|block]",
      "    [--reject-dom-files] [--embed <iframe url>] [--fixture <page.html>]",
      "    [--playwright <module dir>] [--executable <chromium binary>] [--headed]",
      "",
      "  --steps             Panel buttons to press in order. Default: none (match and read only).",
      "                      next presses the page's Save and Continue, and only with --fixture.",
      "  --click             Page buttons or links to press, by accessible name, before the panel opens.",
      "  --upload            sink sends Greenhouse's S3 upload to a loopback server (default);",
      "                      block aborts it.",
      "  --reject-dom-files  The page ignores files set by script, as some portals do, so Autofill",
      "                      has to fall back to the debugger.",
      "  --embed             Serves a local careers page at --url's path that embeds this iframe,",
      "                      as a company site embeds Greenhouse. --url must carry ?gh_jid=.",
      "  --fixture           Answers --url with this page file instead of the network.",
      "",
    ].join("\n"),
  );
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key?.startsWith("--")) {
      throw new Error(`Unexpected argument ${key}`);
    }
    const name = key.slice(2);
    if (name === "headed" || name === "reject-dom-files") {
      flags[name] = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`--${name} needs a value`);
    }
    flags[name] = value;
    i += 1;
  }
  return flags;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

async function loadPlaywright(spec) {
  if (!spec) {
    return import("playwright");
  }
  const resolved = path.resolve(spec);
  const entry =
    fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()
      ? path.join(resolved, "index.mjs")
      : resolved;
  return import(pathToFileURL(entry).href);
}

/** Captures the instance's SSE frames until `stop()`, for the live update a step causes. */
export function openSse(baseUrl) {
  const frames = [];
  const controller = new AbortController();
  const done = (async () => {
    try {
      const response = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let split = buffer.indexOf("\n\n");
        while (split !== -1) {
          const raw = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const data = raw
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .join("\n");
          if (data) {
            frames.push({ receivedAt: new Date().toISOString(), data: JSON.parse(data) });
          }
          split = buffer.indexOf("\n\n");
        }
      }
    } catch {
      // Aborted by stop().
    }
  })();
  return {
    frames,
    async waitFor(predicate, timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const found = frames.find((frame) => predicate(frame.data));
        if (found) {
          return found;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return null;
    },
    async stop() {
      controller.abort();
      await done;
    },
  };
}

/**
 * An HTTPS server on loopback that answers like S3's form upload. The browser really sends the
 * file, so the page's upload progress reaches 100%, and the bytes stay on this machine. Chromium
 * accepts its self-signed certificate through --ignore-certificate-errors.
 */
async function serveUploadSink(dir) {
  const key = path.join(dir, "sink.key");
  const cert = path.join(dir, "sink.crt");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  const received = [];
  const server = https.createServer(
    { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
    (request, response) => {
      const cors = {
        "access-control-allow-origin": request.headers.origin ?? "*",
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "POST, OPTIONS",
      };
      if (request.method === "OPTIONS") {
        response.writeHead(204, cors);
        response.end();
        return;
      }
      let bytes = 0;
      request.on("data", (chunk) => {
        bytes += chunk.length;
      });
      request.on("end", () => {
        received.push({ method: request.method, bytes, at: new Date().toISOString() });
        response.writeHead(201, { ...cors, "content-type": "application/xml" });
        response.end(
          [
            '<?xml version="1.0" encoding="UTF-8"?>',
            "<PostResponse><Location>sink</Location><Bucket>sink</Bucket>",
            '<Key>sink</Key><ETag>"sink"</ETag></PostResponse>',
          ].join(""),
        );
      });
    },
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, received, url: `https://127.0.0.1:${server.address().port}/` };
}

/** A careers page on loopback that embeds the posting's form the way a company site does. */
function serveEmbed(iframeUrl) {
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(
      [
        '<!doctype html><html><head><title>Careers</title></head><body style="font-family:sans-serif;margin:24px">',
        "<h1>Careers</h1><p>A company careers page embedding its Greenhouse application.</p>",
        `<iframe id="grnhse_iframe" src="${iframeUrl}" style="width:100%;height:4200px;border:0"></iframe>`,
        "</body></html>",
      ].join(""),
    );
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

export async function driveExtension(flags, inspectFixture) {
  if (!flags["run-dir"] || !flags.url || !flags["evidence-dir"]) {
    usage();
    process.exit(2);
  }
  if (!fs.existsSync(path.join(EXTENSION_DIST, "manifest.json"))) {
    throw new Error(`${EXTENSION_DIST} is missing. Run pnpm run build first.`);
  }
  const steps = (flags.steps ?? "").split(",").filter(Boolean);
  for (const step of steps) {
    if (!STEPS.has(step)) {
      throw new Error(`Unknown step ${step}`);
    }
  }
  if (steps.includes("next") && !flags.fixture) {
    // On a real posting that button can be the employer's Submit.
    throw new Error("The next step presses a page button, so it runs only on a --fixture page");
  }
  const upload = flags.upload ?? "sink";
  if (upload !== "sink" && upload !== "block") {
    throw new Error(`--upload takes sink or block, not ${upload}`);
  }
  const { baseUrl } = readJson(path.join(flags["run-dir"], "state.json"));
  const evidence = path.resolve(flags["evidence-dir"]);
  fs.mkdirSync(evidence, { recursive: true });
  const summary = {
    url: flags.url,
    steps,
    upload,
    rejectDomFiles: Boolean(flags["reject-dom-files"]),
    draftResponses: [],
    blockedRequests: [],
    sunkUploads: [],
    submitEventsCancelled: 0,
    panel: {},
    timingsMs: {},
  };

  let embedServer = null;
  let pageUrl = flags.url;
  if (flags.embed) {
    embedServer = await serveEmbed(flags.embed);
    const target = new URL(flags.url);
    pageUrl = `http://127.0.0.1:${embedServer.address().port}${target.pathname}${target.search}`;
  }
  summary.pageUrl = pageUrl;

  const { chromium } = await loadPlaywright(flags.playwright ?? process.env.NIGHTSWATCH_PLAYWRIGHT);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-extension-"));
  const profile = path.join(scratch, "profile");
  // Chrome's own downloads land in this run's folder, never the person's Downloads.
  fs.mkdirSync(path.join(profile, "Default"), { recursive: true });
  writeJson(path.join(profile, "Default", "Preferences"), {
    download: { default_directory: path.join(scratch, "downloads"), prompt_for_download: false },
  });
  const sink = upload === "sink" ? await serveUploadSink(scratch) : null;
  const context = await chromium.launchPersistentContext(profile, {
    headless: !flags.headed,
    ...(flags.executable ? { executablePath: flags.executable } : { channel: "chromium" }),
    args: [
      `--disable-extensions-except=${EXTENSION_DIST}`,
      `--load-extension=${EXTENSION_DIST}`,
      ...(sink
        ? [
            "--ignore-certificate-errors",
            // The sink is on loopback, which Chrome otherwise keeps public pages from reaching.
            "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights",
          ]
        : []),
    ],
    viewport: { width: 1280, height: 1000 },
    deviceScaleFactor: flags.deviceScaleFactor ?? 1,
  });
  try {
    // Playwright saves downloads under random names, and the debugger hands the page the saved
    // file's own name. Chrome's own handling keeps the name the extension chose.
    const first = context.pages()[0] ?? (await context.newPage());
    await (await context.newCDPSession(first)).send("Browser.setDownloadBehavior", {
      behavior: "default",
    });
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker", { timeout: 15_000 });
    const extensionId = new URL(worker.url()).host;
    summary.extensionId = extensionId;

    // Pair the way a person does: a code from Settings, typed into the options page.
    const app = await context.newPage();
    await app.goto(baseUrl);
    await app.getByRole("button", { name: "Settings" }).click();
    await app.getByRole("button", { name: "Connections", exact: true }).click();
    await app.getByRole("button", { name: "Pair extension" }).click();
    const code = (await app.getByRole("status", { name: "Pairing code" }).textContent())?.match(
      /[A-Z0-9]{4}-[A-Z0-9]{4}/,
    )?.[0];
    if (!code) {
      throw new Error("Settings showed no pairing code");
    }
    await app.screenshot({ path: path.join(evidence, "01-settings-code.png") });
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await options.getByLabel("Nightswatch address").fill(baseUrl);
    await options.getByLabel("Pairing code").fill(code);
    // A name of its own, so Settings shows this run's pairing apart from earlier ones.
    const deviceName = `Verify run ${new Date().toISOString().slice(11, 19)}`;
    await options.getByLabel("This browser's name").fill(deviceName);
    await options.getByRole("button", { name: "Pair", exact: true }).click();
    await options.getByText(/^Connected to /).waitFor({ timeout: 15_000 });
    summary.connection = await options.locator("#connection-status").textContent();
    await options.screenshot({ path: path.join(evidence, "02-options-connected.png") });
    await app.getByRole("button", { name: `Revoke ${deviceName}` }).waitFor({ timeout: 10_000 });
    await app.screenshot({ path: path.join(evidence, "03-settings-paired.png") });
    await options.close();
    await app.close();

    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = request.url();
      if (url.startsWith(baseUrl) || url.startsWith("chrome-extension://")) {
        return route.continue();
      }
      if (flags.fixture && request.isNavigationRequest() && url === flags.url) {
        return route.fulfill({
          status: 200,
          contentType: "text/html; charset=utf-8",
          body: fs.readFileSync(flags.fixture, "utf8"),
        });
      }
      if (SAFE_METHODS.has(request.method())) {
        return route.continue();
      }
      if (sink && GREENHOUSE_UPLOAD.test(url)) {
        summary.sunkUploads.push({ method: request.method(), url, sentTo: sink.url });
        return route.continue({ url: sink.url });
      }
      summary.blockedRequests.push({ method: request.method(), url });
      return route.abort("blockedbyclient");
    });
    await context.addInitScript(
      ({ rejectDomFiles }) => {
        window.__nightswatchSubmits = 0;
        document.addEventListener(
          "submit",
          (event) => {
            window.__nightswatchSubmits += 1;
            event.preventDefault();
            event.stopImmediatePropagation();
          },
          true,
        );
        if (rejectDomFiles) {
          // A portal that only takes files a person picked: script-set files never reach it.
          for (const type of ["change", "input"]) {
            window.addEventListener(
              type,
              (event) => {
                if (!event.isTrusted && event.target?.type === "file") {
                  event.stopImmediatePropagation();
                }
              },
              true,
            );
          }
        }
      },
      { rejectDomFiles: Boolean(flags["reject-dom-files"]) },
    );

    const drafts = [];
    context.on("response", (response) => {
      const url = response.url();
      if (url.startsWith(`${baseUrl}/api/extension/applications/`) && url.endsWith("/draft")) {
        summary.draftResponses.push({ url, status: response.status() });
        if (flags.fixture) {
          const request = response.request().postDataJSON();
          drafts.push(
            response
              .json()
              .then((body) => ({ request, body }))
              .catch(() => ({ request })),
          );
        }
      }
    });
    const page = await context.newPage();
    await page.goto(pageUrl, { waitUntil: "load", timeout: 60_000 });
    for (const name of (flags.click ?? "").split(",").filter(Boolean)) {
      const target = page
        .getByRole("button", { name, exact: true })
        .or(page.getByRole("link", { name, exact: true }));
      await target.first().click({ timeout: 20_000 });
      await page.waitForLoadState("load");
      await page.waitForTimeout(2_500);
    }
    // Greenhouse's uploader takes a few seconds after load before it accepts a file.
    await page.waitForTimeout(4_000);
    const panel = page
      .frames()
      .find((frame) => frame.url().startsWith(`chrome-extension://${extensionId}/sidepanel.html`));
    if (!panel) throw new Error("Nightswatch did not appear on the posting");
    const settle = async () => {
      await panel
        .locator('.progress, .spinner, [data-action="autofill"][aria-busy="true"]')
        .first()
        .waitFor({ state: "detached", timeout: 300_000 });
      await panel.waitForTimeout(600);
    };
    await panel
      .locator(".card, .callout, .checklist, .posting")
      .first()
      .waitFor({ timeout: 30_000 });
    await panel.waitForTimeout(2_500);
    await settle();

    let shot = 4;
    const capture = async (name) => {
      const prefix = String(shot).padStart(2, "0");
      shot += 1;
      await panel.locator("#app").screenshot({
        path: path.join(evidence, `${prefix}-panel-${name}.png`),
      });
      await page.screenshot({
        path: path.join(evidence, `${prefix}-page-${name}.png`),
        fullPage: true,
      });
      fs.writeFileSync(
        path.join(evidence, `${prefix}-panel-${name}.aria.yml`),
        await panel.locator("body").ariaSnapshot(),
      );
      summary.panel[name] = await panel.locator("main").innerText();
    };

    const applicationId = await panel.evaluate(async () => {
      const all = await chrome.storage.session.get(null);
      const key = Object.keys(all).find((entry) => entry.startsWith("reports:"));
      return key ? key.slice("reports:".length) : null;
    });
    summary.applicationId = applicationId;
    const reports = () =>
      panel.evaluate(async (id) => {
        const key = `reports:${id}`;
        return (await chrome.storage.session.get(key))[key] ?? [];
      }, applicationId);

    const checkPanel = async (name, savedReports) => {
      await capture(name);
      if (await panel.getByRole("button", { name: /^Draft missing answers/i }).count()) {
        throw new Error(`${name}: obsolete Draft missing answers button`);
      }
      const synthetic = /generic:field_/;
      if (
        synthetic.test(await panel.locator("main").textContent()) ||
        savedReports.some(({ fields }) =>
          fields.some(
            ({ field }) => synthetic.test(field.label) || /^generic:field_\d+$/.test(field.key),
          ),
        )
      ) {
        throw new Error(`${name}: synthetic generic:field_ label`);
      }
    };
    await checkPanel("matched", await reports());

    const seen = new Map();
    for (const step of steps) {
      const started = Date.now();
      // A step pressed again, such as autofill on the next page of a form, keeps its own evidence.
      const count = (seen.get(step) ?? 0) + 1;
      seen.set(step, count);
      const name = count === 1 ? step : `${step}-${count}`;
      if (step === "autofill") {
        const autofill = panel.getByRole("button", { name: "Autofill", exact: true });
        await autofill.click();
        await panel
          .getByRole("button", { name: "Autofilling…", exact: true })
          .and(panel.locator('button[aria-busy="true"]:disabled'))
          .locator(".spinner")
          .waitFor({ state: "visible", timeout: 10_000 });
        await settle();
        await autofill.waitFor({ state: "visible", timeout: 10_000 });
      } else if (step === "next") {
        await page.getByRole("button", { name: "Save and Continue", exact: true }).click();
        // The step's controls change, and the panel reads the new step.
        await panel.waitForTimeout(2_500);
        await settle();
      } else if (step === "submit") {
        const sse = openSse(baseUrl);
        await new Promise((resolve) => setTimeout(resolve, 500));
        writeJson(path.join(evidence, "submitted-request-reports.json"), await reports());
        await panel.getByRole("button", { name: "Mark as Submitted" }).click();
        await panel.getByRole("button", { name: "Yes, mark as submitted" }).click();
        await panel.getByText("Submitted", { exact: true }).waitFor({ timeout: 30_000 });
        const frame = await sse.waitFor(
          (data) =>
            data.type === "application.updated" &&
            data.applicationId === applicationId &&
            data.status === "submitted",
          10_000,
        );
        await sse.stop();
        writeJson(path.join(evidence, "submitted-sse.json"), {
          matched: frame,
          frames: sse.frames,
        });
        const detail = await (await fetch(`${baseUrl}/api/applications/${applicationId}`)).json();
        writeJson(path.join(evidence, "submitted-application.json"), detail);
      }
      summary.timingsMs[name] = Date.now() - started;
      const savedReports = await reports();
      writeJson(path.join(evidence, `fill-reports-after-${name}.json`), savedReports);
      await checkPanel(name, savedReports);
      if (step === "autofill" && !savedReports.some((report) => report.fields.length)) {
        throw new Error(`${name}: no form fields recorded`);
      }
    }

    if (flags.fixture) {
      writeJson(path.join(evidence, "drafts.json"), await Promise.all(drafts));
      if (inspectFixture) summary.fixture = await inspectFixture(page);
      fs.writeFileSync(
        path.join(evidence, "page.aria.yml"),
        await page.locator("body").ariaSnapshot(),
      );
    }
    summary.submitEventsCancelled = await page.evaluate(() => window.__nightswatchSubmits);
    summary.sinkReceived = sink?.received ?? [];
    summary.finalPageUrl = page.url();
    writeJson(path.join(evidence, "summary.json"), summary);
    process.stdout.write(`${JSON.stringify({ ...summary, panel: undefined }, null, 2)}\n`);
  } finally {
    await context.close();
    embedServer?.close();
    sink?.server.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) await driveExtension(parseFlags(process.argv.slice(2)));
