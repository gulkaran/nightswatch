import type { CliProvider, ProviderHealth, ThinkingLevel } from "@nightswatch/shared";
import type { AppDatabase } from "../db/client.js";
import { getProviderPreferences } from "../db/queries.js";
import {
  type CliExecutor,
  type WhichResolver,
  inspectProviders,
  resolveAgyModelId,
} from "../providers/index.js";

export interface SelectedOnboardingProvider {
  provider: CliProvider;
  model: string | null;
  modelLabel: string;
}

/** The model id the provider's CLI expects. Antigravity names the thinking level in the id. */
export function onboardingCliModel(
  selected: SelectedOnboardingProvider,
  thinkingLevel: ThinkingLevel = "medium",
): string | undefined {
  if (selected.provider === "agy" && selected.model) {
    return resolveAgyModelId(selected.model, thinkingLevel);
  }
  return selected.model ?? undefined;
}

const PROVIDER_FALLBACK_ORDER: readonly CliProvider[] = ["claude", "codex", "agy"];

const DEFAULT_PROVIDER_LABEL: Record<CliProvider, string> = {
  claude: "Claude",
  codex: "Codex",
  agy: "Antigravity",
};

function resolveModelLabel(health: ProviderHealth | undefined, modelId: string | null): string {
  if (modelId && health) {
    const match = health.models.find((m) => m.id === modelId);
    if (match) {
      return match.label;
    }
  }
  if (modelId) {
    return modelId;
  }
  if (health) {
    const fav = health.models.find((m) => m.favorite);
    if (fav) {
      return fav.label;
    }
    const first = health.models[0];
    if (first) {
      return first.label;
    }
    return DEFAULT_PROVIDER_LABEL[health.provider];
  }
  return "Default model";
}

export async function selectOnboardingProvider(options: {
  db: AppDatabase;
  preferredProvider?: CliProvider;
  preferredModel?: string;
  whichImpl?: WhichResolver;
  executor?: CliExecutor;
  allowUnauthenticatedFallback?: boolean;
}): Promise<SelectedOnboardingProvider | null> {
  const preferences = getProviderPreferences(options.db);
  const providers = await inspectProviders({
    whichImpl: options.whichImpl,
    executor: options.executor,
    preferences,
  });

  if (options.preferredProvider) {
    const health = providers.find((item) => item.provider === options.preferredProvider);
    const chosenModel =
      options.preferredModel?.trim() ||
      health?.models.find((m) => m.favorite)?.id ||
      health?.models[0]?.id ||
      null;
    return {
      provider: options.preferredProvider,
      model: chosenModel,
      modelLabel: resolveModelLabel(health, chosenModel),
    };
  }

  const enabledReady = providers.filter(
    (item) => item.enabled && item.installed && item.authenticated,
  );

  // Prefer an authenticated, enabled provider that has starred favorite models.
  const withFavorites = enabledReady.find((item) => item.models.some((m) => m.favorite));
  if (withFavorites) {
    const fav = withFavorites.models.find((m) => m.favorite);
    return {
      provider: withFavorites.provider,
      model: fav?.id ?? null,
      modelLabel: fav?.label ?? resolveModelLabel(withFavorites, null),
    };
  }

  for (const candidate of PROVIDER_FALLBACK_ORDER) {
    const ready = enabledReady.find((item) => item.provider === candidate);
    if (ready) {
      const firstModel = ready.models[0];
      return {
        provider: ready.provider,
        model: firstModel?.id ?? null,
        modelLabel: firstModel?.label ?? resolveModelLabel(ready, null),
      };
    }
  }

  // Fallback to any installed + authenticated provider even if user toggled off others.
  const anyReady = providers.find((item) => item.installed && item.authenticated);
  if (anyReady) {
    const chosen = anyReady.models.find((m) => m.favorite) ?? anyReady.models[0];
    return {
      provider: anyReady.provider,
      model: chosen?.id ?? null,
      modelLabel: chosen?.label ?? resolveModelLabel(anyReady, null),
    };
  }

  if (options.allowUnauthenticatedFallback) {
    const fallback = providers.find((item) => item.enabled) ?? providers[0];
    const provider: CliProvider = fallback?.provider ?? "claude";
    const chosen = fallback?.models.find((m) => m.favorite) ?? fallback?.models[0];
    return {
      provider,
      model: chosen?.id ?? null,
      modelLabel: chosen?.label ?? DEFAULT_PROVIDER_LABEL[provider],
    };
  }

  return null;
}
