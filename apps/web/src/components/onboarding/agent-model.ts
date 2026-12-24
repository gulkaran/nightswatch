import {
  type ModelPickerValue,
  isProviderSelectable,
  supportedThinkingLevel,
} from "@/components/settings/ModelPickerPopover";
import type { CliProvider, ProviderHealth } from "@nightswatch/shared";

type ProviderModel = ProviderHealth["models"][number];

const FALLBACK_ORDER: readonly CliProvider[] = ["claude", "codex", "agy"];

function atDefaultLevel(provider: CliProvider, model: ProviderModel): ModelPickerValue {
  return {
    provider,
    model: model.id,
    thinkingLevel: supportedThinkingLevel(model.thinkingLevels, "medium"),
  };
}

/**
 * The model the onboarding agents run on until the user picks one: the first starred model
 * of a ready provider, else the first model of the first ready provider. Matches the
 * server's own choice when the request names no provider.
 */
export function defaultAgentModel(providers: readonly ProviderHealth[]): ModelPickerValue | null {
  const usable = providers.filter(isProviderSelectable);
  for (const entry of usable) {
    const favorite = entry.models.find((model) => model.favorite);
    if (favorite) return atDefaultLevel(entry.provider, favorite);
  }
  for (const provider of FALLBACK_ORDER) {
    const first = usable.find((entry) => entry.provider === provider)?.models[0];
    if (first) return atDefaultLevel(provider, first);
  }
  return null;
}

/** The user's pick while its provider is still ready and still offers it, else the default. */
export function resolveAgentModel(
  providers: readonly ProviderHealth[],
  picked: ModelPickerValue | null,
): ModelPickerValue | null {
  const stillOffered = providers.some(
    (entry) =>
      entry.provider === picked?.provider &&
      isProviderSelectable(entry) &&
      entry.models.some((model) => model.id === picked.model),
  );
  return stillOffered ? picked : defaultAgentModel(providers);
}
