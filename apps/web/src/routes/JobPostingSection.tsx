import { Badge } from "@/components/ui/badge";
import { buildHighlightSegments } from "@/lib/highlight";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import type { KeywordMatchKind } from "@nightswatch/shared";
import { CheckCircle2, XCircle } from "lucide-react";
import { useMemo } from "react";

function getHighlightClass(kind: KeywordMatchKind): string {
  switch (kind) {
    case "extracted":
      return "rounded-[3px] border border-info/30 bg-info-surface px-1 py-0.5 text-info-foreground";
    case "matched":
      return "rounded-[3px] border border-success/30 bg-success-surface px-1 py-0.5 text-success-foreground";
    case "missing":
      return "rounded-[3px] border border-error/30 bg-error-surface px-1 py-0.5 text-error-foreground";
    case "stretch":
      return "rounded-[3px] border border-warning/30 bg-warning-surface px-1 py-0.5 text-warning-foreground";
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

export function JobPostingSection() {
  const { jobPosting } = useApplicationDetail();

  const segments = useMemo(
    () => buildHighlightSegments(jobPosting.description, jobPosting.keywordSpans),
    [jobPosting.description, jobPosting.keywordSpans],
  );

  const counts = useMemo(() => {
    let extracted = 0;
    let matched = 0;
    let missing = 0;
    let stretch = 0;
    for (const span of jobPosting.keywordSpans) {
      switch (span.kind) {
        case "extracted":
          extracted += 1;
          break;
        case "matched":
          matched += 1;
          break;
        case "missing":
          missing += 1;
          break;
        case "stretch":
          stretch += 1;
          break;
        default: {
          const _exhaustive: never = span.kind;
          void _exhaustive;
        }
      }
    }
    return { extracted, matched, missing, stretch };
  }, [jobPosting.keywordSpans]);

  const passedFilter = jobPosting.filterVerdict === "passed";

  return (
    <article className="space-y-5 rounded-xl border border-border bg-card p-6">
      <header className="space-y-2 border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-muted-foreground">{jobPosting.company}</p>
            <h1 className="text-[20px] font-semibold tracking-tight text-foreground">
              {jobPosting.title}
            </h1>
          </div>
          <Badge variant={passedFilter ? "matched" : "missing"} className="gap-1">
            {passedFilter ? (
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            ) : (
              <XCircle className="h-3 w-3" aria-hidden="true" />
            )}
            {passedFilter ? "Passed filter" : "Skipped by filter"}
          </Badge>
        </div>

        {jobPosting.filterReason ? (
          <p className="rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">Filter verdict: </span>
            {jobPosting.filterReason}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {counts.extracted > 0 ? (
            <Badge variant="info">
              <span className="tabular-nums">{counts.extracted}</span> keywords
            </Badge>
          ) : null}
          <Badge variant="matched">
            <span className="tabular-nums">{counts.matched}</span> matched
          </Badge>
          <Badge variant="stretch">
            <span className="tabular-nums">{counts.stretch}</span> stretch
          </Badge>
          <Badge variant="missing">
            <span className="tabular-nums">{counts.missing}</span> missing
          </Badge>
        </div>
      </header>

      <div className="whitespace-pre-wrap text-sm leading-7 text-foreground">
        {segments.map((segment) =>
          segment.kind === "plain" ? (
            <span key={segment.key}>{segment.text}</span>
          ) : (
            <mark
              key={segment.key}
              data-keyword-kind={segment.matchKind}
              title={`Keyword (${segment.matchKind})`}
              className={getHighlightClass(segment.matchKind)}
            >
              {segment.text}
            </mark>
          ),
        )}
      </div>
    </article>
  );
}
