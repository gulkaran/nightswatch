import { Badge } from "@/components/ui/badge";
import type { PrepDifficulty, PrepPageSummary } from "@nightswatch/shared";
import { formatRelativeTime } from "@nightswatch/shared";
import { PrepCompanyStack } from "./PrepCompanyStack";
import { PrepPageIcon } from "./PrepPageIcon";
import { PREP_DIFFICULTY_META } from "./prep-meta";

const MAX_PATTERNS = 2;

export function DifficultyBadge({ difficulty }: { difficulty: PrepDifficulty }) {
  const { label, badge } = PREP_DIFFICULTY_META[difficulty];
  return <Badge variant={badge}>{label}</Badge>;
}

/** The shared contents of a page row: icon, title, and tags. The caller owns the link. */
export function PrepPageRowContent({
  page,
  showUpdated = false,
}: { page: PrepPageSummary; showUpdated?: boolean }) {
  const hiddenPatterns = page.patterns.slice(MAX_PATTERNS);
  return (
    <>
      <PrepPageIcon page={page} />
      <span className="min-w-24 truncate text-[13px] font-medium text-foreground">
        {page.title}
      </span>
      {page.leetcodeNumber ? (
        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
          #{page.leetcodeNumber}
        </span>
      ) : null}
      <span className="ml-auto flex min-w-0 shrink-0 items-center gap-2">
        <span className="hidden items-center gap-1.5 md:flex">
          {page.patterns.slice(0, MAX_PATTERNS).map((pattern) => (
            <Badge key={pattern} variant="info">
              {pattern}
            </Badge>
          ))}
          {hiddenPatterns.length > 0 ? (
            <span
              title={hiddenPatterns.join(", ")}
              className="text-2xs text-muted-foreground tabular-nums"
            >
              +{hiddenPatterns.length}
            </span>
          ) : null}
        </span>
        <span className="hidden lg:flex">
          <PrepCompanyStack companies={page.companies} size="sm" align="end" />
        </span>
        {showUpdated ? (
          <time
            dateTime={page.updatedAt}
            className="hidden w-14 text-right text-2xs text-muted-foreground tabular-nums sm:block"
          >
            {formatRelativeTime(page.updatedAt)}
          </time>
        ) : null}
      </span>
    </>
  );
}
