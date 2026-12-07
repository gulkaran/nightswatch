import { ResumePdfPreview } from "@/components/ResumePdfPreview";
import { ProviderIcon } from "@/components/brand/ProviderIcon";
import { SourceChipIcon } from "@/components/onboarding/SourceChipIcon";
import { Button } from "@/components/ui/button";
import { API_ENDPOINTS } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { OnboardingAgentRun, OnboardingAgentSource } from "@nightswatch/shared";
import { AlertCircle, Check, ChevronDown, RotateCcw, Sparkles } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

const INITIAL_VISIBLE_SOURCES = 4;

const GRID_CELLS = [
  { id: "c0", delayMs: 0 },
  { id: "c1", delayMs: 120 },
  { id: "c2", delayMs: 240 },
  { id: "c3", delayMs: 120 },
  { id: "c4", delayMs: 240 },
  { id: "c5", delayMs: 360 },
  { id: "c6", delayMs: 240 },
  { id: "c7", delayMs: 360 },
  { id: "c8", delayMs: 480 },
] as const;

export function formatAgentElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

function ThinkingGridIcon({
  status,
}: {
  status: OnboardingAgentRun["status"];
}) {
  const isWorking = status === "queued" || status === "running";
  const isFailed = status === "failed";

  return (
    <span aria-hidden="true" className="grid h-3.5 w-3.5 shrink-0 grid-cols-3 gap-[2px] p-[1px]">
      {GRID_CELLS.map((cell) => (
        <span
          key={cell.id}
          className={cn(
            "rounded-[1px] transition-colors",
            isFailed ? "bg-error" : isWorking ? "thinking-grid-cell bg-info" : "bg-info",
          )}
          style={isWorking ? { animationDelay: `${cell.delayMs}ms` } : undefined}
        />
      ))}
    </span>
  );
}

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

export interface OnboardingAgentCardProps {
  run: OnboardingAgentRun;
  defaultExpanded?: boolean;
  isRetrying?: boolean;
  onRetry?: () => void;
}

export function OnboardingAgentCard({
  run,
  defaultExpanded = false,
  isRetrying = false,
  onRetry,
}: OnboardingAgentCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showAllSources, setShowAllSources] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isWorking = run.status === "queued" || run.status === "running";

  useEffect(() => {
    if (!isWorking) {
      return;
    }
    setNowMs(Date.now());
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => {
      window.clearInterval(interval);
    };
  }, [isWorking]);

  const elapsedMs = useMemo(() => {
    if (!isWorking) {
      return run.durationMs;
    }
    const started = Date.parse(run.startedAt);
    if (Number.isNaN(started)) {
      return run.durationMs;
    }
    return Math.max(run.durationMs, nowMs - started);
  }, [isWorking, nowMs, run.durationMs, run.startedAt]);

  const elapsedLabel = formatAgentElapsed(elapsedMs);
  const modelText =
    run.modelLabel ||
    run.model ||
    (run.provider === "claude"
      ? "Claude"
      : run.provider === "codex"
        ? "Codex"
        : run.provider === "agy"
          ? "Antigravity"
          : "Agent");

  const subtitleParts: string[] = [modelText];
  if (run.status === "succeeded" && run.doneLabel) {
    subtitleParts.push(run.doneLabel);
  } else if (run.status === "failed") {
    subtitleParts.push("Needs retry");
  } else if (run.totalSteps && run.stepNumber > 0) {
    subtitleParts.push(`Step ${Math.min(run.stepNumber, run.totalSteps)} of ${run.totalSteps}`);
  } else if (run.currentStepLabel) {
    subtitleParts.push(run.currentStepLabel);
  }

  const visibleSources = showAllSources
    ? run.sources
    : run.sources.slice(0, INITIAL_VISIBLE_SOURCES);
  const hiddenSourcesCount = Math.max(0, run.sources.length - INITIAL_VISIBLE_SOURCES);
  const hasSearchingSource = run.sources.some((s) => s.status === "searching");
  const hasStepsOrDone =
    run.steps.length > 0 || run.status === "succeeded" || run.status === "failed";

  return (
    <article
      aria-label={run.title}
      className="overflow-hidden rounded-xl context-glass transition-colors"
    >
      {/* Collapsible card header (provider logo + title/subtitle + AffectUI Thinking State trigger) */}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors hover:bg-accent/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-secondary/50">
            {run.provider ? (
              <ProviderIcon provider={run.provider} className="h-4 w-4" />
            ) : (
              <Sparkles className="h-4 w-4 text-info-foreground" aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0">
            <div className="truncate text-[15px] font-medium tracking-tight text-foreground">
              {run.title}
            </div>
            <div className="truncate text-xs text-muted-foreground">
              {subtitleParts.join(" · ")}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex items-center gap-2 text-sm tabular-nums">
            <ThinkingGridIcon status={run.status} />
            {isWorking ? (
              <span className="thinking-shimmer font-medium">Working for {elapsedLabel}</span>
            ) : run.status === "succeeded" ? (
              <span className="font-medium text-foreground">Worked for {elapsedLabel}</span>
            ) : (
              <span className="font-medium text-error-foreground">Failed after {elapsedLabel}</span>
            )}
          </div>
          <ChevronDown
            className={cn(
              "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
              expanded && "rotate-180",
            )}
            aria-hidden="true"
          />
        </div>
      </button>

      {/* Smooth collapsible Thinking State body */}
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-out",
          expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <div className="border-t border-border/70 px-4 py-3.5">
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
                  {onRetry ? (
                    <Button variant="ghost" size="sm" disabled={isRetrying} onClick={onRetry}>
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      Re-run
                    </Button>
                  ) : null}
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
                {onRetry ? (
                  <Button variant="outline" size="sm" disabled={isRetrying} onClick={onRetry}>
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    Retry
                  </Button>
                ) : null}
              </div>
            ) : null}

            {run.warning ? (
              <p className="mt-2.5 pl-8 text-xs text-warning-foreground">{run.warning}</p>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}
