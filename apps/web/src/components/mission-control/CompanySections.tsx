import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import {
  ActiveFilterChips,
  FindingsFilterButton,
} from "@/components/mission-control/FindingsFilterBar";
import { describeApplicationStatus } from "@/components/sidebar/ApplicationRow";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import {
  EMPTY_FINDINGS_FILTER,
  type FindingsFilterState,
  extractFilterFacets,
  filterFindings,
  hasAnyActiveFilter,
} from "@/lib/findings-filter";
import { useSubmitApplication } from "@/lib/submit";
import { formatRelativeTime } from "@/lib/time";
import {
  type ApplicationStatus,
  type ApplicationSummary,
  type Finding,
  type FindingMatch,
  nextApplicationAction,
} from "@nightswatch/shared";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Search, Send, X } from "lucide-react";
import { useMemo, useState } from "react";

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
  "group/row relative flex items-center gap-1 rounded-xl bg-transparent transition-colors hover:bg-accent/70 focus-within:bg-accent/50";

const ROW_MAIN_LINK_CLASS =
  "flex min-w-0 flex-1 items-center justify-between gap-4 py-2.5 pl-3 pr-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl";

const REVEAL_ON_HOVER_CLASS =
  "flex items-center opacity-0 transition-opacity duration-100 ease-out pointer-coarse:opacity-100";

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

function formatRemotePolicy(raw: string): string | null {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower.length === 0 || lower === "unknown" || lower === "unspecified") {
    return null;
  }
  if (lower === "onsite" || lower === "on-site" || lower === "on_site") {
    return "On-site";
  }
  if (lower === "hybrid") {
    return "Hybrid";
  }
  if (lower === "remote") {
    return "Remote";
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/** Formats location + remote policy as a single concise pill, e.g. "San Francisco, CA (Hybrid)". */
function formatLocationPill(location: string, remotePolicy: string): string | null {
  const cleanLocation = location.trim();
  const policy = formatRemotePolicy(remotePolicy);
  if (cleanLocation && policy) {
    const lowerLocation = cleanLocation.toLowerCase();
    const lowerPolicy = policy.toLowerCase();
    const alreadyMentioned =
      lowerLocation.includes(lowerPolicy) ||
      (lowerPolicy === "on-site" && lowerLocation.includes("onsite"));
    return alreadyMentioned ? cleanLocation : `${cleanLocation} (${policy})`;
  }
  return cleanLocation || policy;
}

/**
 * The row's next step, shown on hover: Submit queues the Submit Runner on an automatic board,
 * and Open posting sends the user to finish in the browser.
 */
function NextActionSlot({ item }: { item: ApplicationSummary }) {
  const submit = useSubmitApplication();
  const action = nextApplicationAction(item);
  if (action === null) {
    return null;
  }
  return (
    <span
      className={cn(
        REVEAL_ON_HOVER_CLASS,
        "pointer-events-none absolute inset-y-0 right-11 gap-1 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100 pointer-coarse:pointer-events-auto",
      )}
    >
      {action === "submit" ? (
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
      ) : (
        <a
          href={item.postingUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open posting ${item.title}`}
          title="Finish the application in your browser"
          className={buttonVariants({ variant: "secondary", size: "sm" })}
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          Open posting
        </a>
      )}
    </span>
  );
}

export function NeedsActionSection({
  items,
  onDismiss,
}: {
  items: readonly ApplicationSummary[];
  onDismiss: (item: ApplicationSummary) => void;
}) {
  const sortedItems = useMemo(
    () => [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [items],
  );

  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            Needs Your Action
          </h2>
          <Badge variant={items.length > 0 ? "stretch" : "secondary"}>
            <span className="tabular-nums">{items.length}</span>
          </Badge>
        </div>
      </div>

      {sortedItems.length === 0 ? (
        <p className="px-1 py-2 text-[13px] text-muted-foreground">
          Nothing needs your action right now.
        </p>
      ) : (
        <ul className="space-y-0.5">
          {sortedItems.map((item) => {
            const hasHoverAction = nextApplicationAction(item) !== null;
            return (
              <li key={item.id} className={GHOST_ROW_CLASS}>
                <Link to="/apps/$id" params={{ id: item.id }} className={ROW_MAIN_LINK_CLASS}>
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <CompanyAvatar
                      company={item.company}
                      logoUrl={item.companyLogoUrl}
                      className="h-7 w-7 shrink-0 rounded-lg text-xs"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-foreground">
                        {item.title}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        <span>{item.company}</span>
                        <span className="mx-1.5 opacity-50">·</span>
                        <span>
                          {describeApplicationStatus(item)?.text ?? STATUS_LABELS[item.status]}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div
                    className={cn(
                      "flex shrink-0 items-center gap-2.5",
                      hasHoverAction &&
                        "transition-opacity duration-100 ease-out group-focus-within/row:opacity-0 group-hover/row:opacity-0 pointer-coarse:opacity-0",
                    )}
                  >
                    <Badge variant={STATUS_VARIANTS[item.status]}>
                      {STATUS_LABELS[item.status]}
                    </Badge>
                    <ScoreBadge score={item.matchScore} />
                    <span className="hidden min-w-10 shrink-0 whitespace-nowrap text-right tabular-nums text-xs text-secondary-label sm:inline">
                      {formatRelativeTime(item.updatedAt)}
                    </span>
                  </div>
                </Link>
                <NextActionSlot item={item} />
                <DismissRowButton label={`Dismiss ${item.title}`} onClick={() => onDismiss(item)} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function FindingRowBody({ finding }: { finding: Finding }) {
  const locationPill = formatLocationPill(finding.location, finding.remotePolicy);
  const salaryPill = finding.salaryRange?.trim() || null;

  return (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <CompanyAvatar
          company={finding.company}
          logoUrl={finding.companyLogoUrl}
          className="h-7 w-7 shrink-0 rounded-lg text-xs"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="truncate text-[13px] font-medium text-foreground">{finding.title}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs text-muted-foreground">{finding.company}</span>
            {locationPill ? (
              <Badge variant="glass" className="max-w-full truncate">
                {locationPill}
              </Badge>
            ) : null}
            {salaryPill ? (
              <Badge variant="glass" className="max-w-full truncate">
                {salaryPill}
              </Badge>
            ) : null}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        <ScoreBadge score={finding.match.score} title={describeBreakdown(finding.match)} />
        <span className="hidden min-w-10 shrink-0 whitespace-nowrap text-right tabular-nums text-xs text-secondary-label sm:inline">
          {formatRelativeTime(finding.publishedAt ?? finding.discoveredAt)}
        </span>
      </div>
    </>
  );
}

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
  const [filter, setFilter] = useState<FindingsFilterState>(EMPTY_FINDINGS_FILTER);

  const facets = useMemo(() => extractFilterFacets(findings), [findings]);
  const filteredFindings = useMemo(() => filterFindings(findings, filter), [findings, filter]);
  // Sort newest posted first so fresh discoveries rise to the top.
  const sortedFindings = useMemo(
    () =>
      [...filteredFindings].sort(
        (a, b) =>
          (b.publishedAt ?? b.discoveredAt).localeCompare(a.publishedAt ?? a.discoveredAt) ||
          b.match.score - a.match.score,
      ),
    [filteredFindings],
  );
  const isFiltered = hasAnyActiveFilter(filter);

  const clearFilters = () => setFilter(EMPTY_FINDINGS_FILTER);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Recent Findings</h2>
          <Badge variant="secondary">
            <span className="tabular-nums">
              {isFiltered ? `${filteredFindings.length} / ${findings.length}` : findings.length}
            </span>
          </Badge>
        </div>

        {findings.length > 0 ? (
          <div className="flex items-center gap-2">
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
                className="h-8 w-44 rounded-lg border border-border/80 bg-transparent py-1 pr-7 pl-8 text-xs text-foreground placeholder:text-placeholder transition-colors focus:w-56 focus:border-ring focus:outline-none sm:w-52"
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
            <FindingsFilterButton facets={facets} filter={filter} onChange={setFilter} />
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
        <ul className="space-y-0.5">
          {sortedFindings.map((finding) => (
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
                  <FindingRowBody finding={finding} />
                </button>
              )}
              <DismissRowButton
                label={`Dismiss ${finding.title}`}
                onClick={() => onDismiss(finding)}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
