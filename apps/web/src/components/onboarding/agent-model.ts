import type { CliProvider, ProviderHealth } from "@nightswatch/shared";

export interface AgentModelChoice {
  provider: CliProvider;
  model: string;
}

const FALLBACK_ORDER: readonly CliProvider[] = ["claude", "codex", "agy"];

function ready(entry: ProviderHealth): boolean {
  return entry.enabled && entry.installed && entry.authenticated && entry.models.length > 0;
}

/**
 * The model the onboarding agents run on until the user picks one: the first starred model
 * of a ready provider, else the first model of the first ready provider. Matches the
 * server's own choice when the request names no provider.
 */
export function defaultAgentModel(providers: readonly ProviderHealth[]): AgentModelChoice | null {
  const usable = providers.filter(ready);
  for (const entry of usable) {
    const favorite = entry.models.find((model) => model.favorite);
    if (favorite) return { provider: entry.provider, model: favorite.id };
  }
  for (const provider of FALLBACK_ORDER) {
    const entry = usable.find((item) => item.provider === provider);
    const first = entry?.models[0];
    if (entry && first) return { provider: entry.provider, model: first.id };
  }
  return null;
}

/** The user's pick while its provider is still ready and still offers it, else the default. */
export function resolveAgentModel(
  providers: readonly ProviderHealth[],
  picked: AgentModelChoice | null,
): AgentModelChoice | null {
  if (picked) {
    const entry = providers.find((item) => item.provider === picked.provider);
    if (entry && ready(entry) && entry.models.some((model) => model.id === picked.model)) {
      return picked;
    }
  }
  return defaultAgentModel(providers);
}
