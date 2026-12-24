import { ResumePdfPreview } from "@/components/ResumePdfPreview";
import { ThinkingGridIcon } from "@/components/ThinkingGridIcon";
import { PROVIDER_LABELS } from "@/components/brand/ProviderIcon";
import { AgentMascot } from "@/components/onboarding/AgentMascot";
import { SourceChipIcon } from "@/components/onboarding/SourceChipIcon";
import { STEP_CARD_CLASS } from "@/components/onboarding/step-card";
import { Button } from "@/components/ui/button";
import { API_ENDPOINTS } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatAgentElapsed } from "@/lib/format-elapsed";
import type { OnboardingAgentRun, OnboardingAgentSource } from "@nightswatch/shared";
import { AlertCircle, Check, ChevronDown, RotateCcw } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

const INITIAL_VISIBLE_SOURCES = 4;

function GlobeSearchIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("h-4 w-4 shrink-0 text-muted-foreground", className)}
    >
      <path d="M10 17.5a7.5 7.5 0 1 1 6.7-4.1" />
      <path d="M2.8 10h10.2" />
      <path d="M10 2.5a11.5 11.5 0 0 1 2.9 7.5c0 1-.1 2-.3 2.9" />
      <path d="M10 2.5a11.5 11.5 0 0 0 0 15" />
      <circle cx="15" cy="15" r="2.4" />
      <path d="m16.8 16.8 1.5 1.5" />
    </svg>
  );
}

function SourceChip({ source }: { source: OnboardingAgentSource }) {
  const chipClasses = cn(
    "inline-flex max-w-[230px] items-center gap-1.5 rounded-lg border border-border bg-secondary/55 px-2.5 py-1 text-xs font-medium text-foreground transition-colors",
    source.url && "hover:border-input hover:bg-accent",
    source.status === "searching" && "border-info/40 bg-info-surface/40",
    source.status === "unavailable" && "opacity-60",
  );

  const inner = (
    <>
      <SourceChipIcon kind={source.kind} url={source.url} />
      <span
        className={cn(
          "truncate",
          source.status === "searching" && "thinking-shimmer",
          source.status === "unavailable" && "line-through",
        )}
      >
        {source.label}
      </span>
    </>
  );

  if (source.url) {
    return (
      <a
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        title={
          source.status === "unavailable" ? `${source.url} (unavailable publicly)` : source.url
        }
        className={chipClasses}
      >
        {inner}
      </a>
    );
  }

  return (
    <span className={chipClasses} title={source.label}>
      {inner}
    </span>
  );
}

function useElapsedMs(run: OnboardingAgentRun, isWorking: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!isWorking) {
      return;
    }
    setNowMs(Date.now());
    const interval = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [isWorking]);

  const started = Date.parse(run.startedAt);
  return isWorking && !Number.isNaN(started)
    ? Math.max(run.durationMs, nowMs - started)
    : run.durationMs;
}

function progressLabel(run: OnboardingAgentRun): string | null {
  if (run.status === "succeeded") return run.doneLabel;
  if (run.status === "failed") return "Needs retry";
  if (run.totalSteps && run.stepNumber > 0) {
    return `Step ${Math.min(run.stepNumber, run.totalSteps)} of ${run.totalSteps}`;
  }
  return run.currentStepLabel;
}

function AgentRunDetails({
  run,
  isRetrying,
  onRetry,
  modelPicker,
}: Pick<OnboardingAgentCardProps, "run" | "isRetrying" | "onRetry" | "modelPicker">) {
  const [showAllSources, setShowAllSources] = useState(false);
  const visibleSources = showAllSources
    ? run.sources
    : run.sources.slice(0, INITIAL_VISIBLE_SOURCES);
  const hiddenSourcesCount = Math.max(0, run.sources.length - INITIAL_VISIBLE_SOURCES);
  const hasSearchingSource = run.sources.some((s) => s.status === "searching");
  const hasStepsOrDone =
    run.steps.length > 0 || run.status === "succeeded" || run.status === "failed";

  return (
    <div className="px-4 py-3.5">
      {/* Searched sources section */}
      {run.sources.length > 0 ? (
        <div className="flex items-stretch gap-3">
          <div className="flex w-5 shrink-0 flex-col items-center">
            <div className="flex h-5 w-5 items-center justify-center">
              <GlobeSearchIcon />
            </div>
            {hasStepsOrDone ? (
              <span className="mt-1 w-px flex-1 bg-border" aria-hidden="true" />
            ) : null}
          </div>
          <div className="min-w-0 flex-1 pb-3.5">
            <div
              className={cn(
                "text-[13px] font-medium leading-5",
                hasSearchingSource ? "thinking-shimmer" : "text-muted-foreground",
              )}
            >
              {run.kind === "resume_conversion"
                ? "Using files"
                : hasSearchingSource
                  ? "Searching"
                  : "Searched"}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {visibleSources.map((source) => (
                <SourceChip key={source.id} source={source} />
              ))}
              {hiddenSourcesCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowAllSources((prev) => !prev)}
                  className="inline-flex cursor-pointer items-center rounded-lg border border-border bg-secondary/45 px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-input hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showAllSources ? "Show less" : `+${hiddenSourcesCount} more`}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Progressive timeline steps */}
      {run.steps.map((step, index) => {
        const isLastStep = index === run.steps.length - 1;
        const hasTerminalRow = run.status === "succeeded" || run.status === "failed";
        const showConnector = !isLastStep || hasTerminalRow;

        return (
          <div key={step.id} className="thinking-step-enter flex items-stretch gap-3">
            <div className="flex w-5 shrink-0 flex-col items-center">
              <div className="flex h-5 w-5 items-center justify-center">
                {step.status === "running" ? (
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-[2px] bg-info shadow-[0_0_8px_var(--info)] animate-pulse"
                  />
                ) : step.status === "failed" ? (
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-error" />
                ) : (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60"
                  />
                )}
              </div>
              {showConnector ? (
                <span className="my-0.5 w-px flex-1 bg-border" aria-hidden="true" />
              ) : null}
            </div>
            <div className="min-w-0 flex-1 pb-2.5">
              <div
                className={cn(
                  "text-[13px] leading-5",
                  step.status === "running"
                    ? "thinking-shimmer font-medium"
                    : step.status === "failed"
                      ? "text-error-foreground"
                      : "text-muted-foreground",
                )}
              >
                {step.label}
              </div>
              {step.detail && step.status === "failed" ? (
                <p className="mt-0.5 text-xs text-error-foreground/85">{step.detail}</p>
              ) : null}
            </div>
          </div>
        );
      })}

      {/* Final completion or failure row */}
      {run.status === "succeeded" ? (
        <div className="thinking-step-enter flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-5 w-5 shrink-0 items-center justify-center">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-info text-white">
                <Check className="h-2.5 w-2.5 stroke-[3]" aria-hidden="true" />
              </span>
            </div>
            <span className="truncate text-[13px] font-medium text-foreground">
              {run.doneLabel ?? "Finished thinking"}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {modelPicker}
            <Button variant="ghost" size="sm" disabled={isRetrying} onClick={onRetry}>
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Re-run
            </Button>
          </div>
        </div>
      ) : null}

      {run.status === "succeeded" && run.kind === "resume_conversion" && run.pdfAvailable ? (
        <div className="thinking-step-enter mt-3.5 flex justify-center">
          <ResumePdfPreview
            pdfUrl={API_ENDPOINTS.onboardingResumePdf}
            versionKey={run.updatedAt}
            altPrefix="Converted base resume"
          />
        </div>
      ) : null}

      {run.status === "failed" ? (
        <div className="thinking-step-enter flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-5 w-5 shrink-0 items-center justify-center">
              <AlertCircle className="h-4 w-4 text-error" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-error-foreground">
                {run.error ?? "Agent run failed."}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {modelPicker}
            <Button variant="outline" size="sm" disabled={isRetrying} onClick={onRetry}>
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Retry
            </Button>
          </div>
        </div>
      ) : null}

      {run.warning ? (
        <p className="mt-2.5 pl-8 text-xs text-warning-foreground">{run.warning}</p>
      ) : null}
    </div>
  );
}

export interface OnboardingAgentCardProps {
  run: OnboardingAgentRun;
  /** Draws a finished run as one half of a status bar, with its detail floating below the bar. */
  compact: boolean;
  expanded: boolean;
  onToggle: () => void;
  isRetrying: boolean;
  onRetry: () => void;
  /** Picks the model a retry or re-run uses, shown beside that button. */
  modelPicker: ReactNode;
}

export function OnboardingAgentCard({
  run,
  compact,
  expanded,
  onToggle,
  ...retry
}: OnboardingAgentCardProps) {
  const isWorking = run.status === "queued" || run.status === "running";
  const elapsedLabel = formatAgentElapsed(useElapsedMs(run, isWorking));
  const modelText =
    run.modelLabel || run.model || (run.provider ? PROVIDER_LABELS[run.provider] : "Agent");
  const elapsedPrefix = isWorking
    ? "Working for"
    : run.status === "failed"
      ? "Failed after"
      : "Worked for";

  return (
    <article aria-label={run.title} className={STEP_CARD_CLASS}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className={cn(
          "flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl text-left transition-colors hover:bg-accent/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          compact ? "px-3 py-2" : "px-4 py-3.5",
        )}
      >
        <div className={cn("flex min-w-0 items-center", compact ? "gap-2.5" : "gap-3")}>
          <AgentMascot kind={run.kind} size={compact ? "sm" : "default"} />
          <div className="min-w-0">
            <div
              className={cn(
                "truncate font-medium tracking-tight text-foreground",
                compact ? "text-[13px]" : "text-[15px]",
              )}
            >
              {run.title}
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {[modelText, progressLabel(run)].filter(Boolean).join(" · ")}
            </div>
          </div>
        </div>

        <div
          className={cn(
            "flex shrink-0 items-center gap-2 font-medium tabular-nums",
            compact ? "text-xs" : "text-sm",
          )}
        >
          <ThinkingGridIcon
            state={isWorking ? "working" : run.status === "failed" ? "failed" : "done"}
          />
          <span
            className={cn(
              isWorking
                ? "thinking-shimmer"
                : run.status === "failed"
                  ? "text-error-foreground"
                  : "text-foreground",
            )}
          >
            <span className={cn(compact && "sr-only")}>{elapsedPrefix} </span>
            {elapsedLabel}
          </span>
          <ChevronDown
            className={cn(
              "h-4 w-4 text-muted-foreground transition-transform duration-200",
              expanded && "rotate-180",
            )}
            aria-hidden="true"
          />
        </div>
      </button>

      {compact ? (
        expanded ? (
          <div className="onboarding-step-enter absolute inset-x-0 top-full z-20 mt-2 max-h-80 overflow-y-auto rounded-xl border border-input bg-popover shadow-2xl">
            <AgentRunDetails run={run} {...retry} />
          </div>
        ) : null
      ) : (
        <div
          inert={!expanded}
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
            expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden">
            <div className="max-h-64 overflow-y-auto border-t border-border">
              <AgentRunDetails run={run} {...retry} />
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
