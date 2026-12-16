import { constants as fsConstants } from "node:fs";
import { access, stat } from "node:fs/promises";
import path from "node:path";
import { type CliProvider, CliProviderSchema } from "@nightswatch/shared";
import type { CliCommandSpec, ProviderHealthStatus } from "./types.js";

export interface BuildCommandInput {
  model?: string;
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
    buildCommand({ model, systemPrompt, userPrompt, webSearch }) {
      return {
        command: "codex",
        args: [
          ...(webSearch ? ["--search"] : []),
          "exec",
          "--json",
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
    buildCommand({ model, systemPrompt, userPrompt, webSearch }) {
      return {
        command: "claude",
        args: [
          "-p",
          "--output-format",
          "stream-json",
          "--verbose",
          ...(webSearch ? ["--allowedTools", "WebSearch,WebFetch"] : []),
          ...(model ? ["--model", model] : []),
          "--append-system-prompt",
          systemPrompt,
        ],
        stdin: userPrompt,
      };
    },
  },
  agy: {
    provider: "agy",
    binary: "agy",
    loginCommand: "agy auth login",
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
