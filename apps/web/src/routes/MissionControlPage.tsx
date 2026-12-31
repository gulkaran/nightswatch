import { NightswatchLogo } from "@/components/brand/NightswatchLogo";
import { ActivityHeatmapCard } from "@/components/mission-control/ActivityHeatmapCard";
import {
  ApplicationSection,
  RecentFindingsSection,
} from "@/components/mission-control/CompanySections";
import { JobUrlComposer } from "@/components/mission-control/JobUrlComposer";
import { ResponsesCard, UsageCard } from "@/components/mission-control/StatsCards";
import { UndoToast } from "@/components/mission-control/UndoToast";
import { Button } from "@/components/ui/button";
import {
  dismissPosting,
  fetchMissionControl,
  ingestJobUrl,
  openFinding,
  queryKeys,
  restorePostings,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import type { ApplicationSummary, Finding, MissionControlResponse } from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, X } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";

const STAT_GRID_CLASS = "grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-12";
const WIDE_CARD_CLASS = "sm:col-span-2 xl:col-span-6";
const CARD_CLASS = "sm:col-span-1 xl:col-span-3";

type DismissTarget =
  | { kind: "posting"; finding: Finding }
  | { kind: "application"; bucket: "needsInput" | "working"; item: ApplicationSummary };

/** The last dismissal, held so its toast can restore exactly the postings it hid. */
interface UndoableDismissal {
  message: string;
  postingIds: string[];
  dismissedAt: string;
  target: DismissTarget;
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

  const missionQuery = useQuery({
    queryKey: queryKeys.missionControl,
    queryFn: () => fetchMissionControl(),
    refetchIntervalInBackground: true,
    refetchInterval: ({ state }) => {
      const nextDay = state.data?.activity.nextDayAt;
      return nextDay ? Math.max(30_000, Date.parse(nextDay) - Date.now()) : false;
    },
  });

  const ingestUrlMutation = useMutation({
    mutationFn: (url: string) => ingestJobUrl(url),
    onSuccess: (result) => {
      setJobUrlInput("");
      queryClient.setQueryData(queryKeys.application(result.detail.application.id), result.detail);
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      void navigate({
        to: "/apps/$id",
        params: { id: result.detail.application.id },
      });
    },
  });

  const openFindingMutation = useMutation({
    mutationFn: (postingId: string) => openFinding(postingId),
    onSuccess: ({ applicationId, detail }, postingId) => {
      queryClient.setQueryData(queryKeys.application(applicationId), detail);
      queryClient.setQueryData<MissionControlResponse>(queryKeys.missionControl, (prev) =>
        prev
          ? {
              ...prev,
              findings: prev.findings.map((finding) =>
                finding.postingId === postingId
                  ? {
                      ...finding,
                      applicationId,
                      applicationStatus: detail.application.status,
                    }
                  : finding,
              ),
            }
          : prev,
      );
      void navigate({ to: "/apps/$id", params: { id: applicationId } });
    },
  });

  const [undoable, setUndoable] = useState<UndoableDismissal | null>(null);
  const closeUndoToast = useCallback(() => setUndoable(null), []);

  const restoreMutation = useMutation({
    mutationFn: (dismissal: UndoableDismissal) => restorePostings(dismissal.postingIds),
    onSuccess: (restored, dismissal) => {
      setUndoable(null);
      if (restored.postingIds.length > 0) {
        queryClient.setQueryData<MissionControlResponse>(queryKeys.missionControl, (prev) => {
          if (!prev) return prev;
          if (dismissal.target.kind === "posting") {
            const { finding } = dismissal.target;
            if (prev.findings.some((item) => item.postingId === finding.postingId)) {
              return prev;
            }
            const nextFindings = [...prev.findings, finding].sort(
              (a, b) =>
                (b.publishedAt ?? b.discoveredAt).localeCompare(a.publishedAt ?? a.discoveredAt) ||
                b.match.score - a.match.score,
            );
            return { ...prev, findings: nextFindings };
          }
          const { bucket, item } = dismissal.target;
          if (prev[bucket].some((existing) => existing.id === item.id)) {
            return prev;
          }
          return { ...prev, [bucket]: [item, ...prev[bucket]] };
        });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
  });

  const dismissMutation = useMutation({
    mutationFn: (target: DismissTarget) =>
      target.kind === "posting"
        ? dismissPosting(target.finding.postingId)
        : dismissPosting(target.item.jobPostingId),
    onSuccess: (dismissal, target) => {
      // A repeat click dismisses nothing new, so keep the toast that can undo the first.
      if (dismissal.postingIds.length === 0) {
        return;
      }
      const hidden = new Set(dismissal.postingIds);
      queryClient.setQueryData<MissionControlResponse>(queryKeys.missionControl, (prev) =>
        prev
          ? {
              ...prev,
              findings: prev.findings.filter((finding) => !hidden.has(finding.postingId)),
              needsInput: prev.needsInput.filter((item) => !hidden.has(item.jobPostingId)),
              working: prev.working.filter((item) => !hidden.has(item.jobPostingId)),
            }
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      restoreMutation.reset();
      setUndoable({
        message:
          target.kind === "posting"
            ? `Dismissed ${target.finding.title} at ${target.finding.company}`
            : `Dismissed ${target.item.title} at ${target.item.company}`,
        postingIds: dismissal.postingIds,
        dismissedAt: dismissal.dismissedAt,
        target,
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
        <div className="mx-auto h-12 max-w-2xl animate-pulse rounded-full bg-muted" />
        <div className={STAT_GRID_CLASS}>
          <div className={cn(WIDE_CARD_CLASS, "h-52 animate-pulse rounded-2xl bg-muted")} />
          <div className={cn(CARD_CLASS, "h-52 animate-pulse rounded-2xl bg-muted")} />
          <div className={cn(CARD_CLASS, "h-52 animate-pulse rounded-2xl bg-muted")} />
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
        />
      </header>

      <div className={STAT_GRID_CLASS}>
        <div className={cn(WIDE_CARD_CLASS, "grid min-w-0")}>
          <ActivityHeatmapCard activity={data.activity} thisMonth={data.thisMonth} />
        </div>
        <div className={cn(CARD_CLASS, "grid min-w-0")}>
          <ResponsesCard funnel={data.funnel} />
        </div>
        <div className={cn(CARD_CLASS, "grid min-w-0")}>
          <UsageCard usage={data.usage} />
        </div>
      </div>

      {openFindingMutation.isError ? (
        <FindingsErrorAlert
          message={`Unable to open posting: ${openFindingMutation.error.message}`}
          onClose={() => openFindingMutation.reset()}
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

      <ApplicationSection
        kind="needsInput"
        items={data.needsInput}
        onDismiss={(item) =>
          dismissMutation.mutate({ kind: "application", bucket: "needsInput", item })
        }
      />
      {data.working.length > 0 ? (
        <ApplicationSection
          kind="working"
          items={data.working}
          onDismiss={(item) =>
            dismissMutation.mutate({ kind: "application", bucket: "working", item })
          }
        />
      ) : null}
      <RecentFindingsSection
        findings={data.findings}
        onOpen={(postingId) => openFindingMutation.mutate(postingId)}
        openingPostingId={openFindingMutation.isPending ? openFindingMutation.variables : null}
        onDismiss={(finding) => dismissMutation.mutate({ kind: "posting", finding })}
      />

      {undoable ? (
        <UndoToast
          key={undoable.dismissedAt}
          message={undoable.message}
          undoing={restoreMutation.isPending}
          onUndo={() => restoreMutation.mutate(undoable)}
          onClose={closeUndoToast}
        />
      ) : null}
    </div>
  );
}
