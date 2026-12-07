import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type CliProvider,
  CliProviderSchema,
  type ProviderHealth,
  ProviderHealthSchema,
  type ProviderModel,
} from "@nightswatch/shared";
import type { ProviderPreferenceRecord } from "../db/queries.js";
import { PROVIDER_REGISTRY, type WhichResolver, resolveBinaryOnPath } from "./registry.js";
import { spawnCliExecutor } from "./runner.js";
import type { CliExecutor } from "./types.js";

const INSPECT_TIMEOUT_MS = 4_000;

interface ModelCatalogItem {
  id: string;
  label: string;
}

const DEFAULT_PROVIDER_MODELS: Readonly<Record<CliProvider, readonly ModelCatalogItem[]>> = {
  codex: [
    { id: "gpt-6.2-sol", label: "GPT-6.2-Sol" },
    { id: "gpt-6.2-astra", label: "GPT-6.2-Astra" },
    { id: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
    { id: "gpt-6.1-sol", label: "GPT-6.1-Sol" },
    { id: "gpt-6-astra", label: "GPT-6-Astra" },
    { id: "gpt-6-sol", label: "GPT-6-Sol" },
  ],
  claude: [
    { id: "claude-opus-4-6", label: "Claude Opus 4.6" },
    { id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" },
    { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
  ],
  agy: [
    { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
    { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
    { id: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)" },
    { id: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)" },
    { id: "claude-opus-5-5-medium", label: "Claude Opus 5.5 (Medium)" },
    { id: "claude-sonnet-5-5-medium", label: "Claude Sonnet 5.5 (Medium)" },
  ],
};

function readCodexCachedModels(): ModelCatalogItem[] {
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), ".codex");
  const cachePath = path.join(codexHome, "models_cache.json");
  try {
    const raw = fs.readFileSync(cachePath, "utf8");
    const parsed = JSON.parse(raw) as {
      models?: Array<{
        slug?: string;
        display_name?: string;
        visibility?: string;
        priority?: number;
      }>;
    };
    if (!Array.isArray(parsed.models)) {
      return [];
    }
    const visible = parsed.models
      .filter(
        (entry) =>
          typeof entry.slug === "string" && entry.slug.length > 0 && entry.visibility === "list",
      )
      .sort(
        (a, b) => (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
      );

    const seen = new Set<string>();
    const results: ModelCatalogItem[] = [];
    for (const entry of visible) {
      const id = entry.slug?.trim();
      if (!id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      results.push({
        id,
        label: entry.display_name?.trim() || id,
      });
    }
    return results;
  } catch {
    return [];
  }
}

function parseVersionString(raw: string): string | null {
  const match = raw.match(/\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\b/);
  return match?.[1] ?? null;
}

function parseAgyModelsOutput(stdout: string): ModelCatalogItem[] {
  const models: ModelCatalogItem[] = [];
  const seen = new Set<string>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("Fetching ")) {
      continue;
    }
    const parts = line.split("\t");
    const id = parts[0]?.trim();
    const label = parts[1]?.trim() || id;
    if (!id || !label || seen.has(id)) {
      continue;
    }
    seen.add(id);
    models.push({ id, label });
  }
  return models;
}

export interface InspectProvidersOptions {
  whichImpl?: WhichResolver;
  executor?: CliExecutor;
  preferences?: ReadonlyMap<CliProvider, ProviderPreferenceRecord>;
}

async function safeExec(
  executor: CliExecutor,
  command: string,
  args: string[],
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const result = await executor({ command, args }, { timeoutMs: INSPECT_TIMEOUT_MS });
    return {
      ok: !result.timedOut && result.exitCode === 0,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  } catch {
    return { ok: false, stdout: "", stderr: "" };
  }
}

async function inspectSingleProvider(
  provider: CliProvider,
  options: InspectProvidersOptions,
): Promise<ProviderHealth> {
  const whichImpl = options.whichImpl ?? resolveBinaryOnPath;
  const executor = options.executor ?? spawnCliExecutor;
  const entry = PROVIDER_REGISTRY[provider];
  const pref = options.preferences?.get(provider);

  const rawPath = await whichImpl(entry.binary);
  const resolvedPath = rawPath && rawPath.trim().length > 0 ? rawPath.trim() : null;
  const installed = resolvedPath !== null;

  let version: string | null = null;
  let authenticated = false;
  let authDetail: string | null = null;
  let catalog: readonly ModelCatalogItem[] = DEFAULT_PROVIDER_MODELS[provider];

  if (installed) {
    const versionExec = await safeExec(executor, entry.binary, ["--version"]);
    version = parseVersionString(`${versionExec.stdout}\n${versionExec.stderr}`);

    if (provider === "codex") {
      const statusExec = await safeExec(executor, entry.binary, ["login", "status"]);
      const combined = `${statusExec.stdout}\n${statusExec.stderr}`.trim();
      if (statusExec.ok && /logged in/i.test(combined)) {
        authenticated = true;
        const usingMatch = combined.match(/logged in using (.+)/i);
        authDetail = usingMatch?.[1]?.trim() || "Signed in";
      } else {
        authenticated = false;
        authDetail = "Not signed in";
      }
      const cachedCodexModels = readCodexCachedModels();
      if (cachedCodexModels.length > 0) {
        catalog = cachedCodexModels;
      }
    } else if (provider === "claude") {
      const statusExec = await safeExec(executor, entry.binary, ["auth", "status"]);
      const combined = statusExec.stdout.trim();
      try {
        const parsed = JSON.parse(combined) as {
          loggedIn?: boolean;
          authMethod?: string;
          subscriptionType?: string;
        };
        authenticated = parsed.loggedIn === true;
        if (authenticated) {
          authDetail = parsed.subscriptionType || parsed.authMethod || "Anthropic account";
        } else {
          authDetail = "Not signed in";
        }
      } catch {
        authenticated = statusExec.ok && /logged in/i.test(combined);
        authDetail = authenticated ? "Anthropic account" : "Not signed in";
      }
    } else if (provider === "agy") {
      const modelsExec = await safeExec(executor, entry.binary, ["models"]);
      const discovered = parseAgyModelsOutput(modelsExec.stdout);
      if (modelsExec.ok && discovered.length > 0) {
        authenticated = true;
        authDetail = "Google account";
        catalog = discovered;
      } else {
        authenticated = false;
        authDetail = "Not signed in";
      }
    }
  }

  const favoriteSet = new Set(pref?.favoriteModels ?? []);
  const models: ProviderModel[] = catalog.map((item) => ({
    id: item.id,
    label: item.label,
    favorite: favoriteSet.has(item.id),
  }));

  return ProviderHealthSchema.parse({
    provider: entry.provider,
    binary: entry.binary,
    installed,
    version,
    resolvedPath,
    authenticated,
    authDetail,
    loginCommand: entry.loginCommand,
    logoutSupported: provider === "codex" || provider === "claude",
    enabled: pref?.enabled ?? true,
    models,
  });
}

export async function inspectProviders(
  options: InspectProvidersOptions = {},
): Promise<ProviderHealth[]> {
  return Promise.all(
    CliProviderSchema.options.map((provider) => inspectSingleProvider(provider, options)),
  );
}

export async function inspectProvider(
  provider: CliProvider,
  options: InspectProvidersOptions = {},
): Promise<ProviderHealth> {
  return inspectSingleProvider(provider, options);
}

export async function logoutCliProvider(
  provider: CliProvider,
  executor: CliExecutor = spawnCliExecutor,
): Promise<{ ok: boolean; message: string }> {
  if (provider === "codex") {
    const result = await safeExec(executor, "codex", ["logout"]);
    return result.ok
      ? { ok: true, message: "Signed out of Codex." }
      : { ok: false, message: result.stderr.trim() || "Failed to sign out of Codex." };
  }
  if (provider === "claude") {
    const result = await safeExec(executor, "claude", ["auth", "logout"]);
    return result.ok
      ? { ok: true, message: "Signed out of Claude." }
      : { ok: false, message: result.stderr.trim() || "Failed to sign out of Claude." };
  }
  return {
    ok: false,
    message: "Antigravity sign-out is managed through your Google account session.",
  };
}
