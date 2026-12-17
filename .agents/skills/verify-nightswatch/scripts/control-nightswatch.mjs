#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VALID_SCENARIOS = new Set([
  "fresh",
  "onboarded",
  "active-autopilot",
  "manual-review",
  "ready-to-submit",
  "generic-apply",
]);
const VALID_AUTH_MODES = new Set(["local", "token"]);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../../../..");
const SERVER_ENTRY = path.join(REPO_ROOT, "apps/server/dist/index.js");
const WEB_DIST_DIR = path.join(REPO_ROOT, "apps/web/dist");
const WEB_INDEX_HTML = path.join(WEB_DIST_DIR, "index.html");

function printUsage() {
  const lines = [
    "Usage:",
    "  control-nightswatch.mjs launch (--scenario <fresh|onboarded|active-autopilot|manual-review|ready-to-submit|generic-apply> | --from-db <path>) [--port <port>] [--run-dir <dir>] [--evidence-dir <dir>] [--auth-mode <local|token>] [--token <token>] [--submit-url-map <json>]",
    "  control-nightswatch.mjs doctor --run-dir <dir>",
    "  control-nightswatch.mjs sse-probe --run-dir <dir> [--timeout-ms <ms>] [--trigger-cmd <cmd>] [--max-events <n>]",
    "  control-nightswatch.mjs stop --run-dir <dir>",
  ];
  process.stderr.write(`${lines.join("\n")}\n`);
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`Missing value for flag --${key}`);
    }
    flags[key] = next;
    i += 1;
  }
  return flags;
}

function parsePositiveInt(raw, label) {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed <= 0 || String(parsed) !== raw.trim()) {
    throw new Error(`Invalid ${label}: ${raw}`);
  }
  return parsed;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Could not resolve ephemeral TCP port.")));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(port);
      });
    });
  });
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "EPERM") {
      return true;
    }
    return false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function terminatePid(pid, timeoutMs = 3000) {
  if (!isPidAlive(pid)) {
    return { alreadyStopped: true, signal: null };
  }

  try {
    process.kill(pid, "SIGTERM");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") {
      return { alreadyStopped: true, signal: null };
    }
    throw error;
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) {
      return { alreadyStopped: false, signal: "SIGTERM" };
    }
    await sleep(50);
  }

  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ESRCH") {
      return { alreadyStopped: false, signal: "SIGTERM" };
    }
    throw error;
  }

  const killDeadline = Date.now() + 2000;
  while (Date.now() < killDeadline) {
    if (!isPidAlive(pid)) {
      return { alreadyStopped: false, signal: "SIGKILL" };
    }
    await sleep(50);
  }

  throw new Error(`Process ${pid} remained alive after SIGKILL.`);
}

function isPathInside(childPath, parentPath) {
  const relative = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function readState(runDir) {
  const resolvedRunDir = path.resolve(runDir);
  const statePath = path.join(resolvedRunDir, "state.json");
  if (!fs.existsSync(statePath)) {
    throw new Error(`State file not found at ${statePath}`);
  }
  const raw = fs.readFileSync(statePath, "utf8");
  const state = JSON.parse(raw);
  if (typeof state.pid !== "number" || typeof state.baseUrl !== "string") {
    throw new Error(`State file at ${statePath} is missing required fields.`);
  }
  return { resolvedRunDir, statePath, state };
}

function loadAuthHeaders(resolvedRunDir, state) {
  if (state.authMode !== "token") {
    return {};
  }

  const explicitTokenFile = path.join(resolvedRunDir, "auth.token");
  if (fs.existsSync(explicitTokenFile)) {
    const token = fs.readFileSync(explicitTokenFile, "utf8").trim();
    if (token.length > 0) {
      return { Authorization: `Bearer ${token}` };
    }
  }

  const instanceTokenFile = path.join(state.dataDir, "instance.token");
  if (fs.existsSync(instanceTokenFile)) {
    const token = fs.readFileSync(instanceTokenFile, "utf8").trim();
    if (token.length > 0) {
      return { Authorization: `Bearer ${token}` };
    }
  }

  return {};
}

async function checkHealth(baseUrl) {
  const response = await fetch(`${baseUrl}/api/health`, {
    signal: AbortSignal.timeout(2000),
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }

  const ok =
    response.status === 200 &&
    body !== null &&
    body.status === "ok" &&
    typeof body.schemaVersion === "number" &&
    body.schemaVersion >= 2;

  return {
    ok,
    status: response.status,
    body,
  };
}

async function checkWebRoot(baseUrl) {
  const response = await fetch(`${baseUrl}/`, {
    signal: AbortSignal.timeout(2000),
  });
  const contentType = response.headers.get("content-type") ?? "";
  const html = await response.text();
  const hasRootMount = html.includes('<div id="root">');
  const isHtml = contentType.toLowerCase().includes("text/html");

  return {
    ok: response.status === 200 && isHtml && hasRootMount,
    status: response.status,
    contentType,
    hasRootMount,
  };
}

function parseSseBlock(rawBlock) {
  const lines = rawBlock.split(/\r?\n/);
  let eventName = "message";
  const dataLines = [];

  for (const line of lines) {
    if (line.length === 0 || line.startsWith(":")) {
      continue;
    }
    if (line.startsWith("event:")) {
      eventName = line.slice("event:".length).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trimStart());
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  const rawData = dataLines.join("\n");
  let parsedData = rawData;
  try {
    parsedData = JSON.parse(rawData);
  } catch {}

  return {
    event: eventName,
    data: parsedData,
    receivedAt: new Date().toISOString(),
  };
}

function runShellCommandAsync(command, env) {
  return new Promise((resolve) => {
    const child = spawn("/bin/sh", ["-c", command], {
      cwd: REPO_ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (code) => {
      resolve({
        command,
        exitCode: code ?? 1,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
      });
    });
    child.on("error", (error) => {
      resolve({
        command,
        exitCode: 1,
        stdout: stdout.trim(),
        stderr: String(error),
      });
    });
  });
}

async function probeSse({
  baseUrl,
  headers,
  timeoutMs,
  triggerCmd = null,
  triggerEnv = process.env,
  maxEvents = null,
  stopOnConnected = false,
}) {
  const controller = new AbortController();
  const timeoutTimer = setTimeout(() => controller.abort(), timeoutMs);
  const events = [];
  let connected = false;
  let triggerPromise = null;
  let triggerResult = null;
  let postTriggerTimer = null;

  const schedulePostTriggerStop = () => {
    if (postTriggerTimer !== null) {
      return;
    }
    postTriggerTimer = setTimeout(() => controller.abort(), 500);
  };

  try {
    const response = await fetch(`${baseUrl}/api/events`, {
      headers: {
        Accept: "text/event-stream",
        ...headers,
      },
      signal: controller.signal,
    });

    if (response.status !== 200 || !response.body) {
      return {
        ok: false,
        status: response.status,
        connected: false,
        events,
        trigger: triggerResult,
      };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      let readResult;
      try {
        readResult = await reader.read();
      } catch (error) {
        if (controller.signal.aborted) {
          break;
        }
        throw error;
      }

      if (readResult.done) {
        break;
      }

      buffer += decoder.decode(readResult.value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";

      for (const block of blocks) {
        const parsed = parseSseBlock(block);
        if (!parsed) {
          continue;
        }
        events.push(parsed);

        if (parsed.event === "connected" && !connected) {
          connected = true;
          if (stopOnConnected) {
            controller.abort();
            break;
          }
          if (triggerCmd !== null && triggerPromise === null) {
            triggerPromise = runShellCommandAsync(triggerCmd, triggerEnv).then((result) => {
              triggerResult = result;
              if (events.some((item) => item.event !== "connected" && item.event !== "heartbeat")) {
                controller.abort();
              } else {
                schedulePostTriggerStop();
              }
              return result;
            });
          }
        } else if (
          triggerResult !== null &&
          parsed.event !== "connected" &&
          parsed.event !== "heartbeat"
        ) {
          controller.abort();
          break;
        }

        if (maxEvents !== null && events.length >= maxEvents) {
          controller.abort();
          break;
        }
      }

      if (controller.signal.aborted) {
        break;
      }
    }

    if (triggerPromise !== null && triggerResult === null) {
      triggerResult = await triggerPromise;
    }

    return {
      ok: connected && (triggerResult === null || triggerResult.exitCode === 0),
      status: response.status,
      connected,
      events,
      trigger: triggerResult,
    };
  } catch (error) {
    if (controller.signal.aborted) {
      if (triggerPromise !== null && triggerResult === null) {
        triggerResult = await triggerPromise;
      }
      return {
        ok: connected && (triggerResult === null || triggerResult.exitCode === 0),
        status: connected ? 200 : null,
        connected,
        events,
        trigger: triggerResult,
      };
    }
    return {
      ok: false,
      status: null,
      connected,
      events,
      trigger: triggerResult,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timeoutTimer);
    if (postTriggerTimer !== null) {
      clearTimeout(postTriggerTimer);
    }
  }
}

function printServerLogToStderr(logPath) {
  if (!fs.existsSync(logPath)) {
    process.stderr.write(`No server log found at ${logPath}\n`);
    return;
  }
  const content = fs.readFileSync(logPath, "utf8");
  process.stderr.write(`--- server.log (${logPath}) ---\n${content}\n--- end server.log ---\n`);
}

async function handleLaunch(flags) {
  const fromDb = flags["from-db"] ? path.resolve(flags["from-db"]) : null;
  const scenario = flags.scenario ?? null;
  if ((fromDb === null) === (scenario === null)) {
    throw new Error("Pass exactly one of --scenario or --from-db.");
  }
  if (scenario !== null && !VALID_SCENARIOS.has(scenario)) {
    throw new Error(
      `Invalid --scenario. Expected one of: ${Array.from(VALID_SCENARIOS).join(", ")}`,
    );
  }
  if (fromDb !== null && !fs.existsSync(fromDb)) {
    throw new Error(`--from-db file not found at ${fromDb}.`);
  }

  const authMode = flags["auth-mode"] ?? "local";
  if (!VALID_AUTH_MODES.has(authMode)) {
    throw new Error(`Invalid --auth-mode "${authMode}". Expected "local" or "token".`);
  }

  const token = flags.token ?? null;
  if (token !== null && authMode !== "token") {
    throw new Error("--token requires --auth-mode token.");
  }

  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error(`Built server entry not found at ${SERVER_ENTRY}. Run "pnpm run build" first.`);
  }
  if (!fs.existsSync(WEB_INDEX_HTML)) {
    throw new Error(`Built web bundle not found at ${WEB_INDEX_HTML}. Run "pnpm run build" first.`);
  }

  const stamp = `${Date.now()}-${process.pid}`;
  const runDir = path.resolve(flags["run-dir"] ?? path.join("/tmp", `nightswatch-verify-${stamp}`));
  const evidenceDir = path.resolve(
    flags["evidence-dir"] ?? path.join(REPO_ROOT, "artifacts", `verify-${Date.now()}`),
  );

  if (isPathInside(evidenceDir, runDir)) {
    throw new Error(
      `--evidence-dir (${evidenceDir}) must not be inside --run-dir (${runDir}) because stop removes --run-dir.`,
    );
  }

  const port = flags.port ? parsePositiveInt(flags.port, "--port") : await findFreePort();
  if (port > 65535) {
    throw new Error(`--port must be between 1 and 65535 (got ${port}).`);
  }

  const dataDir = path.join(runDir, "data");
  const logPath = path.join(runDir, "server.log");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(evidenceDir, { recursive: true });

  const omitEnvKeys = (baseEnv, excludedKeys) =>
    Object.fromEntries(Object.entries(baseEnv).filter(([key]) => !excludedKeys.has(key)));

  if (fromDb !== null) {
    // An online backup copies a consistent snapshot even while another server holds the file
    // open in WAL mode. The source is opened read-only and never written. The server applies
    // pending migrations to the copy when it starts.
    const { DatabaseSync, backup } = await import("node:sqlite");
    const source = new DatabaseSync(fromDb, { readOnly: true });
    try {
      await backup(source, path.join(dataDir, "nightswatch.sqlite"));
    } finally {
      source.close();
    }
  } else {
    const seedEnv = {
      ...omitEnvKeys(process.env, new Set(["NIGHTSWATCH_DB_PATH"])),
      NIGHTSWATCH_DATA_DIR: dataDir,
    };

    const seedResult = spawnSync("pnpm", ["run", "db:seed", "--", scenario], {
      cwd: REPO_ROOT,
      env: seedEnv,
      encoding: "utf8",
    });

    if (seedResult.status !== 0) {
      process.stderr.write(seedResult.stdout ?? "");
      process.stderr.write(seedResult.stderr ?? "");
      throw new Error(`db:seed failed with exit code ${seedResult.status ?? 1}.`);
    }
  }

  const serverEnv = {
    ...omitEnvKeys(
      process.env,
      new Set(["NIGHTSWATCH_DB_PATH", "NIGHTSWATCH_TOKEN", "NIGHTSWATCH_SUBMIT_URL_MAP"]),
    ),
    NIGHTSWATCH_HOST: "127.0.0.1",
    NIGHTSWATCH_PORT: String(port),
    NIGHTSWATCH_DATA_DIR: dataDir,
    NIGHTSWATCH_AUTH_MODE: authMode,
    NIGHTSWATCH_WEB_DIST: WEB_DIST_DIR,
  };

  // Test only: the Submit Runner opens these local pages instead of the boards' own, as the ATS
  // fixture server prints them.
  if (flags["submit-url-map"]) {
    JSON.parse(flags["submit-url-map"]);
    serverEnv.NIGHTSWATCH_SUBMIT_URL_MAP = flags["submit-url-map"];
  }

  if (authMode === "token" && token !== null) {
    serverEnv.NIGHTSWATCH_TOKEN = token;
    fs.writeFileSync(path.join(runDir, "auth.token"), `${token}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
  }

  const logFd = fs.openSync(logPath, "a");
  let child;
  try {
    child = spawn(process.execPath, [SERVER_ENTRY], {
      cwd: REPO_ROOT,
      env: serverEnv,
      detached: true,
      stdio: ["ignore", logFd, logFd],
    });
    child.unref();
  } finally {
    fs.closeSync(logFd);
  }

  const pid = child.pid;
  if (typeof pid !== "number") {
    throw new Error("Failed to spawn Nightswatch server process.");
  }

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  let lastError = "Timed out waiting for /api/health and /.";

  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) {
      lastError = `Server process ${pid} exited before becoming ready.`;
      break;
    }

    try {
      const [health, web] = await Promise.all([checkHealth(baseUrl), checkWebRoot(baseUrl)]);
      if (health.ok && web.ok) {
        const state = {
          pid,
          port,
          baseUrl,
          dataDir,
          logPath,
          scenario,
          fromDb,
          submitUrlMap: JSON.parse(flags["submit-url-map"] ?? "null"),
          authMode,
          evidenceDir,
          startedAt: new Date().toISOString(),
        };
        fs.writeFileSync(path.join(runDir, "state.json"), `${JSON.stringify(state, null, 2)}\n`);
        process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
        return 0;
      }
      lastError = `Not ready yet (health=${health.status}, web=${web.status}).`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }

    await sleep(150);
  }

  await terminatePid(pid).catch(() => {});
  process.stderr.write(`Nightswatch failed to start on ${baseUrl}: ${lastError}\n`);
  printServerLogToStderr(logPath);
  return 1;
}

async function handleDoctor(flags) {
  if (!flags["run-dir"]) {
    throw new Error("Missing required flag --run-dir.");
  }
  const { resolvedRunDir, state } = readState(flags["run-dir"]);
  const authHeaders = loadAuthHeaders(resolvedRunDir, state);

  const processAlive = isPidAlive(state.pid);
  let health = { ok: false, status: null, body: null };
  let webBundle = { ok: false, status: null, contentType: null, hasRootMount: false };
  let sse = { ok: false, status: null, connected: false, events: [] };

  if (processAlive) {
    try {
      health = await checkHealth(state.baseUrl);
    } catch (error) {
      health = { ok: false, status: null, body: null, error: String(error) };
    }

    try {
      webBundle = await checkWebRoot(state.baseUrl);
    } catch (error) {
      webBundle = {
        ok: false,
        status: null,
        contentType: null,
        hasRootMount: false,
        error: String(error),
      };
    }

    sse = await probeSse({
      baseUrl: state.baseUrl,
      headers: authHeaders,
      timeoutMs: 3000,
      stopOnConnected: true,
    });
  }

  const ok = processAlive && health.ok && webBundle.ok && sse.ok;
  const report = {
    ok,
    runDir: resolvedRunDir,
    state,
    checks: {
      processAlive,
      health,
      webBundle,
      sse: {
        ok: sse.ok,
        status: sse.status,
        connected: sse.connected,
        firstEvent: sse.events[0] ?? null,
      },
    },
    checkedAt: new Date().toISOString(),
  };

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return ok ? 0 : 1;
}

async function handleSseProbe(flags) {
  if (!flags["run-dir"]) {
    throw new Error("Missing required flag --run-dir.");
  }
  const { resolvedRunDir, state } = readState(flags["run-dir"]);
  const authHeaders = loadAuthHeaders(resolvedRunDir, state);
  const timeoutMs = flags["timeout-ms"]
    ? parsePositiveInt(flags["timeout-ms"], "--timeout-ms")
    : 4000;
  const maxEvents = flags["max-events"]
    ? parsePositiveInt(flags["max-events"], "--max-events")
    : null;
  const triggerCmd = flags["trigger-cmd"] ?? null;

  const triggerEnv = {
    ...process.env,
    NIGHTSWATCH_BASE_URL: state.baseUrl,
    NIGHTSWATCH_RUN_DIR: resolvedRunDir,
  };

  const result = await probeSse({
    baseUrl: state.baseUrl,
    headers: authHeaders,
    timeoutMs,
    triggerCmd,
    triggerEnv,
    maxEvents,
  });

  const payload = {
    ok: result.ok,
    runDir: resolvedRunDir,
    baseUrl: state.baseUrl,
    connected: result.connected,
    events: result.events,
    trigger: result.trigger,
  };

  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  return result.ok ? 0 : 1;
}

async function handleStop(flags) {
  if (!flags["run-dir"]) {
    throw new Error("Missing required flag --run-dir.");
  }
  const { resolvedRunDir, state } = readState(flags["run-dir"]);
  const termination = await terminatePid(state.pid, 3000);

  if (typeof state.evidenceDir === "string" && isPathInside(state.evidenceDir, resolvedRunDir)) {
    throw new Error(
      `Refusing to remove ${resolvedRunDir} because evidenceDir (${state.evidenceDir}) is inside it.`,
    );
  }

  fs.rmSync(resolvedRunDir, { recursive: true, force: true });

  const confirmation = {
    ok: true,
    pid: state.pid,
    signal: termination.signal,
    alreadyStopped: termination.alreadyStopped,
    removedRunDir: resolvedRunDir,
    preservedEvidenceDir: state.evidenceDir ?? null,
    evidenceDirExists:
      typeof state.evidenceDir === "string" ? fs.existsSync(state.evidenceDir) : false,
  };

  process.stdout.write(`${JSON.stringify(confirmation, null, 2)}\n`);
  return 0;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "--help" || command === "-h") {
    printUsage();
    process.exit(command ? 0 : 1);
  }

  try {
    const flags = parseFlags(rest);
    let exitCode = 1;
    switch (command) {
      case "launch":
        exitCode = await handleLaunch(flags);
        break;
      case "doctor":
        exitCode = await handleDoctor(flags);
        break;
      case "sse-probe":
        exitCode = await handleSseProbe(flags);
        break;
      case "stop":
        exitCode = await handleStop(flags);
        break;
      default:
        printUsage();
        throw new Error(`Unknown command: ${command}`);
    }
    process.exit(exitCode);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  }
}

await main();
