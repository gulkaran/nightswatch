import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { API_ENDPOINTS, dismissPosting, queryKeys, restorePostings } from "@/lib/api";
import { cn } from "@/lib/cn";
import { describePrepareStatus } from "@/lib/prepare";
import {
  describeSubmitOutcome,
  describeSubmitProgress,
  useMarkSubmitted,
  useSubmitApplication,
  useSubmitVerificationCode,
  useUnsubmitApplication,
} from "@/lib/submit";
import type { ActiveApplicationSection } from "@/routes/ApplicationLayout";
import {
  type ApplicationDetail,
  type FillStatus,
  type PipelineStage,
  type StageStatus,
  formatAnswerValue,
  hasStartedPreparing,
  nextApplicationAction,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  Clock,
  ExternalLink,
  FileCode2,
  FileText,
  FlaskConical,
  ImageIcon,
  Lock,
  Mail,
  MessageSquareText,
  RotateCcw,
  Send,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { type FormEvent, useState } from "react";

function formatStageLabel(stage: PipelineStage): string {
  switch (stage) {
    case "assistant":
      return "Raven";
    case "discover":
      return "Discover";
    case "filter":
      return "Filter";
    case "extract_keywords":
      return "Extract Keywords";
    case "tailor_resume":
      return "Tailor Resume";
    case "capture_form":
      return "Capture Form";
    case "draft_answers":
      return "Draft Answers";
    case "fill":
      return "Fill";
    case "submit":
      return "Submit";
    default: {
      const _exhaustive: never = stage;
      return _exhaustive;
    }
  }
}

function getStageBadgeVariant(
  status: StageStatus,
): "matched" | "missing" | "info" | "secondary" | "stretch" {
  switch (status) {
    case "succeeded":
      return "matched";
    case "failed":
      return "missing";
    case "running":
      return "info";
    case "pending":
      return "stretch";
    case "skipped":
      return "secondary";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs}ms`;
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function getStatusMeta(application: ApplicationDetail["application"]): {
  label: string;
  tone: "success" | "warning" | "error" | "info" | "muted";
} {
  switch (application.status) {
    case "needs_input":
      return { label: "Needs your input", tone: "warning" };
    case "working":
      return hasStartedPreparing(application)
        ? { label: "Working", tone: "info" }
        : { label: "Not prepared", tone: "muted" };
    case "submitted":
      return { label: "Submitted", tone: "success" };
    case "screening":
      return { label: "Screening", tone: "success" };
    case "interviewing":
      return { label: "Interviewing", tone: "success" };
    case "post_interview":
      return { label: "Post-Interview", tone: "success" };
    case "offer":
      return { label: "Offer", tone: "success" };
    case "filtered":
      return { label: "Skipped by filter", tone: "error" };
    case "rejected":
      return { label: "Rejected", tone: "error" };
    case "withdrawn":
      return { label: "Withdrawn", tone: "muted" };
    default: {
      const _exhaustive: never = application.status;
      return _exhaustive;
    }
  }
}

function StatusIcon({ tone }: { tone: "success" | "warning" | "error" | "info" | "muted" }) {
  switch (tone) {
    case "success":
      return (
        <CheckCircle2 className="h-4 w-4 shrink-0 text-success-foreground" aria-hidden="true" />
      );
    case "warning":
      return <CircleDot className="h-4 w-4 shrink-0 text-warning-foreground" aria-hidden="true" />;
    case "error":
      return <XCircle className="h-4 w-4 shrink-0 text-error-foreground" aria-hidden="true" />;
    case "info":
      return <Clock className="h-4 w-4 shrink-0 text-info-foreground" aria-hidden="true" />;
    case "muted":
      return <Lock className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />;
  }
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}m`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}k`;
  }
  return `${tokens}`;
}

const CONTEXT_LIMIT_TOKENS = 200_000;

type PrepareAction = {
  pending: boolean;
  error: string | undefined;
  start: () => void;
};

function PrepareRow({
  detail,
  action,
}: { detail: ApplicationDetail; action: PrepareAction | null }) {
  const prepareStatus = detail.prepare?.status ?? null;
  const progress = describePrepareStatus(prepareStatus);
  if (!action) {
    if (prepareStatus === "failed" && detail.prepare?.error) {
      return (
        <div className="px-4 py-2">
          <p
            title={detail.prepare.error}
            className="line-clamp-3 break-words rounded bg-error-surface px-2 py-1 text-2xs text-error-foreground [overflow-wrap:anywhere]"
          >
            {detail.prepare.error}
          </p>
        </div>
      );
    }
    if (progress === null || prepareStatus === "failed") {
      return null;
    }
    return (
      <div className="flex items-center gap-3 px-4 py-2 text-foreground/90">
        <Sparkles
          className="h-4 w-4 shrink-0 animate-pulse text-info-foreground"
          aria-hidden="true"
        />
        <span className="truncate">{progress}</span>
      </div>
    );
  }
  return (
    <div className="space-y-1 px-4 py-2">
      <button
        type="button"
        disabled={action.pending}
        onClick={action.start}
        className="flex w-full cursor-pointer items-center gap-3 rounded-md text-left font-medium text-foreground transition-colors hover:text-foreground/80 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Sparkles className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
        <span className="truncate">{prepareStatus === "failed" ? "Prepare again" : "Prepare"}</span>
      </button>
      {prepareStatus === "failed" && detail.prepare?.error ? (
        <p
          title={detail.prepare.error}
          className="line-clamp-3 break-words rounded bg-error-surface px-2 py-1 text-2xs text-error-foreground [overflow-wrap:anywhere]"
        >
          {detail.prepare.error}
        </p>
      ) : null}
      {action.error ? (
        <p className="break-words text-2xs text-error-foreground [overflow-wrap:anywhere]">
          {action.error}
        </p>
      ) : null}
    </div>
  );
}

function MarkSubmittedRow({ applicationId }: { applicationId: string }) {
  const [confirming, setConfirming] = useState(false);
  const mutation = useMarkSubmitted();
  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="flex w-full items-center gap-3 px-4 py-2 text-foreground/90 hover:bg-accent/60"
      >
        <CheckCircle2 className="h-4 w-4 text-icon-muted" aria-hidden="true" />
        Mark as submitted
      </button>
    );
  }
  return (
    <div className="space-y-2 px-4 py-2">
      <p>Already submitted on the employer’s site? This locks your resume and answers.</p>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate(applicationId)}
        >
          Confirm
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={mutation.isPending}
          onClick={() => setConfirming(false)}
        >
          Cancel
        </Button>
      </div>
      {mutation.isError && (
        <p role="alert" className="text-error-foreground">
          {mutation.error.message}
        </p>
      )}
    </div>
  );
}

function UnsubmitRow({ applicationId }: { applicationId: string }) {
  const [confirming, setConfirming] = useState(false);
  const mutation = useUnsubmitApplication();
  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-foreground/90 hover:bg-accent/60"
      >
        <RotateCcw className="h-4 w-4 text-icon-muted" aria-hidden="true" />
        Mark as not submitted
      </button>
    );
  }
  return (
    <div className="space-y-2 px-4 py-2">
      <p>Move back to Needs Your Input so you can edit or autofill it again?</p>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate(applicationId, { onSuccess: () => setConfirming(false) })}
        >
          Confirm
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={mutation.isPending}
          onClick={() => setConfirming(false)}
        >
          Cancel
        </Button>
      </div>
      {mutation.isError && (
        <p role="alert" className="text-error-foreground">
          {mutation.error.message}
        </p>
      )}
    </div>
  );
}

function DismissRow({ detail }: { detail: ApplicationDetail }) {
  const queryClient = useQueryClient();
  const dismissed = detail.jobPosting.dismissedAt !== null;
  const dismissMutation = useMutation({
    mutationFn: () => dismissPosting(detail.jobPosting.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.application(detail.application.id),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
  });
  const restoreMutation = useMutation({
    mutationFn: () => restorePostings([detail.jobPosting.id]),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.application(detail.application.id),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
  });

  if (detail.readOnly) {
    return null;
  }

  const active = dismissed ? restoreMutation : dismissMutation;
  return (
    <div className="space-y-1">
      <button
        type="button"
        disabled={active.isPending}
        onClick={() => active.mutate()}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left text-foreground/90 transition-colors hover:bg-accent/60 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
      >
        {dismissed ? (
          <RotateCcw className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
        ) : (
          <X className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
        )}
        <span className="truncate">{dismissed ? "Restore" : "Dismiss"}</span>
      </button>
      {active.isError ? (
        <p
          role="alert"
          className="break-words px-4 pb-1 text-2xs text-error-foreground [overflow-wrap:anywhere]"
        >
          {active.error.message}
        </p>
      ) : null}
    </div>
  );
}

/** Submits through the Submit Runner on an automatic board, or shows a run in flight. */
function SubmitRow({ detail }: { detail: ApplicationDetail }) {
  const mutation = useSubmitApplication();
  const codeMutation = useSubmitVerificationCode();
  const [code, setCode] = useState("");
  const submitRun = detail.submitRun;

  if (
    detail.application.status === "working" &&
    submitRun?.status === "awaiting_verification_code"
  ) {
    const statusText =
      submitRun.detail?.trim() || "Security code needed. Checking Gmail, or enter it below.";
    const handleVerify = (event: FormEvent) => {
      event.preventDefault();
      const trimmed = code.trim();
      if (trimmed.length === 0) {
        return;
      }
      codeMutation.mutate(
        { applicationId: detail.application.id, code: trimmed },
        {
          onSuccess: () => {
            setCode("");
          },
        },
      );
    };

    return (
      <div className="space-y-2 px-4 py-2">
        <div className="flex items-start gap-2.5 text-foreground/90">
          <Send
            className="mt-0.5 h-4 w-4 shrink-0 animate-pulse text-info-foreground"
            aria-hidden="true"
          />
          <span className="text-xs leading-snug">{statusText}</span>
        </div>
        {!detail.readOnly ? (
          <form className="flex items-center gap-1.5" onSubmit={handleVerify}>
            <Input
              size="sm"
              aria-label="Security code"
              placeholder="Enter security code"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              disabled={codeMutation.isPending}
              className="min-w-0 flex-1"
            />
            <Button size="sm" type="submit" disabled={codeMutation.isPending || code.trim() === ""}>
              Verify
            </Button>
          </form>
        ) : null}
        {codeMutation.isError ? (
          <p
            className="break-words text-2xs text-error-foreground [overflow-wrap:anywhere]"
            role="alert"
          >
            {codeMutation.error.message}
          </p>
        ) : null}
      </div>
    );
  }

  const progress = describeSubmitProgress(submitRun?.status ?? null);
  if (progress && detail.application.status === "working") {
    return (
      <div className="flex items-center gap-3 px-4 py-2 text-foreground/90">
        <Send className="h-4 w-4 shrink-0 animate-pulse text-info-foreground" aria-hidden="true" />
        <span className="truncate">{progress}</span>
      </div>
    );
  }
  if (detail.readOnly || nextApplicationAction(detail.application) !== "submit") {
    return null;
  }
  return (
    <div className="space-y-1 px-4 py-2">
      <button
        type="button"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate(detail.application.id)}
        className="flex w-full cursor-pointer items-center gap-3 rounded-md text-left font-medium text-foreground transition-colors hover:text-foreground/80 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Send className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
        <span className="truncate">Submit</span>
      </button>
      {mutation.isError ? (
        <p className="break-words text-2xs text-error-foreground [overflow-wrap:anywhere]">
          {mutation.error.message}
        </p>
      ) : null}
    </div>
  );
}

const FILL_STATUS_VARIANTS: Record<FillStatus, "matched" | "missing" | "stretch" | "secondary"> = {
  verified: "matched",
  mismatch: "missing",
  unresolved: "stretch",
  missing: "secondary",
};

/** The latest Submit Runner run: how it ended, its screenshot, and what each field held. */
function SubmissionPanel({ detail }: { detail: ApplicationDetail }) {
  const [open, setOpen] = useState(false);
  const run = detail.submitRun;
  if (run?.status !== "finished") {
    return null;
  }
  return (
    <div className="py-2.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2 text-left text-foreground/90 transition-colors hover:bg-accent/60 hover:text-foreground"
      >
        <span className="flex shrink-0 items-center gap-3">
          <Send className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
          <span>Submission</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-secondary-label">
          <span className="truncate">{describeSubmitOutcome(run.outcome)}</span>
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 shrink-0 transition-transform duration-150 ease-out",
              open && "rotate-180",
            )}
            aria-hidden="true"
          />
        </span>
      </button>

      {open ? (
        <div className="max-h-[280px] space-y-2 overflow-y-auto px-3.5 pt-2 pb-1.5">
          {run.detail ? (
            <p className="break-words rounded bg-background/70 px-2 py-1 text-2xs text-foreground/85 [overflow-wrap:anywhere]">
              {run.detail}
            </p>
          ) : null}
          {run.hasScreenshot ? (
            <a
              href={API_ENDPOINTS.submitRunScreenshot(detail.application.id, run.id)}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2 rounded-md px-1 py-1 text-xs text-foreground/90 transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
              View screenshot
            </a>
          ) : null}
          {run.fillReport ? (
            <ul aria-label="Fill report" className="space-y-1.5">
              {run.fillReport.fields.map((entry) => (
                <li
                  key={entry.field.key}
                  className="rounded-lg border border-border bg-background/70 p-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-foreground" title={entry.field.label}>
                      {entry.field.label}
                    </span>
                    <Badge variant={FILL_STATUS_VARIANTS[entry.status]}>{entry.status}</Badge>
                  </div>
                  <p className="mt-1 truncate text-2xs text-secondary-label">
                    {entry.observed ? formatAnswerValue(entry.field, entry.observed) : "Empty"}
                    {entry.detail ? ` · ${entry.detail}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-1 text-xs text-secondary-label">The form was never filled.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function FloatingContextCard({
  detail,
  prepareAction,
  unprepared,
  activeSection,
  onSelectSection,
  className,
}: {
  detail: ApplicationDetail;
  prepareAction: PrepareAction | null;
  unprepared: boolean;
  activeSection: ActiveApplicationSection;
  onSelectSection: (section: ActiveApplicationSection) => void;
  className?: string;
}) {
  const [traceOpen, setTraceOpen] = useState(false);

  const totalDurationMs = detail.traceSteps.reduce((acc, step) => acc + step.durationMs, 0);
  const statusMeta = getStatusMeta(detail.application);
  const resumeChangesCount = detail.tailoredResume?.diffHunks.length ?? 0;

  // Estimate active thread context usage from section content + chat turns.
  const activeChatCount = detail.chatCounts[activeSection];
  const baseSectionTokens =
    activeSection === "job_posting"
      ? Math.round(detail.jobPosting.description.length / 4)
      : activeSection === "resume"
        ? Math.round((detail.tailoredResume?.latexSource.length ?? 0) / 4)
        : Math.round(
            detail.fields.reduce(
              (acc, row) =>
                acc +
                row.field.label.length +
                (row.answer.value ? formatAnswerValue(row.field, row.answer.value).length : 0),
              0,
            ) / 4,
          );
  const estimatedTokens = Math.min(
    CONTEXT_LIMIT_TOKENS,
    baseSectionTokens + activeChatCount * 1_200,
  );
  const contextPercent = Math.max(
    estimatedTokens > 0 ? 3 : 0,
    Math.min(100, (estimatedTokens / CONTEXT_LIMIT_TOKENS) * 100),
  );

  return (
    <aside
      aria-label="Application context"
      className={cn(
        "context-glass overflow-hidden rounded-[18px] text-[13px] text-foreground",
        className,
      )}
    >
      <div className="divide-y divide-border">
        {/* Group 1: Status + External Posting */}
        <div className="py-2.5">
          <div className="flex items-center justify-between gap-3 px-4 py-2">
            <span className="flex min-w-0 items-center gap-3">
              <StatusIcon tone={statusMeta.tone} />
              <span className="truncate font-medium text-foreground">{statusMeta.label}</span>
            </span>
            <span className="shrink-0 text-2xs font-medium tracking-wide text-secondary-label uppercase">
              {detail.application.source}
            </span>
          </div>

          <PrepareRow detail={detail} action={prepareAction} />
          <SubmitRow detail={detail} />
          {detail.application.status === "needs_input" && (
            <MarkSubmittedRow key={detail.application.id} applicationId={detail.application.id} />
          )}
          {detail.application.status === "submitted" && (
            <UnsubmitRow key={detail.application.id} applicationId={detail.application.id} />
          )}
          <DismissRow key={`dismiss-${detail.application.id}`} detail={detail} />

          {detail.application.submittedAt && (
            <Link
              to="/gmail"
              search={{ applicationId: detail.application.id }}
              className="flex items-center gap-3 px-4 py-2 text-foreground/90 transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              <Mail className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
              Linked emails
            </Link>
          )}
          <a
            href={detail.jobPosting.url}
            target="_blank"
            rel="noreferrer"
            className="flex w-full items-center justify-between gap-3 px-4 py-2 text-foreground/90 transition-colors hover:bg-accent/60 hover:text-foreground"
          >
            <span className="flex min-w-0 items-center gap-3">
              <ExternalLink className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
              <span className="truncate">Open original posting</span>
            </span>
          </a>
        </div>

        {/* Group 2: Section Jump Buttons */}
        <div className="py-2.5">
          <button
            type="button"
            onClick={() => onSelectSection("job_posting")}
            aria-current={activeSection === "job_posting" ? "page" : undefined}
            className={cn(
              "flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2 text-left transition-colors",
              activeSection === "job_posting"
                ? "bg-accent/70 font-medium text-foreground"
                : "text-foreground/85 hover:bg-accent/50 hover:text-foreground",
            )}
          >
            <span className="flex min-w-0 items-center gap-3">
              <FileText className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
              <span className="truncate">Job Posting</span>
            </span>
            {detail.jobPosting.keywordSpans.length > 0 ? (
              <span className="tabular-nums text-xs text-secondary-label">
                {detail.jobPosting.keywordSpans.length}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            disabled={unprepared}
            onClick={() => onSelectSection("resume")}
            aria-current={activeSection === "resume" ? "page" : undefined}
            className={cn(
              "flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2 text-left transition-colors disabled:pointer-events-none disabled:opacity-45",
              activeSection === "resume"
                ? "bg-accent/70 font-medium text-foreground"
                : "text-foreground/85 hover:bg-accent/50 hover:text-foreground",
            )}
          >
            <span className="flex min-w-0 items-center gap-3">
              <FileCode2 className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
              <span className="truncate">Resume</span>
            </span>
            {detail.tailoredResume ? (
              <span className="tabular-nums text-xs text-success-foreground">
                {resumeChangesCount > 0 ? `${resumeChangesCount} edits` : "Ready"}
              </span>
            ) : (
              <span className="text-xs text-secondary-label">—</span>
            )}
          </button>

          <button
            type="button"
            disabled={unprepared}
            onClick={() => onSelectSection("answers")}
            aria-current={activeSection === "answers" ? "page" : undefined}
            className={cn(
              "flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2 text-left transition-colors disabled:pointer-events-none disabled:opacity-45",
              activeSection === "answers"
                ? "bg-accent/70 font-medium text-foreground"
                : "text-foreground/85 hover:bg-accent/50 hover:text-foreground",
            )}
          >
            <span className="flex min-w-0 items-center gap-3">
              <MessageSquareText className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
              <span className="truncate">Answers</span>
            </span>
            <span className="tabular-nums text-xs text-secondary-label">
              {detail.fields.length}
            </span>
          </button>
        </div>

        <div className="py-2.5">
          <Link
            to="/agents/evaluations"
            search={{
              compareAppId: detail.application.id,
              stage: activeSection === "answers" ? "draft_answers" : "tailor_resume",
            }}
            className="flex items-center gap-3 px-4 py-2 text-foreground/90 transition-colors hover:bg-accent/60 hover:text-foreground"
          >
            <FlaskConical className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
            Compare models
          </Link>
        </div>

        <SubmissionPanel detail={detail} />

        {/* Group 3: Trace Dropdown */}
        <div className="py-2.5">
          <button
            type="button"
            aria-expanded={traceOpen}
            onClick={() => setTraceOpen((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2 text-left text-foreground/90 transition-colors hover:bg-accent/60 hover:text-foreground"
          >
            <span className="flex min-w-0 items-center gap-3">
              <Activity className="h-4 w-4 shrink-0 text-icon-muted" aria-hidden="true" />
              <span className="truncate">Trace</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-secondary-label">
              <span className="tabular-nums">{formatDuration(totalDurationMs)}</span>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 transition-transform duration-150 ease-out",
                  traceOpen && "rotate-180",
                )}
                aria-hidden="true"
              />
            </span>
          </button>

          {traceOpen ? (
            <div className="max-h-[240px] space-y-2 overflow-y-auto px-3.5 pt-2 pb-1.5">
              {detail.traceSteps.length === 0 ? (
                <p className="px-1 py-1 text-xs text-secondary-label">
                  No pipeline steps recorded yet.
                </p>
              ) : (
                detail.traceSteps.map((step) => (
                  <div
                    key={step.id}
                    className="rounded-lg border border-border bg-background/70 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">
                        {formatStageLabel(step.stage)}
                      </span>
                      <Badge variant={getStageBadgeVariant(step.status)}>{step.status}</Badge>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs text-secondary-label">
                      <span className="tabular-nums">{formatDuration(step.durationMs)}</span>
                      {step.model ? (
                        <span className="font-mono text-muted-foreground">{step.model}</span>
                      ) : null}
                      {step.provider ? <span className="uppercase">{step.provider}</span> : null}
                      <span className="tabular-nums">
                        {step.retries} {step.retries === 1 ? "retry" : "retries"}
                      </span>
                    </div>
                    {step.error ? (
                      <p className="mt-1.5 rounded bg-error-surface px-2 py-1 text-2xs text-error-foreground">
                        {step.error}
                      </p>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          ) : null}
        </div>

        {/* Group 4: Context Window Bar */}
        <div className="flex items-center gap-3.5 px-4 py-3.5">
          <span className="shrink-0 text-xs text-secondary-label">Context</span>
          <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-foreground/15">
            <div
              className="h-full rounded-full bg-foreground/70 transition-[width] duration-200 ease-out"
              style={{ width: `${contextPercent}%` }}
            />
          </div>
          <span className="tabular-nums shrink-0 text-xs text-foreground/85">
            {formatCompactTokens(estimatedTokens)} / {formatCompactTokens(CONTEXT_LIMIT_TOKENS)}
          </span>
        </div>
      </div>
    </aside>
  );
}
