import { JobMetadata } from "@/components/JobMetadata";
import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import {
  ActiveFilterChips,
  FindingsFilterButton,
  FindingsSortControls,
} from "@/components/mission-control/FindingsFilterBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { describeApplicationStatus } from "@/lib/application-status";
import { cn } from "@/lib/cn";
import {
  EMPTY_FINDINGS_FILTER,
  extractFilterFacets,
  filterFindings,
  hasAnyActiveFilter,
  sortFindings,
} from "@/lib/findings-filter";
import { useSubmitApplication } from "@/lib/submit";
import { formatLocationPill, formatRelativeTime } from "@nightswatch/shared";
import {
  type ApplicationStatus,
  type ApplicationSummary,
  type Finding,
  type FindingMatch,
  nextApplicationAction,
} from "@nightswatch/shared";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, ChevronRight, Loader2, Search, Send, X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useFindingsFilter } from "./FindingsFilterContext";

const STATUS_LABELS: Record<ApplicationStatus, string> = {
  working: "Working",
  needs_input: "Needs Input",
  submitted: "Submitted",
  screening: "Screening",
  interviewing: "Interviewing",
  post_interview: "Post-Interview",
  offer: "Offer",
  filtered: "Filtered",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

const STATUS_VARIANTS: Record<
  ApplicationStatus,
  "secondary" | "matched" | "missing" | "stretch" | "info"
> = {
  working: "info",
  needs_input: "stretch",
  submitted: "matched",
  screening: "matched",
  interviewing: "matched",
  post_interview: "matched",
  offer: "matched",
  filtered: "secondary",
  rejected: "missing",
  withdrawn: "missing",
};

const GHOST_ROW_CLASS =
  "group/row relative flex items-center gap-1 rounded-xl bg-transparent hover:bg-foreground/[0.06] focus-within:bg-foreground/[0.04]";

const ROW_MAIN_LINK_CLASS =
  "flex min-w-0 flex-1 items-center justify-between gap-4 py-2.5 pl-3 pr-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl";

const REVEAL_ON_HOVER_CLASS = "flex items-center opacity-0 pointer-coarse:opacity-100";

function scoreVariant(score: number): "matched" | "info" | "secondary" {
  if (score >= 75) return "matched";
  if (score >= 55) return "info";
  return "secondary";
}

function ScoreBadge({ score, title }: { score: number; title?: string }) {
  return (
    <Badge
      variant={scoreVariant(score)}
      className="min-w-8 shrink-0 justify-center tabular-nums"
      aria-label={`Match score ${score}`}
      title={title}
    >
      {score}
    </Badge>
  );
}

function DismissRowButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title="Dismiss"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="mr-2 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-icon-muted transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <X className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

function describeBreakdown({ breakdown }: FindingMatch): string {
  return [
    `Skills ${breakdown.skills}/40`,
    `Relevance ${breakdown.relevance}/25`,
    `Title ${breakdown.title}/20`,
    `Freshness ${breakdown.freshness}/15`,
  ].join(" · ");
}

function SubmitSlot({ item }: { item: ApplicationSummary }) {
  const submit = useSubmitApplication();
  return (
    <span
      className={cn(
        REVEAL_ON_HOVER_CLASS,
        "pointer-events-none absolute inset-y-0 right-11 gap-1 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100 pointer-coarse:pointer-events-auto",
      )}
    >
      <Button
        variant="secondary"
        size="sm"
        aria-label={`Submit ${item.title}`}
        title={submit.isError ? submit.error.message : "Fill and submit the application"}
        disabled={submit.isPending}
        onClick={() => submit.mutate(item.id)}
      >
        <Send className="h-3.5 w-3.5" aria-hidden="true" />
        Submit
      </Button>
    </span>
  );
}

const SECTION_TITLES = { needsInput: "Needs Your Action", working: "Working" } as const;

type ApplicationSectionProps = { items: readonly ApplicationSummary[] } & (
  | { kind: "needsInput"; onDismiss: (item: ApplicationSummary) => void }
  | { kind: "working"; onDismiss?: never }
);

/** Collapsible Mission Control section around an {@link ApplicationList}. */
export function ApplicationSection({ kind, items, onDismiss }: ApplicationSectionProps) {
  const needsAction = kind === "needsInput";
  const [open, setOpen] = useState(true);
  const contentId = useId();

  return (
    <section>
      <h2 className="text-sm font-semibold tracking-tight text-foreground">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((prev) => !prev)}
          className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {SECTION_TITLES[kind]}
          <Badge variant={needsAction && items.length > 0 ? "stretch" : "secondary"}>
            <span className="tabular-nums">{items.length}</span>
          </Badge>
          <ChevronRight
            aria-hidden="true"
            className={cn(
              "ml-auto mr-2 h-4 w-4 text-icon-muted motion-safe:transition-transform motion-safe:duration-200",
              open && "rotate-90",
            )}
          />
        </button>
      </h2>
      <div
        id={contentId}
        inert={!open}
        aria-hidden={!open}
        className={cn(
          "grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="overflow-hidden">
          <ApplicationList
            items={items}
            needsAction={needsAction}
            onDismiss={onDismiss}
            className="mt-2.5"
          />
        </div>
      </div>
    </section>
  );
}

/**
 * Application rows, newest update first. Each row links to its application. Rows that need
 * action reveal their next step on hover; the rest show an arrow.
 */
export function ApplicationList({
  items,
  needsAction = false,
  submitted = false,
  onDismiss,
  className,
}: {
  items: readonly ApplicationSummary[];
  needsAction?: boolean;
  /**
   * On the Submitted page every row was submitted, so rows show only the company and badge a
   * status only once it moves past submitted.
   */
  submitted?: boolean;
  onDismiss?: (item: ApplicationSummary) => void;
  className?: string;
}) {
  const sortedItems = useMemo(
    () => [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [items],
  );

  return (
    <ul className={cn("space-y-0.5 empty:hidden", className)}>
      {sortedItems.map((item) => {
        const showSubmit = needsAction && nextApplicationAction(item) === "submit";
        return (
          <li key={item.id} className={GHOST_ROW_CLASS}>
            <Link
              to="/apps/$id"
              params={{ id: item.id }}
              className={cn(ROW_MAIN_LINK_CLASS, "focus-visible:ring-inset")}
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <CompanyAvatar
                  company={item.company}
                  logoUrl={item.companyLogoUrl}
                  postingUrl={item.postingUrl}
                  className="h-7 w-7 shrink-0 rounded-lg text-xs"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-foreground">
                    {item.title}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    <span>{item.company}</span>
                    {submitted ? null : (
                      <>
                        <span className="mx-1.5 opacity-50">·</span>
                        <span>
                          {describeApplicationStatus(item)?.text ?? STATUS_LABELS[item.status]}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div
                className={cn(
                  "flex shrink-0 items-center gap-2.5",
                  showSubmit &&
                    "group-focus-within/row:opacity-0 group-hover/row:opacity-0 pointer-coarse:opacity-0",
                )}
              >
                {submitted && item.status === "submitted" ? null : (
                  <Badge variant={STATUS_VARIANTS[item.status]}>{STATUS_LABELS[item.status]}</Badge>
                )}
                <ScoreBadge score={item.matchScore} />
                <span className="hidden min-w-10 shrink-0 whitespace-nowrap text-right tabular-nums text-xs text-secondary-label sm:inline">
                  {formatRelativeTime(item.updatedAt)}
                </span>
                {!needsAction && (
                  <ArrowUpRight
                    aria-hidden="true"
                    className="ml-2 mr-1.5 h-4 w-4 text-icon-muted group-hover/row:text-foreground group-focus-within/row:text-foreground motion-safe:transition-transform motion-safe:duration-100 motion-safe:ease-out motion-safe:group-hover/row:translate-x-0.5 motion-safe:group-hover/row:-translate-y-0.5 motion-safe:group-focus-within/row:translate-x-0.5 motion-safe:group-focus-within/row:-translate-y-0.5"
                  />
                )}
              </div>
            </Link>
            {showSubmit ? <SubmitSlot item={item} /> : null}
            {onDismiss && (
              <DismissRowButton label={`Dismiss ${item.title}`} onClick={() => onDismiss(item)} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function FindingRowBody({ finding, opening = false }: { finding: Finding; opening?: boolean }) {
  return (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <CompanyAvatar
          company={finding.company}
          logoUrl={finding.companyLogoUrl}
          postingUrl={finding.postingUrl}
          className="h-8 w-8 shrink-0 rounded-lg text-xs"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="truncate text-[13px] font-medium text-foreground">{finding.title}</div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <JobMetadata
              company={finding.company}
              location={formatLocationPill(finding.location, finding.remotePolicy)}
              salaryRange={finding.salaryRange}
              truncate
            />
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        {opening ? (
          <Loader2
            className="h-3.5 w-3.5 animate-spin text-muted-foreground"
            aria-label="Opening posting"
          />
        ) : null}
        <ScoreBadge score={finding.match.score} title={describeBreakdown(finding.match)} />
        <span className="hidden min-w-10 shrink-0 whitespace-nowrap text-right tabular-nums text-xs text-secondary-label sm:inline">
          {formatRelativeTime(finding.publishedAt ?? finding.discoveredAt)}
        </span>
      </div>
    </>
  );
}

const FINDINGS_PAGE_SIZE = 50;

export function RecentFindingsSection({
  findings,
  onOpen,
  openingPostingId,
  onDismiss,
}: {
  /** Newest posted first. */
  findings: readonly Finding[];
  onOpen: (postingId: string) => void;
  openingPostingId: string | null;
  onDismiss: (finding: Finding) => void;
}) {
  const [filter, setFilter] = useFindingsFilter();
  const [pagination, setPagination] = useState({ filter, count: FINDINGS_PAGE_SIZE });
  const visibleCount = pagination.filter === filter ? pagination.count : FINDINGS_PAGE_SIZE;

  const facets = useMemo(() => extractFilterFacets(findings), [findings]);
  const sortedFindings = useMemo(
    () => sortFindings(filterFindings(findings, filter), filter.sort),
    [findings, filter],
  );
  const visibleFindings = useMemo(
    () => sortedFindings.slice(0, visibleCount),
    [sortedFindings, visibleCount],
  );
  const remainingCount = Math.max(0, sortedFindings.length - visibleFindings.length);
  const isFiltered = hasAnyActiveFilter(filter);

  const clearFilters = () => setFilter(EMPTY_FINDINGS_FILTER);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Recent Findings</h2>
          <Badge variant="secondary">
            <span className="tabular-nums">
              {isFiltered ? `${sortedFindings.length} / ${findings.length}` : findings.length}
            </span>
          </Badge>
        </div>

        {findings.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-icon-muted"
                aria-hidden="true"
              />
              <input
                type="text"
                value={filter.query}
                onChange={(event) => setFilter({ ...filter, query: event.target.value })}
                placeholder="Search roles..."
                aria-label="Search recent findings"
                className="h-8 w-44 rounded-lg border border-border/80 bg-transparent py-1 pr-7 pl-8 text-xs text-foreground placeholder:text-placeholder transition-colors focus:border-ring focus:outline-none sm:w-52"
              />
              {filter.query.length > 0 ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setFilter({ ...filter, query: "" })}
                  className="absolute right-1.5 inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded text-icon-muted hover:text-foreground"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <FindingsFilterButton facets={facets} filter={filter} onChange={setFilter} />
              <FindingsSortControls filter={filter} onChange={setFilter} />
            </div>
          </div>
        ) : null}
      </div>

      <ActiveFilterChips
        facets={facets}
        filter={filter}
        onChange={setFilter}
        onClear={clearFilters}
      />

      {findings.length === 0 ? (
        <p className="px-1 py-2 text-[13px] text-muted-foreground">
          No open postings have passed your filters yet.
        </p>
      ) : sortedFindings.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-4 text-[13px] text-muted-foreground">
          <span>No roles match your current filters.</span>
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        </div>
      ) : (
        <>
          <ul className="space-y-0.5">
            {visibleFindings.map((finding) => (
              <li key={finding.postingId} className={GHOST_ROW_CLASS}>
                {finding.applicationId ? (
                  <Link
                    to="/apps/$id"
                    params={{ id: finding.applicationId }}
                    className={ROW_MAIN_LINK_CLASS}
                  >
                    <FindingRowBody finding={finding} />
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={cn(ROW_MAIN_LINK_CLASS, "cursor-pointer")}
                    disabled={openingPostingId === finding.postingId}
                    onClick={() => onOpen(finding.postingId)}
                  >
                    <FindingRowBody
                      finding={finding}
                      opening={openingPostingId === finding.postingId}
                    />
                  </button>
                )}
                <DismissRowButton
                  label={`Dismiss ${finding.title}`}
                  onClick={() => onDismiss(finding)}
                />
              </li>
            ))}
          </ul>
          {remainingCount > 0 ? (
            <div className="flex justify-center pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPagination({ filter, count: visibleCount + FINDINGS_PAGE_SIZE })}
              >
                Show {Math.min(FINDINGS_PAGE_SIZE, remainingCount)} more ({remainingCount}{" "}
                remaining)
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
