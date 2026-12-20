import { ResumeDiffSheet } from "@/components/ResumeDiffSheet";
import { ResumePdfPreview } from "@/components/ResumePdfPreview";
import { TailorTraceWaterfall } from "@/components/TailorTraceWaterfall";
import { ResumeComposer } from "@/components/resume-composer/ResumeComposer";
import { resumeChatMutationKey } from "@/components/resume-composer/use-resume-composer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  API_ENDPOINTS,
  fetchHealth,
  fetchTailorTrace,
  queryKeys,
  revealApplicationResume,
  tailorApplicationResume,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import type { ResumeChatTurn, TailorTraceSnapshot } from "@nightswatch/shared";
import {
  useIsFetching,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  FileText,
  FolderOpen,
  GitCompare,
  Lock,
  Redo2,
  RotateCw,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

const resumeTabs = [
  { id: "diff", label: "Diff", icon: GitCompare },
  { id: "pdf", label: "PDF", icon: FileText },
  { id: "trace", label: "Trace", icon: Activity },
] as const;
type ResumeViewTab = (typeof resumeTabs)[number]["id"];

/** What the Diff tab compares the current resume against. */
type DiffAgainst = "base" | "last_edit";

const EDIT_HIGHLIGHT_MS = 1500;
const NO_TARGETS: ReadonlySet<string> = new Set();

export function ResumeSection() {
  const { application, prepare, tailoredResume, resumeScore, readOnly, resumeChatTurns } =
    useApplicationDetail();
  const composerRunning = useIsMutating({ mutationKey: resumeChatMutationKey(application.id) }) > 0;
  const isDetailFetching = useIsFetching({ queryKey: queryKeys.application(application.id) }) > 0;
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<ResumeViewTab>("diff");
  const [optimisticStartedAt, setOptimisticStartedAt] = useState<string | null>(null);
  const [tailorError, setTailorError] = useState<string | null>(null);
  const [highlightTargetIds, setHighlightTargetIds] = useState(NO_TARGETS);
  const [diffAgainst, setDiffAgainst] = useState<DiffAgainst>("base");
  const prevTraceStatusRef = useRef<string | null>(null);
  const invalidatedRunIdRef = useRef<string | null>(null);
  const prevAppIdRef = useRef(application.id);
  if (prevAppIdRef.current !== application.id) {
    prevAppIdRef.current = application.id;
    prevTraceStatusRef.current = null;
    invalidatedRunIdRef.current = null;
    setActiveTab("diff");
    setOptimisticStartedAt(null);
    setTailorError(null);
    setHighlightTargetIds(NO_TARGETS);
    setDiffAgainst("base");
  }

  const isPreparing = prepare?.status === "queued" || prepare?.status === "running";

  // A committed composer turn flashes the targets it changed, once.
  useEffect(() => {
    if (highlightTargetIds.size === 0) {
      return;
    }
    const timer = window.setTimeout(() => setHighlightTargetIds(NO_TARGETS), EDIT_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlightTargetIds]);
  const highlightTurn = (turn: ResumeChatTurn) =>
    setHighlightTargetIds(
      new Set(turn.changes.flatMap((hunk) => (hunk.targetId ? [hunk.targetId] : []))),
    );

  const tailorMutation = useMutation({
    mutationFn: () => tailorApplicationResume(application.id),
    onMutate: () => {
      if (activeTab === "trace") setActiveTab("diff");
      setTailorError(null);
      setOptimisticStartedAt(new Date().toISOString());
    },
    onSuccess: () => {
      setOptimisticStartedAt(null);
      setTailorError(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(application.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
    onError: (error) => {
      setOptimisticStartedAt(null);
      setTailorError(error instanceof Error ? error.message : "Failed to tailor resume.");
    },
  });

  const traceQuery = useQuery({
    queryKey: queryKeys.tailorTrace(application.id),
    queryFn: () => fetchTailorTrace(application.id),
    refetchInterval: (query) => {
      if (
        query.state.data?.trace?.status === "running" ||
        isPreparing ||
        tailorMutation.isPending
      ) {
        return 1000;
      }
      return false;
    },
  });

  // Whether the server shares this Mac, checked once per page load when a PDF is present.
  const revealFiles =
    useQuery({
      queryKey: queryKeys.health,
      queryFn: () => fetchHealth(),
      enabled: Boolean(tailoredResume?.pdfPath),
      staleTime: Number.POSITIVE_INFINITY,
    }).data?.revealFiles ?? false;
  const revealMutation = useMutation({ mutationFn: (id: string) => revealApplicationResume(id) });

  const liveTrace = traceQuery.data?.trace ?? null;
  const isTailoringRunning = tailorMutation.isPending || liveTrace?.status === "running";
  const isAwaitingTailoredResume =
    liveTrace?.status === "succeeded" &&
    tailoredResume === null &&
    (isDetailFetching || invalidatedRunIdRef.current !== liveTrace.runId);

  useEffect(() => {
    const nextStatus = liveTrace?.status ?? null;
    const runId = liveTrace?.runId ?? null;
    const finishedRunning = prevTraceStatusRef.current === "running" && nextStatus === "succeeded";
    const succeededBeforeResumeLoaded =
      nextStatus === "succeeded" &&
      tailoredResume === null &&
      runId !== null &&
      invalidatedRunIdRef.current !== runId;
    if (finishedRunning || succeededBeforeResumeLoaded) {
      if (runId !== null) {
        invalidatedRunIdRef.current = runId;
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(application.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    }
    prevTraceStatusRef.current = nextStatus;
  }, [application.id, liveTrace?.runId, liveTrace?.status, tailoredResume, queryClient]);

  const activeTrace: TailorTraceSnapshot | null = useMemo(() => {
    if (liveTrace && (liveTrace.status === "running" || !tailorMutation.isPending)) {
      return liveTrace;
    }
    if (tailorMutation.isPending && optimisticStartedAt) {
      return {
        runId: "pending",
        applicationId: application.id,
        provider: "claude",
        model: null,
        status: "running",
        startedAt: optimisticStartedAt,
        updatedAt: optimisticStartedAt,
        finishedAt: null,
        durationMs: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        llmCalls: 0,
        toolCalls: 0,
        errors: 0,
        spans: [],
        error: null,
      };
    }
    return liveTrace;
  }, [application.id, liveTrace, optimisticStartedAt, tailorMutation.isPending]);

  const showLiveTrace =
    isTailoringRunning ||
    isAwaitingTailoredResume ||
    (activeTrace?.status === "failed" && !tailoredResume);
  const view = activeTab === "trace" && !activeTrace ? "diff" : activeTab;
  const traceShowsFailureBanner =
    (showLiveTrace || view === "trace") &&
    activeTrace?.status === "failed" &&
    Boolean(activeTrace.error);
  const TailorIcon = tailoredResume ? Redo2 : Sparkles;
  const lastTurn = resumeChatTurns.at(-1);
  // A re-tailor clears the turns, which falls the Diff back to the base on its own.
  const diffSource =
    diffAgainst === "last_edit" && lastTurn
      ? { base: lastTurn.beforeResumeJson, hunks: lastTurn.changes }
      : tailoredResume
        ? { base: tailoredResume.baseResumeJson, hunks: tailoredResume.diffHunks }
        : null;

  const scoreDelta = resumeScore ? resumeScore.after - resumeScore.before : null;
  const scoreTooltip = resumeScore
    ? `Programmatic match: ${resumeScore.before} -> ${resumeScore.after} · Skills ${resumeScore.beforeBreakdown.skills} -> ${resumeScore.afterBreakdown.skills} · Relevance ${resumeScore.beforeBreakdown.relevance} -> ${resumeScore.afterBreakdown.relevance}`
    : undefined;

  return (
    <div className="flex flex-1 flex-col gap-5 py-2">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
            Tailored Resume
          </h1>
          {tailoredResume && resumeScore ? (
            <Badge
              variant={
                scoreDelta !== null && scoreDelta > 0
                  ? "matched"
                  : scoreDelta !== null && scoreDelta < 0
                    ? "stretch"
                    : "secondary"
              }
              title={scoreTooltip}
              className="gap-1 tabular-nums"
            >
              <span>{resumeScore.before}</span>
              <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>{resumeScore.after}</span>
              {scoreDelta !== null && scoreDelta !== 0 ? (
                <span className="opacity-80">
                  ({scoreDelta > 0 ? `+${scoreDelta}` : scoreDelta})
                </span>
              ) : null}
            </Badge>
          ) : null}
        </div>
        {readOnly ? (
          <Badge variant="secondary" className="gap-1">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Read-only
          </Badge>
        ) : (
          <Button
            variant={tailoredResume === null ? "default" : "outline"}
            size="sm"
            disabled={isTailoringRunning || isPreparing || composerRunning}
            onClick={() => tailorMutation.mutate()}
          >
            {isTailoringRunning ? (
              <>
                <RotateCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Tailoring…
              </>
            ) : isPreparing ? (
              <>
                <RotateCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Preparing…
              </>
            ) : (
              <>
                <TailorIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {tailoredResume === null ? "Tailor resume" : "Re-tailor"}
              </>
            )}
          </Button>
        )}
      </header>

      {tailorError && !traceShowsFailureBanner ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-error/30 bg-error-surface px-3.5 py-2.5 text-xs text-error-foreground"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <span className="font-semibold">Tailoring failed:</span> {tailorError}
          </div>
        </div>
      ) : null}

      {showLiveTrace && activeTrace ? (
        <TailorTraceWaterfall trace={activeTrace} />
      ) : tailoredResume === null && isPreparing ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/30 px-5 py-8 text-center">
          <div className="inline-flex items-center gap-2 text-[13px] font-medium text-foreground">
            <RotateCw
              className="h-3.5 w-3.5 animate-spin text-muted-foreground"
              aria-hidden="true"
            />
            Preparing application…
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Capturing the form and extracting job requirements before tailoring your resume.
          </p>
        </div>
      ) : tailoredResume === null ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/30 px-5 py-8 text-center">
          <p className="text-[13px] font-medium text-foreground">
            No tailored resume has been generated for this application yet.
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Run the tailoring agent to adapt your base resume to this posting and follow the live
            trace here.
          </p>
          {!readOnly ? (
            <div className="mt-4">
              <Button
                variant="default"
                size="sm"
                disabled={isTailoringRunning}
                onClick={() => tailorMutation.mutate()}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Tailor resume
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs
              label="Resume view mode"
              tabs={resumeTabs.filter(({ id }) => id !== "trace" || activeTrace)}
              value={view}
              onChange={setActiveTab}
            />
            {view === "diff" ? (
              <DiffAgainstToggle
                value={lastTurn ? diffAgainst : "base"}
                hasEdits={lastTurn !== undefined}
                onChange={setDiffAgainst}
              />
            ) : null}
            {view === "pdf" && tailoredResume?.pdfPath && revealFiles ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => revealMutation.mutate(application.id)}
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Show in Finder
              </Button>
            ) : null}
          </div>

          {view === "trace" && activeTrace ? (
            <TailorTraceWaterfall trace={activeTrace} />
          ) : view === "diff" ? (
            <section aria-label="Inline resume diff">
              {diffSource?.base && tailoredResume.resumeJson ? (
                <ResumeDiffSheet
                  baseResume={diffSource.base}
                  tailoredResume={tailoredResume.resumeJson}
                  diffHunks={diffSource.hunks}
                  highlightTargetIds={highlightTargetIds}
                />
              ) : (
                <div className="rounded-lg border border-border bg-muted/40 px-4 py-6 text-[13px] text-muted-foreground">
                  Structured diff data is unavailable for this resume. Re-tailor to generate a
                  structured diff, or switch to the PDF tab to inspect the compiled document.
                </div>
              )}
            </section>
          ) : (
            <section aria-label="Rendered resume PDF">
              {tailoredResume.pdfPath ? (
                <ResumePdfPreview
                  pdfUrl={API_ENDPOINTS.applicationResumePdf(application.id)}
                  versionKey={tailoredResume.updatedAt}
                />
              ) : (
                <p className="rounded-lg border border-border bg-muted/40 px-4 py-6 text-[13px] text-muted-foreground">
                  No compiled PDF path recorded for this resume yet.
                </p>
              )}
            </section>
          )}
        </div>
      )}

      {tailoredResume ? (
        <div className="sticky bottom-4 z-10 mt-auto pt-3">
          <ResumeComposer
            key={application.id}
            applicationId={application.id}
            expectedUpdatedAt={tailoredResume.updatedAt}
            turns={resumeChatTurns}
            disabledReason={
              readOnly
                ? "This application is read-only"
                : isTailoringRunning
                  ? "Tailoring in progress"
                  : null
            }
            onCommitted={highlightTurn}
            onShowLastEdit={() => {
              setActiveTab("diff");
              setDiffAgainst("last_edit");
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

const diffAgainstOptions = [
  { id: "base", label: "vs base" },
  { id: "last_edit", label: "vs last edit" },
] as const satisfies readonly { id: DiffAgainst; label: string }[];

function DiffAgainstToggle({
  value,
  hasEdits,
  onChange,
}: {
  value: DiffAgainst;
  hasEdits: boolean;
  onChange: (next: DiffAgainst) => void;
}) {
  return (
    <TooltipProvider delayDuration={200}>
      <fieldset
        aria-label="Compare the diff against"
        className="m-0 inline-flex min-w-0 items-center rounded-md border border-border bg-muted/50 p-0.5"
      >
        {diffAgainstOptions.map(({ id, label }) => {
          const button = (
            <button
              key={id}
              type="button"
              aria-pressed={value === id}
              disabled={id === "last_edit" && !hasEdits}
              onClick={() => onChange(id)}
              className={cn(
                "rounded-[5px] px-2 py-0.5 text-2xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45",
                value === id
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground enabled:hover:text-foreground",
              )}
            >
              {label}
            </button>
          );
          if (id === "base" || hasEdits) {
            return button;
          }
          return (
            <Tooltip key={id}>
              <TooltipTrigger asChild>
                <span className="inline-flex">{button}</span>
              </TooltipTrigger>
              <TooltipContent side="bottom">Ask the composer for an edit first.</TooltipContent>
            </Tooltip>
          );
        })}
      </fieldset>
    </TooltipProvider>
  );
}
