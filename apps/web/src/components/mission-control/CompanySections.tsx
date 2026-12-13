import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { describeApplicationStatus } from "@/components/sidebar/ApplicationRow";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { groupByCompany } from "@/lib/group-by-company";
import { countOf } from "@/lib/plural";
import { canPrepare, describePrepareStatus } from "@/lib/prepare";
import { useSubmitApplication } from "@/lib/submit";
import { formatRelativeTime } from "@/lib/time";
import {
  type ApplicationStatus,
  type ApplicationSummary,
  type Finding,
  type FindingMatch,
  isApplicationReadOnly,
  nextApplicationAction,
} from "@nightswatch/shared";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, ChevronRight, ExternalLink, EyeOff, Send, Sparkles, X } from "lucide-react";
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
  children,
}: {
  company: string;
  companyLogoUrl: string | null;
  count: number;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="group/company flex items-center gap-3 px-4 py-2.5">
        <Disclosure open={open} onToggle={onToggle} label={`${company}, ${countOf(count, "role")}`}>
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
      <Collapse open={open}>
        <ul className="divide-y divide-border/50 border-t border-border/50 bg-background/30">
          {children}
        </ul>
      </Collapse>
    </div>
  );
}

const ROW_BASE_CLASS =
  "group flex w-full min-w-0 items-center justify-between gap-4 py-2.5 pr-4 text-left transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** Indents a row's title under the company name. */
const ROW_CLASS = cn(ROW_BASE_CLASS, "pl-12");
/**
 * Starts a finding row at the chevron, so its score badge leads the row, and ends it before the
 * dismiss slot, which lines up with the company header's dismiss button.
 */
const FINDING_ROW_CLASS = cn(ROW_BASE_CLASS, "pl-4 pr-14");
/** Shows a dismiss button only while its row is hovered or focused, or on touch screens. */
const REVEAL_ON_HOVER_CLASS =
  "flex items-center opacity-0 transition-opacity duration-100 ease-out pointer-coarse:opacity-100";

/** A submitted application locks its posting into findings. */
function canDismiss(finding: Finding): boolean {
  return finding.applicationStatus === null || !isApplicationReadOnly(finding.applicationStatus);
}

function RowTail({
  badge,
  timestamp,
  className,
}: {
  badge: ReactNode;
  timestamp: string;
  className?: string;
}) {
  return (
    <div className={cn("flex shrink-0 items-center gap-2.5", className)}>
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
        <li key={item.id} className="group/needs relative">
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
              // The next action takes the tail's place while it shows.
              className={
                nextApplicationAction(item)
                  ? "transition-opacity duration-100 ease-out group-focus-within/needs:opacity-0 group-hover/needs:opacity-0 pointer-coarse:opacity-0"
                  : undefined
              }
            />
          </Link>
          <NextActionSlot item={item} />
        </li>
      ))}
    </CompanyGroup>
  );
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
        "absolute inset-y-0 right-4 gap-1 group-focus-within/needs:opacity-100 group-hover/needs:opacity-100",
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

const MATCHED_SKILLS_SHOWN = 3;
const MISSING_SKILLS_SHOWN = 2;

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

function listSkills(skills: FindingMatch["matchedSkills"], shown: number): string {
  const names = skills.slice(0, shown).map((skill) => skill.label);
  const rest = skills.length - names.length;
  return rest > 0 ? `${names.join(", ")} +${rest}` : names.join(", ");
}

/** One line naming the skills behind the score, such as "Has Go, React +4 · Missing Rust". */
function describeMatch(match: FindingMatch): string {
  const parts: string[] = [];
  if (match.matchedSkills.length > 0) {
    parts.push(`Has ${listSkills(match.matchedSkills, MATCHED_SKILLS_SHOWN)}`);
  }
  if (match.missingSkills.length > 0) {
    parts.push(`Missing ${listSkills(match.missingSkills, MISSING_SKILLS_SHOWN)}`);
  }
  return parts.length > 0 ? parts.join(" · ") : "No dictionary skills found";
}

function describeBreakdown({ breakdown }: FindingMatch): string {
  return [
    `Skills ${breakdown.skills}/40`,
    `Relevance ${breakdown.relevance}/25`,
    `Title ${breakdown.title}/20`,
    `Freshness ${breakdown.freshness}/15`,
  ].join(" · ");
}

/** The Prepare job's state while it is unfinished, otherwise the application's status. */
function FindingBadge({ finding }: { finding: Finding }) {
  const prepare = describePrepareStatus(finding.prepareStatus);
  if (prepare && finding.applicationStatus === "working") {
    return (
      <Badge variant={finding.prepareStatus === "failed" ? "missing" : "info"}>{prepare}</Badge>
    );
  }
  return finding.applicationStatus ? (
    <Badge variant={STATUS_VARIANTS[finding.applicationStatus]}>
      {STATUS_LABELS[finding.applicationStatus]}
    </Badge>
  ) : null;
}

function FindingRowBody({ finding }: { finding: Finding }) {
  const skills = describeMatch(finding.match);
  return (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {/* Spans the chevron, gap, and avatar, so the title lines up with the company name. */}
        <div className="flex w-12 shrink-0">
          <ScoreBadge score={finding.match.score} title={describeBreakdown(finding.match)} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-foreground">{finding.title}</div>
          <div className="truncate text-xs text-muted-foreground" title={skills}>
            {finding.location ? `${finding.location} · ${skills}` : skills}
          </div>
        </div>
      </div>
      <RowTail
        badge={<FindingBadge finding={finding} />}
        timestamp={finding.publishedAt ?? finding.discoveredAt}
      />
    </>
  );
}

function FindingsCompanyGroup({
  company,
  companyLogoUrl,
  findings,
  onOpen,
  openingPostingId,
  onPrepare,
  preparingPostingId,
  onDismiss,
  onDismissCompany,
}: {
  company: string;
  companyLogoUrl: string | null;
  /** Best match first, as the server sends them. */
  findings: readonly Finding[];
  onOpen: (postingId: string) => void;
  openingPostingId: string | null;
  onPrepare: (finding: Finding) => void;
  preparingPostingId: string | null;
  onDismiss: (finding: Finding) => void;
  onDismissCompany: (company: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const best = findings[0]?.match.score ?? 0;
  return (
    <CompanyGroup
      company={company}
      companyLogoUrl={companyLogoUrl}
      count={findings.length}
      open={open}
      onToggle={() => setOpen((prev) => !prev)}
      action={
        <>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            Best
            <ScoreBadge score={best} />
          </span>
          <span
            className={cn(
              REVEAL_ON_HOVER_CLASS,
              "group-focus-within/company:opacity-100 group-hover/company:opacity-100",
              !findings.some(canDismiss) && "invisible",
            )}
          >
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Dismiss company ${company}`}
              title="Dismiss company"
              onClick={() => onDismissCompany(company)}
            >
              <EyeOff aria-hidden="true" />
            </Button>
          </span>
        </>
      }
    >
      {findings.map((finding) => (
        <li key={finding.postingId} className="group/finding relative">
          {finding.applicationId ? (
            <Link
              to="/apps/$id"
              params={{ id: finding.applicationId }}
              className={FINDING_ROW_CLASS}
            >
              <FindingRowBody finding={finding} />
            </Link>
          ) : (
            <button
              type="button"
              className={cn(FINDING_ROW_CLASS, "cursor-pointer")}
              disabled={openingPostingId === finding.postingId}
              onClick={() => onOpen(finding.postingId)}
            >
              <FindingRowBody finding={finding} />
            </button>
          )}
          {canDismiss(finding) ? (
            <span
              className={cn(
                REVEAL_ON_HOVER_CLASS,
                "absolute inset-y-0 right-4 gap-1 group-focus-within/finding:opacity-100 group-hover/finding:opacity-100",
              )}
            >
              {canPrepare(finding) ? (
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={`Prepare ${finding.title}`}
                  title="Tailor the resume and draft every answer"
                  disabled={preparingPostingId === finding.postingId}
                  onClick={() => onPrepare(finding)}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Prepare
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Dismiss ${finding.title}`}
                title="Dismiss"
                onClick={() => onDismiss(finding)}
              >
                <X aria-hidden="true" />
              </Button>
            </span>
          ) : null}
        </li>
      ))}
    </CompanyGroup>
  );
}

export function RecentFindingsSection({
  findings,
  onOpen,
  openingPostingId,
  onPrepare,
  preparingPostingId,
  onDismiss,
  onDismissCompany,
}: {
  /** Best match first. */
  findings: readonly Finding[];
  onOpen: (postingId: string) => void;
  openingPostingId: string | null;
  onPrepare: (finding: Finding) => void;
  preparingPostingId: string | null;
  onDismiss: (finding: Finding) => void;
  onDismissCompany: (company: string) => void;
}) {
  // Grouping keeps the server's order, so each company leads with its best match and the
  // companies arrive ordered by their best match too.
  const groups = groupByCompany(findings);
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
          onOpen={onOpen}
          openingPostingId={openingPostingId}
          onPrepare={onPrepare}
          preparingPostingId={preparingPostingId}
          onDismiss={onDismiss}
          onDismissCompany={onDismissCompany}
        />
      ))}
    </MissionSection>
  );
}
