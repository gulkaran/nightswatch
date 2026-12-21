import {
  type ModelPickerValue,
  isProviderSelectable,
} from "@/components/settings/ModelPickerPopover";
import { fetchProvidersHealth, fetchSettings, queryKeys } from "@/lib/api";
import type { EvalStage, ProviderHealth } from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";

const NO_PROVIDERS: readonly ProviderHealth[] = [];

export function selectableModels(providers: readonly ProviderHealth[]): ModelPickerValue[] {
  return providers.filter(isProviderSelectable).flatMap((entry) =>
    entry.models.map((model) => ({
      provider: entry.provider,
      model: model.id,
      thinkingLevel: "medium" as const,
    })),
  );
}

export function useModelChoices(stage: EvalStage) {
  const providersQuery = useQuery({
    queryKey: queryKeys.providers,
    queryFn: () => fetchProvidersHealth(),
    staleTime: 60_000,
  });
  const settingsQuery = useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => fetchSettings(),
    staleTime: 30_000,
  });
  const providers = providersQuery.data?.providers ?? NO_PROVIDERS;
  const route = settingsQuery.data?.modelRoutes.find((entry) => entry.stage === stage);
  const stageRoute: ModelPickerValue | null = route
    ? { provider: route.provider, model: route.model, thinkingLevel: route.thinkingLevel }
    : (selectableModels(providers)[0] ?? null);
  return { providers, stageRoute };
}
