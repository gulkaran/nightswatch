import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  type CliProvider,
  type TailorToolTraceEvent,
  TailorToolTraceEventSchema,
} from "@nightswatch/shared";
import { getProviderEntry } from "./registry.js";
import { spawnCliExecutor } from "./runner.js";
import {
  type CliCommandSpec,
  type CliExecutor,
  ProviderExecutionError,
  ProviderNotInstalledError,
  ProviderTimeoutError,
} from "./types.js";

export const DEFAULT_AGENTIC_TIMEOUT_MS = 600_000;

export interface AgenticMcpServerConfig {
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export interface AgenticRunRequest {
  provider: CliProvider;
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  runDir: string;
  knowledgeDir: string;
  mcpServer: AgenticMcpServerConfig;
  timeoutMs?: number;
}

export interface AgenticRunResult {
  provider: CliProvider;
  model: string;
  finalText: string;
  toolTrace: TailorToolTraceEvent[];
  rawStdout: string;
  rawStderr: string;
  durationMs: number;
  exitCode: number | null;
}

export interface AgenticProviderRunner {
  runAgentic(request: AgenticRunRequest): Promise<AgenticRunResult>;
}

export interface BuildAgenticCommandInput {
  provider: CliProvider;
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  runDir: string;
  knowledgeDir: string;
  mcpServer: AgenticMcpServerConfig;
  mcpConfigPath?: string;
  agySettingsPath?: string;
}

function isErrnoException(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

function combinePrompts(systemPrompt: string, userPrompt: string): string {
  const trimmedSystem = systemPrompt.trim();
  if (trimmedSystem.length === 0) {
    return userPrompt;
  }
  return `${trimmedSystem}\n\n---\n\n${userPrompt}`;
}

function escapeTomlString(value: string): string {
  return JSON.stringify(value);
}

export function formatCodexMcpConfigOverride(server: AgenticMcpServerConfig): string {
  const argsToml = `[${server.args.map(escapeTomlString).join(",")}]`;
  const envEntries = Object.entries(server.env ?? {})
    .map(([key, val]) => `${escapeTomlString(key)}=${escapeTomlString(val)}`)
    .join(",");
  const envPart = envEntries.length > 0 ? `,env={${envEntries}}` : "";
  return `mcp_servers.${server.name}={command=${escapeTomlString(server.command)},args=${argsToml}${envPart}}`;
}

export function buildMcpServersJson(server: AgenticMcpServerConfig): string {
  return `${JSON.stringify(
    {
      mcpServers: {
        [server.name]: {
          command: server.command,
          args: server.args,
          ...(server.env && Object.keys(server.env).length > 0 ? { env: server.env } : {}),
        },
      },
    },
    null,
    2,
  )}\n`;
}

export function buildAgenticCommand(input: BuildAgenticCommandInput): CliCommandSpec {
  const model = input.model && input.model.trim().length > 0 ? input.model.trim() : undefined;

  switch (input.provider) {
    case "claude": {
      if (!input.mcpConfigPath) {
        throw new Error("mcpConfigPath is required for claude agentic runs.");
      }
      return {
        command: "claude",
        args: [
          "-p",
          "--output-format",
          "stream-json",
          "--verbose",
          "--dangerously-skip-permissions",
          ...(model ? ["--model", model] : []),
          "--add-dir",
          input.knowledgeDir,
          "--mcp-config",
          input.mcpConfigPath,
          "--strict-mcp-config",
          "--append-system-prompt",
          input.systemPrompt,
        ],
        stdin: input.userPrompt,
      };
    }

    case "codex": {
      return {
        command: "codex",
        args: [
          "exec",
          "--json",
          "--dangerously-bypass-approvals-and-sandbox",
          "--skip-git-repo-check",
          "--ephemeral",
          ...(model ? ["--model", model] : []),
          "-C",
          input.runDir,
          "--add-dir",
          input.knowledgeDir,
          "-c",
          formatCodexMcpConfigOverride(input.mcpServer),
          "-",
        ],
        stdin: combinePrompts(input.systemPrompt, input.userPrompt),
      };
    }

    case "agy": {
      if (!input.agySettingsPath) {
        throw new Error("agySettingsPath is required for agy agentic runs.");
      }
      return {
        command: "agy",
        args: [
          "-p",
          "--output-format",
          "stream-json",
          "--dangerously-skip-permissions",
          ...(model ? ["--model", model] : []),
          "--add-dir",
          input.knowledgeDir,
          "--settings",
          input.agySettingsPath,
        ],
        stdin: combinePrompts(input.systemPrompt, input.userPrompt),
      };
    }

    default: {
      const _exhaustive: never = input.provider;
      return _exhaustive;
    }
  }
}

function truncateSummary(text: string, maxLen = 220): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLen) {
    return normalized;
  }
  return `${normalized.slice(0, maxLen - 3)}...`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const entry of content) {
      if (typeof entry === "string") {
        parts.push(entry);
      } else if (isRecord(entry) && typeof entry.text === "string") {
        parts.push(entry.text);
      }
    }
    return parts.join("\n");
  }
  return "";
}

function normalizeTimestamp(raw: unknown, fallback: string): string {
  if (typeof raw === "string") {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return fallback;
}

export interface ParsedAgenticStream {
  finalText: string;
  detectedModel: string | null;
  toolTrace: TailorToolTraceEvent[];
}

export function parseAgenticStreamOutput(
  provider: CliProvider,
  rawStdout: string,
  nowIso: string = new Date().toISOString(),
): ParsedAgenticStream {
  const toolTrace: TailorToolTraceEvent[] = [];
  const assistantMessages: string[] = [];
  let explicitResultText: string | null = null;
  let detectedModel: string | null = null;
  let parsedAnyJsonLine = false;

  const pushTrace = (event: {
    kind: TailorToolTraceEvent["kind"];
    name?: string;
    summary: string;
    timestamp?: unknown;
    durationMs?: number;
  }): void => {
    toolTrace.push(
      TailorToolTraceEventSchema.parse({
        kind: event.kind,
        ...(event.name ? { name: event.name } : {}),
        summary: truncateSummary(event.summary || event.kind),
        timestamp: normalizeTimestamp(event.timestamp, nowIso),
        ...(event.durationMs !== undefined && Number.isFinite(event.durationMs)
          ? { durationMs: Math.max(0, Math.round(event.durationMs)) }
          : {}),
      }),
    );
  };

  for (const rawLine of rawStdout.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || !line.startsWith("{")) {
      continue;
    }

    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(event)) {
      continue;
    }
    parsedAnyJsonLine = true;

    const eventType = typeof event.type === "string" ? event.type : "";
    const timestamp = event.timestamp;

    if (typeof event.model === "string" && event.model.trim().length > 0 && !detectedModel) {
      detectedModel = event.model.trim();
    }

    // Codex exec --json events
    if (provider === "codex") {
      if (eventType === "item.started" || eventType === "item.completed") {
        const item = isRecord(event.item) ? event.item : null;
        if (!item) {
          continue;
        }
        const itemType = typeof item.type === "string" ? item.type : "";
        if (itemType === "agent_message" && typeof item.text === "string") {
          assistantMessages.push(item.text);
          pushTrace({ kind: "message", summary: item.text, timestamp });
        } else if (itemType === "mcp_tool_call") {
          const toolName = typeof item.tool === "string" ? item.tool : "mcp_tool";
          const isValidate = toolName.includes("resume_validate");
          if (eventType === "item.started") {
            pushTrace({
              kind: isValidate ? "validate" : "tool_call",
              name: toolName,
              summary: `Calling ${toolName}`,
              timestamp,
            });
          } else {
            const errorMsg =
              isRecord(item.error) && typeof item.error.message === "string"
                ? item.error.message
                : typeof item.error === "string"
                  ? item.error
                  : null;
            const resultText = extractTextFromContent(
              isRecord(item.result) ? item.result.content : item.result,
            );
            pushTrace({
              kind: errorMsg ? "error" : isValidate ? "validate" : "tool_result",
              name: toolName,
              summary: errorMsg ?? (resultText || `Completed ${toolName}`),
              timestamp,
            });
          }
        } else if (itemType === "command_execution") {
          const cmd = typeof item.command === "string" ? item.command : "shell";
          if (eventType === "item.started") {
            pushTrace({ kind: "tool_call", name: "shell", summary: cmd, timestamp });
          } else {
            const code = typeof item.exit_code === "number" ? `exit ${item.exit_code}` : "done";
            pushTrace({
              kind: "tool_result",
              name: "shell",
              summary: `${cmd} (${code})`,
              timestamp,
            });
          }
        } else if (itemType === "file_change" && eventType === "item.completed") {
          const changes = Array.isArray(item.changes) ? item.changes : [];
          const paths = changes
            .map((c) => (isRecord(c) && typeof c.path === "string" ? c.path : ""))
            .filter((p) => p.length > 0);
          pushTrace({
            kind: "tool_result",
            name: "file_change",
            summary: paths.length > 0 ? `Updated ${paths.join(", ")}` : "Updated files",
            timestamp,
          });
        }
      } else if (eventType === "error" || eventType === "turn.failed") {
        const msg =
          typeof event.message === "string"
            ? event.message
            : isRecord(event.error) && typeof event.error.message === "string"
              ? event.error.message
              : "Codex turn error";
        pushTrace({ kind: "error", summary: msg, timestamp });
      }
      continue;
    }

    // Claude / Agy stream-json events
    if (eventType === "result") {
      if (typeof event.result === "string" && event.result.trim().length > 0) {
        explicitResultText = event.result;
      }
      if (event.is_error === true) {
        pushTrace({
          kind: "error",
          summary: typeof event.result === "string" ? event.result : "Agent returned error result",
          timestamp,
          durationMs: typeof event.duration_ms === "number" ? event.duration_ms : undefined,
        });
      }
      continue;
    }

    if (eventType === "assistant" && isRecord(event.message)) {
      if (typeof event.message.model === "string" && !detectedModel) {
        detectedModel = event.message.model;
      }
      const content = event.message.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!isRecord(block)) {
            continue;
          }
          if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
            assistantMessages.push(block.text);
            pushTrace({ kind: "message", summary: block.text, timestamp });
          } else if (block.type === "tool_use" && typeof block.name === "string") {
            const isValidate = block.name.includes("resume_validate");
            const inputSummary = isRecord(block.input) ? JSON.stringify(block.input) : "";
            pushTrace({
              kind: isValidate ? "validate" : "tool_call",
              name: block.name,
              summary:
                inputSummary && inputSummary !== "{}"
                  ? `${block.name} ${inputSummary}`
                  : `Calling ${block.name}`,
              timestamp,
            });
          }
        }
      } else if (typeof content === "string" && content.trim()) {
        assistantMessages.push(content);
        pushTrace({ kind: "message", summary: content, timestamp });
      }
      continue;
    }

    if (eventType === "user" && isRecord(event.message) && Array.isArray(event.message.content)) {
      for (const block of event.message.content) {
        if (!isRecord(block) || block.type !== "tool_result") {
          continue;
        }
        const text = extractTextFromContent(block.content);
        const isValidate = text.includes('"fillPct"') && text.includes('"pageCount"');
        pushTrace({
          kind: block.is_error === true ? "error" : isValidate ? "validate" : "tool_result",
          name: isValidate ? "resume_validate" : undefined,
          summary: text || "Tool completed",
          timestamp,
        });
      }
      continue;
    }

    // Flat event shapes emitted by agy or future stream-json versions
    if (eventType === "tool_call" || eventType === "tool_use") {
      const toolName =
        typeof event.name === "string"
          ? event.name
          : typeof event.tool === "string"
            ? event.tool
            : "tool";
      const isValidate = toolName.includes("resume_validate");
      pushTrace({
        kind: isValidate ? "validate" : "tool_call",
        name: toolName,
        summary: `Calling ${toolName}`,
        timestamp,
      });
    } else if (eventType === "tool_result") {
      const toolName =
        typeof event.name === "string"
          ? event.name
          : typeof event.tool === "string"
            ? event.tool
            : undefined;
      const text = extractTextFromContent(event.content ?? event.result ?? event.output);
      const isValidate =
        (toolName?.includes("resume_validate") ?? false) ||
        (text.includes('"fillPct"') && text.includes('"pageCount"'));
      pushTrace({
        kind: event.is_error === true ? "error" : isValidate ? "validate" : "tool_result",
        name: toolName ?? (isValidate ? "resume_validate" : undefined),
        summary: text || "Tool completed",
        timestamp,
        durationMs: typeof event.duration_ms === "number" ? event.duration_ms : undefined,
      });
    } else if (eventType === "message" || eventType === "text") {
      const text = extractTextFromContent(event.text ?? event.content);
      if (text.trim()) {
        assistantMessages.push(text);
        pushTrace({ kind: "message", summary: text, timestamp });
      }
    } else if (eventType === "error") {
      const msg =
        typeof event.message === "string"
          ? event.message
          : typeof event.error === "string"
            ? event.error
            : "Agent stream error";
      pushTrace({ kind: "error", summary: msg, timestamp });
    }
  }

  const finalText =
    explicitResultText ??
    (assistantMessages.length > 0
      ? assistantMessages.join("\n\n")
      : parsedAnyJsonLine
        ? ""
        : rawStdout.trim());

  return {
    finalText,
    detectedModel,
    toolTrace,
  };
}

export interface CliAgenticRunnerOptions {
  executor?: CliExecutor;
  defaultTimeoutMs?: number;
}

export function createCliAgenticRunner(
  options: CliAgenticRunnerOptions = {},
): AgenticProviderRunner {
  const executor = options.executor ?? spawnCliExecutor;
  const defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_AGENTIC_TIMEOUT_MS;

  return {
    async runAgentic(request: AgenticRunRequest): Promise<AgenticRunResult> {
      const entry = getProviderEntry(request.provider);
      const requestedModel =
        request.model !== undefined && request.model.trim().length > 0
          ? request.model.trim()
          : undefined;
      const timeoutMs = request.timeoutMs ?? defaultTimeoutMs;

      let tempConfigDir: string | null = null;
      try {
        let mcpConfigPath: string | undefined;
        let agySettingsPath: string | undefined;

        if (request.provider === "claude" || request.provider === "agy") {
          tempConfigDir = await mkdtemp(path.join(os.tmpdir(), "nightswatch-agent-cfg-"));
          const configJson = buildMcpServersJson(request.mcpServer);
          if (request.provider === "claude") {
            mcpConfigPath = path.join(tempConfigDir, "mcp-config.json");
            await writeFile(mcpConfigPath, configJson, "utf8");
          } else {
            agySettingsPath = path.join(tempConfigDir, "agy-settings.json");
            await writeFile(agySettingsPath, configJson, "utf8");
          }
        }

        const commandSpec = buildAgenticCommand({
          provider: request.provider,
          model: requestedModel,
          systemPrompt: request.systemPrompt,
          userPrompt: request.userPrompt,
          runDir: request.runDir,
          knowledgeDir: request.knowledgeDir,
          mcpServer: request.mcpServer,
          mcpConfigPath,
          agySettingsPath,
        });

        let execResult: Awaited<ReturnType<CliExecutor>>;
        try {
          execResult = await executor(commandSpec, {
            timeoutMs,
            cwd: request.runDir,
          });
        } catch (error) {
          if (error instanceof ProviderNotInstalledError) {
            throw error;
          }
          if (isErrnoException(error, "ENOENT")) {
            throw new ProviderNotInstalledError(entry.provider, entry.binary, entry.loginCommand);
          }
          throw new ProviderExecutionError(
            `Provider "${entry.provider}" failed to execute binary "${entry.binary}": ${
              error instanceof Error ? error.message : String(error)
            }`,
            {
              provider: entry.provider,
              model: requestedModel ?? null,
              exitCode: null,
              stdout: "",
              stderr: "",
              cause: error,
            },
          );
        }

        if (execResult.timedOut) {
          throw new ProviderTimeoutError({
            provider: entry.provider,
            model: requestedModel ?? null,
            timeoutMs,
            durationMs: execResult.durationMs,
          });
        }

        const parsedStream = parseAgenticStreamOutput(entry.provider, execResult.stdout);

        if (execResult.exitCode !== 0) {
          const stderrSnippet = execResult.stderr.trim();
          const detail = stderrSnippet.length > 0 ? `: ${stderrSnippet}` : "";
          throw new ProviderExecutionError(
            `Provider "${entry.provider}" exited with code ${execResult.exitCode}${detail}`,
            {
              provider: entry.provider,
              model: requestedModel ?? parsedStream.detectedModel,
              exitCode: execResult.exitCode,
              stdout: execResult.stdout,
              stderr: execResult.stderr,
            },
          );
        }

        return {
          provider: entry.provider,
          model: requestedModel ?? parsedStream.detectedModel ?? "default",
          finalText: parsedStream.finalText,
          toolTrace: parsedStream.toolTrace,
          rawStdout: execResult.stdout,
          rawStderr: execResult.stderr,
          durationMs: execResult.durationMs,
          exitCode: execResult.exitCode,
        };
      } finally {
        if (tempConfigDir) {
          await rm(tempConfigDir, { recursive: true, force: true });
        }
      }
    },
  };
}
