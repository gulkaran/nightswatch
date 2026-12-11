import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { ActivityHeatmapCard } from "@/components/mission-control/ActivityHeatmapCard";
import {
  NeedsActionSection,
  RecentFindingsSection,
} from "@/components/mission-control/CompanySections";
import { JobUrlComposer } from "@/components/mission-control/JobUrlComposer";
import { ThisMonthCard, UsageCard } from "@/components/mission-control/StatsCards";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  fetchMissionControl,
  ingestJobUrl,
  openFinding,
  queryKeys,
  rankCompanyFindings,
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

export function MissionControlPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [jobUrlInput, setJobUrlInput] = useState("");
  const [lastScanResult, setLastScanResult] = useState<ScanNowResponse | null>(null);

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

  const openFindingMutation = useMutation({
    mutationFn: (postingId: string) => openFinding(postingId),
    onSuccess: ({ applicationId }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      void navigate({ to: "/apps/$id", params: { id: applicationId } });
    },
  });

  const rankMutation = useMutation({
    mutationFn: (company: string) => rankCompanyFindings(company),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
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

      {openFindingMutation.isError || rankMutation.isError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-error/30 bg-error-surface px-4 py-3 text-xs text-error-foreground"
        >
          <span>
            {openFindingMutation.isError
              ? `Unable to open posting: ${openFindingMutation.error.message}`
              : `Unable to start ranking: ${rankMutation.error?.message}`}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss error"
            onClick={() => {
              openFindingMutation.reset();
              rankMutation.reset();
            }}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      <div className="space-y-4">
        <NeedsActionSection items={data.needsInput} />
        <RecentFindingsSection
          findings={data.findings}
          rankRuns={data.rankRuns}
          onRank={(company) => rankMutation.mutate(company)}
          onOpen={(postingId) => openFindingMutation.mutate(postingId)}
          openingPostingId={openFindingMutation.isPending ? openFindingMutation.variables : null}
        />
      </div>
    </div>
  );
}
