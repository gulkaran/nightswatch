import { ResumeScorePill } from "@/components/ResumeScorePill";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchEvalRun, queryKeys } from "@/lib/api";
import { cn } from "@/lib/cn";
import { countOf } from "@/lib/plural";
import { formatCompactTokens } from "@/lib/tokens";
import type { EvalRunCaseDetail, EvalRunStatus, EvalRunSummary } from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { GradePill, MetricBar, ModelLabel } from "./EvalPrimitives";
import { formatDuration, formatScore, formatStarted, formatUsd } from "./eval-meta";

const STATUS_BADGE: Record<
  EvalRunStatus,
  { label: string; variant: "secondary" | "info" | "missing" | "matched" }
> = {
  queued: { label: "Queued", variant: "secondary" },
  running: { label: "Running", variant: "info" },
  failed: { label: "Failed", variant: "missing" },
  succeeded: { label: "Done", variant: "matched" },
};

export function RunStatusBadge({ status }: { status: EvalRunStatus }) {
  const { label, variant } = STATUS_BADGE[status];
  return <Badge variant={variant}>{label}</Badge>;
}

const HEAD = "px-3 py-2 text-left font-normal whitespace-nowrap";
const CELL = "px-3 py-2.5 whitespace-nowrap";

export function RunsTable({
  runs,
  onOpen,
}: {
  runs: readonly EvalRunSummary[];
  onOpen: (runId: string) => void;
}) {
  if (runs.length === 0) {
    return <p className="px-1 py-6 text-sm text-muted-foreground">No evaluation runs yet.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table aria-label="Evaluation runs" className="w-full text-[13px] tabular-nums">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b border-border">
            <th scope="col" className={HEAD}>
              Run
            </th>
            <th scope="col" className={HEAD}>
              Dataset
            </th>
            <th scope="col" className={HEAD}>
              Model
            </th>
            <th scope="col" className={HEAD}>
              Started
            </th>
            <th scope="col" className={cn(HEAD, "text-right")}>
              Passed
            </th>
            <th scope="col" className={cn(HEAD, "text-right")}>
              Violations
            </th>
            <th scope="col" className={cn(HEAD, "text-right")}>
              Regressions
            </th>
            <th scope="col" className={cn(HEAD, "text-right")}>
              Duration
            </th>
            <th scope="col" className={cn(HEAD, "text-right")}>
              Cost
            </th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr
              key={run.id}
              tabIndex={0}
              aria-label={`Open ${run.runCode}`}
              onClick={() => onOpen(run.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onOpen(run.id);
                }
              }}
              className="cursor-pointer border-b border-border/60 last:border-0 hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none"
            >
              <td className={cn(CELL, "font-medium")}>{run.runCode}</td>
              <td className={cn(CELL, "max-w-64 truncate")}>
                {run.datasetName}
                <span className="text-muted-foreground"> · v{run.datasetVersion}</span>
              </td>
              <td className={cn(CELL, "max-w-56")}>
                <ModelLabel
                  provider={run.provider}
                  model={run.model}
                  thinkingLevel={run.thinkingLevel}
                />
              </td>
              <td className={cn(CELL, "text-muted-foreground")}>{formatStarted(run.startedAt)}</td>
              <td className={cn(CELL, "text-right")}>
                {run.status === "succeeded" ? (
                  `${run.passedCount}/${run.totalCases}`
                ) : (
                  <RunStatusBadge status={run.status} />
                )}
              </td>
              <td className={cn(CELL, "text-right")}>{run.violationsCount}</td>
              <td
                className={cn(
                  CELL,
                  "text-right",
                  run.regressionsCount > 0 && "font-medium text-error-foreground",
                )}
              >
                {run.regressionsCount}
              </td>
              <td className={cn(CELL, "text-right")}>{formatDuration(run.durationMs)}</td>
              <td className={cn(CELL, "text-right")}>{formatUsd(run.costUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TokenLine({
  input,
  cached,
  output,
  costUsd,
  durationMs,
}: {
  input: number;
  cached: number;
  output: number;
  costUsd: number | null;
  durationMs: number;
}) {
  return (
    <p className="text-2xs text-muted-foreground tabular-nums">
      {formatCompactTokens(input)} in · {formatCompactTokens(cached)} cached ·{" "}
      {formatCompactTokens(output)} out · {formatUsd(costUsd)} · {formatDuration(durationMs)}
    </p>
  );
}

function CaseRow({ result }: { result: EvalRunCaseDetail }) {
  const [open, setOpen] = useState(!result.passed);
  return (
    <li className="rounded-lg border border-border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left text-[13px]"
      >
        <Badge variant={result.passed ? "matched" : "missing"}>
          {result.passed ? "Pass" : "Fail"}
        </Badge>
        <span className="min-w-0 flex-1 truncate font-medium">{result.caseLabel}</span>
        {result.resumeScore ? <ResumeScorePill resumeScore={result.resumeScore} /> : null}
        {result.regressed ? <Badge variant="missing">Regressed</Badge> : null}
        <span className="tabular-nums">{formatScore(result.score?.overallScore ?? null)}</span>
        <ChevronDown
          className={cn(
            "size-3.5 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div className="space-y-2.5 border-t border-border px-3 py-2.5">
          {result.error ? (
            <p className="rounded-md bg-error-surface px-2 py-1.5 text-xs text-error-foreground">
              {result.error}
            </p>
          ) : null}
          {result.score ? <CheckList checks={result.score.checks} /> : null}
          <TokenLine
            input={result.inputTokens}
            cached={result.cachedInputTokens}
            output={result.outputTokens}
            costUsd={result.costUsd}
            durationMs={result.durationMs}
          />
        </div>
      ) : null}
    </li>
  );
}

export function CheckList({
  checks,
}: { checks: NonNullable<EvalRunCaseDetail["score"]>["checks"] }) {
  return (
    <ul aria-label="Checks" className="space-y-1.5">
      {checks.map((check) => (
        <li key={check.id} className="flex items-start gap-2 text-xs">
          <Badge variant={check.passed ? "matched" : "missing"} className="mt-px shrink-0">
            {check.passed ? "Pass" : "Fail"}
          </Badge>
          <span className="min-w-0 flex-1">
            <span className="font-medium">{check.label}</span>
            {check.detail ? <span className="text-muted-foreground"> · {check.detail}</span> : null}
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {check.score.toFixed(0)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function RunDetailDialog({ runId, onClose }: { runId: string; onClose: () => void }) {
  const query = useQuery({
    queryKey: queryKeys.evalRun(runId),
    queryFn: () => fetchEvalRun(runId),
  });
  const run = query.data?.run;
  return (
    <Dialog
      label="Run detail"
      size="lg"
      onClose={onClose}
      title={run ? `${run.runCode} · ${run.datasetName}` : "Run"}
      subtitle={
        run ? (
          <ModelLabel provider={run.provider} model={run.model} thinkingLevel={run.thinkingLevel} />
        ) : null
      }
    >
      {query.data && run ? (
        <div className="space-y-5 p-5">
          <div className="flex flex-wrap items-center gap-5">
            <GradePill grade={run.grade} className="size-12 text-lg" />
            <div className="grid min-w-64 flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
              <MetricBar label="Score" value={run.overallScore} />
              <MetricBar label="Success" value={run.taskSuccess} />
              <MetricBar label="Compliance" value={run.compliance} />
              <MetricBar label="Efficiency" value={run.efficiency} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <RunStatusBadge status={run.status} />
            <span className="tabular-nums">
              {run.passedCount}/{run.totalCases} passed ·{" "}
              {countOf(run.violationsCount, "violation")} ·{" "}
              {countOf(run.regressionsCount, "regression")}
            </span>
            <span className="text-muted-foreground">Prompt {run.promptLabel}</span>
          </div>
          <TokenLine
            input={run.inputTokens}
            cached={run.cachedInputTokens}
            output={run.outputTokens}
            costUsd={run.costUsd}
            durationMs={run.durationMs}
          />
          {run.error ? (
            <p className="rounded-md bg-error-surface px-2 py-1.5 text-xs text-error-foreground">
              {run.error}
            </p>
          ) : null}
          <ul aria-label="Cases" className="space-y-2">
            {query.data.cases.map((result) => (
              <CaseRow key={result.id} result={result} />
            ))}
          </ul>
        </div>
      ) : query.isError ? (
        <div className="p-5">
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Retry run
          </Button>
        </div>
      ) : (
        <div className="space-y-3 p-5">
          <Skeleton className="h-12" />
          <Skeleton className="h-40" />
        </div>
      )}
    </Dialog>
  );
}
