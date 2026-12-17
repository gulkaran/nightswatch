import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import type { CliCommandSpec, CliExecOptions, CliExecResult } from "./types.js";

const DEFAULT_KILL_GRACE_MS = 5_000;

export function isErrnoException(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

export async function spawnCliExecutor(
  spec: CliCommandSpec,
  options: CliExecOptions,
): Promise<CliExecResult> {
  const startTime = performance.now();
  const killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;

  return new Promise<CliExecResult>((resolve, reject) => {
    const child = spawn(spec.command, spec.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    let stdoutLineBuffer = "";
    let timedOut = false;
    let settled = false;
    let forceKillTimer: NodeJS.Timeout | undefined;

    const clearTimers = (): void => {
      clearTimeout(timeoutTimer);
      if (forceKillTimer !== undefined) {
        clearTimeout(forceKillTimer);
        forceKillTimer = undefined;
      }
    };

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");

      forceKillTimer = setTimeout(() => {
        if (!settled) {
          child.kill("SIGKILL");
        }
      }, killGraceMs);
      forceKillTimer.unref();
    }, options.timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdoutChunks.push(chunk);
      if (options.onStdoutLine) {
        stdoutLineBuffer += chunk;
        let newlineIdx = stdoutLineBuffer.indexOf("\n");
        while (newlineIdx !== -1) {
          const line = stdoutLineBuffer.slice(0, newlineIdx);
          stdoutLineBuffer = stdoutLineBuffer.slice(newlineIdx + 1);
          options.onStdoutLine(line);
          newlineIdx = stdoutLineBuffer.indexOf("\n");
        }
      }
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderrChunks.push(chunk);
    });

    child.stdin.on("error", () => {
      // Ignore EPIPE when child exits before consuming all stdin.
    });

    if (spec.stdin !== undefined) {
      child.stdin.write(spec.stdin);
    }
    child.stdin.end();

    child.on("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimers();
      reject(error);
    });

    child.on("close", (exitCode) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimers();

      if (options.onStdoutLine && stdoutLineBuffer.length > 0) {
        options.onStdoutLine(stdoutLineBuffer);
        stdoutLineBuffer = "";
      }

      resolve({
        exitCode,
        stdout: stdoutChunks.join(""),
        stderr: stderrChunks.join(""),
        timedOut,
        durationMs: Math.max(0, Math.round(performance.now() - startTime)),
      });
    });
  });
}
