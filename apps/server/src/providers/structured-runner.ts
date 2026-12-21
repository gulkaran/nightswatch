import type { UsageEvent } from "../usage/record.js";
import { parseAgenticStreamOutput } from "./agentic-runner.js";
import { extractAndParseJson } from "./json-extract.js";
import { getProviderEntry } from "./registry.js";
import { isErrnoException, spawnCliExecutor } from "./runner.js";
import {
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

export interface CliProviderRunnerOptions {
  executor?: CliExecutor;
  onUsage?: (event: UsageEvent) => void;
  defaultTimeoutMs?: number;
  defaultMaxRetries?: number;
  cwd?: string;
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
        ...(request.thinkingLevel ? { thinkingLevel: request.thinkingLevel } : {}),
        systemPrompt: request.systemPrompt,
        userPrompt: request.userPrompt,
        ...(request.webSearch ? { webSearch: true } : {}),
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

        const { finalText, usage } = parseAgenticStreamOutput(entry.provider, execResult.stdout);
        options.onUsage?.({ ...usage, model: usage.model ?? model });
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
          const data = extractAndParseJson(finalText, request.schema);
          return {
            data,
            provider: entry.provider,
            model,
            durationMs: totalDurationMs,
            retries: attempt,
            rawOutput: finalText,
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
