import { OnboardingFlow } from "@/components/OnboardingFlow";
import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  fetchMissionControl,
  ingestJobUrl,
  markMissionControlVisited,
  queryKeys,
  runApplicationAnyway,
  triggerBoardScan,
  updateOperatingMode,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import type {
  ApplicationStatus,
  ApplicationSummary,
  OperatingMode,
  ScanNowResponse,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCheck,
  Compass,
  Link2,
  Pause,
  Play,
  Radar,
  RotateCcw,
  ShieldCheck,
  X,
  Zap,
} from "lucide-react";
import { type FormEvent, useState } from "react";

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
  showFilterReason = false,
  onRunAnyway,
  runningAnywayId,
}: {
  title: string;
  description: string;
  items: readonly ApplicationSummary[];
  emptyLabel: string;
  highlightPriority?: boolean;
  showFilterReason?: boolean;
  onRunAnyway?: (applicationId: string) => void;
  runningAnywayId?: string | null;
}) {
  return (
    <section className="rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-foreground">{title}</h2>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
        <Badge variant={highlightPriority && items.length > 0 ? "stretch" : "secondary"}>
          <span className="tabular-nums">{items.length}</span>
        </Badge>
      </div>

      {items.length === 0 ? (
        <div className="px-4 py-6 text-[13px] text-muted-foreground">{emptyLabel}</div>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 pr-4">
              <Link
                to="/apps/$id"
                params={{ id: item.id }}
                className="group flex min-w-0 flex-1 items-center justify-between gap-4 px-4 py-2.5 transition-colors hover:bg-accent"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <CompanyAvatar
                    company={item.company}
                    logoUrl={item.companyLogoUrl}
                    className="h-7 w-7 rounded-md text-xs"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-foreground">
                      {item.title}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="truncate">{item.company}</span>
                      {showFilterReason && item.filterReason ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate text-error-foreground">
                            {item.filterReason}
                          </span>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Badge variant={getStatusVariant(item.status)}>
                    {formatStatusLabel(item.status)}
                  </Badge>
                  <ArrowUpRight
                    className="h-4 w-4 text-icon-muted transition-transform duration-100 ease-out group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                    aria-hidden="true"
                  />
                </div>
              </Link>
              {onRunAnyway ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  aria-label={`Run anyway for ${item.company} ${item.title}`}
                  disabled={runningAnywayId === item.id}
                  onClick={() => onRunAnyway(item.id)}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  {runningAnywayId === item.id ? "Queueing..." : "Run Anyway"}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MissionControlPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [jobUrlInput, setJobUrlInput] = useState("");
  const [lastScanResult, setLastScanResult] = useState<ScanNowResponse | null>(null);
  const [runningAnywayId, setRunningAnywayId] = useState<string | null>(null);
  const [runAnywayError, setRunAnywayError] = useState<string | null>(null);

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

  const scanMutation = useMutation({
    mutationFn: () => triggerBoardScan(),
    onSuccess: (result) => {
      setLastScanResult(result);
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
  });

  const ingestUrlMutation = useMutation({
    mutationFn: (url: string) => ingestJobUrl(url),
    onSuccess: (result) => {
      setJobUrlInput("");
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      void navigate({
        to: "/apps/$id",
        params: { id: result.detail.application.id },
      });
    },
  });

  const visitMutation = useMutation({
    mutationFn: () => markMissionControlVisited(),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.missionControl, updated);
    },
  });

  const runAnywayMutation = useMutation({
    mutationFn: (applicationId: string) => runApplicationAnyway(applicationId),
    onMutate: (applicationId) => {
      setRunningAnywayId(applicationId);
      setRunAnywayError(null);
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.application(result.detail.application.id),
      });
    },
    onError: (error) => {
      setRunAnywayError(error.message);
    },
    onSettled: () => {
      setRunningAnywayId(null);
    },
  });

  const handlePasteUrlSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = jobUrlInput.trim();
    if (trimmed.length === 0) {
      return;
    }
    ingestUrlMutation.mutate(trimmed);
  };

  if (missionQuery.isPending) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-6 py-8">
        <div className="h-8 w-56 animate-pulse rounded-md bg-muted" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="h-24 animate-pulse rounded-xl bg-muted" />
          <div className="h-24 animate-pulse rounded-xl bg-muted" />
          <div className="h-24 animate-pulse rounded-xl bg-muted" />
        </div>
      </div>
    );
  }

  if (missionQuery.isError) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-xl border border-error/30 bg-error-surface p-5 text-error-foreground">
          <div className="flex items-center gap-2 text-sm font-semibold">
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
      <header className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
              Mission Control
            </h1>
            <Badge variant={isPaused ? "missing" : "matched"}>
              {isPaused ? "Paused" : "Running"}
            </Badge>
          </div>
          <p className="text-[13px] text-muted-foreground">
            Autonomous job discovery, resume tailoring, and submission review.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="default"
            aria-label="Scan now"
            disabled={scanMutation.isPending}
            onClick={() => scanMutation.mutate()}
          >
            <Radar
              className={cn("h-3.5 w-3.5", scanMutation.isPending && "animate-spin")}
              aria-hidden="true"
            />
            {scanMutation.isPending ? "Scanning..." : "Scan Now"}
          </Button>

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
        </div>
      </header>

      {scanMutation.isError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-error/30 bg-error-surface px-4 py-3 text-xs text-error-foreground"
        >
          <span>Scan failed: {scanMutation.error.message}</span>
          <Button variant="ghost" size="icon-sm" onClick={() => scanMutation.reset()}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      {lastScanResult ? (
        <output className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-foreground">
            <span className="font-semibold">
              {lastScanResult.isFirstSync
                ? "Initial catalog index complete"
                : "Board scan complete"}
            </span>
            <span className="tabular-nums text-muted-foreground">
              {lastScanResult.boardsPolled} boards · {lastScanResult.discoveredCount} new ·{" "}
              {lastScanResult.passedCount} passed · {lastScanResult.skippedCount} skipped
            </span>
            {lastScanResult.boardErrors.length > 0 ? (
              <Badge variant="missing">
                {lastScanResult.boardErrors.length} board error
                {lastScanResult.boardErrors.length === 1 ? "" : "s"}
              </Badge>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss scan summary"
            onClick={() => setLastScanResult(null)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </output>
      ) : null}

      {!data.onboarded ? (
        <OnboardingFlow
          onCompleted={(updated) => {
            queryClient.setQueryData(queryKeys.missionControl, updated);
          }}
        />
      ) : null}

      <section aria-label="Paste job URL" className="rounded-xl border border-border bg-card p-4">
        <form
          onSubmit={handlePasteUrlSubmit}
          className="flex flex-col gap-2.5 sm:flex-row sm:items-center"
        >
          <Input
            type="url"
            value={jobUrlInput}
            onChange={(event) => {
              setJobUrlInput(event.target.value);
              if (ingestUrlMutation.isError) {
                ingestUrlMutation.reset();
              }
            }}
            placeholder="Paste a Greenhouse, Ashby, or Lever job URL to run Nightswatch..."
            aria-label="Paste job URL"
            startIcon={<Link2 />}
            className="min-w-0 flex-1"
          />
          <Button
            type="submit"
            disabled={ingestUrlMutation.isPending || jobUrlInput.trim().length === 0}
            className="shrink-0"
          >
            {ingestUrlMutation.isPending ? "Ingesting..." : "Paste Job URL"}
          </Button>
        </form>
        {ingestUrlMutation.isError ? (
          <p role="alert" className="mt-2 text-xs text-error-foreground">
            {ingestUrlMutation.error.message}
          </p>
        ) : null}
      </section>

      <section aria-label="Operating mode" className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-foreground">Operating Mode</h2>
          {modeMutation.isError ? (
            <span className="text-xs text-error-foreground">{modeMutation.error.message}</span>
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
                  "flex cursor-pointer flex-col items-start gap-1 rounded-lg border p-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected ? "border-primary bg-accent" : "border-border bg-card hover:bg-accent",
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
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
                <p className="text-xs leading-snug text-muted-foreground">{option.description}</p>
              </button>
            );
          })}
        </fieldset>
      </section>

      <section aria-label="Since you last visited" className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[13px] font-semibold text-foreground">Since You Last Visited</h2>
          <div className="flex items-center gap-2.5">
            <span className="tabular-nums text-xs text-secondary-label">
              {formatTimestamp(data.lastVisitedAt)}
            </span>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Mark caught up"
              disabled={visitMutation.isPending}
              onClick={() => visitMutation.mutate()}
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Mark caught up
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="text-xs text-secondary-label">Submitted</div>
            <div className="tabular-nums mt-1 text-[24px] font-semibold tracking-tight text-foreground">
              {data.sinceLastVisited.submitted}
            </div>
            <div className="tabular-nums mt-1 text-2xs text-muted-foreground">
              {data.counts.submitted} total submitted
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="text-xs text-secondary-label">Needs Your Input</div>
            <div className="tabular-nums mt-1 text-[24px] font-semibold tracking-tight text-foreground">
              {data.sinceLastVisited.needsInput}
            </div>
            <div className="tabular-nums mt-1 text-2xs text-muted-foreground">
              {data.counts.needs_input} waiting now
            </div>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="text-xs text-secondary-label">Matched Roles</div>
            <div className="tabular-nums mt-1 text-[24px] font-semibold tracking-tight text-foreground">
              {data.sinceLastVisited.matched}
            </div>
            <div className="tabular-nums mt-1 text-2xs text-muted-foreground">
              {data.counts.active} active pipeline
            </div>
          </div>
        </div>
      </section>

      {runAnywayError ? (
        <div
          role="alert"
          className="rounded-xl border border-error/30 bg-error-surface px-4 py-3 text-xs text-error-foreground"
        >
          Unable to override filtered application: {runAnywayError}
        </div>
      ) : null}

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
          title="Filtered / Skipped"
          description="Postings skipped by deterministic filter rules."
          items={data.filtered}
          emptyLabel="No filtered postings."
          showFilterReason
          onRunAnyway={(applicationId) => runAnywayMutation.mutate(applicationId)}
          runningAnywayId={runningAnywayId}
        />
        <ApplicationSection
          title="Closed / Archived"
          description="Rejected, withdrawn, or dismissed applications."
          items={data.closed}
          emptyLabel="No closed applications."
        />
      </div>
    </div>
  );
}
