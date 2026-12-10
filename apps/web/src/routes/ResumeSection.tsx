import { ResumePdfPreview } from "@/components/ResumePdfPreview";
import { TailorTraceWaterfall } from "@/components/TailorTraceWaterfall";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { API_ENDPOINTS, fetchTailorTrace, queryKeys, tailorApplicationResume } from "@/lib/api";
import { computeSmartWordDiff } from "@/lib/word-diff";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import type { ResumeDiffHunk, TailorTraceSnapshot } from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, GitCompare, Lock, RotateCw, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

function SmartDiffHunkCard({ hunk }: { hunk: ResumeDiffHunk }) {
  const diff = useMemo(
    () => computeSmartWordDiff(hunk.before, hunk.after),
    [hunk.before, hunk.after],
  );

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/60 px-3.5 py-2">
        <span className="text-xs font-semibold text-foreground">{hunk.section}</span>
        <span className="text-2xs text-muted-foreground">{hunk.reason}</span>
      </div>

      {diff.mode === "inline" ? (
        <div className="px-3.5 py-3 text-[13px] leading-relaxed text-foreground">
          {diff.segments.map((segment, index) => {
            const key = `${hunk.id}-seg-${index}`;
            if (segment.kind === "equal") {
              return <span key={key}>{segment.text}</span>;
            }
            if (segment.kind === "removed") {
              return (
                <del
                  key={key}
                  className="rounded-[3px] bg-error-surface px-0.5 text-error-foreground line-through decoration-error/70"
                >
                  {segment.text}
                </del>
              );
            }
            return (
              <ins
                key={key}
                className="rounded-[3px] bg-success-surface px-0.5 text-success-foreground no-underline"
              >
                {segment.text}
              </ins>
            );
          })}
        </div>
      ) : (
        <div className="divide-y divide-border text-[13px] leading-relaxed">
          {diff.before ? (
            <div className="bg-error-surface px-3.5 py-2.5 text-error-foreground line-through decoration-error/70">
              {diff.before}
            </div>
          ) : null}
          {diff.after ? (
            <div className="bg-success-surface px-3.5 py-2.5 text-success-foreground">
              {diff.after}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function ResumeSection() {
  const { application, tailoredResume, readOnly } = useApplicationDetail();
  const queryClient = useQueryClient();
  const [showCompletedTrace, setShowCompletedTrace] = useState(false);
  const [optimisticStartedAt, setOptimisticStartedAt] = useState<string | null>(null);
  const prevAppIdRef = useRef(application.id);
  if (prevAppIdRef.current !== application.id) {
    prevAppIdRef.current = application.id;
    setShowCompletedTrace(false);
    setOptimisticStartedAt(null);
  }

  const traceQuery = useQuery({
    queryKey: queryKeys.tailorTrace(application.id),
    queryFn: () => fetchTailorTrace(application.id),
    refetchInterval: (query) => {
      if (query.state.data?.trace?.status === "running") {
        return 1000;
      }
      if (!readOnly) {
        return 2000;
      }
      return false;
    },
  });

  const tailorMutation = useMutation({
    mutationFn: () => tailorApplicationResume(application.id),
    onMutate: () => {
      setShowCompletedTrace(false);
      setOptimisticStartedAt(new Date().toISOString());
    },
    onSuccess: () => {
      setOptimisticStartedAt(null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(application.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
    onError: () => {
      setOptimisticStartedAt(null);
    },
  });

  const liveTrace = traceQuery.data?.trace ?? null;
  const isTailoringRunning = tailorMutation.isPending || liveTrace?.status === "running";

  // When a trace run started from an external CLI process finishes, refresh the application
  // detail so the newly generated PDF and diff appear automatically.
  const prevTraceStatusRef = useRef<string | null>(null);
  useEffect(() => {
    const nextStatus = liveTrace?.status ?? null;
    if (prevTraceStatusRef.current === "running" && nextStatus === "succeeded") {
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(application.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    }
    prevTraceStatusRef.current = nextStatus;
  }, [application.id, liveTrace?.status, queryClient]);

  // Synthesize an immediate initial running snapshot between POST launch and first SSE frame.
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

  const showTraceInsteadOfResume =
    isTailoringRunning ||
    (activeTrace?.status === "failed" && tailoredResume === null) ||
    (showCompletedTrace && activeTrace !== null);

  return (
    <div className="space-y-6 py-2">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
            Tailored Resume
          </h1>
          <p className="mt-0.5 text-xs text-secondary-label">
            {isTailoringRunning
              ? "Following live agent trace while tailoring your resume."
              : "Rendered PDF preview and edits against your base resume."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!isTailoringRunning && activeTrace !== null && tailoredResume !== null ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowCompletedTrace((prev) => !prev)}
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              {showCompletedTrace ? "View resume" : "View trace"}
            </Button>
          ) : null}

          {readOnly ? (
            <Badge variant="secondary" className="gap-1">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Read-only
            </Badge>
          ) : (
            <>
              <Button
                variant={tailoredResume === null ? "default" : "outline"}
                size="sm"
                disabled={isTailoringRunning}
                onClick={() => tailorMutation.mutate()}
              >
                {isTailoringRunning ? (
                  <>
                    <RotateCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Tailoring…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {tailoredResume === null ? "Tailor resume" : "Re-tailor"}
                  </>
                )}
              </Button>
              <Badge variant="info">Editable draft</Badge>
            </>
          )}
        </div>
      </header>

      {showTraceInsteadOfResume && activeTrace ? (
        <TailorTraceWaterfall trace={activeTrace} />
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
        <>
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

          <section className="space-y-3 pt-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <GitCompare className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                Diff Against Base Resume
              </h2>
              <Badge variant="secondary">
                <span className="tabular-nums">{tailoredResume.diffHunks.length}</span>{" "}
                {tailoredResume.diffHunks.length === 1 ? "change" : "changes"}
              </Badge>
            </div>

            {tailoredResume.diffHunks.length === 0 ? (
              <p className="text-[13px] text-secondary-label">
                No edits were required relative to your base resume.
              </p>
            ) : (
              <div className="space-y-3">
                {tailoredResume.diffHunks.map((hunk) => (
                  <SmartDiffHunkCard key={hunk.id} hunk={hunk} />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
