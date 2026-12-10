import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { ActivityHeatmapCard } from "@/components/mission-control/ActivityHeatmapCard";
import { JobUrlComposer } from "@/components/mission-control/JobUrlComposer";
import { ThisMonthCard, UsageCard } from "@/components/mission-control/StatsCards";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  fetchMissionControl,
  ingestJobUrl,
  queryKeys,
  runApplicationAnyway,
  triggerBoardScan,
  updateOperatingMode,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatRelativeTime } from "@/lib/time";
import type { ApplicationStatus, ApplicationSummary, ScanNowResponse } from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, ArrowUpRight, ChevronRight, RotateCcw, X } from "lucide-react";
import { type FormEvent, useState } from "react";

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

function ApplicationSection({
  title,
  items,
  emptyLabel,
  defaultOpen = true,
  highlightPriority = false,
  showFilterReason = false,
  onRunAnyway,
  runningAnywayId,
}: {
  title: string;
  items: readonly ApplicationSummary[];
  emptyLabel: string;
  defaultOpen?: boolean;
  highlightPriority?: boolean;
  showFilterReason?: boolean;
  onRunAnyway?: (applicationId: string) => void;
  runningAnywayId?: string | null;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <section className="context-glass overflow-hidden rounded-2xl">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-[13px] font-semibold tracking-tight text-foreground">
            {title}
          </h2>
          <Badge variant={highlightPriority && items.length > 0 ? "stretch" : "secondary"}>
            <span className="tabular-nums">{items.length}</span>
          </Badge>
        </div>
        <ChevronRight
          className={cn(
            "h-4 w-4 shrink-0 text-icon-muted transition-transform duration-150 ease-out",
            isOpen && "rotate-90",
          )}
          aria-hidden="true"
        />
      </button>

      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-150 ease-out",
          isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <div className="border-t border-border/70">
            {items.length === 0 ? (
              <div className="px-4 py-5 text-[13px] text-muted-foreground">{emptyLabel}</div>
            ) : (
              <ul className="divide-y divide-border/60">
                {items.map((item) => (
                  <li key={item.id} className="flex items-center justify-between">
                    <Link
                      to="/apps/$id"
                      params={{ id: item.id }}
                      className="group flex min-w-0 flex-1 items-center justify-between gap-4 px-4 py-2.5 transition-colors hover:bg-accent/70"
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
                      <div className="flex shrink-0 items-center gap-2.5">
                        <Badge variant={getStatusVariant(item.status)}>
                          {formatStatusLabel(item.status)}
                        </Badge>
                        <span className="hidden shrink-0 tabular-nums text-xs text-secondary-label sm:inline">
                          {formatRelativeTime(item.updatedAt)}
                        </span>
                        <ArrowUpRight
                          className="h-4 w-4 text-icon-muted transition-transform duration-100 ease-out group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                          aria-hidden="true"
                        />
                      </div>
                    </Link>
                    {onRunAnyway ? (
                      <div className="shrink-0 pr-4">
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Run anyway for ${item.company} ${item.title}`}
                          disabled={runningAnywayId === item.id}
                          onClick={() => onRunAnyway(item.id)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          {runningAnywayId === item.id ? "Queueing..." : "Run Anyway"}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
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
      <div className="mx-auto max-w-5xl space-y-6 px-6 py-10">
        <div className="mx-auto h-7 w-40 animate-pulse rounded-md bg-muted" />
        <div className="mx-auto h-28 max-w-2xl animate-pulse rounded-2xl bg-muted" />
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-12">
          <div className="h-44 animate-pulse rounded-2xl bg-muted md:col-span-2 lg:col-span-6" />
          <div className="h-44 animate-pulse rounded-2xl bg-muted lg:col-span-3" />
          <div className="h-44 animate-pulse rounded-2xl bg-muted lg:col-span-3" />
        </div>
        <div className="h-48 animate-pulse rounded-2xl bg-muted" />
      </div>
    );
  }

  if (missionQuery.isError) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-12">
        <div className="rounded-2xl border border-error/30 bg-error-surface p-5 text-error-foreground">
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
    <div className="mx-auto max-w-5xl space-y-6 px-6 py-10">
      <header className="flex flex-col items-center gap-5 pt-2">
        <div className="flex items-center gap-2.5">
          <NightswatchLogo className="h-7 w-7" />
          <h1 className="text-[22px] font-semibold tracking-tight lowercase text-foreground">
            nightswatch
          </h1>
        </div>

        <JobUrlComposer
          jobUrlInput={jobUrlInput}
          onJobUrlChange={(value) => {
            setJobUrlInput(value);
            if (ingestUrlMutation.isError) {
              ingestUrlMutation.reset();
            }
          }}
          onSubmit={handlePasteUrlSubmit}
          isIngesting={ingestUrlMutation.isPending}
          ingestError={ingestUrlMutation.isError ? ingestUrlMutation.error.message : null}
          operatingMode={data.operatingMode}
          daemonState={data.daemonState}
          isUpdatingMode={modeMutation.isPending}
          modeError={modeMutation.isError ? modeMutation.error.message : null}
          onModeChange={(operatingMode) => modeMutation.mutate({ operatingMode })}
          onToggleDaemon={() =>
            modeMutation.mutate({
              daemonState: isPaused ? "running" : "paused",
            })
          }
          onScanNow={() => scanMutation.mutate()}
          isScanning={scanMutation.isPending}
        />
      </header>

      {scanMutation.isError ? (
        <div
          role="alert"
          className="mx-auto flex max-w-2xl items-center justify-between gap-3 rounded-xl border border-error/30 bg-error-surface px-4 py-3 text-xs text-error-foreground"
        >
          <span>Scan failed: {scanMutation.error.message}</span>
          <Button variant="ghost" size="icon-sm" onClick={() => scanMutation.reset()}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      {lastScanResult ? (
        <output className="context-glass mx-auto flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs">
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
            {lastScanResult.boardsCoolingDown > 0 ? (
              <Badge variant="stretch">{lastScanResult.boardsCoolingDown} cooling down</Badge>
            ) : null}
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

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-12">
        <ActivityHeatmapCard activity={data.activity} className="md:col-span-2 lg:col-span-6" />
        <UsageCard usage={data.usage} className="md:col-span-1 lg:col-span-3" />
        <ThisMonthCard thisMonth={data.thisMonth} className="md:col-span-1 lg:col-span-3" />
      </div>

      {runAnywayError ? (
        <div
          role="alert"
          className="rounded-xl border border-error/30 bg-error-surface px-4 py-3 text-xs text-error-foreground"
        >
          Unable to override filtered application: {runAnywayError}
        </div>
      ) : null}

      <div className="space-y-4">
        <ApplicationSection
          title="Needs Your Input"
          items={data.needsInput}
          emptyLabel="No applications need your input right now."
          highlightPriority
        />
        <ApplicationSection
          title="Active"
          items={data.active}
          emptyLabel="No active interview-stage applications yet."
        />
        <ApplicationSection
          title="Recent Runs"
          items={data.recentRuns}
          emptyLabel="No recent pipeline runs yet."
        />
        <ApplicationSection
          title="Filtered / Skipped"
          items={data.filtered}
          emptyLabel="No filtered postings."
          showFilterReason
          onRunAnyway={(applicationId) => runAnywayMutation.mutate(applicationId)}
          runningAnywayId={runningAnywayId}
        />
        <ApplicationSection
          title="Closed / Archived"
          items={data.closed}
          emptyLabel="No closed applications."
        />
      </div>
    </div>
  );
}
