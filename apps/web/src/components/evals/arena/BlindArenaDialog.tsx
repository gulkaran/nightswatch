import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  applyEvalComparison,
  fetchEvalComparison,
  queryKeys,
  revealEvalComparison,
  voteEvalComparison,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import type {
  EvalComparisonDetail,
  EvalComparisonEntry,
  EvalStage,
  EvalTargetOption,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Eye } from "lucide-react";
import { EvalDialog } from "../EvalPrimitives";
import { EVAL_STAGE_META } from "../eval-meta";
import { useSetDefaultRoute } from "../use-set-default-route";
import { ArenaEntryCard } from "./ArenaEntryCard";
import { ArenaSetup } from "./ArenaSetup";

function isMasked(comparison: EvalComparisonDetail) {
  return comparison.blindMode && !comparison.revealed && comparison.winnerEntryId === null;
}

function useComparisonAction<T>(
  id: string,
  action: (input: T) => Promise<{ comparison: EvalComparisonDetail }>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: ({ comparison }) => {
      queryClient.setQueryData(queryKeys.evalComparison(id), { comparison });
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalDashboard });
      if (comparison.applicationId) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.application(comparison.applicationId),
        });
      }
    },
  });
}

function WinnerActions({
  comparison,
  entry,
}: {
  comparison: EvalComparisonDetail;
  entry: EvalComparisonEntry;
}) {
  const apply = useComparisonAction(comparison.id, () => applyEvalComparison(comparison.id));
  const setDefault = useSetDefaultRoute();
  const { provider, model, thinkingLevel } = entry;
  return (
    <>
      {apply.isError || setDefault.isError ? (
        <span role="alert" className="mr-auto text-xs text-error-foreground">
          {(apply.error ?? setDefault.error)?.message}
        </span>
      ) : null}
      {provider && model && thinkingLevel ? (
        <Button
          variant="outline"
          size="sm"
          disabled={setDefault.isPending || setDefault.isSuccess}
          onClick={() =>
            setDefault.mutate({ stage: comparison.stage, provider, model, thinkingLevel })
          }
        >
          {setDefault.isSuccess ? "Default route" : "Set as default route"}
        </Button>
      ) : null}
      {comparison.applicationId ? (
        comparison.appliedAt ? (
          <Badge variant="matched">
            <Check className="size-3" aria-hidden="true" />
            Applied
          </Badge>
        ) : (
          <Button size="sm" disabled={apply.isPending} onClick={() => apply.mutate(undefined)}>
            {apply.isPending ? "Applying" : "Apply to application"}
          </Button>
        )
      ) : null}
    </>
  );
}

function ComparisonResults({ comparison }: { comparison: EvalComparisonDetail }) {
  const vote = useComparisonAction(comparison.id, (winnerEntryId: string) =>
    voteEvalComparison(comparison.id, { winnerEntryId }),
  );
  const masked = isMasked(comparison);
  const voted = comparison.winnerEntryId !== null;
  const settled = comparison.entries.every(
    (entry) => entry.status === "succeeded" || entry.status === "failed",
  );
  return (
    <div className="flex h-full flex-col gap-3 p-4">
      {vote.isError ? (
        <p role="alert" className="text-xs text-error-foreground">
          {vote.error.message}
        </p>
      ) : null}
      <div
        className={cn(
          "grid min-h-0 flex-1 gap-3",
          comparison.entries.length === 3 ? "lg:grid-cols-3" : "md:grid-cols-2",
        )}
      >
        {comparison.entries.map((entry) => {
          const isWinner = comparison.winnerEntryId === entry.id;
          return (
            <ArenaEntryCard
              key={entry.id}
              comparisonId={comparison.id}
              stage={comparison.stage}
              entry={entry}
              masked={masked}
              isWinner={isWinner}
              dimmed={voted && !isWinner}
              footer={
                isWinner ? (
                  <WinnerActions comparison={comparison} entry={entry} />
                ) : voted ? null : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!settled || entry.status !== "succeeded" || vote.isPending}
                    onClick={() => vote.mutate(entry.id)}
                  >
                    Pick as winner
                  </Button>
                )
              }
            />
          );
        })}
      </div>
    </div>
  );
}

function ComparisonView({ comparisonId, onClose }: { comparisonId: string; onClose: () => void }) {
  const query = useQuery({
    queryKey: queryKeys.evalComparison(comparisonId),
    queryFn: () => fetchEvalComparison(comparisonId),
  });
  const reveal = useComparisonAction(comparisonId, () => revealEvalComparison(comparisonId));
  const comparison = query.data?.comparison;
  return (
    <EvalDialog
      label="Blind Arena"
      size="full"
      onClose={onClose}
      title={comparison ? `${comparison.code} · ${comparison.targetLabel}` : "Comparison"}
      subtitle={
        comparison
          ? [
              EVAL_STAGE_META[comparison.stage].label,
              comparison.blindMode ? "Blind" : "Open",
              comparison.status === "running" || comparison.status === "queued" ? "Running" : null,
            ]
              .filter(Boolean)
              .join(" · ")
          : null
      }
      actions={
        comparison && isMasked(comparison) ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={reveal.isPending}
            onClick={() => reveal.mutate(undefined)}
          >
            <Eye className="size-3.5" aria-hidden="true" />
            Reveal models
          </Button>
        ) : null
      }
    >
      {comparison ? (
        <ComparisonResults comparison={comparison} />
      ) : query.isError ? (
        <div className="p-5">
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Retry comparison
          </Button>
        </div>
      ) : (
        <div className="grid gap-3 p-4 md:grid-cols-2">
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
        </div>
      )}
    </EvalDialog>
  );
}

export function BlindArenaDialog({
  comparisonId,
  stage,
  compareAppId,
  targetOptions,
  onOpenComparison,
  onClose,
}: {
  comparisonId: string | undefined;
  stage: EvalStage;
  compareAppId: string | undefined;
  targetOptions: readonly EvalTargetOption[];
  onOpenComparison: (comparisonId: string) => void;
  onClose: () => void;
}) {
  if (comparisonId) {
    return <ComparisonView comparisonId={comparisonId} onClose={onClose} />;
  }
  return (
    <EvalDialog
      label="Compare models"
      size="lg"
      onClose={onClose}
      title="Compare models"
      subtitle="Run the same input through 2 or 3 models or prompts and pick the best output."
    >
      <ArenaSetup
        initialStage={stage}
        compareAppId={compareAppId}
        targetOptions={targetOptions}
        onCreated={(comparison) => onOpenComparison(comparison.id)}
      />
    </EvalDialog>
  );
}
