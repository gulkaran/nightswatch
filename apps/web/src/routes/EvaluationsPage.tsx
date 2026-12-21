import { DatasetCards } from "@/components/evals/DatasetCards";
import { DatasetDetailDialog, NewDatasetDialog } from "@/components/evals/DatasetDialogs";
import { EvalCard } from "@/components/evals/EvalPrimitives";
import { Leaderboard } from "@/components/evals/Leaderboard";
import { RunDetailDialog, RunsTable } from "@/components/evals/RunsTable";
import {
  StageReportCards,
  UntestedStagesCard,
  WorkspaceGradeCard,
} from "@/components/evals/WorkspaceOverview";
import { BlindArenaDialog } from "@/components/evals/arena/BlindArenaDialog";
import { ComparisonsList } from "@/components/evals/arena/ComparisonsList";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchEvalDashboard, queryKeys, runEvalDataset } from "@/lib/api";
import type { EvalStage } from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { FlaskConical, ListChecks, Plus, Swords, Trophy } from "lucide-react";
import { useState } from "react";

const route = getRouteApi("/agents/evaluations");

type Overlay =
  | { kind: "new-dataset"; stage: EvalStage }
  | { kind: "dataset"; datasetId: string }
  | { kind: "run"; runId: string };

type Tab = "runs" | "arena" | "leaderboard";

const TABS = [
  { id: "runs", label: "Evaluation runs", icon: ListChecks },
  { id: "arena", label: "Blind Arena", icon: Swords },
  { id: "leaderboard", label: "Model leaderboard", icon: Trophy },
] as const;

export function EvaluationsPage() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const queryClient = useQueryClient();
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [tab, setTab] = useState<Tab>("runs");
  const dashboard = useQuery({
    queryKey: queryKeys.evalDashboard,
    queryFn: () => fetchEvalDashboard(),
  });
  const quickRun = useMutation({
    mutationFn: (datasetId: string) => runEvalDataset(datasetId, {}),
    onSuccess: ({ run }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.evalDashboard });
      setOverlay({ kind: "run", runId: run.id });
    },
  });

  const arenaOpen = Boolean(search.comparisonId || search.compareAppId || search.stage);
  const openArena = (next: { comparisonId?: string; stage?: EvalStage }) =>
    void navigate({ search: next });
  const closeArena = () => void navigate({ search: {} });
  const closeOverlay = () => setOverlay(null);
  const data = dashboard.data;

  return (
    <div className="@container mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">Evaluations</h1>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Test datasets and blind model comparisons across pipeline stages.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => openArena({ stage: "tailor_resume" })}>
            <FlaskConical className="size-3.5" aria-hidden="true" />
            Compare models
          </Button>
          <Button onClick={() => setOverlay({ kind: "new-dataset", stage: "tailor_resume" })}>
            <Plus className="size-3.5" aria-hidden="true" />
            New dataset
          </Button>
        </div>
      </header>

      {data ? (
        <>
          <WorkspaceGradeCard workspace={data.workspace} />
          <StageReportCards
            cards={data.stageCards}
            onOpenDataset={(datasetId) => setOverlay({ kind: "dataset", datasetId })}
          />
          <UntestedStagesCard
            stages={data.untestedStages}
            onAdd={(stage) => setOverlay({ kind: "new-dataset", stage })}
          />
          <DatasetCards
            datasets={data.datasets}
            runningDatasetId={quickRun.isPending ? (quickRun.variables ?? null) : null}
            onOpen={(datasetId) => setOverlay({ kind: "dataset", datasetId })}
            onRun={(datasetId) => quickRun.mutate(datasetId)}
          />
          {quickRun.isError ? (
            <p role="alert" className="text-xs text-error-foreground">
              {quickRun.error.message}
            </p>
          ) : null}
          <EvalCard className="space-y-3">
            <SegmentedTabs label="Evaluation views" tabs={TABS} value={tab} onChange={setTab} />
            {tab === "runs" ? (
              <RunsTable
                runs={data.recentRuns}
                onOpen={(runId) => setOverlay({ kind: "run", runId })}
              />
            ) : tab === "arena" ? (
              <ComparisonsList
                comparisons={data.recentComparisons}
                onOpen={(comparisonId) => openArena({ comparisonId })}
                onNew={() => openArena({ stage: "tailor_resume" })}
              />
            ) : (
              <Leaderboard rows={data.leaderboard} />
            )}
          </EvalCard>
        </>
      ) : dashboard.isError ? (
        <Button variant="outline" size="sm" onClick={() => void dashboard.refetch()}>
          Retry evaluations
        </Button>
      ) : (
        <div className="space-y-4">
          <Skeleton className="h-32" />
          <div className="grid gap-4 @2xl:grid-cols-3">
            <Skeleton className="h-60" />
            <Skeleton className="h-60" />
            <Skeleton className="h-60" />
          </div>
        </div>
      )}

      {overlay?.kind === "new-dataset" ? (
        <NewDatasetDialog
          initialStage={overlay.stage}
          targetOptions={data?.targetOptions ?? []}
          onClose={closeOverlay}
        />
      ) : null}
      {overlay?.kind === "dataset" ? (
        <DatasetDetailDialog
          datasetId={overlay.datasetId}
          onClose={closeOverlay}
          onOpenRun={(runId) => setOverlay({ kind: "run", runId })}
        />
      ) : null}
      {overlay?.kind === "run" ? (
        <RunDetailDialog runId={overlay.runId} onClose={closeOverlay} />
      ) : null}
      {arenaOpen ? (
        <BlindArenaDialog
          comparisonId={search.comparisonId}
          stage={search.stage ?? "tailor_resume"}
          compareAppId={search.compareAppId}
          targetOptions={data?.targetOptions ?? []}
          onOpenComparison={(comparisonId) => openArena({ comparisonId })}
          onClose={closeArena}
        />
      ) : null}
    </div>
  );
}
