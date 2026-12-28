import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Badge } from "@/components/ui/badge";
import type { PrepDifficulty, PrepPageSummary } from "@nightswatch/shared";
import { formatRelativeTime } from "@nightswatch/shared";
import { PrepPageIcon } from "./PrepPageIcon";
import { PREP_DIFFICULTY_META } from "./prep-meta";

const MAX_PATTERNS = 2;
const MAX_COMPANIES = 4;

export function DifficultyBadge({ difficulty }: { difficulty: PrepDifficulty }) {
  const { label, badge } = PREP_DIFFICULTY_META[difficulty];
  return <Badge variant={badge}>{label}</Badge>;
}

/** A company logo alone, named in its tooltip. */
function CompanyLogo({ company }: { company: string }) {
  return (
    <span role="img" aria-label={company} title={company} className="flex shrink-0">
      <CompanyAvatar company={company} />
    </span>
  );
}

function Overflow({ count }: { count: number }) {
  return count > 0 ? (
    <span className="text-2xs text-muted-foreground tabular-nums">+{count}</span>
  ) : null;
}

/** The shared contents of a page row: icon, title, and tags. The caller owns the link. */
export function PrepPageRowContent({
  page,
  showUpdated = false,
}: { page: PrepPageSummary; showUpdated?: boolean }) {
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
          <Overflow count={page.patterns.length - MAX_PATTERNS} />
        </span>
        <span className="hidden items-center gap-1 lg:flex">
          {page.companies.slice(0, MAX_COMPANIES).map((company) => (
            <CompanyLogo key={company} company={company} />
          ))}
          <Overflow count={page.companies.length - MAX_COMPANIES} />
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
