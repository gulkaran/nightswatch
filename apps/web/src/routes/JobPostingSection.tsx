import { Badge } from "@/components/ui/badge";
import { buildHighlightSegments } from "@/lib/highlight";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import type { KeywordMatchKind } from "@nightswatch/shared";
import { CheckCircle2, XCircle } from "lucide-react";
import { useMemo } from "react";

function getHighlightClass(kind: KeywordMatchKind): string {
  switch (kind) {
    case "matched":
      return "rounded-[3px] border border-[var(--matched-border)] bg-[var(--matched-bg)] px-1 py-0.5 text-[var(--matched-fg)]";
    case "missing":
      return "rounded-[3px] border border-[var(--missing-border)] bg-[var(--missing-bg)] px-1 py-0.5 text-[var(--missing-fg)]";
    case "stretch":
      return "rounded-[3px] border border-[var(--stretch-border)] bg-[var(--stretch-bg)] px-1 py-0.5 text-[var(--stretch-fg)]";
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
    let matched = 0;
    let missing = 0;
    let stretch = 0;
    for (const span of jobPosting.keywordSpans) {
      switch (span.kind) {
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
    return { matched, missing, stretch };
  }, [jobPosting.keywordSpans]);

  const passedFilter = jobPosting.filterVerdict === "passed";

  return (
    <article className="space-y-5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-6">
      <header className="space-y-2 border-b border-[var(--border)] pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[12px] font-medium text-[var(--fg-muted)]">{jobPosting.company}</p>
            <h1 className="text-[20px] font-semibold tracking-tight text-[var(--fg)]">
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
          <p className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-[12px] text-[var(--fg-muted)]">
            <span className="font-semibold text-[var(--fg)]">Filter verdict: </span>
            {jobPosting.filterReason}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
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

      <div className="whitespace-pre-wrap text-[14px] leading-7 text-[var(--fg)]">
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
