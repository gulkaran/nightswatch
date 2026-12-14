import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { ActivityHeatmapCard } from "@/components/mission-control/ActivityHeatmapCard";
import {
  NeedsActionSection,
  RecentFindingsSection,
} from "@/components/mission-control/CompanySections";
import { JobUrlComposer } from "@/components/mission-control/JobUrlComposer";
import { ThisMonthCard, UsageCard } from "@/components/mission-control/StatsCards";
import { UndoToast } from "@/components/mission-control/UndoToast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  dismissCompany,
  dismissPosting,
  fetchMissionControl,
  ingestJobUrl,
  openFinding,
  queryKeys,
  restorePostings,
  triggerBoardScan,
  updateDaemonState,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { countOf } from "@/lib/plural";
import { usePrepareCompany, usePreparePosting } from "@/lib/prepare";
import { formatRelativeTime } from "@/lib/time";
import type {
  ApplicationStatus,
  ApplicationSummary,
  Finding,
  MissionControlResponse,
  ScanNowResponse,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { AlertTriangle, ArrowUpRight, ChevronRight, RotateCcw, X } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";

type DismissTarget = { kind: "posting"; finding: Finding } | { kind: "company"; company: string };

/** The last dismissal, held so its toast can restore exactly the postings it hid. */
interface UndoableDismissal {
  message: string;
  postingIds: string[];
  dismissedAt: string;
}

function FindingsErrorAlert({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-xl border border-error/30 bg-error-surface px-4 py-3 text-xs text-error-foreground"
    >
      <span>{message}</span>
      <Button variant="ghost" size="icon-sm" aria-label="Close error" onClick={onClose}>
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </div>
  );
}

export function MissionControlPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [jobUrlInput, setJobUrlInput] = useState("");
  const [lastScanResult, setLastScanResult] = useState<ScanNowResponse | null>(null);

  const missionQuery = useQuery({
    queryKey: queryKeys.missionControl,
    queryFn: () => fetchMissionControl(),
  });

  const daemonMutation = useMutation({
    mutationFn: (payload: Parameters<typeof updateDaemonState>[0]) => updateDaemonState(payload),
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

  const prepareMutation = usePreparePosting();
  const prepareCompanyMutation = usePrepareCompany();

  const [undoable, setUndoable] = useState<UndoableDismissal | null>(null);
  const closeUndoToast = useCallback(() => setUndoable(null), []);

  const restoreMutation = useMutation({
    mutationFn: (postingIds: string[]) => restorePostings(postingIds),
    onSuccess: () => {
      setUndoable(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
  });

  const dismissMutation = useMutation({
    mutationFn: (target: DismissTarget) =>
      target.kind === "posting"
        ? dismissPosting(target.finding.postingId)
        : dismissCompany(target.company),
    onSuccess: (dismissal, target) => {
      // A repeat click dismisses nothing new, so keep the toast that can undo the first.
      if (dismissal.postingIds.length === 0) {
        return;
      }
      const hidden = new Set(dismissal.postingIds);
      queryClient.setQueryData<MissionControlResponse>(queryKeys.missionControl, (prev) =>
        prev
          ? { ...prev, findings: prev.findings.filter((finding) => !hidden.has(finding.postingId)) }
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      restoreMutation.reset();
      setUndoable({
        message:
          target.kind === "posting"
            ? `Dismissed ${target.finding.title} at ${target.finding.company}`
            : `Dismissed ${target.company}`,
        postingIds: dismissal.postingIds,
        dismissedAt: dismissal.dismissedAt,
      });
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
          daemonState={data.daemonState}
          isUpdatingDaemon={daemonMutation.isPending}
          daemonError={daemonMutation.isError ? daemonMutation.error.message : null}
          onToggleDaemon={() =>
            daemonMutation.mutate({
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
              {countOf(lastScanResult.boardsPolled, "board")} · {lastScanResult.discoveredCount} new
              · {lastScanResult.passedCount} passed · {lastScanResult.skippedCount} skipped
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

      {openFindingMutation.isError ? (
        <FindingsErrorAlert
          message={`Unable to open posting: ${openFindingMutation.error.message}`}
          onClose={() => openFindingMutation.reset()}
        />
      ) : null}
      {prepareMutation.isError ? (
        <FindingsErrorAlert
          message={`Unable to prepare: ${prepareMutation.error.message}`}
          onClose={() => prepareMutation.reset()}
        />
      ) : null}
      {prepareCompanyMutation.isError ? (
        <FindingsErrorAlert
          message={`Unable to prepare company: ${prepareCompanyMutation.error.message}`}
          onClose={() => prepareCompanyMutation.reset()}
        />
      ) : null}
      {dismissMutation.isError ? (
        <FindingsErrorAlert
          message={`Unable to dismiss: ${dismissMutation.error.message}`}
          onClose={() => dismissMutation.reset()}
        />
      ) : null}
      {restoreMutation.isError ? (
        <FindingsErrorAlert
          message={`Unable to undo: ${restoreMutation.error.message}`}
          onClose={() => restoreMutation.reset()}
        />
      ) : null}

      <div className="space-y-4">
        <NeedsActionSection items={data.needsInput} />
        <RecentFindingsSection
          findings={data.findings}
          onOpen={(postingId) => openFindingMutation.mutate(postingId)}
          openingPostingId={openFindingMutation.isPending ? openFindingMutation.variables : null}
          onPrepare={(finding) => prepareMutation.mutate(finding.postingId)}
          preparingPostingId={prepareMutation.isPending ? prepareMutation.variables : null}
          onPrepareCompany={(company) => prepareCompanyMutation.mutate(company)}
          preparingCompany={
            prepareCompanyMutation.isPending ? prepareCompanyMutation.variables : null
          }
          onDismiss={(finding) => dismissMutation.mutate({ kind: "posting", finding })}
          onDismissCompany={(company) => dismissMutation.mutate({ kind: "company", company })}
        />
      </div>

      {undoable ? (
        <UndoToast
          key={undoable.dismissedAt}
          message={undoable.message}
          undoing={restoreMutation.isPending}
          onUndo={() => restoreMutation.mutate(undoable.postingIds)}
          onClose={closeUndoToast}
        />
      ) : null}
    </div>
  );
}
