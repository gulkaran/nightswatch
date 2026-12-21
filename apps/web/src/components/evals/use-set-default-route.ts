import { queryKeys, updateStageModelRoute } from "@/lib/api";
import type { CliProvider, EvalStage, ThinkingLevel } from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";

export interface StageRoute {
  stage: EvalStage;
  provider: CliProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
}

export function useSetDefaultRoute() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ stage, ...route }: StageRoute) => updateStageModelRoute(stage, route),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalDashboard });
    },
  });
}
