import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type CliProvider,
  CliProviderSchema,
  type ProviderHealth,
  ProviderHealthSchema,
  type ProviderModel,
  type ThinkingLevel,
} from "@nightswatch/shared";
import type { ProviderPreferenceRecord } from "../db/queries.js";
import { PROVIDER_REGISTRY, type WhichResolver, resolveBinaryOnPath } from "./registry.js";
import { spawnCliExecutor } from "./runner.js";
import type { CliExecutor } from "./types.js";

const INSPECT_TIMEOUT_MS = 4_000;
// `agy models` attaches to or boots the shared agy server before it lists models, which takes
// several seconds even when signed in. A short timeout reads as signed out.
const AGY_MODELS_TIMEOUT_MS = 30_000;

interface ModelCatalogItem {
  id: string;
  label: string;
  thinkingLevels?: readonly ThinkingLevel[];
}

const THINKING_LEVEL_ORDER: readonly ThinkingLevel[] = ["low", "medium", "high", "extra"];
export const AGY_THINKING_ID_SUFFIX_RE = /-(low|medium|high|xhigh|extra)$/i;
const AGY_THINKING_LABEL_SUFFIX_RE = /\s*\((low|medium|high|xhigh|extra)\)\s*$/i;

function normalizeThinkingSuffix(raw: string): ThinkingLevel | null {
  switch (raw.toLowerCase()) {
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
      return "high";
    case "xhigh":
    case "extra":
      return "extra";
    default:
      return null;
  }
}

export function resolveAgyModelId(model: string, thinkingLevel: ThinkingLevel): string {
  const trimmed = model.trim();
  if (
    trimmed.length === 0 ||
    AGY_THINKING_ID_SUFFIX_RE.test(trimmed) ||
    trimmed.startsWith("gemini-pro-orchestrator")
  ) {
    return trimmed;
  }
  const suffix = thinkingLevel === "extra" ? "xhigh" : thinkingLevel;
  return `${trimmed}-${suffix}`;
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
    {
      id: "claude-opus-5-5",
      label: "Claude Opus 5.5",
      thinkingLevels: ["low", "medium", "high", "extra"],
    },
    {
      id: "claude-sonnet-5-5",
      label: "Claude Sonnet 5.5",
      thinkingLevels: ["low", "medium", "high", "extra"],
    },
    {
      id: "claude-fable-5-2",
      label: "Claude Fable 5.2",
      thinkingLevels: ["low", "medium", "high", "extra"],
    },
    {
      id: "claude-haiku-5-5",
      label: "Claude Haiku 5.5",
      thinkingLevels: ["low", "medium", "high", "extra"],
    },
  ],
  agy: [
    {
      id: "gemini-4-neon",
      label: "Gemini 4 Neon",
      thinkingLevels: ["low", "medium", "high", "extra"],
    },
    {
      id: "gemini-4-carbon",
      label: "Gemini 4 Carbon",
      thinkingLevels: ["low", "medium", "high"],
    },
    {
      id: "gemini-4-hydrogen",
      label: "Gemini 4 Hydrogen",
      thinkingLevels: ["low", "medium", "high", "extra"],
    },
    {
      id: "claude-opus-5-5",
      label: "Claude Opus 5.5",
      thinkingLevels: ["low", "medium", "high"],
    },
    {
      id: "claude-sonnet-5-5",
      label: "Claude Sonnet 5.5",
      thinkingLevels: ["low", "medium", "high"],
    },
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

interface ClaudeCachedModelEntry {
  id?: string;
  name?: string;
  section?: string;
  thinking?: {
    effort_options?: Array<{ id?: string }>;
  };
  runtime?: {
    effort_levels?: string[];
  };
}

interface ClaudeModelCatalogFile {
  fetchedAt?: number;
  catalog?: {
    surface?: string;
    config?: {
      models?: ClaudeCachedModelEntry[];
    };
  };
}

function formatClaudeModelLabel(rawName: string | undefined, fallbackId: string): string {
  const trimmed = rawName?.trim();
  if (!trimmed) {
    return fallbackId;
  }
  return /^claude\b/i.test(trimmed) ? trimmed : `Claude ${trimmed}`;
}

function parseClaudeThinkingLevels(entry: ClaudeCachedModelEntry): ThinkingLevel[] {
  const rawLevels =
    entry.thinking?.effort_options
      ?.map((opt) => opt.id)
      .filter((id): id is string => Boolean(id)) ??
    entry.runtime?.effort_levels ??
    [];
  const levels = new Set<ThinkingLevel>();
  for (const raw of rawLevels) {
    const normalized = normalizeThinkingSuffix(raw);
    if (normalized) {
      levels.add(normalized);
    }
  }
  return THINKING_LEVEL_ORDER.filter((level) => levels.has(level));
}

export function readClaudeCachedModels(claudeConfigDir?: string): ModelCatalogItem[] {
  const claudeHome =
    claudeConfigDir?.trim() ||
    process.env.CLAUDE_CONFIG_DIR?.trim() ||
    path.join(os.homedir(), ".claude");
  const catalogDir = path.join(claudeHome, "cache", "model-catalog");
  try {
    const filenames = fs
      .readdirSync(catalogDir)
      .filter((name) => name.endsWith(".json") && !name.endsWith(".badges.json"));
    if (filenames.length === 0) {
      return [];
    }

    const candidates: Array<{
      isCcSurface: boolean;
      fetchedAt: number;
      models: ClaudeCachedModelEntry[];
    }> = [];

    for (const filename of filenames) {
      const fullPath = path.join(catalogDir, filename);
      try {
        const raw = fs.readFileSync(fullPath, "utf8");
        const parsed = JSON.parse(raw) as ClaudeModelCatalogFile;
        const models = parsed.catalog?.config?.models;
        if (!Array.isArray(models) || models.length === 0) {
          continue;
        }
        const fetchedAt =
          typeof parsed.fetchedAt === "number" && Number.isFinite(parsed.fetchedAt)
            ? parsed.fetchedAt
            : fs.statSync(fullPath).mtimeMs;
        candidates.push({
          isCcSurface: parsed.catalog?.surface === "cc",
          fetchedAt,
          models,
        });
      } catch {
        // Ignore unreadable or malformed cache entries.
      }
    }

    if (candidates.length === 0) {
      return [];
    }

    candidates.sort((a, b) => {
      if (a.isCcSurface !== b.isCcSurface) {
        return a.isCcSurface ? -1 : 1;
      }
      return b.fetchedAt - a.fetchedAt;
    });

    const topCandidate = candidates[0];
    if (!topCandidate) {
      return [];
    }

    const chosen = topCandidate.models.filter(
      (entry) => typeof entry.id === "string" && entry.id.trim().length > 0,
    );
    const hasMainSection = chosen.some((entry) => entry.section === "main");
    const visible = hasMainSection
      ? chosen.filter((entry) => entry.section === "main")
      : chosen.filter((entry) => entry.section !== "overflow");

    const seen = new Set<string>();
    const results: ModelCatalogItem[] = [];
    for (const entry of visible) {
      const id = entry.id?.trim();
      if (!id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      const thinkingLevels = parseClaudeThinkingLevels(entry);
      results.push({
        id,
        label: formatClaudeModelLabel(entry.name, id),
        ...(thinkingLevels.length > 0 ? { thinkingLevels } : {}),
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

export function parseAgyModelsOutput(stdout: string): ModelCatalogItem[] {
  const byBaseId = new Map<string, { id: string; label: string; levels: Set<ThinkingLevel> }>();
  for (const rawLine of stdout.split(/\r?\n|\r/)) {
    const line = rawLine.trim();
    if (
      line.length === 0 ||
      line.startsWith("Fetching ") ||
      /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s+Fetching\b/.test(line)
    ) {
      continue;
    }
    const parts = line.split(/\t+|\s{2,}/);
    const rawId = parts[0]?.trim();
    const rawLabel = parts[1]?.trim() || rawId;
    if (!rawId || !rawLabel) {
      continue;
    }

    const idSuffixMatch = rawId.match(AGY_THINKING_ID_SUFFIX_RE);
    const labelSuffixMatch = rawLabel.match(AGY_THINKING_LABEL_SUFFIX_RE);
    const levelFromId = idSuffixMatch?.[1] ? normalizeThinkingSuffix(idSuffixMatch[1]) : null;
    const levelFromLabel = labelSuffixMatch?.[1]
      ? normalizeThinkingSuffix(labelSuffixMatch[1])
      : null;
    const thinkingLevel = levelFromId ?? levelFromLabel;

    const baseId = levelFromId ? rawId.replace(AGY_THINKING_ID_SUFFIX_RE, "") : rawId;
    const baseLabel = (
      levelFromLabel ? rawLabel.replace(AGY_THINKING_LABEL_SUFFIX_RE, "") : rawLabel
    ).trim();

    const existing = byBaseId.get(baseId);
    if (existing) {
      if (thinkingLevel) {
        existing.levels.add(thinkingLevel);
      }
      continue;
    }

    const levels = new Set<ThinkingLevel>();
    if (thinkingLevel) {
      levels.add(thinkingLevel);
    }
    byBaseId.set(baseId, {
      id: baseId,
      label: baseLabel || baseId,
      levels,
    });
  }

  return Array.from(byBaseId.values()).map((entry) => {
    const orderedLevels = THINKING_LEVEL_ORDER.filter((level) => entry.levels.has(level));
    return {
      id: entry.id,
      label: entry.label,
      ...(orderedLevels.length > 0 ? { thinkingLevels: orderedLevels } : {}),
    };
  });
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
  timeoutMs: number = INSPECT_TIMEOUT_MS,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const result = await executor({ command, args }, { timeoutMs });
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
      const cachedClaudeModels = readClaudeCachedModels();
      if (cachedClaudeModels.length > 0) {
        catalog = cachedClaudeModels;
      }
    } else if (provider === "agy") {
      const modelsExec = await safeExec(executor, entry.binary, ["models"], AGY_MODELS_TIMEOUT_MS);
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
    ...(item.thinkingLevels && item.thinkingLevels.length > 0
      ? { thinkingLevels: [...item.thinkingLevels] }
      : {}),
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
