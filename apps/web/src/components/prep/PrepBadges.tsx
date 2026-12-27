import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Badge } from "@/components/ui/badge";
import type { PrepDifficulty, PrepPageSummary, PrepStatus } from "@nightswatch/shared";
import { formatRelativeTime } from "@nightswatch/shared";
import { FileText } from "lucide-react";
import { PREP_DIFFICULTY_META, PREP_STATUS_META } from "./prep-meta";

const MAX_TAGS = 2;

export function DifficultyBadge({ difficulty }: { difficulty: PrepDifficulty }) {
  const { label, badge } = PREP_DIFFICULTY_META[difficulty];
  return <Badge variant={badge}>{label}</Badge>;
}

export function StatusBadge({ status }: { status: PrepStatus }) {
  const { label, badge } = PREP_STATUS_META[status];
  return <Badge variant={badge}>{label}</Badge>;
}

export function CompanyPill({ company }: { company: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
      <CompanyAvatar company={company} className="size-3.5" />
      {company}
    </span>
  );
}

function Overflow({ count }: { count: number }) {
  return count > 0 ? (
    <span className="text-2xs text-muted-foreground tabular-nums">+{count}</span>
  ) : null;
}

/** The shared contents of a page row: icon, title, tags, and state. The caller owns the link. */
export function PrepPageRowContent({
  page,
  showUpdated = false,
}: { page: PrepPageSummary; showUpdated?: boolean }) {
  return (
    <>
      <FileText className="size-4 shrink-0 text-icon-muted" aria-hidden="true" />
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
          {page.patterns.slice(0, MAX_TAGS).map((pattern) => (
            <Badge key={pattern} variant="secondary">
              {pattern}
            </Badge>
          ))}
          <Overflow count={page.patterns.length - MAX_TAGS} />
        </span>
        <span className="hidden items-center gap-2 lg:flex">
          {page.companies.slice(0, MAX_TAGS).map((company) => (
            <CompanyPill key={company} company={company} />
          ))}
          <Overflow count={page.companies.length - MAX_TAGS} />
        </span>
        {page.difficulty ? <DifficultyBadge difficulty={page.difficulty} /> : null}
        {page.status ? <StatusBadge status={page.status} /> : null}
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
