import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";
import { extractAndParseJson } from "./json-extract.js";
import { getProviderEntry } from "./registry.js";
import {
  type CliCommandSpec,
  type CliExecOptions,
  type CliExecResult,
  type CliExecutor,
  ProviderExecutionError,
  ProviderNotInstalledError,
  ProviderOutputParseError,
  type ProviderRunRequest,
  type ProviderRunResult,
  ProviderTimeoutError,
  type StructuredProviderRunner,
} from "./types.js";

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_RETRIES = 1;
const DEFAULT_KILL_GRACE_MS = 5_000;

export interface CliProviderRunnerOptions {
  executor?: CliExecutor;
  defaultTimeoutMs?: number;
  defaultMaxRetries?: number;
  cwd?: string;
}

function isErrnoException(error: unknown, code: string): boolean {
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

export function createCliProviderRunner(
  options: CliProviderRunnerOptions = {},
): StructuredProviderRunner {
  const executor = options.executor ?? spawnCliExecutor;
  const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  const defaultMaxRetries = options.defaultMaxRetries ?? DEFAULT_MAX_RETRIES;
  const cwd = options.cwd;

  return {
    async runStructured<T>(request: ProviderRunRequest<T>): Promise<ProviderRunResult<T>> {
      const entry = getProviderEntry(request.provider);
      const model =
        request.model !== undefined && request.model.trim().length > 0
          ? request.model.trim()
          : null;
      const timeoutMs = request.timeoutMs ?? defaultTimeoutMs;
      const maxRetries = Math.max(0, request.maxRetries ?? defaultMaxRetries);

      const commandSpec = entry.buildCommand({
        ...(model ? { model } : {}),
        systemPrompt: request.systemPrompt,
        userPrompt: request.userPrompt,
      });

      let totalDurationMs = 0;
      let lastError: unknown;

      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        let execResult: CliExecResult;
        try {
          execResult = await executor(commandSpec, { timeoutMs, cwd });
        } catch (error) {
          if (error instanceof ProviderNotInstalledError) {
            throw error;
          }
          if (isErrnoException(error, "ENOENT")) {
            throw new ProviderNotInstalledError(entry.provider, entry.binary, entry.loginCommand);
          }

          lastError = new ProviderExecutionError(
            `Provider "${entry.provider}" failed to execute binary "${entry.binary}": ${
              error instanceof Error ? error.message : String(error)
            }`,
            {
              provider: entry.provider,
              model,
              exitCode: null,
              stdout: "",
              stderr: "",
              cause: error,
            },
          );
          continue;
        }

        totalDurationMs += Math.max(0, execResult.durationMs);

        if (execResult.timedOut) {
          lastError = new ProviderTimeoutError({
            provider: entry.provider,
            model,
            timeoutMs,
            durationMs: totalDurationMs,
          });
          continue;
        }

        if (execResult.exitCode !== 0) {
          const stderrSnippet = execResult.stderr.trim();
          const detail = stderrSnippet.length > 0 ? `: ${stderrSnippet}` : "";
          lastError = new ProviderExecutionError(
            `Provider "${entry.provider}" exited with code ${execResult.exitCode}${detail}`,
            {
              provider: entry.provider,
              model,
              exitCode: execResult.exitCode,
              stdout: execResult.stdout,
              stderr: execResult.stderr,
            },
          );
          continue;
        }

        try {
          const data = extractAndParseJson(execResult.stdout, request.schema);
          return {
            data,
            provider: entry.provider,
            model,
            durationMs: totalDurationMs,
            retries: attempt,
            rawOutput: execResult.stdout,
          };
        } catch (error) {
          if (error instanceof ProviderOutputParseError) {
            lastError = new ProviderOutputParseError(error.message, {
              rawOutput: error.rawOutput,
              provider: entry.provider,
              model,
              cause: error.cause,
            });
            continue;
          }
          throw error;
        }
      }

      throw lastError;
    },
  };
}
