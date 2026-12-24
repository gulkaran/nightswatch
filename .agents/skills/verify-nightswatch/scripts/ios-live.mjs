#!/usr/bin/env node

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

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
const READ_ONLY_STATUSES = new Set(["submitted", "rejected", "withdrawn"]);
const EXPECTED_SCREENSHOTS = [
  "01-pairing-dark.png",
  "02-discover-dark.png",
  "03-paste-sheet.png",
  "04-app-posting.png",
  "05-app-resume.png",
  "06-app-answers.png",
  "07-applications.png",
  "08-gmail.png",
  "09-settings-dark.png",
  "10-discover-light.png",
];

function stableStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const entries = Object.keys(value)
    .sort()
    .filter((key) => value[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
  return `{${entries.join(",")}}`;
}

export function collectNativeModuleFiles(modulesDir = MOBILE_MODULES_DIR) {
  const files = {};
  if (!fs.existsSync(modulesDir)) {
    return files;
  }
  const ignoredDirs = new Set(["build", "node_modules", ".build", "Pods"]);
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name)) {
          walk(path.join(dir, entry.name));
        }
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(modulesDir, fullPath).split(path.sep).join("/");
      const digest = crypto.createHash("sha256").update(fs.readFileSync(fullPath)).digest("hex");
      files[relPath] = digest;
    }
  };
  walk(modulesDir);
  return files;
}

export function computeNativeFingerprint(appJson, packageJson, nativeModuleFiles = {}) {
  const payload = {
    appJson: appJson ?? {},
    dependencies: packageJson?.dependencies ?? {},
    ...(nativeModuleFiles && Object.keys(nativeModuleFiles).length > 0
      ? { nativeModuleFiles }
      : {}),
  };
  return crypto.createHash("sha256").update(stableStringify(payload), "utf8").digest("hex");
}

function parseIosRuntimeVersion(runtimeId) {
  const match = /SimRuntime\.iOS-(\d+)-(\d+)(?:-(\d+))?$/.exec(runtimeId);
  if (!match) {
    return null;
  }
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    match[3] ? Number.parseInt(match[3], 10) : 0,
  ];
}

function compareVersionsDesc(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) {
      return b[i] - a[i];
    }
  }
  return 0;
}

function isIphoneDevice(device) {
  if (typeof device.deviceTypeIdentifier === "string") {
    return device.deviceTypeIdentifier.includes("iPhone");
  }
  return typeof device.name === "string" && /\biPhone\b/i.test(device.name);
}

function isFoldableDuoDevice(device) {
  const id = typeof device.deviceTypeIdentifier === "string" ? device.deviceTypeIdentifier : "";
  const name = typeof device.name === "string" ? device.name : "";
  return /\bDuo\b/i.test(name) || /iPhone-Duo/i.test(id);
}

export function selectSimulatorDevice(simctlJson, preferredUdid = null) {
  const rawDevicesByRuntime = simctlJson?.devices;
  if (!rawDevicesByRuntime || typeof rawDevicesByRuntime !== "object") {
    throw new Error(
      "Invalid `xcrun simctl list devices available -j` output: missing devices map.",
    );
  }

  const availableIosDevices = [];
  for (const [runtime, devices] of Object.entries(rawDevicesByRuntime)) {
    const version = parseIosRuntimeVersion(runtime);
    if (!version || !Array.isArray(devices)) {
      continue;
    }
    for (let index = 0; index < devices.length; index += 1) {
      const device = devices[index];
      if (!device || device.isAvailable === false || typeof device.udid !== "string") {
        continue;
      }
      availableIosDevices.push({
        udid: device.udid,
        name: typeof device.name === "string" ? device.name : device.udid,
        state: typeof device.state === "string" ? device.state : "Shutdown",
        deviceTypeIdentifier:
          typeof device.deviceTypeIdentifier === "string" ? device.deviceTypeIdentifier : "",
        runtime,
        runtimeVersion: version.join("."),
        versionTuple: version,
        order: index,
      });
    }
  }

  if (preferredUdid) {
    const exact = availableIosDevices.find((device) => device.udid === preferredUdid);
    if (!exact) {
      const availableList = availableIosDevices
        .map((device) => `${device.name} (${device.udid}, iOS ${device.runtimeVersion})`)
        .join(", ");
      throw new Error(
        `Requested simulator UDID "${preferredUdid}" was not found among available iOS simulators.${
          availableList ? ` Available: ${availableList}` : ""
        }`,
      );
    }
    return {
      udid: exact.udid,
      name: exact.name,
      state: exact.state,
      runtime: exact.runtime,
      runtimeVersion: exact.runtimeVersion,
    };
  }

  const iphones = availableIosDevices.filter(isIphoneDevice);
  if (iphones.length === 0) {
    throw new Error(
      "No available iPhone Simulator found. Install an iOS Simulator runtime in Xcode Settings > Components.",
    );
  }

  iphones.sort((a, b) => {
    const aStandard = isFoldableDuoDevice(a) ? 0 : 1;
    const bStandard = isFoldableDuoDevice(b) ? 0 : 1;
    if (aStandard !== bStandard) {
      return bStandard - aStandard;
    }
    const aBooted = a.state === "Booted" ? 1 : 0;
    const bBooted = b.state === "Booted" ? 1 : 0;
    if (aBooted !== bBooted) {
      return bBooted - aBooted;
    }
    const versionDiff = compareVersionsDesc(a.versionTuple, b.versionTuple);
    if (versionDiff !== 0) {
      return versionDiff;
    }
    return a.order - b.order;
  });

  const chosen = iphones[0];
  return {
    udid: chosen.udid,
    name: chosen.name,
    state: chosen.state,
    runtime: chosen.runtime,
    runtimeVersion: chosen.runtimeVersion,
  };
}

function printUsage() {
  const lines = [
    "Usage:",
    "  node .agents/skills/verify-nightswatch/scripts/ios-live.mjs <run-dir> <evidence-dir> [--udid <simulator-udid>] [--port <metro-port>] [--skip-build] [--rebuild]",
  ];
  process.stderr.write(`${lines.join("\n")}\n`);
}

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
      continue;
    }
    if (arg === "--skip-build") {
      options.skipBuild = true;
      continue;
    }
    if (arg === "--rebuild") {
      options.rebuild = true;
      continue;
    }
    if (arg === "--udid") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("Missing value for --udid.");
      }
      options.udid = value;
      i += 1;
      continue;
    }
    if (arg === "--port") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("Missing value for --port.");
      }
      const parsed = Number.parseInt(value, 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535 || String(parsed) !== value) {
        throw new Error(`Invalid --port value: ${value}`);
      }
      options.port = parsed;
      i += 1;
      continue;
    }
    if (arg.startsWith("--")) {
      throw new Error(`Unknown flag: ${arg}`);
    }
    positionals.push(arg);
  }

  if (options.help) {
    return options;
  }

  if (positionals.length !== 2) {
    throw new Error("Expected <run-dir> and <evidence-dir> positional arguments.");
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
  let output = text;
  for (const secret of secrets) {
    if (secret && secret.length > 0) {
      output = output.replaceAll(secret, "[REDACTED]");
    }
  }
  return output;
}

function commandExists(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  return !result.error && result.status === 0;
}

function runChecked(command, args, { cwd = REPO_ROOT, env = process.env, secrets = [] } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.error) {
    throw new Error(
      `Failed to execute ${command}: ${redactSecrets(result.error.message, secrets)}`,
    );
  }
  if (result.status !== 0) {
    const details = redactSecrets(
      [result.stdout, result.stderr].filter(Boolean).join("\n").trim(),
      secrets,
    );
    const tail = details.split("\n").slice(-30).join("\n");
    throw new Error(
      `${command} ${args.join(" ")} failed with exit code ${result.status ?? 1}.${
        tail ? `\n${tail}` : ""
      }`,
    );
  }
  return result.stdout ?? "";
}

function readServerState(runDir) {
  const statePath = path.join(runDir, "state.json");
  if (!fs.existsSync(statePath)) {
    throw new Error(`Server state file not found at ${statePath}`);
  }
  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  assert.equal(
    state.scenario,
    "manual-review",
    `ios-live.mjs expects scenario "manual-review", got "${state.scenario}".`,
  );
  assert.match(
    state.baseUrl,
    /^http:\/\/127\.0\.0\.1:\d+$/,
    `Expected loopback baseUrl in state.json, got "${state.baseUrl}".`,
  );
  return state;
}

function readAuthToken(runDir, state) {
  if (state.authMode !== "token") {
    return null;
  }
  const candidates = [
    path.join(runDir, "auth.token"),
    state.dataDir ? path.join(state.dataDir, "instance.token") : null,
  ].filter(Boolean);

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      const value = fs.readFileSync(filePath, "utf8").trim();
      if (value.length > 0) {
        return value;
      }
    }
  }

  const envToken = process.env.NIGHTSWATCH_TOKEN?.trim();
  if (envToken) {
    return envToken;
  }

  throw new Error(
    `Server authMode is "token", but no token was found in ${candidates.join(" or ")} or NIGHTSWATCH_TOKEN.`,
  );
}

async function apiJson(baseUrl, pathname, { method = "GET", token = null, body = null } = {}) {
  const headers = {
    Connection: "close",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== null) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, ok: response.ok, json, text };
}

function pickFirstDismissibleFinding(findings) {
  const dismissible = findings.filter(
    (finding) => !finding.applicationStatus || !READ_ONLY_STATUSES.has(finding.applicationStatus),
  );
  if (dismissible.length === 0) {
    return null;
  }
  const sorted = [...dismissible].sort((a, b) => {
    const aMs = Date.parse(a.publishedAt ?? a.discoveredAt);
    const bMs = Date.parse(b.publishedAt ?? b.discoveredAt);
    const postedDiff = bMs - aMs;
    if (postedDiff !== 0) {
      return postedDiff;
    }
    return (b.match?.score ?? 0) - (a.match?.score ?? 0);
  });
  return sorted[0];
}

function buildIosApp({ udid, metroPort, evidenceDir, currentFingerprint, needsPrebuild = false }) {
  if (!fs.existsSync(MOBILE_WORKSPACE) || needsPrebuild) {
    runChecked("pnpm", ["--filter", "@nightswatch/mobile", "run", "prebuild:ios"]);
    if (!commandExists("pod", ["--version"])) {
      throw new Error(
        "CocoaPods (`pod`) is required to install native iOS pods. Install with `brew install cocoapods`.",
      );
    }
    runChecked("pod", ["install"], { cwd: MOBILE_IOS_DIR });
  }

  const buildLogPath = path.join(evidenceDir, "xcodebuild.log");
  const buildArgs = [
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
  ];

  const logFd = fs.openSync(buildLogPath, "w");
  let result;
  try {
    result = spawnSync("xcodebuild", buildArgs, {
      cwd: MOBILE_IOS_DIR,
      env: {
        ...process.env,
        RCT_METRO_PORT: String(metroPort),
      },
      stdio: ["ignore", logFd, logFd],
    });
  } finally {
    fs.closeSync(logFd);
  }

  if (result.error || result.status !== 0) {
    const tail = fs.existsSync(buildLogPath)
      ? fs.readFileSync(buildLogPath, "utf8").split("\n").slice(-40).join("\n")
      : "";
    throw new Error(
      `xcodebuild failed (exit ${result.status ?? 1}). See ${buildLogPath}.${
        tail ? `\n${tail}` : ""
      }`,
    );
  }

  if (!fs.existsSync(APP_BUNDLE_PATH)) {
    throw new Error(`xcodebuild succeeded but ${APP_BUNDLE_PATH} was not produced.`);
  }

  fs.mkdirSync(MOBILE_BUILD_DIR, { recursive: true });
  fs.writeFileSync(FINGERPRINT_PATH, `${currentFingerprint}\n`, "utf8");
}

async function isMetroRunning(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/status`, {
      headers: { Connection: "close" },
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) {
      return false;
    }
    const body = await response.text();
    return body.includes("packager-status:running");
  } catch {
    return false;
  }
}

async function startMetro(port, logPath) {
  if (!fs.existsSync(MOBILE_FORM_DRIVER_BUNDLE)) {
    runChecked("pnpm", ["--filter", "@nightswatch/mobile", "run", "sync-driver"]);
  }
  if (await isMetroRunning(port)) {
    throw new Error(
      `A Metro packager is already running on port ${port}. Stop it or pass --port <free-port>.`,
    );
  }

  const logFd = fs.openSync(logPath, "w");
  let child;
  try {
    child = spawn(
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
        env: {
          ...process.env,
          CI: "1",
          EXPO_NO_TELEMETRY: "1",
        },
        detached: true,
        stdio: ["ignore", logFd, logFd],
      },
    );
  } finally {
    fs.closeSync(logFd);
  }

  let exitedCode = null;
  child.on("exit", (code) => {
    exitedCode = code ?? 1;
  });

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (exitedCode !== null) {
      const tail = fs.existsSync(logPath)
        ? fs.readFileSync(logPath, "utf8").split("\n").slice(-40).join("\n")
        : "";
      throw new Error(
        `Metro exited early with code ${exitedCode}. See ${logPath}.${tail ? `\n${tail}` : ""}`,
      );
    }
    if (await isMetroRunning(port)) {
      return child;
    }
    await delay(250);
  }

  await stopChildProcessGroup(child);
  const tail = fs.existsSync(logPath)
    ? fs.readFileSync(logPath, "utf8").split("\n").slice(-40).join("\n")
    : "";
  throw new Error(
    `Timed out waiting for Metro on port ${port}. See ${logPath}.${tail ? `\n${tail}` : ""}`,
  );
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && typeof error === "object" && "code" in error && error.code === "EPERM");
  }
}

async function stopChildProcessGroup(child) {
  const pid = child?.pid;
  if (typeof pid !== "number") {
    return;
  }
  const sendSignal = (signal) => {
    try {
      process.kill(-pid, signal);
    } catch {
      try {
        process.kill(pid, signal);
      } catch {}
    }
  };

  sendSignal("SIGTERM");
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) {
      return;
    }
    await delay(100);
  }
  sendSignal("SIGKILL");
}

function yamlString(value) {
  return JSON.stringify(value);
}

function buildMaestroFlow({ bundleId, baseUrl, pairingCode, targetFinding }) {
  const dismissId = `finding-dismiss-${targetFinding.postingId}`;
  const findingRowId = `finding-row-${targetFinding.postingId}`;

  return [
    `appId: ${yamlString(bundleId)}`,
    "---",
    "- clearKeychain",
    "- launchApp:",
    `    appId: ${yamlString(bundleId)}`,
    "    clearState: true",
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "pair-screen"',
    "    timeout: 45000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "01-pairing-dark"',
    "- tapOn:",
    '    id: "pair-url-input"',
    `- inputText: ${yamlString(baseUrl)}`,
    "- tapOn:",
    '    id: "pair-code-input"',
    `- inputText: ${yamlString(pairingCode)}`,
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
    '      id: "needs-input-row-app-ramp-senior-fe"',
    "    timeout: 15000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "02-discover-dark"',
    "- tapOn:",
    '    id: "discover-paste-url-button"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "paste-job-url-sheet"',
    "    timeout: 10000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "03-paste-sheet"',
    "- tapOn:",
    '    id: "sheet-close"',
    "- extendedWaitUntil:",
    "    notVisible:",
    '      id: "paste-job-url-sheet"',
    "    timeout: 10000",
    "- scrollUntilVisible:",
    "    element:",
    `      id: ${yamlString(dismissId)}`,
    "    direction: DOWN",
    "    centerElement: true",
    "    timeout: 20000",
    "- tapOn:",
    `    id: ${yamlString(dismissId)}`,
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "undo-dismiss-toast"',
    "    timeout: 6000",
    "- tapOn:",
    '    text: "Undo"',
    "- extendedWaitUntil:",
    "    visible:",
    `      id: ${yamlString(findingRowId)}`,
    "    timeout: 12000",
    "- scrollUntilVisible:",
    "    element:",
    '      id: "needs-input-row-app-ramp-senior-fe"',
    "    direction: UP",
    "    centerElement: true",
    "    timeout: 20000",
    "- tapOn:",
    '    id: "needs-input-row-app-ramp-senior-fe"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "application-detail-screen"',
    "    timeout: 15000",
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "app-section-resume"',
    "    timeout: 15000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "04-app-posting"',
    "- tapOn:",
    '    id: "app-section-resume"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "app-resume-chat-input"',
    "    timeout: 10000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "05-app-resume"',
    "- tapOn:",
    '    id: "app-section-answers"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "answer-input-ramp-senior-fe-salary"',
    "    timeout: 10000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "06-app-answers"',
    "- tapOn:",
    '    text: "Back"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "discover-screen"',
    "    timeout: 15000",
    "- scrollUntilVisible:",
    "    element:",
    '      id: "needs-input-row-app-acme-senior-swe"',
    "    direction: DOWN",
    "    centerElement: true",
    "    timeout: 15000",
    "- tapOn:",
    '    id: "needs-input-row-app-acme-senior-swe"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "application-detail-screen"',
    "    timeout: 15000",
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "app-action-open-posting"',
    "    timeout: 15000",
    '- assertVisible: "Finish on desktop"',
    "- assertVisible:",
    '    id: "app-action-open-posting"',
    "- assertNotVisible:",
    '    id: "app-action-submit"',
    "- tapOn:",
    '    text: "Back"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "discover-screen"',
    "    timeout: 15000",
    "- tapOn:",
    '    text: "Applications"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "applications-screen"',
    "    timeout: 10000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "07-applications"',
    "- tapOn:",
    '    text: "Gmail"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "gmail-screen"',
    "    timeout: 10000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "08-gmail"',
    "- tapOn:",
    '    text: "Settings"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "settings-screen"',
    "    timeout: 10000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "09-settings-dark"',
    "- scrollUntilVisible:",
    "    element:",
    '      id: "settings-appearance-light"',
    "    direction: DOWN",
    "    centerElement: true",
    "    timeout: 15000",
    "- tapOn:",
    '    id: "settings-appearance-light"',
    "- tapOn:",
    '    text: "Discover"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "discover-screen"',
    "    timeout: 10000",
    "- waitForAnimationToEnd",
    '- takeScreenshot: "10-discover-light"',
    "- tapOn:",
    '    text: "Settings"',
    "- extendedWaitUntil:",
    "    visible:",
    '      id: "settings-screen"',
    "    timeout: 10000",
    "- scrollUntilVisible:",
    "    element:",
    '      id: "settings-appearance-system"',
    "    direction: DOWN",
    "    centerElement: true",
    "    timeout: 15000",
    "- tapOn:",
    '    id: "settings-appearance-system"',
    "",
  ].join("\n");
}

function findPngFiles(rootDir) {
  const results = new Map();
  if (!fs.existsSync(rootDir)) {
    return results;
  }
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".png")) {
        results.set(entry.name, fullPath);
      }
    }
  }
  return results;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return 0;
  }

  if (process.platform !== "darwin") {
    throw new Error("ios-live.mjs requires macOS with Xcode Simulator.");
  }

  if (!commandExists("xcrun", ["simctl", "help"])) {
    throw new Error(
      "xcrun simctl is required. Install Xcode and select it with `sudo xcode-select -s /Applications/Xcode.app`.",
    );
  }
  if (!commandExists("maestro", ["--version"])) {
    throw new Error(
      "Maestro CLI (`maestro`) is required. Install with `brew install mobile-dev-inc/tap/maestro`.",
    );
  }

  const state = readServerState(options.runDir);
  const authToken = readAuthToken(options.runDir, state);
  const secrets = authToken ? [authToken] : [];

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
    throw new Error(
      `--skip-build was set, but ${APP_BUNDLE_PATH} does not exist. Rerun without --skip-build.`,
    );
  }

  const fingerprintChanged = storedFingerprint !== currentFingerprint;
  const needsBuild = !options.skipBuild && (options.rebuild || !appExists || fingerprintChanged);

  if (needsBuild && !commandExists("xcodebuild", ["-version"])) {
    throw new Error(
      "xcodebuild is required to build Nightswatch.app. Install Xcode and accept its license with `sudo xcodebuild -license accept`.",
    );
  }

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

  const pauseResponse = await apiJson(state.baseUrl, "/api/runtime", {
    method: "PATCH",
    token: authToken,
    body: { daemonState: "paused" },
  });
  assert.equal(
    pauseResponse.status,
    200,
    `Failed to pause test server daemon (HTTP ${pauseResponse.status}).`,
  );

  const settingsResponse = await apiJson(state.baseUrl, "/api/settings", {
    method: "PATCH",
    token: authToken,
    body: { autoPrepare: false, autoSubmit: false },
  });
  assert.equal(
    settingsResponse.status,
    200,
    `Failed to disable Auto Prepare and Auto Submit (HTTP ${settingsResponse.status}).`,
  );

  const initialMission = await apiJson(state.baseUrl, "/api/mission-control", {
    token: authToken,
  });
  assert.equal(
    initialMission.status,
    200,
    `Failed to read /api/mission-control (HTTP ${initialMission.status}).`,
  );

  const needsInputIds = new Set(
    (initialMission.json?.needsInput ?? []).map((application) => application.id),
  );
  assert.ok(
    needsInputIds.has("app-ramp-senior-fe"),
    "Seed manual-review is missing app-ramp-senior-fe in needsInput.",
  );
  assert.ok(
    needsInputIds.has("app-acme-senior-swe"),
    "Seed manual-review is missing app-acme-senior-swe in needsInput.",
  );

  const targetFinding = pickFirstDismissibleFinding(initialMission.json?.findings ?? []);
  assert.ok(targetFinding, "Seed manual-review has no dismissible finding in Recent Findings.");

  const metroLogPath = path.join(options.evidenceDir, "metro.log");
  let metroChild = null;
  let maestroTmpDir = null;
  let statusBarOverridden = false;

  try {
    metroChild = await startMetro(options.port, metroLogPath);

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

    const pairingResponse = await apiJson(state.baseUrl, "/api/connections/mobile/pairing-code", {
      method: "POST",
      token: authToken,
    });
    assert.equal(
      pairingResponse.status,
      201,
      `Failed to issue mobile pairing code (HTTP ${pairingResponse.status}).`,
    );
    const pairingCode = pairingResponse.json?.code;
    assert.ok(
      typeof pairingCode === "string" && pairingCode.length > 0,
      "Pairing code response did not include a code.",
    );
    secrets.push(pairingCode);

    maestroTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nw-ios-maestro-"));
    const maestroOutputDir = path.join(maestroTmpDir, "output");
    fs.mkdirSync(maestroOutputDir, { recursive: true });
    const flowPath = path.join(maestroTmpDir, "flow.yaml");
    fs.writeFileSync(
      flowPath,
      buildMaestroFlow({
        bundleId,
        baseUrl: state.baseUrl,
        pairingCode,
        targetFinding,
      }),
      { encoding: "utf8", mode: 0o600 },
    );

    runChecked(
      "maestro",
      [
        "test",
        "--no-ansi",
        "--udid",
        simulator.udid,
        "--test-output-dir",
        maestroOutputDir,
        flowPath,
      ],
      {
        cwd: maestroTmpDir,
        env: {
          ...process.env,
          MAESTRO_CLI_NO_ANALYTICS: "1",
          MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: "true",
        },
        secrets,
      },
    );

    const pairedListResponse = await apiJson(state.baseUrl, "/api/connections/mobile", {
      token: authToken,
    });
    assert.equal(pairedListResponse.status, 200);
    const pairedDevices = pairedListResponse.json?.devices ?? [];
    assert.equal(
      pairedDevices.length,
      1,
      `Expected 1 paired mobile device after pairing, found ${pairedDevices.length}.`,
    );
    const pairedDevice = pairedDevices[0];
    assert.equal(pairedDevice.platform, "ios");
    assert.ok(
      typeof pairedDevice.lastUsedAt === "string" && pairedDevice.lastUsedAt.length > 0,
      "Expected paired mobile device to have lastUsedAt stamped.",
    );

    const afterMission = await apiJson(state.baseUrl, "/api/mission-control", {
      token: authToken,
    });
    assert.equal(afterMission.status, 200);
    const restoredPresent = (afterMission.json?.findings ?? []).some(
      (finding) => finding.postingId === targetFinding.postingId,
    );
    assert.ok(
      restoredPresent,
      `Expected Undo-restored finding "${targetFinding.postingId}" to persist in /api/mission-control.`,
    );

    const revokeResponse = await apiJson(
      state.baseUrl,
      `/api/connections/mobile/${encodeURIComponent(pairedDevice.id)}`,
      {
        method: "DELETE",
        token: authToken,
      },
    );
    assert.equal(revokeResponse.status, 200);
    assert.deepEqual(revokeResponse.json?.devices ?? null, []);

    const verifyEmptyResponse = await apiJson(state.baseUrl, "/api/connections/mobile", {
      token: authToken,
    });
    assert.equal(verifyEmptyResponse.status, 200);
    assert.deepEqual(verifyEmptyResponse.json?.devices ?? null, []);

    const foundPngs = findPngFiles(maestroTmpDir);
    for (const filename of EXPECTED_SCREENSHOTS) {
      const sourcePath = foundPngs.get(filename);
      assert.ok(sourcePath, `Expected Maestro screenshot "${filename}" was not captured.`);
      fs.copyFileSync(sourcePath, path.join(options.evidenceDir, filename));
    }

    const summary = {
      ok: true,
      scenario: state.scenario,
      authMode: state.authMode,
      baseUrl: state.baseUrl,
      simulator: {
        name: simulator.name,
        udid: simulator.udid,
        runtime: simulator.runtime,
        runtimeVersion: simulator.runtimeVersion,
      },
      build: {
        skipped: options.skipBuild,
        rebuilt: needsBuild,
        nativeFingerprint: currentFingerprint,
      },
      pairedDevice: {
        id: pairedDevice.id,
        deviceName: pairedDevice.deviceName,
        platform: pairedDevice.platform,
        pairedAt: pairedDevice.pairedAt,
        lastUsedAt: pairedDevice.lastUsedAt,
      },
      dismissAndUndo: {
        postingId: targetFinding.postingId,
        title: targetFinding.title,
        restoredInSqlite: restoredPresent,
      },
      assistedBoardGuard: {
        applicationId: "app-acme-senior-swe",
        finishOnDesktopVisible: true,
        openPostingVisible: true,
        mobileSubmitHidden: true,
      },
      revocation: {
        revokedDeviceId: pairedDevice.id,
        devicesAfterDelete: 0,
        devicesAfterVerifyRead: 0,
      },
      screenshots: EXPECTED_SCREENSHOTS,
      completedAt: new Date().toISOString(),
    };

    const summaryPath = path.join(options.evidenceDir, "summary.json");
    fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return 0;
  } finally {
    if (maestroTmpDir) {
      fs.rmSync(maestroTmpDir, { recursive: true, force: true });
    }
    if (statusBarOverridden) {
      spawnSync("xcrun", ["simctl", "status_bar", simulator.udid, "clear"], { stdio: "ignore" });
    }
    if (metroChild) {
      await stopChildProcessGroup(metroChild);
    }
  }
}

const isDirectRun =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main()
    .then((code) => {
      process.exit(code);
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`${message}\n`);
      process.exit(1);
    });
}
