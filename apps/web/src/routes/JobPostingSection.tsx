import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Badge } from "@/components/ui/badge";
import { formatPostingBlocks } from "@/lib/format-posting";
import type { HighlightSegment } from "@/lib/highlight";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import type { KeywordMatchKind } from "@nightswatch/shared";
import { Banknote, MapPin } from "lucide-react";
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

function HighlightedText({ segments }: { segments: HighlightSegment[] }) {
  return (
    <>
      {segments.map((segment) =>
        segment.kind === "plain" ? (
          <span key={segment.key}>{segment.text}</span>
        ) : (
          <mark
            key={segment.key}
            data-keyword-kind={segment.matchKind}
            data-keyword-category={segment.category}
            data-keyword-importance={segment.importance}
            title={`Keyword (${segment.matchKind} · ${segment.category} · ${segment.importance})`}
            className={getHighlightClass(segment.matchKind)}
          >
            {segment.text}
          </mark>
        ),
      )}
    </>
  );
}

export function JobPostingSection() {
  const { jobPosting } = useApplicationDetail();

  const blocks = useMemo(
    () => formatPostingBlocks(jobPosting.description, jobPosting.keywordSpans),
    [jobPosting.description, jobPosting.keywordSpans],
  );

  const counts = useMemo(() => {
    let matched = 0;
    let missing = 0;
    let stretch = 0;
    for (const span of jobPosting.keywordSpans) {
      switch (span.kind) {
        case "extracted":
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
    return {
      total: jobPosting.keywordSpans.length,
      matched,
      stretch,
      missing,
    };
  }, [jobPosting.keywordSpans]);

  const location = jobPosting.location.trim();
  const salary = jobPosting.salaryRange?.trim();
  const keywordTooltipText = `Matched: ${counts.matched}\nStretch: ${counts.stretch}\nMissing: ${counts.missing}`;

  return (
    <article className="space-y-6 py-2">
      <header className="space-y-3 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2">
            <CompanyAvatar
              company={jobPosting.company}
              logoUrl={jobPosting.companyLogoUrl}
              postingUrl={jobPosting.url}
              className="h-5 w-5 rounded-[5px]"
            />
            <p className="text-xs font-medium text-muted-foreground">{jobPosting.company}</p>
          </div>
          <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight text-foreground">
            {jobPosting.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground empty:hidden">
          {location && (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {location}
            </span>
          )}
          {salary && (
            <span className="inline-flex items-center gap-1.5">
              <Banknote className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {salary}
            </span>
          )}

          {counts.total > 0 ? (
            <span className="group relative inline-flex" title={keywordTooltipText}>
              <Badge variant="info" className="cursor-default">
                <span className="tabular-nums">{counts.total}</span>{" "}
                {counts.total === 1 ? "keyword" : "keywords"}
              </Badge>
              <span
                role="tooltip"
                className="dropdown-glass pointer-events-none absolute top-full left-0 z-30 mt-1.5 min-w-[132px] rounded-lg px-2.5 py-2 text-2xs leading-relaxed text-foreground opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100"
              >
                <span className="flex items-center justify-between gap-4">
                  <span className="text-success-foreground">Matched</span>
                  <span className="tabular-nums font-medium">{counts.matched}</span>
                </span>
                <span className="flex items-center justify-between gap-4">
                  <span className="text-warning-foreground">Stretch</span>
                  <span className="tabular-nums font-medium">{counts.stretch}</span>
                </span>
                <span className="flex items-center justify-between gap-4">
                  <span className="text-error-foreground">Missing</span>
                  <span className="tabular-nums font-medium">{counts.missing}</span>
                </span>
              </span>
            </span>
          ) : null}
        </div>
      </header>

      <div className="space-y-1 text-[14px] leading-7 text-foreground/90">
        {blocks.map((block) => {
          switch (block.kind) {
            case "heading":
              return (
                <h3
                  key={block.key}
                  className="pt-5 pb-1 text-[17px] font-semibold tracking-tight text-foreground first:pt-0"
                >
                  <HighlightedText segments={block.content.segments} />
                </h3>
              );
            case "list":
              return (
                <ul
                  key={block.key}
                  className="my-2.5 list-disc space-y-1.5 pl-5 text-[14px] leading-7 text-foreground/90 marker:text-muted-foreground"
                >
                  {block.items.map((item) => (
                    <li key={`${block.key}-${item.startOffset}`}>
                      <HighlightedText segments={item.segments} />
                    </li>
                  ))}
                </ul>
              );
            case "paragraph":
              return (
                <p
                  key={block.key}
                  className="my-2.5 whitespace-pre-wrap text-[14px] leading-7 text-foreground/90"
                >
                  <HighlightedText segments={block.content.segments} />
                </p>
              );
            default: {
              const _exhaustive: never = block;
              return _exhaustive;
            }
          }
        })}
      </div>
    </article>
  );
}
