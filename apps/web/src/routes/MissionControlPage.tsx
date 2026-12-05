import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchMissionControl, queryKeys, updateOperatingMode } from "@/lib/api";
import { cn } from "@/lib/cn";
import type {
  ApplicationStatus,
  ApplicationSummary,
  NeedsInputReason,
  OperatingMode,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  Compass,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";

interface ModeOption {
  value: OperatingMode;
  label: string;
  description: string;
}

const OPERATING_MODES: readonly ModeOption[] = [
  {
    value: "full_autopilot",
    label: "Full Autopilot",
    description: "Tailor, autofill, and submit matched roles automatically.",
  },
  {
    value: "approve_before_submit",
    label: "Approve Before Submit",
    description: "Prepare every application and pause for your sign-off.",
  },
  {
    value: "discover",
    label: "Discover",
    description: "Scan boards and score postings without autofilling.",
  },
];

function formatStatusLabel(status: ApplicationStatus): string {
  switch (status) {
    case "working":
      return "Working";
    case "needs_input":
      return "Needs Input";
    case "submitted":
      return "Submitted";
    case "screening":
      return "Screening";
    case "interviewing":
      return "Interviewing";
    case "post_interview":
      return "Post-Interview";
    case "offer":
      return "Offer";
    case "filtered":
      return "Filtered";
    case "rejected":
      return "Rejected";
    case "withdrawn":
      return "Withdrawn";
    case "dismissed":
      return "Dismissed";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

function getStatusVariant(
  status: ApplicationStatus,
): "default" | "secondary" | "outline" | "matched" | "missing" | "stretch" | "info" {
  switch (status) {
    case "needs_input":
      return "stretch";
    case "working":
      return "info";
    case "submitted":
    case "screening":
    case "interviewing":
    case "post_interview":
    case "offer":
      return "matched";
    case "filtered":
      return "secondary";
    case "rejected":
    case "withdrawn":
    case "dismissed":
      return "missing";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

function formatNeedsInputReason(reason: NeedsInputReason | null): string | null {
  if (reason === null) {
    return null;
  }
  switch (reason) {
    case "approval_required":
      return "Approval required";
    case "blocker_captcha":
      return "CAPTCHA verification";
    case "blocker_auth":
      return "Account sign-in required";
    case "blocker_missing_info":
      return "Missing profile answer";
    case "blocker_submission_error":
      return "Submission error";
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

function formatTimestamp(iso: string | null): string {
  if (iso === null) {
    return "First visit";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function ApplicationSection({
  title,
  description,
  items,
  emptyLabel,
  highlightPriority = false,
}: {
  title: string;
  description: string;
  items: readonly ApplicationSummary[];
  emptyLabel: string;
  highlightPriority?: boolean;
}) {
  return (
    <section className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
        <div>
          <h2 className="text-[14px] font-semibold tracking-tight text-[var(--fg)]">{title}</h2>
          <p className="text-[12px] text-[var(--fg-subtle)]">{description}</p>
        </div>
        <Badge variant={highlightPriority && items.length > 0 ? "stretch" : "secondary"}>
          <span className="tabular-nums">{items.length}</span>
        </Badge>
      </div>

      {items.length === 0 ? (
        <div className="px-4 py-6 text-[13px] text-[var(--fg-subtle)]">{emptyLabel}</div>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {items.map((item) => {
            const reasonText = formatNeedsInputReason(item.needsInputReason);
            return (
              <li key={item.id}>
                <Link
                  to="/apps/$id"
                  params={{ id: item.id }}
                  className="group flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:bg-[var(--surface-subtle)]"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-semibold text-[var(--fg)]">
                        {item.company}
                      </span>
                      <span className="text-[var(--fg-subtle)]">/</span>
                      <span className="truncate text-[13px] text-[var(--fg-muted)]">
                        {item.title}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--fg-subtle)]">
                      <span className="uppercase">{item.ats}</span>
                      {reasonText ? (
                        <span className="text-[var(--stretch-fg)]">{reasonText}</span>
                      ) : null}
                      {item.filterReason ? <span>{item.filterReason}</span> : null}
                      <span className="tabular-nums">
                        Updated {formatTimestamp(item.updatedAt)}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge variant={getStatusVariant(item.status)}>
                      {formatStatusLabel(item.status)}
                    </Badge>
                    <ArrowUpRight
                      className="h-4 w-4 text-[var(--fg-subtle)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--fg)]"
                      aria-hidden="true"
                    />
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function MissionControlPage() {
  const queryClient = useQueryClient();

  const missionQuery = useQuery({
    queryKey: queryKeys.missionControl,
    queryFn: () => fetchMissionControl(),
  });

  const modeMutation = useMutation({
    mutationFn: (payload: Parameters<typeof updateOperatingMode>[0]) =>
      updateOperatingMode(payload),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.missionControl, updated);
    },
  });

  if (missionQuery.isPending) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-6 py-8">
        <div className="h-8 w-56 animate-pulse rounded-[var(--radius-sm)] bg-[var(--surface-subtle)]" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="h-24 animate-pulse rounded-[var(--radius-lg)] bg-[var(--surface-subtle)]" />
          <div className="h-24 animate-pulse rounded-[var(--radius-lg)] bg-[var(--surface-subtle)]" />
          <div className="h-24 animate-pulse rounded-[var(--radius-lg)] bg-[var(--surface-subtle)]" />
        </div>
      </div>
    );
  }

  if (missionQuery.isError) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-[var(--radius-lg)] border border-[var(--missing-border)] bg-[var(--missing-bg)] p-5 text-[var(--missing-fg)]">
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Unable to load Mission Control
          </div>
          <p className="mt-1 text-[13px] opacity-90">{missionQuery.error.message}</p>
          <Button
            variant="outline"
            size="sm"
            className="mt-4"
            onClick={() => void missionQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const data = missionQuery.data;
  const isPaused = data.daemonState === "paused";

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-8">
      <header className="flex flex-col gap-4 border-b border-[var(--border)] pb-6 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[22px] font-semibold tracking-tight text-[var(--fg)]">
              Mission Control
            </h1>
            <Badge variant={isPaused ? "missing" : "matched"}>
              {isPaused ? "Paused" : "Running"}
            </Badge>
          </div>
          <p className="text-[13px] text-[var(--fg-muted)]">
            Autonomous job discovery, resume tailoring, and submission review.
          </p>
        </div>

        <Button
          variant={isPaused ? "default" : "destructive"}
          size="default"
          aria-label={isPaused ? "Resume daemon" : "Pause daemon"}
          disabled={modeMutation.isPending}
          onClick={() =>
            modeMutation.mutate({
              daemonState: isPaused ? "running" : "paused",
            })
          }
        >
          {isPaused ? (
            <>
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              Resume daemon
            </>
          ) : (
            <>
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              Pause daemon
            </>
          )}
        </Button>
      </header>

      {!data.onboarded ? (
        <section
          aria-label="Onboarding setup"
          className="rounded-[var(--radius-lg)] border border-[var(--info-border)] bg-[var(--info-bg)] p-5 text-[var(--info-fg)]"
        >
          <div className="flex items-start gap-3">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1.5">
              <h2 className="text-[15px] font-semibold">Complete your Nightswatch setup</h2>
              <p className="text-[13px] leading-relaxed opacity-90">
                Add your base LaTeX resume, target role criteria, and preferred CLI model provider
                before starting autonomous runs. Until onboarding finishes, Nightswatch stays ready
                to verify your profile and rules.
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-[12px] font-medium">
                <span className="rounded-full border border-current/25 px-2.5 py-0.5">
                  1. Base resume &amp; stories
                </span>
                <span className="rounded-full border border-current/25 px-2.5 py-0.5">
                  2. Deterministic filter rules
                </span>
                <span className="rounded-full border border-current/25 px-2.5 py-0.5">
                  3. ATS credentials &amp; mode
                </span>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <section
        aria-label="Operating mode"
        className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-[var(--fg)]">Operating Mode</h2>
          {modeMutation.isError ? (
            <span className="text-[12px] text-[var(--missing-fg)]">
              {modeMutation.error.message}
            </span>
          ) : null}
        </div>
        <fieldset
          aria-label="Operating mode"
          className="grid grid-cols-1 gap-2.5 border-0 p-0 md:grid-cols-3"
        >
          {OPERATING_MODES.map((option) => {
            const selected = data.operatingMode === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={selected}
                aria-label={option.label}
                disabled={modeMutation.isPending}
                onClick={() => modeMutation.mutate({ operatingMode: option.value })}
                className={cn(
                  "flex cursor-pointer flex-col items-start gap-1 rounded-[var(--radius-md)] border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ring)]",
                  selected
                    ? "border-[var(--accent)] bg-[var(--surface-subtle)]"
                    : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]",
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--fg)]">
                    {option.value === "full_autopilot" ? (
                      <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : option.value === "approve_before_submit" ? (
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {option.label}
                  </span>
                  {selected ? <Badge variant="default">Active</Badge> : null}
                </div>
                <p className="text-[12px] leading-snug text-[var(--fg-muted)]">
                  {option.description}
                </p>
              </button>
            );
          })}
        </fieldset>
      </section>

      <section aria-label="Since you last visited" className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-[var(--fg)]">Since You Last Visited</h2>
          <span className="tabular-nums text-[12px] text-[var(--fg-subtle)]">
            {formatTimestamp(data.lastVisitedAt)}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="text-[12px] text-[var(--fg-subtle)]">Submitted</div>
            <div className="tabular-nums mt-1 text-[24px] font-semibold tracking-tight text-[var(--fg)]">
              {data.sinceLastVisited.submitted}
            </div>
            <div className="tabular-nums mt-1 text-[11px] text-[var(--fg-muted)]">
              {data.counts.submitted} total submitted
            </div>
          </div>
          <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="text-[12px] text-[var(--fg-subtle)]">Needs Your Input</div>
            <div className="tabular-nums mt-1 text-[24px] font-semibold tracking-tight text-[var(--fg)]">
              {data.sinceLastVisited.needsInput}
            </div>
            <div className="tabular-nums mt-1 text-[11px] text-[var(--fg-muted)]">
              {data.counts.needs_input} waiting now
            </div>
          </div>
          <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="text-[12px] text-[var(--fg-subtle)]">Matched Roles</div>
            <div className="tabular-nums mt-1 text-[24px] font-semibold tracking-tight text-[var(--fg)]">
              {data.sinceLastVisited.matched}
            </div>
            <div className="tabular-nums mt-1 text-[11px] text-[var(--fg-muted)]">
              {data.counts.active} active pipeline
            </div>
          </div>
        </div>
      </section>

      <div className="space-y-5">
        <ApplicationSection
          title="Needs Your Input"
          description="Approvals and blockers waiting on your action."
          items={data.needsInput}
          emptyLabel="No applications need your input right now."
          highlightPriority
        />
        <ApplicationSection
          title="Active"
          description="Applications in screening, interviewing, or offer stages."
          items={data.active}
          emptyLabel="No active interview-stage applications yet."
        />
        <ApplicationSection
          title="Recent Runs"
          description="Latest daemon runs across discovery, tailoring, and submission."
          items={data.recentRuns}
          emptyLabel="No recent pipeline runs yet."
        />
        <ApplicationSection
          title="Filtered"
          description="Postings skipped by deterministic filter rules."
          items={data.filtered}
          emptyLabel="No filtered postings."
        />
        <ApplicationSection
          title="Closed"
          description="Rejected, withdrawn, or dismissed applications."
          items={data.closed}
          emptyLabel="No closed applications."
        />
      </div>
    </div>
  );
}
