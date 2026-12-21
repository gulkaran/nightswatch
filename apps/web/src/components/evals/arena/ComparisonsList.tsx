import { Button } from "@/components/ui/button";
import type { EvalComparisonSummary } from "@nightswatch/shared";
import { Swords } from "lucide-react";
import { StageOrb } from "../EvalPrimitives";
import { RunStatusBadge } from "../RunsTable";
import { EVAL_STAGE_META, formatAgo } from "../eval-meta";

function verdict(comparison: EvalComparisonSummary) {
  if (comparison.status !== "succeeded") return null;
  if (comparison.winnerEntryId === null) return "Awaiting your vote";
  return `Winner ${comparison.winnerModel ?? `Candidate ${comparison.winnerLabel}`}`;
}

export function ComparisonsList({
  comparisons,
  onOpen,
  onNew,
}: {
  comparisons: readonly EvalComparisonSummary[];
  onOpen: (comparisonId: string) => void;
  onNew: () => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Same input, 2 or 3 models, names hidden until you vote.
        </p>
        <Button variant="outline" size="sm" onClick={onNew}>
          <Swords className="size-3.5" aria-hidden="true" />
          New comparison
        </Button>
      </div>
      {comparisons.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">No comparisons yet.</p>
      ) : (
        <ul aria-label="Recent comparisons" className="divide-y divide-border/60">
          {comparisons.map((comparison) => (
            <li key={comparison.id}>
              <button
                type="button"
                onClick={() => onOpen(comparison.id)}
                className="flex w-full cursor-pointer items-center gap-3 px-1 py-2.5 text-left text-[13px] hover:bg-accent/50"
              >
                <StageOrb stage={comparison.stage} className="size-5" />
                <span className="w-20 shrink-0 font-medium tabular-nums">{comparison.code}</span>
                <span className="min-w-0 flex-1 truncate">
                  {comparison.targetLabel}
                  <span className="text-muted-foreground">
                    {" "}
                    · {EVAL_STAGE_META[comparison.stage].label} · {comparison.contenderCount} models
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {verdict(comparison) ?? <RunStatusBadge status={comparison.status} />}
                </span>
                <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">
                  {formatAgo(comparison.createdAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
