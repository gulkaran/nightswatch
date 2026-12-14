import { ResumeDiffSheet } from "@/components/ResumeDiffSheet";
import { ResumePdfPreview } from "@/components/ResumePdfPreview";
import { TailorTraceWaterfall } from "@/components/TailorTraceWaterfall";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { API_ENDPOINTS, fetchTailorTrace, queryKeys, tailorApplicationResume } from "@/lib/api";
import { useApplicationDetail } from "@/routes/ApplicationLayout";
import type { TailorTraceSnapshot } from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  FileText,
  GitCompare,
  Lock,
  RotateCw,
  Sparkles,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

type ResumeViewTab = "diff" | "pdf";

export function ResumeSection() {
  const { application, tailoredResume, readOnly } = useApplicationDetail();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<ResumeViewTab>("diff");
  const [showCompletedTrace, setShowCompletedTrace] = useState(false);
  const [optimisticStartedAt, setOptimisticStartedAt] = useState<string | null>(null);
  const [tailorError, setTailorError] = useState<string | null>(null);
  const prevAppIdRef = useRef(application.id);
  if (prevAppIdRef.current !== application.id) {
    prevAppIdRef.current = application.id;
    setActiveTab("diff");
    setShowCompletedTrace(false);
    setOptimisticStartedAt(null);
    setTailorError(null);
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

  const liveTrace = traceQuery.data?.trace ?? null;
  const isTailoringRunning = tailorMutation.isPending || liveTrace?.status === "running";

  const prevTraceStatusRef = useRef<string | null>(null);
  useEffect(() => {
    const nextStatus = liveTrace?.status ?? null;
    if (prevTraceStatusRef.current === "running" && nextStatus === "succeeded") {
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(application.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    }
    prevTraceStatusRef.current = nextStatus;
  }, [application.id, liveTrace?.status, queryClient]);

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

  const traceShowsFailureBanner =
    showTraceInsteadOfResume && activeTrace?.status === "failed" && Boolean(activeTrace.error);

  const hasStructuredDiff = Boolean(tailoredResume?.resumeJson && tailoredResume?.baseResumeJson);

  return (
    <div className="space-y-5 py-2">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
            Tailored Resume
          </h1>
          <p className="mt-0.5 text-xs text-secondary-label">
            {isTailoringRunning
              ? "Following live agent trace while tailoring your resume."
              : "Inline diff against your base resume and compiled 1-page PDF."}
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
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Resume view mode"
              className="inline-flex items-center rounded-lg border border-border bg-muted/50 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "diff"}
                onClick={() => setActiveTab("diff")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === "diff"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                Diff
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "pdf"}
                onClick={() => setActiveTab("pdf")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === "pdf"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                PDF
              </button>
            </div>

            <Badge variant="secondary">
              <span className="tabular-nums">{tailoredResume.diffHunks.length}</span>{" "}
              {tailoredResume.diffHunks.length === 1 ? "change" : "changes"}
            </Badge>
          </div>

          {activeTab === "diff" ? (
            <section aria-label="Inline resume diff">
              {hasStructuredDiff && tailoredResume.baseResumeJson && tailoredResume.resumeJson ? (
                <ResumeDiffSheet
                  baseResume={tailoredResume.baseResumeJson}
                  tailoredResume={tailoredResume.resumeJson}
                  diffHunks={tailoredResume.diffHunks}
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
    </div>
  );
}
