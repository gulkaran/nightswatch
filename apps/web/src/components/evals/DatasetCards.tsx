import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import type { EvalDatasetCaseDot, EvalDatasetSummary } from "@nightswatch/shared";
import { Play } from "lucide-react";
import { EvalCard, SectionHeading, StageOrb } from "./EvalPrimitives";
import { formatAgo, formatPercent } from "./eval-meta";

function CaseDot({ dot }: { dot: EvalDatasetCaseDot }) {
  const verdict = dot.passed ? "passed" : "failed";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`${dot.label} ${verdict}`}
          data-verdict={verdict}
          className={cn(
            "size-3 cursor-default rounded-[3px] focus-visible:outline-2 focus-visible:outline-ring",
            dot.passed ? "bg-primary/55" : "bg-error",
            dot.regressed && "ring-2 ring-error/35 ring-offset-1 ring-offset-background",
          )}
        />
      </TooltipTrigger>
      <TooltipContent className="space-y-0.5">
        <div className="font-medium">{dot.label}</div>
        <div className="text-muted-foreground tabular-nums">
          Score {dot.score.toFixed(1)} · {verdict}
          {dot.regressed ? " · regressed" : ""}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function DatasetCard({
  dataset,
  running,
  onOpen,
  onRun,
}: {
  dataset: EvalDatasetSummary;
  running: boolean;
  onOpen: () => void;
  onRun: () => void;
}) {
  return (
    <EvalCard aria-label={dataset.name} className="flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <StageOrb stage={dataset.stage} className="mt-0.5 size-6" />
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 flex-1 cursor-pointer text-left hover:[&>h3]:underline"
        >
          <h3 className="truncate text-sm font-semibold">{dataset.name}</h3>
          <p className="truncate text-xs text-muted-foreground">
            {dataset.code} · v{dataset.version} · {dataset.caseCount} cases
          </p>
        </button>
        <span className="text-xl font-semibold tabular-nums tracking-tight">
          {formatPercent(dataset.passRate)}
        </span>
      </div>
      {dataset.latestCaseDots.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {dataset.latestCaseDots.map((dot) => (
            <CaseDot key={dot.caseId} dot={dot} />
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Not run yet</p>
      )}
      <div className="mt-auto flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {dataset.latestRunAt ? `Last run ${formatAgo(dataset.latestRunAt)}` : "Never run"}
        </span>
        <span className="flex items-center gap-2">
          {dataset.latestRunId ? (
            <span className="tabular-nums">
              {dataset.passedCount}/{dataset.caseCount} passed
            </span>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            disabled={running}
            aria-label={`Run ${dataset.name}`}
            onClick={onRun}
          >
            <Play className="size-3" aria-hidden="true" />
            {running ? "Starting" : "Run"}
          </Button>
        </span>
      </div>
    </EvalCard>
  );
}

export function DatasetCards({
  datasets,
  runningDatasetId,
  onOpen,
  onRun,
}: {
  datasets: readonly EvalDatasetSummary[];
  runningDatasetId: string | null;
  onOpen: (datasetId: string) => void;
  onRun: (datasetId: string) => void;
}) {
  return (
    <div className="space-y-3">
      <SectionHeading title="Datasets" caption="Each dot is one test case from the latest run" />
      {datasets.length === 0 ? (
        <EvalCard className="text-sm text-muted-foreground">
          No datasets yet. Create one to start grading a stage.
        </EvalCard>
      ) : (
        <TooltipProvider delayDuration={0}>
          <div className="grid gap-4 @2xl:grid-cols-2 @4xl:grid-cols-3">
            {datasets.map((dataset) => (
              <DatasetCard
                key={dataset.id}
                dataset={dataset}
                running={runningDatasetId === dataset.id}
                onOpen={() => onOpen(dataset.id)}
                onRun={() => onRun(dataset.id)}
              />
            ))}
          </div>
        </TooltipProvider>
      )}
    </div>
  );
}
