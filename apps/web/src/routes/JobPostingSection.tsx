import { JobMetadata } from "@/components/JobMetadata";
import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Badge } from "@/components/ui/badge";
import { formatPostingBlocks } from "@/lib/format-posting";
import type { HighlightSegment } from "@/lib/highlight";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import type { KeywordMatchKind } from "@nightswatch/shared";
import { useMemo } from "react";

function getHighlightClass(kind: KeywordMatchKind): string {
  switch (kind) {
    case "extracted":
      return "rounded-[3px] border border-info/30 bg-info-surface px-1 py-0.5 text-info-foreground";
    case "programmatic":
      return "rounded-[3px] border border-info/25 bg-info-surface/65 px-1 py-0.5 text-info-foreground";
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
            title={
              segment.matchKind === "programmatic"
                ? "Programmatic skill match"
                : `${segment.category} · ${segment.importance}`
            }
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

  const keywordCount = jobPosting.keywordSpans.length;

  return (
    <article className="space-y-6 py-2">
      <header className="space-y-1.5 border-b border-border pb-4">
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
          <JobMetadata location={jobPosting.location} salaryRange={jobPosting.salaryRange} />

          {keywordCount > 0 ? (
            <Badge variant="info" className="cursor-default">
              <span className="tabular-nums">{keywordCount}</span>{" "}
              {keywordCount === 1 ? "keyword" : "keywords"}
            </Badge>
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
