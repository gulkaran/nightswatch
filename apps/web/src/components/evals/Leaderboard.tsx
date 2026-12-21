import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { EvalModelLeaderboardRow, EvalStage } from "@nightswatch/shared";
import { useState } from "react";
import { ModelLabel } from "./EvalPrimitives";
import {
  EVAL_STAGES,
  EVAL_STAGE_META,
  formatDuration,
  formatPercent,
  formatScore,
  formatUsd,
} from "./eval-meta";
import { useSetDefaultRoute } from "./use-set-default-route";

const HEAD = "px-3 py-2 text-left font-normal whitespace-nowrap";
const CELL = "px-3 py-2.5 whitespace-nowrap";

function rowKey(row: EvalModelLeaderboardRow) {
  return `${row.stage}:${row.provider}:${row.model}:${row.thinkingLevel}`;
}

export function Leaderboard({ rows }: { rows: readonly EvalModelLeaderboardRow[] }) {
  const stages = EVAL_STAGES.filter((stage) => rows.some((row) => row.stage === stage));
  const [stage, setStage] = useState<EvalStage | undefined>(stages[0]);
  const setDefault = useSetDefaultRoute();
  const activeStage = stage && stages.includes(stage) ? stage : stages[0];

  if (!activeStage) {
    return (
      <p className="px-1 py-6 text-sm text-muted-foreground">
        Run a dataset or a comparison to rank models.
      </p>
    );
  }
  const stageRows = rows
    .filter((row) => row.stage === activeStage)
    .toSorted((a, b) => (b.avgScore ?? -1) - (a.avgScore ?? -1));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {stages.map((value) => (
          <Button
            key={value}
            size="sm"
            variant={value === activeStage ? "secondary" : "ghost"}
            aria-pressed={value === activeStage}
            onClick={() => setStage(value)}
          >
            {EVAL_STAGE_META[value].label}
          </Button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table aria-label="Model leaderboard" className="w-full text-[13px] tabular-nums">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className={HEAD}>
                Model
              </th>
              <th scope="col" className={cn(HEAD, "text-right")}>
                Eval score
              </th>
              <th scope="col" className={cn(HEAD, "text-right")}>
                Arena wins
              </th>
              <th scope="col" className={cn(HEAD, "text-right")}>
                Accept as-is
              </th>
              <th scope="col" className={cn(HEAD, "text-right")}>
                Avg cost
              </th>
              <th scope="col" className={cn(HEAD, "text-right")}>
                Avg latency
              </th>
              <th scope="col" className={HEAD}>
                <span className="sr-only">Route</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {stageRows.map((row) => {
              const pending =
                setDefault.isPending &&
                setDefault.variables?.model === row.model &&
                setDefault.variables.provider === row.provider &&
                setDefault.variables.thinkingLevel === row.thinkingLevel;
              return (
                <tr key={rowKey(row)} className="border-b border-border/60 last:border-0">
                  <th scope="row" className={cn(CELL, "text-left font-medium")}>
                    <ModelLabel
                      provider={row.provider}
                      model={row.model}
                      thinkingLevel={row.thinkingLevel}
                    />
                  </th>
                  <td className={cn(CELL, "text-right")}>
                    {formatScore(row.avgScore)}
                    {row.grade ? (
                      <span className="ml-1.5 text-muted-foreground">{row.grade}</span>
                    ) : null}
                    <div className="text-2xs text-muted-foreground">{row.evalRuns} runs</div>
                  </td>
                  <td className={cn(CELL, "text-right")}>
                    {formatPercent(row.arenaWinRate)}
                    <div className="text-2xs text-muted-foreground">
                      {row.arenaWins}/{row.arenaMatches}
                    </div>
                  </td>
                  <td className={cn(CELL, "text-right")}>
                    {formatPercent(row.acceptAsIsRate)}
                    <div className="text-2xs text-muted-foreground">
                      {row.avgFollowUpEdits === null
                        ? `${row.productionSamples} samples`
                        : `${row.avgFollowUpEdits.toFixed(1)} edits avg`}
                    </div>
                  </td>
                  <td className={cn(CELL, "text-right")}>{formatUsd(row.avgCostUsd)}</td>
                  <td className={cn(CELL, "text-right")}>{formatDuration(row.avgDurationMs)}</td>
                  <td className={cn(CELL, "text-right")}>
                    {row.isDefaultRoute ? (
                      <Badge variant="info">Default</Badge>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={setDefault.isPending}
                        aria-label={`Set ${row.model} as default for ${EVAL_STAGE_META[row.stage].label}`}
                        onClick={() =>
                          setDefault.mutate({
                            stage: row.stage,
                            provider: row.provider,
                            model: row.model,
                            thinkingLevel: row.thinkingLevel,
                          })
                        }
                      >
                        {pending ? "Saving" : "Set default"}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {setDefault.isError ? (
        <p role="alert" className="text-xs text-error-foreground">
          {setDefault.error.message}
        </p>
      ) : null}
    </div>
  );
}
