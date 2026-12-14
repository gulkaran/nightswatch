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
import {
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  EyeOff,
  MoreVertical,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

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

interface ActionMenuItem {
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  tone?: "default" | "destructive";
}

/**
 * Displays a resting icon (diagonal arrow or chevron) that morphs into a vertical three-dot menu
 * trigger when hovered or focused. Clicking opens a portaled glass menu so overflow-hidden
 * section containers never clip it.
 */
function HoverActionMenu({
  restingIcon,
  label,
  items,
}: {
  restingIcon: ReactNode;
  label: string;
  items: readonly ActionMenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; right: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      return;
    }
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const estimatedMenuHeight = items.length * 36 + 12;
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow < estimatedMenuHeight && rect.top > estimatedMenuHeight
          ? Math.max(8, rect.top - estimatedMenuHeight - 4)
          : rect.bottom + 4;
      setPosition({
        top,
        right: Math.max(8, window.innerWidth - rect.right),
      });
    };
    updatePosition();
  }, [open, items.length]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleScroll = () => setOpen(false);
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleScroll);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleScroll);
    };
  }, [open]);

  if (items.length === 0) {
    return (
      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center">
        {restingIcon}
      </span>
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={cn(
          "group/trigger relative inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-icon-muted transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          open && "bg-accent text-foreground",
        )}
      >
        <span
          className={cn(
            "inline-flex items-center justify-center transition-opacity duration-100",
            open
              ? "opacity-0"
              : "opacity-100 group-hover/trigger:opacity-0 group-focus-visible/trigger:opacity-0",
          )}
        >
          {restingIcon}
        </span>
        <MoreVertical
          className={cn(
            "pointer-events-none absolute h-4 w-4 transition-opacity duration-100",
            open
              ? "opacity-100"
              : "opacity-0 group-hover/trigger:opacity-100 group-focus-visible/trigger:opacity-100",
          )}
          aria-hidden="true"
        />
      </button>
      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              style={{ top: position.top, right: position.right }}
              className="dropdown-glass fixed z-50 min-w-[148px] rounded-xl p-1 shadow-lg"
            >
              {items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    setOpen(false);
                    item.onSelect();
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                    item.tone === "destructive"
                      ? "text-error-foreground hover:bg-error-surface/80"
                      : "text-foreground hover:bg-accent/80",
                  )}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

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
  trailing,
  menuItems,
  children,
}: {
  company: string;
  companyLogoUrl: string | null;
  count: number;
  open: boolean;
  onToggle: () => void;
  trailing?: ReactNode;
  menuItems?: readonly ActionMenuItem[];
  children: ReactNode;
}) {
  const chevron = (
    <ChevronRight
      className={cn(
        "h-4 w-4 shrink-0 text-icon-muted transition-transform duration-150 ease-out",
        open && "rotate-90",
      )}
      aria-hidden="true"
    />
  );

  return (
    <div>
      <div className="group/company flex items-center gap-2 py-2.5 pr-3 pl-4 transition-colors hover:bg-accent/40">
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${company}, ${countOf(count, "role")}`}
          onClick={onToggle}
          className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <CompanyAvatar
              company={company}
              logoUrl={companyLogoUrl}
              className="h-6 w-6 rounded-md text-[11px]"
            />
            <span className="truncate text-[13px] font-medium text-foreground">{company}</span>
            <span className="shrink-0 tabular-nums text-xs text-muted-foreground">{count}</span>
          </span>
          {trailing}
        </button>
        {menuItems && menuItems.length > 0 ? (
          <HoverActionMenu
            restingIcon={chevron}
            label={`Actions for ${company}`}
            items={menuItems}
          />
        ) : (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`Toggle ${company}`}
            onClick={onToggle}
            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-icon-muted transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {chevron}
          </button>
        )}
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
/** Aligns a needs-action row's score pill with the company avatar above it. */
const ROW_CLASS = cn(ROW_BASE_CLASS, "pl-4");
/** Main clickable area of a finding row; the arrow/menu trigger sits in the sibling slot. */
const FINDING_ROW_CLASS =
  "flex min-w-0 flex-1 items-center justify-between gap-4 py-2.5 pl-4 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** Shows a next action only while its row is hovered or focused, or on touch screens. */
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
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <ScoreBadge score={item.matchScore} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-foreground">{item.title}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {describeApplicationStatus(item)?.text ?? STATUS_LABELS[item.status]}
                </div>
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
 * The Prepare job's state while it is unfinished, otherwise the application's status.
 * Merely viewing a finding creates a `working` row with `prepareStatus === null`; hide the pill
 * until Prepare actually starts.
 */
function FindingBadge({ finding }: { finding: Finding }) {
  if (finding.applicationStatus === "working") {
    if (finding.prepareStatus === null) {
      return null;
    }
    const prepare = describePrepareStatus(finding.prepareStatus);
    if (prepare) {
      return (
        <Badge variant={finding.prepareStatus === "failed" ? "missing" : "info"}>{prepare}</Badge>
      );
    }
    return <Badge variant="info">Working</Badge>;
  }
  return finding.applicationStatus ? (
    <Badge variant={STATUS_VARIANTS[finding.applicationStatus]}>
      {STATUS_LABELS[finding.applicationStatus]}
    </Badge>
  ) : null;
}

function FindingRowBody({ finding }: { finding: Finding }) {
  const locationPill = formatLocationPill(finding.location, finding.remotePolicy);
  const salaryPill = finding.salaryRange?.trim() || null;

  return (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <ScoreBadge score={finding.match.score} title={describeBreakdown(finding.match)} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="truncate text-[13px] font-medium text-foreground">{finding.title}</div>
          {locationPill || salaryPill ? (
            <div className="flex flex-wrap items-center gap-1.5">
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
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        <FindingBadge finding={finding} />
        <span className="hidden shrink-0 tabular-nums text-xs text-secondary-label sm:inline">
          {formatRelativeTime(finding.publishedAt ?? finding.discoveredAt)}
        </span>
      </div>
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
  onPrepareCompany,
  preparingCompany,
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
  onPrepareCompany: (company: string) => void;
  preparingCompany: string | null;
  onDismiss: (finding: Finding) => void;
  onDismissCompany: (company: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const best = findings[0]?.match.score ?? 0;

  const companyMenuItems: ActionMenuItem[] = [];
  if (findings.some(canPrepare)) {
    companyMenuItems.push({
      label: "Prepare all",
      icon: <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />,
      disabled: preparingCompany === company,
      onSelect: () => onPrepareCompany(company),
    });
  }
  if (findings.some(canDismiss)) {
    companyMenuItems.push({
      label: "Dismiss all",
      icon: <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />,
      tone: "destructive",
      onSelect: () => onDismissCompany(company),
    });
  }

  return (
    <CompanyGroup
      company={company}
      companyLogoUrl={companyLogoUrl}
      count={findings.length}
      open={open}
      onToggle={() => setOpen((prev) => !prev)}
      trailing={
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          Best
          <ScoreBadge score={best} />
        </span>
      }
      menuItems={companyMenuItems}
    >
      {findings.map((finding) => {
        const findingMenuItems: ActionMenuItem[] = [];
        if (canPrepare(finding)) {
          findingMenuItems.push({
            label: "Prepare",
            icon: <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />,
            disabled: preparingPostingId === finding.postingId || preparingCompany === company,
            onSelect: () => onPrepare(finding),
          });
        }
        if (canDismiss(finding)) {
          findingMenuItems.push({
            label: "Dismiss",
            icon: <X className="h-3.5 w-3.5" aria-hidden="true" />,
            tone: "destructive",
            onSelect: () => onDismiss(finding),
          });
        }

        return (
          <li
            key={finding.postingId}
            className="group/finding flex items-center gap-1 pr-3 transition-colors hover:bg-accent/70"
          >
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
            <HoverActionMenu
              restingIcon={
                <ArrowUpRight
                  className="h-4 w-4 text-icon-muted transition-transform duration-100 ease-out group-hover/finding:translate-x-0.5 group-hover/finding:-translate-y-0.5 group-hover/finding:text-foreground"
                  aria-hidden="true"
                />
              }
              label={`Actions for ${finding.title}`}
              items={findingMenuItems}
            />
          </li>
        );
      })}
    </CompanyGroup>
  );
}

export function RecentFindingsSection({
  findings,
  onOpen,
  openingPostingId,
  onPrepare,
  preparingPostingId,
  onPrepareCompany,
  preparingCompany,
  onDismiss,
  onDismissCompany,
}: {
  /** Best match first. */
  findings: readonly Finding[];
  onOpen: (postingId: string) => void;
  openingPostingId: string | null;
  onPrepare: (finding: Finding) => void;
  preparingPostingId: string | null;
  onPrepareCompany: (company: string) => void;
  preparingCompany: string | null;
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
          onPrepareCompany={onPrepareCompany}
          preparingCompany={preparingCompany}
          onDismiss={onDismiss}
          onDismissCompany={onDismissCompany}
        />
      ))}
    </MissionSection>
  );
}
