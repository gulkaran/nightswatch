import { Badge } from "@/components/ui/badge";
import type { ResumeScoreComparison } from "@nightswatch/shared";
import { ArrowRight } from "lucide-react";

export function ResumeScorePill({ resumeScore }: { resumeScore: ResumeScoreComparison }) {
  const delta = resumeScore.after - resumeScore.before;
  const tooltip = `Programmatic match: ${resumeScore.before} -> ${resumeScore.after} · Skills ${resumeScore.beforeBreakdown.skills} -> ${resumeScore.afterBreakdown.skills} · Relevance ${resumeScore.beforeBreakdown.relevance} -> ${resumeScore.afterBreakdown.relevance}`;

  return (
    <Badge
      variant={delta > 0 ? "matched" : delta < 0 ? "stretch" : "secondary"}
      title={tooltip}
      aria-label={`Resume match score ${resumeScore.before} to ${resumeScore.after}${delta !== 0 ? ` (${delta > 0 ? `+${delta}` : delta})` : ""}`}
      className="gap-1 tabular-nums"
    >
      <span>{resumeScore.before}</span>
      <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{resumeScore.after}</span>
      {delta !== 0 ? <span className="opacity-80">({delta > 0 ? `+${delta}` : delta})</span> : null}
    </Badge>
  );
}
