import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { describeApplicationStatus } from "@/components/sidebar/ApplicationRow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { groupByCompany } from "@/lib/group-by-company";
import { formatRelativeTime } from "@/lib/time";
import type { ApplicationStatus, ApplicationSummary, Finding, RankRun } from "@nightswatch/shared";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, ChevronRight, Loader2, Sparkles } from "lucide-react";
import { type ReactNode, useState } from "react";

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
  dismissed: "Dismissed",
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
  dismissed: "missing",
};

function Disclosure({
  open,
  onToggle,
  label,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={label}
      onClick={onToggle}
      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ChevronRight
        className={cn(
          "h-4 w-4 shrink-0 text-icon-muted transition-transform duration-150 ease-out",
          open && "rotate-90",
        )}
        aria-hidden="true"
      />
      {children}
    </button>
  );
}

function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-150 ease-out",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
    >
      <div className="overflow-hidden">{open ? children : null}</div>
    </div>
  );
}

function MissionSection({
  title,
  count,
  highlight = false,
  emptyLabel,
  children,
}: {
  title: string;
  count: number;
  highlight?: boolean;
  emptyLabel: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="context-glass overflow-hidden rounded-2xl">
      <div className="flex items-center px-4 py-3 transition-colors hover:bg-accent/50">
        <Disclosure open={open} onToggle={() => setOpen((prev) => !prev)} label={title}>
          <h2 className="truncate text-[13px] font-semibold tracking-tight text-foreground">
            {title}
          </h2>
          <Badge variant={highlight && count > 0 ? "stretch" : "secondary"}>
            <span className="tabular-nums">{count}</span>
          </Badge>
        </Disclosure>
      </div>
      <Collapse open={open}>
        <div className="border-t border-border/70">
          {count === 0 ? (
            <div className="px-4 py-5 text-[13px] text-muted-foreground">{emptyLabel}</div>
          ) : (
            <div className="divide-y divide-border/70">{children}</div>
          )}
        </div>
      </Collapse>
    </section>
  );
}

function CompanyGroup({
  company,
  companyLogoUrl,
  count,
  open,
  onToggle,
  action,
  notice,
  children,
}: {
  company: string;
  companyLogoUrl: string | null;
  count: number;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  notice?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="flex items-center gap-3 px-4 py-2.5">
        <Disclosure open={open} onToggle={onToggle} label={`${company}, ${count} roles`}>
          <CompanyAvatar
            company={company}
            logoUrl={companyLogoUrl}
            className="h-6 w-6 rounded-md text-[11px]"
          />
          <span className="truncate text-[13px] font-medium text-foreground">{company}</span>
          <span className="shrink-0 tabular-nums text-xs text-muted-foreground">{count}</span>
        </Disclosure>
        {action}
      </div>
      {notice}
      <Collapse open={open}>
        <ul className="divide-y divide-border/50 border-t border-border/50 bg-background/30">
          {children}
        </ul>
      </Collapse>
    </div>
  );
}

const ROW_CLASS =
  "group flex w-full min-w-0 items-center justify-between gap-4 py-2.5 pr-4 pl-12 text-left transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function RowTail({ badge, timestamp }: { badge: ReactNode; timestamp: string }) {
  return (
    <div className="flex shrink-0 items-center gap-2.5">
      {badge}
      <span className="hidden shrink-0 tabular-nums text-xs text-secondary-label sm:inline">
        {formatRelativeTime(timestamp)}
      </span>
      <ArrowUpRight
        className="h-4 w-4 text-icon-muted transition-transform duration-100 ease-out group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
        aria-hidden="true"
      />
    </div>
  );
}

function NeedsActionCompanyGroup({
  company,
  companyLogoUrl,
  items,
}: {
  company: string;
  companyLogoUrl: string | null;
  items: readonly ApplicationSummary[];
}) {
  const [open, setOpen] = useState(true);
  return (
    <CompanyGroup
      company={company}
      companyLogoUrl={companyLogoUrl}
      count={items.length}
      open={open}
      onToggle={() => setOpen((prev) => !prev)}
    >
      {items.map((item) => (
        <li key={item.id}>
          <Link to="/apps/$id" params={{ id: item.id }} className={ROW_CLASS}>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium text-foreground">{item.title}</div>
              <div className="truncate text-xs text-muted-foreground">
                {describeApplicationStatus(item)?.text ?? STATUS_LABELS[item.status]}
              </div>
            </div>
            <RowTail
              badge={
                <Badge variant={STATUS_VARIANTS[item.status]}>{STATUS_LABELS[item.status]}</Badge>
              }
              timestamp={item.updatedAt}
            />
          </Link>
        </li>
      ))}
    </CompanyGroup>
  );
}

export function NeedsActionSection({ items }: { items: readonly ApplicationSummary[] }) {
  return (
    <MissionSection
      title="Needs Your Action"
      count={items.length}
      highlight
      emptyLabel="Nothing needs your action right now."
    >
      {groupByCompany(items).map((group) => (
        <NeedsActionCompanyGroup
          key={group.company}
          company={group.company}
          companyLogoUrl={group.companyLogoUrl}
          items={group.items}
        />
      ))}
    </MissionSection>
  );
}

function FindingRowBody({ finding }: { finding: Finding }) {
  const detail = finding.rank?.rationale || finding.location;
  return (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {finding.rank ? (
          <span
            className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md bg-accent px-1 text-[11px] font-semibold tabular-nums text-foreground"
            aria-label={`Rank ${finding.rank.position}`}
          >
            {finding.rank.position}
          </span>
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-foreground">{finding.title}</div>
          <div className="truncate text-xs text-muted-foreground" title={detail}>
            {detail}
          </div>
        </div>
      </div>
      <RowTail
        badge={
          finding.applicationStatus ? (
            <Badge variant={STATUS_VARIANTS[finding.applicationStatus]}>
              {STATUS_LABELS[finding.applicationStatus]}
            </Badge>
          ) : null
        }
        timestamp={finding.discoveredAt}
      />
    </>
  );
}

function RankButton({
  company,
  run,
  ranked,
  onRank,
}: {
  company: string;
  run: RankRun | undefined;
  ranked: boolean;
  onRank: () => void;
}) {
  if (run?.status === "running") {
    return (
      <Button variant="outline" size="sm" disabled aria-label={`Ranking ${company}`}>
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span className="tabular-nums">
          {run.extracted < run.total ? `Reading ${run.extracted}/${run.total}` : "Ranking"}
        </span>
      </Button>
    );
  }
  return (
    <Button
      variant="outline"
      size="sm"
      aria-label={`${ranked ? "Re-rank" : "Rank"} ${company}`}
      title="Extract keywords from each role and rank them against your profile"
      onClick={onRank}
    >
      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
      {ranked ? "Re-rank" : "Rank"}
    </Button>
  );
}

function FindingsCompanyGroup({
  company,
  companyLogoUrl,
  findings,
  run,
  onRank,
  onOpen,
  openingPostingId,
}: {
  company: string;
  companyLogoUrl: string | null;
  findings: readonly Finding[];
  run: RankRun | undefined;
  onRank: (company: string) => void;
  onOpen: (postingId: string) => void;
  openingPostingId: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <CompanyGroup
      company={company}
      companyLogoUrl={companyLogoUrl}
      count={findings.length}
      open={open}
      onToggle={() => setOpen((prev) => !prev)}
      action={
        <RankButton
          company={company}
          run={run}
          ranked={findings.some((finding) => finding.rank !== null)}
          onRank={() => {
            setOpen(true);
            onRank(company);
          }}
        />
      }
      notice={
        run?.status === "failed" ? (
          <div role="alert" className="px-4 pb-2.5 pl-12 text-xs text-error-foreground">
            Rank failed: {run.error}
          </div>
        ) : null
      }
    >
      {findings.map((finding) => (
        <li key={finding.postingId}>
          {finding.applicationId ? (
            <Link to="/apps/$id" params={{ id: finding.applicationId }} className={ROW_CLASS}>
              <FindingRowBody finding={finding} />
            </Link>
          ) : (
            <button
              type="button"
              className={cn(ROW_CLASS, "cursor-pointer")}
              disabled={openingPostingId === finding.postingId}
              onClick={() => onOpen(finding.postingId)}
            >
              <FindingRowBody finding={finding} />
            </button>
          )}
        </li>
      ))}
    </CompanyGroup>
  );
}

export function RecentFindingsSection({
  findings,
  rankRuns,
  onRank,
  onOpen,
  openingPostingId,
}: {
  findings: readonly Finding[];
  rankRuns: readonly RankRun[];
  onRank: (company: string) => void;
  onOpen: (postingId: string) => void;
  openingPostingId: string | null;
}) {
  const runsByCompany = new Map(rankRuns.map((run) => [run.company, run]));
  const latestDiscovery = (group: { items: readonly Finding[] }) =>
    group.items.reduce(
      (latest, item) => (item.discoveredAt > latest ? item.discoveredAt : latest),
      "",
    );
  // Companies with the newest finding first. Inside a company the server order holds.
  const groups = groupByCompany(findings).sort((a, b) =>
    latestDiscovery(b).localeCompare(latestDiscovery(a)),
  );
  return (
    <MissionSection
      title="Recent Findings"
      count={findings.length}
      emptyLabel="No open postings have passed your filters yet."
    >
      {groups.map((group) => (
        <FindingsCompanyGroup
          key={group.company}
          company={group.company}
          companyLogoUrl={group.companyLogoUrl}
          findings={group.items}
          run={runsByCompany.get(group.company)}
          onRank={onRank}
          onOpen={onOpen}
          openingPostingId={openingPostingId}
        />
      ))}
    </MissionSection>
  );
}
