import { constants as fsConstants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";
import { type CliProvider, CliProviderSchema, type ThinkingLevel } from "@nightswatch/shared";
import type { CliCommandSpec, ProviderHealthStatus } from "./types.js";

export type CliEffort = "low" | "medium" | "high" | "xhigh";

export function toCliEffort(level: ThinkingLevel): CliEffort {
  return level === "extra" ? "xhigh" : level;
}

export interface BuildCommandInput {
  model?: string;
  thinkingLevel?: ThinkingLevel;
  systemPrompt: string;
  userPrompt: string;
  webSearch?: boolean;
}

export interface ProviderRegistryEntry {
  readonly provider: CliProvider;
  readonly binary: CliProvider;
  readonly loginCommand: string;
  buildCommand(input: BuildCommandInput): CliCommandSpec;
}

export type WhichResolver = (binary: string) => Promise<string | null> | string | null;

function combineSystemAndUserPrompts(systemPrompt: string, userPrompt: string): string {
  const trimmedSystem = systemPrompt.trim();
  if (trimmedSystem.length === 0) {
    return userPrompt;
  }
  return `System instructions:\n${trimmedSystem}\n\nUser input:\n${userPrompt}`;
}

export const PROVIDER_REGISTRY: Readonly<Record<CliProvider, ProviderRegistryEntry>> = {
  codex: {
    provider: "codex",
    binary: "codex",
    loginCommand: "codex login",
    buildCommand({ model, thinkingLevel, systemPrompt, userPrompt, webSearch }) {
      const effort = thinkingLevel ? toCliEffort(thinkingLevel) : null;
      return {
        command: "codex",
        args: [
          ...(webSearch ? ["--search"] : []),
          "exec",
          "--json",
          "--ephemeral",
          "--ignore-user-config",
          "--skip-git-repo-check",
          "--sandbox",
          "read-only",
          "-c",
          "project_doc_max_bytes=0",
          "--disable",
          "shell_tool",
          "--disable",
          "unified_exec",
          "--disable",
          "apps",
          "--disable",
          "plugins",
          ...(webSearch ? [] : ["-c", 'web_search="disabled"']),
          ...(effort ? ["-c", `model_reasoning_effort="${effort}"`] : []),
          ...(model ? ["--model", model] : []),
          "-",
        ],
        stdin: combineSystemAndUserPrompts(systemPrompt, userPrompt),
      };
    },
  },
  claude: {
    provider: "claude",
    binary: "claude",
    loginCommand: "claude auth login",
    buildCommand({ model, thinkingLevel, systemPrompt, userPrompt, webSearch }) {
      const effort = thinkingLevel ? toCliEffort(thinkingLevel) : null;
      return {
        command: "claude",
        args: [
          "-p",
          "--output-format",
          "stream-json",
          "--verbose",
          "--no-session-persistence",
          "--strict-mcp-config",
          "--mcp-config",
          '{"mcpServers":{}}',
          ...(webSearch
            ? ["--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch"]
            : ["--tools", ""]),
          ...(effort ? ["--effort", effort] : []),
          ...(model ? ["--model", model] : []),
          "--system-prompt",
          systemPrompt,
        ],
        stdin: userPrompt,
      };
    },
  },
  agy: {
    provider: "agy",
    binary: "agy",
    loginCommand: "agy login",
    buildCommand({ model, systemPrompt, userPrompt }) {
      const prompt = combineSystemAndUserPrompts(systemPrompt, userPrompt);
      return {
        command: "agy",
        args: [
          "--output-format",
          "stream-json",
          ...(model ? ["--model", model] : []),
          `-p=${prompt}`,
        ],
      };
    },
  },
};

export function getProviderEntry(provider: CliProvider): ProviderRegistryEntry {
  const parsed = CliProviderSchema.parse(provider);
  return PROVIDER_REGISTRY[parsed];
}

export async function resolveBinaryOnPath(
  binary: string,
  pathEnv: string | undefined = process.env.PATH,
): Promise<string | null> {
  if (!pathEnv || binary.trim().length === 0) {
    return null;
  }

  const dirs = pathEnv.split(path.delimiter).filter((dir) => dir.length > 0);
  for (const dir of dirs) {
    const candidate = path.join(dir, binary);
    try {
      const info = await stat(candidate);
      if (!info.isFile()) {
        continue;
      }
      await access(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // Continue scanning remaining PATH entries.
    }
  }

  return null;
}

export async function detectInstalledProviders(
  whichImpl: WhichResolver = resolveBinaryOnPath,
): Promise<ProviderHealthStatus[]> {
  return Promise.all(
    CliProviderSchema.options.map(async (provider): Promise<ProviderHealthStatus> => {
      const entry = PROVIDER_REGISTRY[provider];
      const rawPath = await whichImpl(entry.binary);
      const resolvedPath = rawPath && rawPath.trim().length > 0 ? rawPath.trim() : null;

      return {
        provider: entry.provider,
        binary: entry.binary,
        installed: resolvedPath !== null,
        resolvedPath,
        loginCommand: entry.loginCommand,
      };
    }),
  );
}
