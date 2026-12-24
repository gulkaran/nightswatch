#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  collectNativeModuleFiles,
  computeNativeFingerprint,
  selectSimulatorDevice,
} from "./ios-live.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../../../..");
const MOBILE_DIR = path.join(REPO_ROOT, "apps/mobile");
const MOBILE_APP_JSON = path.join(MOBILE_DIR, "app.json");
const MOBILE_PACKAGE_JSON = path.join(MOBILE_DIR, "package.json");
const MOBILE_MODULES_DIR = path.join(MOBILE_DIR, "modules");
const MOBILE_FORM_DRIVER_BUNDLE = path.join(MOBILE_DIR, "src/lib/form-driver-bundle.generated.ts");
const MOBILE_IOS_DIR = path.join(MOBILE_DIR, "ios");
const MOBILE_WORKSPACE = path.join(MOBILE_IOS_DIR, "Nightswatch.xcworkspace");
const MOBILE_BUILD_DIR = path.join(MOBILE_IOS_DIR, "build");
const APP_BUNDLE_PATH = path.join(
  MOBILE_BUILD_DIR,
  "Build/Products/Debug-iphonesimulator/Nightswatch.app",
);
const FINGERPRINT_PATH = path.join(MOBILE_BUILD_DIR, ".native-fingerprint");
const DEFAULT_METRO_PORT = 8081;

const EXPECTED_SCREENSHOTS = [
  "01-answers-beta-card.png",
  "02-browser-loaded.png",
  "03-browser-autofilled.png",
  "04-browser-submitted.png",
];

function parseCliArgs(argv) {
  const positionals = [];
  const options = {
    udid: null,
    port: DEFAULT_METRO_PORT,
    skipBuild: false,
    rebuild: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--skip-build") {
      options.skipBuild = true;
    } else if (arg === "--rebuild") {
      options.rebuild = true;
    } else if (arg === "--udid") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new Error("Missing value for --udid.");
      options.udid = value;
      i += 1;
    } else if (arg === "--port") {
      const value = argv[i + 1];
      const parsed = Number.parseInt(value ?? "", 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        throw new Error(`Invalid --port value: ${value}`);
      }
      options.port = parsed;
      i += 1;
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  if (options.help) return options;
  if (positionals.length !== 2) {
    throw new Error(
      "Usage: node .agents/skills/verify-nightswatch/scripts/ios-browser-live.mjs <run-dir> <evidence-dir> [--udid <udid>] [--port <port>] [--skip-build] [--rebuild]",
    );
  }
  if (options.skipBuild && options.rebuild) {
    throw new Error("Cannot combine --skip-build and --rebuild.");
  }
  return {
    ...options,
    runDir: path.resolve(positionals[0]),
    evidenceDir: path.resolve(positionals[1]),
  };
}

function redactSecrets(text, secrets) {
  let out = text;
  for (const secret of secrets) {
    if (secret) out = out.replaceAll(secret, "[REDACTED]");
  }
  return out;
}

function runChecked(command, args, { cwd = REPO_ROOT, env = process.env, secrets = [] } = {}) {
  const res = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (res.error || res.status !== 0) {
    const details = redactSecrets(
      [res.stdout, res.stderr].filter(Boolean).join("\n").trim(),
      secrets,
    );
    throw new Error(
      `${command} ${args.join(" ")} failed (exit ${res.status ?? 1}):\n${details.split("\n").slice(-30).join("\n")}`,
    );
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
  return { status: res.status, ok: res.ok, json: text ? JSON.parse(text) : null, text };
}

async function isMetroRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/status`, {
      headers: { Connection: "close" },
      signal: AbortSignal.timeout(1500),
    });
    return res.ok && (await res.text()).includes("packager-status:running");
  } catch {
    return false;
  }
}

async function startMetro(port, logPath) {
  if (!fs.existsSync(MOBILE_FORM_DRIVER_BUNDLE)) {
    runChecked("pnpm", ["--filter", "@nightswatch/mobile", "run", "sync-driver"]);
  }
  if (await isMetroRunning(port)) {
    throw new Error(`Metro is already running on port ${port}. Stop it or pass --port.`);
  }
  const fd = fs.openSync(logPath, "w");
  const child = spawn(
    "pnpm",
    [
      "--filter",
      "@nightswatch/mobile",
      "exec",
      "expo",
      "start",
      "--localhost",
      "--port",
      String(port),
    ],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, CI: "1", EXPO_NO_TELEMETRY: "1" },
      detached: true,
      stdio: ["ignore", fd, fd],
    },
  );
  fs.closeSync(fd);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await isMetroRunning(port)) return child;
    await delay(250);
  }
  stopProcessGroup(child);
  throw new Error(`Timed out waiting for Metro on port ${port}`);
}

function stopProcessGroup(child) {
  const pid = child?.pid;
  if (typeof pid !== "number") return;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
  }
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

function buildIosApp({ udid, metroPort, evidenceDir, currentFingerprint, needsPrebuild }) {
  if (!fs.existsSync(MOBILE_WORKSPACE) || needsPrebuild) {
    runChecked("pnpm", ["--filter", "@nightswatch/mobile", "run", "prebuild:ios"]);
    runChecked("pod", ["install"], { cwd: MOBILE_IOS_DIR });
  }
  const logPath = path.join(evidenceDir, "xcodebuild.log");
  const fd = fs.openSync(logPath, "w");
  let res;
  try {
    res = spawnSync(
      "xcodebuild",
      [
        "-workspace",
        MOBILE_WORKSPACE,
        "-scheme",
        "Nightswatch",
        "-configuration",
        "Debug",
        "-sdk",
        "iphonesimulator",
        "-destination",
        `id=${udid}`,
        "-derivedDataPath",
        MOBILE_BUILD_DIR,
        "CODE_SIGNING_ALLOWED=YES",
        "CODE_SIGN_IDENTITY=-",
        "build",
      ],
      {
        cwd: MOBILE_IOS_DIR,
        env: { ...process.env, RCT_METRO_PORT: String(metroPort) },
        stdio: ["ignore", fd, fd],
      },
    );
  } finally {
    fs.closeSync(fd);
  }
  if (res.error || res.status !== 0) {
    const tail = fs.existsSync(logPath)
      ? fs.readFileSync(logPath, "utf8").split("\n").slice(-35).join("\n")
      : "";
    throw new Error(`xcodebuild failed (${res.status ?? 1}). See ${logPath}.\n${tail}`);
  }
  fs.mkdirSync(MOBILE_BUILD_DIR, { recursive: true });
  fs.writeFileSync(FINGERPRINT_PATH, `${currentFingerprint}\n`, "utf8");
}

function findPngFiles(rootDir, acc = new Map()) {
  if (!fs.existsSync(rootDir)) return acc;
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) findPngFiles(full, acc);
    else if (entry.isFile() && entry.name.endsWith(".png")) acc.set(entry.name, full);
  }
  return acc;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(
      "Usage: node .agents/skills/verify-nightswatch/scripts/ios-browser-live.mjs <run-dir> <evidence-dir> [--udid <udid>] [--port <port>] [--skip-build] [--rebuild]\n",
    );
    return 0;
  }
  if (process.platform !== "darwin") {
    throw new Error("ios-browser-live.mjs requires macOS with Xcode Simulator.");
  }

  const state = JSON.parse(fs.readFileSync(path.join(options.runDir, "state.json"), "utf8"));
  assert.equal(state.scenario, "manual-review");
  const token =
    state.authMode === "token"
      ? fs.readFileSync(path.join(state.dataDir, "instance.token"), "utf8").trim()
      : null;
  const secrets = token ? [token] : [];

  const appJson = JSON.parse(fs.readFileSync(MOBILE_APP_JSON, "utf8"));
  const packageJson = JSON.parse(fs.readFileSync(MOBILE_PACKAGE_JSON, "utf8"));
  const nativeModuleFiles = collectNativeModuleFiles(MOBILE_MODULES_DIR);
  const bundleId = appJson.expo?.ios?.bundleIdentifier ?? "dev.nightswatch.mobile";
  const currentFingerprint = computeNativeFingerprint(appJson, packageJson, nativeModuleFiles);
  const storedFingerprint = fs.existsSync(FINGERPRINT_PATH)
    ? fs.readFileSync(FINGERPRINT_PATH, "utf8").trim()
    : null;
  const appExists = fs.existsSync(APP_BUNDLE_PATH);

  if (options.skipBuild && !appExists) {
    throw new Error(`--skip-build was set, but ${APP_BUNDLE_PATH} does not exist.`);
  }
  const fingerprintChanged = storedFingerprint !== currentFingerprint;
  const needsBuild = !options.skipBuild && (options.rebuild || !appExists || fingerprintChanged);

  const simctlRaw = runChecked("xcrun", ["simctl", "list", "devices", "available", "-j"]);
  const simulator = selectSimulatorDevice(JSON.parse(simctlRaw), options.udid);

  fs.mkdirSync(options.evidenceDir, { recursive: true });
  if (needsBuild) {
    buildIosApp({
      udid: simulator.udid,
      metroPort: options.port,
      evidenceDir: options.evidenceDir,
      currentFingerprint,
      needsPrebuild: options.rebuild || fingerprintChanged,
    });
  }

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

  let ats = null;
  let metroChild = null;
  let maestroTmp = null;
  let statusBarOverridden = false;

  try {
    ats = await startAtsFixture(options.evidenceDir);
    const greenhouseUrl = `${ats.baseUrl}/__fixture/page/greenhouse?variant=confirm`;
    const browserDeepLink = `nightswatch:///apps/browser?id=app-ramp-senior-fe&url=${encodeURIComponent(greenhouseUrl)}`;

    metroChild = await startMetro(options.port, path.join(options.evidenceDir, "metro.log"));

    if (simulator.state !== "Booted") {
      runChecked("xcrun", ["simctl", "boot", simulator.udid]);
      runChecked("xcrun", ["simctl", "bootstatus", simulator.udid, "-b"]);
    }
    runChecked("xcrun", ["simctl", "ui", simulator.udid, "appearance", "dark"]);
    runChecked("xcrun", [
      "simctl",
      "status_bar",
      simulator.udid,
      "override",
      "--time",
      "9:41",
      "--batteryState",
      "charged",
      "--batteryLevel",
      "100",
      "--wifiBars",
      "3",
      "--cellularMode",
      "active",
      "--cellularBars",
      "4",
    ]);
    statusBarOverridden = true;

    spawnSync("xcrun", ["simctl", "terminate", simulator.udid, bundleId], { stdio: "ignore" });
    spawnSync("xcrun", ["simctl", "uninstall", simulator.udid, bundleId], { stdio: "ignore" });
    runChecked("xcrun", ["simctl", "install", simulator.udid, APP_BUNDLE_PATH]);

    if (options.port !== DEFAULT_METRO_PORT) {
      runChecked("xcrun", [
        "simctl",
        "spawn",
        simulator.udid,
        "defaults",
        "write",
        bundleId,
        "RCT_jsLocation",
        `127.0.0.1:${options.port}`,
      ]);
    }

    const pairRes = await apiJson(state.baseUrl, "/api/connections/mobile/pairing-code", {
      method: "POST",
      token,
    });
    assert.equal(pairRes.status, 201);
    const pairingCode = pairRes.json.code;
    secrets.push(pairingCode);

    maestroTmp = fs.mkdtempSync(path.join(os.tmpdir(), "nw-ios-browser-maestro-"));
    const outDir = path.join(maestroTmp, "output");
    fs.mkdirSync(outDir, { recursive: true });
    const flowPath = path.join(maestroTmp, "flow.yaml");
    const flowYaml = [
      `appId: ${JSON.stringify(bundleId)}`,
      "---",
      "- clearKeychain",
      "- launchApp:",
      `    appId: ${JSON.stringify(bundleId)}`,
      "    clearState: true",
      "- tapOn:",
      '    text: "Cancel"',
      "    optional: true",
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "pair-screen"',
      "    timeout: 45000",
      "- tapOn:",
      '    id: "pair-url-input"',
      `- inputText: ${JSON.stringify(state.baseUrl)}`,
      "- tapOn:",
      '    id: "pair-code-input"',
      `- inputText: ${JSON.stringify(pairingCode)}`,
      "- swipe:",
      '    start: "50%,45%"',
      '    end: "50%,20%"',
      "- waitForAnimationToEnd",
      "- tapOn:",
      '    id: "pair-submit-button"',
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "discover-screen"',
      "    timeout: 20000",
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "needs-input-row-app-acme-senior-swe"',
      "    timeout: 15000",
      "- tapOn:",
      '    id: "needs-input-row-app-acme-senior-swe"',
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "application-detail-screen"',
      "    timeout: 15000",
      '- assertVisible: "Finish on desktop"',
      "- assertVisible:",
      '    id: "app-action-open-posting"',
      "- assertNotVisible:",
      '    id: "app-action-submit"',
      "- assertVisible:",
      '    id: "app-open-in-app-browser"',
      "- tapOn:",
      '    id: "app-section-answers"',
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "app-try-browser"',
      "    timeout: 10000",
      "- waitForAnimationToEnd",
      '- takeScreenshot: "01-answers-beta-card"',
      "- tapOn:",
      '    id: "app-try-browser"',
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "ios-browser-screen"',
      "    timeout: 15000",
      "- assertVisible:",
      '    id: "ios-browser-webview"',
      "- tapOn:",
      '    id: "ios-browser-close"',
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "application-detail-screen"',
      "    timeout: 15000",
      `- openLink: ${JSON.stringify(browserDeepLink)}`,
      "- tapOn:",
      '    text: "Open"',
      "    optional: true",
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "ios-browser-screen"',
      "    timeout: 15000",
      "- assertVisible:",
      '    id: "ios-browser-webview"',
      "- extendedWaitUntil:",
      "    visible:",
      '      text: "127.0.0.1"',
      "    timeout: 15000",
      "- extendedWaitUntil:",
      "    visible:",
      '      text: "Data Engineer"',
      "    timeout: 15000",
      "- swipe:",
      '    start: "50%,75%"',
      '    end: "50%,20%"',
      "- swipe:",
      '    start: "50%,75%"',
      '    end: "50%,20%"',
      "- swipe:",
      '    start: "50%,75%"',
      '    end: "50%,20%"',
      "- waitForAnimationToEnd",
      '- takeScreenshot: "02-browser-loaded"',
      "- tapOn:",
      '    id: "ios-browser-autofill"',
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "ios-browser-status"',
      "    timeout: 20000",
      "- extendedWaitUntil:",
      "    visible:",
      '      text: ".*Filled.*"',
      "    timeout: 20000",
      "- waitForAnimationToEnd",
      '- takeScreenshot: "03-browser-autofilled"',
      "- tapOn:",
      '    id: "ios-browser-mark-submitted"',
      "- extendedWaitUntil:",
      "    visible:",
      '      id: "ios-browser-submitted"',
      "    timeout: 15000",
      "- waitForAnimationToEnd",
      '- takeScreenshot: "04-browser-submitted"',
      "- tapOn:",
      '    id: "ios-browser-close"',
      "",
    ].join("\n");
    fs.writeFileSync(flowPath, flowYaml, { mode: 0o600 });

    runChecked(
      "maestro",
      ["test", "--no-ansi", "--udid", simulator.udid, "--test-output-dir", outDir, flowPath],
      {
        cwd: maestroTmp,
        env: {
          ...process.env,
          MAESTRO_CLI_NO_ANALYTICS: "1",
          MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: "true",
        },
        secrets,
      },
    );

    const foundPngs = findPngFiles(maestroTmp);
    for (const filename of EXPECTED_SCREENSHOTS) {
      const src = foundPngs.get(filename);
      assert.ok(src, `Expected screenshot "${filename}" was not captured.`);
      fs.copyFileSync(src, path.join(options.evidenceDir, filename));
    }

    const afterApp = await apiJson(state.baseUrl, "/api/applications/app-ramp-senior-fe", {
      token,
    });
    assert.equal(afterApp.status, 200);
    assert.equal(afterApp.json.application.status, "submitted");
    assert.ok(afterApp.json.application.submittedAt, "Expected submittedAt in SQLite");

    const devicesRes = await apiJson(state.baseUrl, "/api/connections/mobile", { token });
    for (const dev of devicesRes.json?.devices ?? []) {
      await apiJson(state.baseUrl, `/api/connections/mobile/${encodeURIComponent(dev.id)}`, {
        method: "DELETE",
        token,
      });
    }

    const summary = {
      ok: true,
      scenario: state.scenario,
      simulator: {
        name: simulator.name,
        udid: simulator.udid,
        runtimeVersion: simulator.runtimeVersion,
      },
      build: {
        skipped: options.skipBuild,
        rebuilt: needsBuild,
        nativeFingerprint: currentFingerprint,
      },
      applicationStatus: afterApp.json.application.status,
      submittedAt: afterApp.json.application.submittedAt,
      fieldsCount: afterApp.json.fields.length,
      screenshots: EXPECTED_SCREENSHOTS,
      completedAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      path.join(options.evidenceDir, "summary.json"),
      `${JSON.stringify(summary, null, 2)}\n`,
    );
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return 0;
  } finally {
    if (maestroTmp) fs.rmSync(maestroTmp, { recursive: true, force: true });
    if (statusBarOverridden) {
      spawnSync("xcrun", ["simctl", "status_bar", simulator.udid, "clear"], { stdio: "ignore" });
    }
    if (metroChild) stopProcessGroup(metroChild);
    if (ats?.child?.pid) {
      try {
        process.kill(ats.child.pid, "SIGTERM");
      } catch {}
    }
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
