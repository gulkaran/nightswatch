import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { shellPath } from "./shell-path";

export type RunningServer = { origin: string; stop(): Promise<void> };
let loginPath: ReturnType<typeof shellPath> | undefined;

type LaunchOptions = {
  runtime: string;
  node: string;
  userData: string;
  onExit: () => void;
  signal?: AbortSignal;
  timeout?: number;
};

export async function startLocalServer({
  runtime,
  node,
  userData,
  onExit,
  signal,
  timeout = 30000,
}: LaunchOptions): Promise<RunningServer> {
  const portFile = join(userData, "server-port");
  let port = 0;
  try {
    const saved = Number(readFileSync(portFile, "utf8"));
    if (Number.isInteger(saved) && saved > 0 && saved <= 65535) port = saved;
  } catch {
    // First launch.
  }
  loginPath ??= shellPath();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: await loginPath,
    NIGHTSWATCH_HOST: "127.0.0.1",
    NIGHTSWATCH_AUTH_MODE: "local",
    NIGHTSWATCH_DATA_DIR: join(userData, "data"),
    NIGHTSWATCH_WEB_DIST: join(runtime, "../web/dist"),
  };
  for (const key of [
    "NIGHTSWATCH_DB_PATH",
    "NIGHTSWATCH_SUBMIT_URL_MAP",
    "NIGHTSWATCH_RUN_DIR",
    "NODE_OPTIONS",
    "NODE_PATH",
    "ELECTRON_RUN_AS_NODE",
  ])
    delete env[key];
  const launch = (port: number) => {
    signal?.throwIfAborted();
    return run(
      node,
      join(runtime, "server"),
      { ...env, NIGHTSWATCH_PORT: String(port) },
      onExit,
      timeout,
      signal,
    );
  };
  const server = await launch(port).catch((error) => {
    if (port && error.message === "EADDRINUSE") return launch(0);
    throw error;
  });
  try {
    writeFileSync(portFile, new URL(server.origin).port);
    return server;
  } catch (error) {
    await server.stop();
    throw error;
  }
}

async function run(
  node: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  onExit: () => void,
  timeout: number,
  signal?: AbortSignal,
): Promise<RunningServer> {
  const child = spawn(node, ["dist/index.js"], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  const lines = createInterface({ input: child.stdout });
  let occupied = false;
  child.stderr.on("data", (chunk) => {
    if (chunk.toString().includes("EADDRINUSE")) occupied = true;
  });
  let ready = false;
  let stopping: Promise<void> | undefined;
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => {
      resolve();
      if (ready && !stopping) onExit();
    });
  });
  function stop() {
    if (!stopping) {
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
      stopping = closed.finally(() => clearTimeout(timer));
    }
    return stopping;
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort);
  const timer = setTimeout(abort, timeout);
  try {
    const origin = await new Promise<string>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", () => reject(new Error(occupied ? "EADDRINUSE" : "Server exited")));
      controller.signal.addEventListener("abort", () =>
        reject(new Error("Server startup timed out")),
      );
      lines.on("line", (line) => {
        let record: { event?: string; url?: string; authMode?: string } | null;
        try {
          record = JSON.parse(line);
        } catch {
          return;
        }
        if (record?.event !== "server.started") return;
        lines.removeAllListeners("line");
        const url = URL.parse(record.url ?? "");
        if (
          !url ||
          url.hostname !== "127.0.0.1" ||
          !url.port ||
          url.origin !== record.url ||
          url.protocol !== "http:" ||
          record.authMode !== "local"
        ) {
          reject(new Error("Invalid server address"));
          return;
        }
        fetch(`${url.origin}/api/health`, { signal: controller.signal, redirect: "error" })
          .then(async (response) => {
            if (!response.ok || (await response.json()).status !== "ok")
              throw new Error("Server unhealthy");
            resolve(url.origin);
          })
          .catch(reject);
      });
    });
    ready = true;
    return { origin, stop };
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    controller.abort();
  }
}
