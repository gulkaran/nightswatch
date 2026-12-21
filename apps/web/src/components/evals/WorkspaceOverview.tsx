import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { countOf } from "@/lib/plural";
import type {
  EvalDashboardResponse,
  EvalStage,
  EvalStageReportCard,
  EvalUntestedStage,
} from "@nightswatch/shared";
import { ArrowRight, Plus } from "lucide-react";
import {
  EvalCard,
  GradePill,
  MetricBar,
  RegressionPill,
  ScoreRing,
  SectionHeading,
  Sparkline,
  StageOrb,
} from "./EvalPrimitives";
import { formatPercent, isEvalStage } from "./eval-meta";

export function WorkspaceGradeCard({
  workspace,
}: {
  workspace: EvalDashboardResponse["workspace"];
}) {
  return (
    <EvalCard
      aria-label="Workspace grade"
      className="grid items-center gap-6 bg-linear-to-br from-info-surface/70 via-transparent to-transparent p-5 @3xl:grid-cols-[auto_1fr_auto]"
    >
      <div className="flex items-center gap-4">
        <ScoreRing score={workspace.overallScore} />
        <div>
          <div className="text-3xl font-semibold tracking-tight">{workspace.grade ?? "—"}</div>
          <p className="text-xs text-muted-foreground">
            {workspace.runCount === 0
              ? "Run a dataset to grade your workspace"
              : `Workspace grade across ${countOf(workspace.datasetCount, "dataset")}`}
          </p>
        </div>
      </div>
      <div className="grid gap-4 @lg:grid-cols-3 @3xl:px-4">
        <MetricBar label="Task success" value={workspace.taskSuccess} />
        <MetricBar label="Compliance" value={workspace.compliance} />
        <MetricBar label="Efficiency" value={workspace.efficiency} />
      </div>
      <dl className="flex gap-8 @3xl:flex-col @3xl:gap-3 @3xl:border-l @3xl:border-border @3xl:pl-6">
        <div>
          <dt className="sr-only">Regressions</dt>
          <dd
            className={cn(
              "text-xl font-semibold tabular-nums",
              workspace.regressionsCount > 0 ? "text-error-foreground" : "text-success-foreground",
            )}
          >
            {workspace.regressionsCount}
          </dd>
          <dd className="text-xs text-muted-foreground">Regressions vs previous run</dd>
        </div>
        <div>
          <dt className="sr-only">Evaluation runs</dt>
          <dd className="text-xl font-semibold tabular-nums">{workspace.runCount}</dd>
          <dd className="text-xs text-muted-foreground">
            Evaluation runs · {countOf(workspace.datasetCount, "dataset")}
          </dd>
        </div>
      </dl>
    </EvalCard>
  );
}

function StageReportCard({
  card,
  onOpenDataset,
}: {
  card: EvalStageReportCard;
  onOpenDataset: (datasetId: string) => void;
}) {
  return (
    <EvalCard aria-label={`${card.label} report card`} className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <StageOrb stage={card.stage} className="size-10" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold">{card.label}</h3>
          <p className="truncate text-xs text-muted-foreground">
            {card.code} · {card.activeRoute.model}
          </p>
        </div>
        <GradePill grade={card.grade} />
      </div>
      <div className="grid grid-cols-2 gap-x-5 gap-y-3">
        <MetricBar label="Score" value={card.overallScore} />
        <MetricBar label="Success" value={card.taskSuccess} />
        <MetricBar label="Compliance" value={card.compliance} />
        <MetricBar label="Efficiency" value={card.efficiency} />
      </div>
      <div className="flex items-center gap-3 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
        {card.trend.length > 1 ? (
          <Sparkline values={card.trend} />
        ) : (
          <span className="flex-1">One run so far</span>
        )}
        <span className="shrink-0 tabular-nums">{countOf(card.runCount, "run")}</span>
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-2">
          <RegressionPill count={card.regressionsCount} />
          {card.implicitAcceptRate !== null ? (
            <span className="text-muted-foreground" title="Accepted without edits in real use">
              Accept-as-is {formatPercent(card.implicitAcceptRate)}
            </span>
          ) : null}
        </span>
        {card.latestDatasetId && card.latestDatasetName ? (
          <button
            type="button"
            onClick={() => onOpenDataset(card.latestDatasetId as string)}
            className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground"
          >
            {card.latestDatasetName}
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </EvalCard>
  );
}

export function StageReportCards({
  cards,
  onOpenDataset,
}: {
  cards: readonly EvalStageReportCard[];
  onOpenDataset: (datasetId: string) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <div className="space-y-3">
      <SectionHeading title="Stage report cards" caption="Latest results per tested stage" />
      <div className="grid gap-4 @2xl:grid-cols-2 @4xl:grid-cols-3">
        {cards.map((card) => (
          <StageReportCard key={card.stage} card={card} onOpenDataset={onOpenDataset} />
        ))}
      </div>
    </div>
  );
}

function UntestedChip({
  stage,
  onAdd,
}: {
  stage: EvalUntestedStage;
  onAdd: (stage: EvalStage) => void;
}) {
  const evalStage = stage.canCreateDataset && isEvalStage(stage.stage) ? stage.stage : null;
  const chip = (
    <>
      <StageOrb stage={stage.stage} className="size-6" />
      <span className="flex-1 truncate">{stage.label}</span>
      <Plus className="size-4 text-muted-foreground" aria-hidden="true" />
    </>
  );
  const chipClass =
    "flex items-center gap-3 rounded-lg bg-muted/60 px-3 py-2 text-left text-[13px]";
  if (evalStage) {
    return (
      <button
        type="button"
        aria-label={`Add tests for ${stage.label}`}
        className={cn(chipClass, "cursor-pointer hover:bg-accent")}
        onClick={() => onAdd(evalStage)}
      >
        {chip}
      </button>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-disabled="true"
          aria-label={`${stage.label} can't be evaluated yet`}
          className={cn(chipClass, "cursor-not-allowed opacity-55")}
        >
          {chip}
        </button>
      </TooltipTrigger>
      <TooltipContent>Evaluations don't cover this stage yet</TooltipContent>
    </Tooltip>
  );
}

export function UntestedStagesCard({
  stages,
  onAdd,
}: {
  stages: readonly EvalUntestedStage[];
  onAdd: (stage: EvalStage) => void;
}) {
  if (stages.length === 0) return null;
  return (
    <EvalCard aria-label="Not tested yet" className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold">Not tested yet</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {countOf(stages.length, "stage")} {stages.length === 1 ? "has" : "have"} no evaluation
          dataset. Pick one to add tests.
        </p>
      </div>
      <TooltipProvider delayDuration={150}>
        <div className="grid gap-2 @xl:grid-cols-2 @4xl:grid-cols-4">
          {stages.map((stage) => (
            <UntestedChip key={stage.stage} stage={stage} onAdd={onAdd} />
          ))}
        </div>
      </TooltipProvider>
    </EvalCard>
  );
}
