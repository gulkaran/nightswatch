import { ProviderIcon } from "@/components/brand/ProviderIcon";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import type { TailorTraceSnapshot, TailorTraceSpan } from "@nightswatch/shared";
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  FileCheck2,
  FileText,
  GitFork,
  Pencil,
  Search,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

export interface TailorTraceWaterfallProps {
  trace: TailorTraceSnapshot;
  className?: string;
}

function formatDuration(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 1000) {
    return `${Math.round(clamped)}ms`;
  }
  const seconds = clamped / 1000;
  if (seconds < 10) {
    return `${seconds.toFixed(1)}s`;
  }
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const remSecs = Math.round(seconds % 60);
  return `${mins}m ${String(remSecs).padStart(2, "0")}s`;
}

function formatAxisTick(ms: number): string {
  const seconds = ms / 1000;
  if (seconds === 0) {
    return "0s";
  }
  if (seconds < 60) {
    return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  return rem === 0 ? `${mins}m` : `${mins}m${rem}s`;
}

function formatTokens(count: number): string {
  if (count <= 0) {
    return "0";
  }
  if (count < 1000) {
    return String(count);
  }
  if (count < 100_000) {
    return `${(count / 1000).toFixed(1)}k`;
  }
  return `${Math.round(count / 1000)}k`;
}

function formatModelLabel(model: string | null): string {
  if (!model || model.trim().length === 0) {
    return "Default model";
  }
  return model.trim();
}

function computeTimeAxis(durationMs: number): { maxMs: number; ticks: number[] } {
  const targetMs = Math.max(4_000, durationMs * 1.15);
  const stepCandidates = [1_000, 2_000, 5_000, 10_000, 15_000, 20_000, 30_000, 60_000, 120_000];
  let stepMs = stepCandidates[stepCandidates.length - 1] ?? 60_000;
  for (const candidate of stepCandidates) {
    if (targetMs / candidate <= 5) {
      stepMs = candidate;
      break;
    }
  }
  const tickCount = Math.max(4, Math.ceil(targetMs / stepMs));
  const maxMs = tickCount * stepMs;
  const ticks: number[] = [];
  for (let i = 0; i <= tickCount; i += 1) {
    ticks.push(i * stepMs);
  }
  return { maxMs, ticks };
}

function SpanIcon({
  span,
  provider,
}: {
  span: TailorTraceSpan;
  provider: TailorTraceSnapshot["provider"];
}) {
  if (span.kind === "llm") {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-info-surface text-info-foreground">
        <ProviderIcon provider={provider} className="h-3 w-3" />
      </span>
    );
  }
  if (span.kind === "validate") {
    return (
      <span
        className={cn(
          "flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px]",
          span.status === "failed"
            ? "bg-error-surface text-error-foreground"
            : "bg-success-surface text-success-foreground",
        )}
      >
        <FileCheck2 className="h-3 w-3" aria-hidden="true" />
      </span>
    );
  }
  if (span.kind === "error") {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-error-surface text-error-foreground">
        <AlertCircle className="h-3 w-3" aria-hidden="true" />
      </span>
    );
  }

  const lower = span.name.toLowerCase();
  if (lower.includes("read")) {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-muted text-muted-foreground">
        <FileText className="h-3 w-3" aria-hidden="true" />
      </span>
    );
  }
  if (lower.includes("edit") || lower.includes("write") || lower.includes("file")) {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-muted text-muted-foreground">
        <Pencil className="h-3 w-3" aria-hidden="true" />
      </span>
    );
  }
  if (lower.includes("bash") || lower.includes("shell") || lower.includes("run_command")) {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-muted text-muted-foreground">
        <Terminal className="h-3 w-3" aria-hidden="true" />
      </span>
    );
  }
  if (lower.includes("grep") || lower.includes("glob") || lower.includes("search")) {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-muted text-muted-foreground">
        <Search className="h-3 w-3" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-muted text-muted-foreground">
      <Wrench className="h-3 w-3" aria-hidden="true" />
    </span>
  );
}

function getSpanBarClasses(span: TailorTraceSpan): string {
  if (span.status === "failed" || span.kind === "error") {
    return "bg-error text-white";
  }
  if (span.status === "running") {
    return "trace-bar-running border border-info/50";
  }
  if (span.kind === "llm") {
    return "bg-info";
  }
  if (span.kind === "validate") {
    return "bg-success";
  }
  return "bg-muted-foreground/45 dark:bg-muted-foreground/40";
}

export function TailorTraceWaterfall({ trace, className }: TailorTraceWaterfallProps) {
  const [expanded, setExpanded] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const isRunning = trace.status === "running";

  // Smoothly tick elapsed time while the agent run is active.
  useEffect(() => {
    if (!isRunning) {
      return;
    }
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => {
      window.clearInterval(timer);
    };
  }, [isRunning]);

  // Support Cmd/Ctrl+F to focus the trace search bar.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        if (searchInputRef.current) {
          event.preventDefault();
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const liveDurationMs = useMemo(() => {
    if (!isRunning) {
      return trace.durationMs;
    }
    const startedMs = Date.parse(trace.startedAt);
    if (Number.isNaN(startedMs)) {
      return trace.durationMs;
    }
    return Math.max(trace.durationMs, nowMs - startedMs);
  }, [isRunning, nowMs, trace.durationMs, trace.startedAt]);

  const liveSpans = useMemo(
    () =>
      trace.spans.map((span) =>
        span.status === "running" && isRunning
          ? { ...span, durationMs: Math.max(span.durationMs, liveDurationMs - span.startedAtMs) }
          : span,
      ),
    [isRunning, liveDurationMs, trace.spans],
  );

  const filteredSpans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length === 0) {
      return liveSpans;
    }
    return liveSpans.filter(
      (span) =>
        span.name.toLowerCase().includes(q) ||
        (span.detail?.toLowerCase().includes(q) ?? false) ||
        span.summary.toLowerCase().includes(q),
    );
  }, [liveSpans, searchQuery]);

  const slowestSpanId = useMemo(() => {
    const completed = liveSpans.filter((span) => span.status !== "running");
    if (completed.length < 2) {
      return null;
    }
    let slowest = completed[0];
    for (const span of completed) {
      if (slowest && span.durationMs > slowest.durationMs) {
        slowest = span;
      }
    }
    return slowest && slowest.durationMs >= 500 ? slowest.id : null;
  }, [liveSpans]);

  const axis = useMemo(() => computeTimeAxis(liveDurationMs), [liveDurationMs]);

  const toPercent = (ms: number): number => Math.min(100, Math.max(0, (ms / axis.maxMs) * 100));

  const playheadPercent = toPercent(liveDurationMs);

  return (
    <section
      aria-label="Resume tailoring trace"
      className={cn(
        "overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs",
        className,
      )}
    >
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">Trace</h2>
          {trace.status === "running" ? (
            <Badge variant="info" className="gap-1.5">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-info" />
              Running
            </Badge>
          ) : trace.status === "succeeded" ? (
            <Badge variant="matched">Completed</Badge>
          ) : (
            <Badge variant="missing">Failed</Badge>
          )}
        </div>

        <div className="relative w-48 sm:w-56">
          <Input
            ref={searchInputRef}
            type="search"
            size="sm"
            startIcon={<Search />}
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search"
            aria-label="Search trace steps"
          />
          {searchQuery.length > 0 ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear trace search"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border border-border bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
              ⌘F
            </kbd>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 divide-y divide-border border-b border-border sm:grid-cols-5 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3">
          <div className="text-2xs font-medium text-muted-foreground">Duration</div>
          <div className="mt-1 text-lg font-semibold tracking-tight text-foreground tabular-nums">
            {formatDuration(liveDurationMs)}
          </div>
        </div>
        <div
          className="px-4 py-3"
          title={
            trace.totalTokens > 0
              ? `Input: ${trace.inputTokens.toLocaleString()}${trace.cachedInputTokens > 0 ? ` (${trace.cachedInputTokens.toLocaleString()} cached)` : ""} · Output: ${trace.outputTokens.toLocaleString()}`
              : "Token usage updates as model turns complete"
          }
        >
          <div className="text-2xs font-medium text-muted-foreground">Tokens</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-lg font-semibold tracking-tight text-foreground tabular-nums">
              {trace.totalTokens > 0 ? formatTokens(trace.totalTokens) : "—"}
            </span>
            {trace.cachedInputTokens > 0 ? (
              <span className="text-3xs font-medium text-muted-foreground tabular-nums">
                {formatTokens(trace.cachedInputTokens)} cached
              </span>
            ) : null}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-2xs font-medium text-muted-foreground">LLM calls</div>
          <div className="mt-1 text-lg font-semibold tracking-tight text-foreground tabular-nums">
            {trace.llmCalls}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-2xs font-medium text-muted-foreground">Tool calls</div>
          <div className="mt-1 text-lg font-semibold tracking-tight text-foreground tabular-nums">
            {trace.toolCalls}
          </div>
        </div>
        <div className="col-span-2 px-4 py-3 sm:col-span-1">
          <div className="text-2xs font-medium text-muted-foreground">Errors</div>
          <div
            className={cn(
              "mt-1 text-lg font-semibold tracking-tight tabular-nums",
              trace.errors > 0 ? "text-error-foreground" : "text-foreground",
            )}
          >
            {trace.errors}
          </div>
        </div>
      </div>

      {/* Timeline Column Header */}
      <div className="flex items-center border-b border-border bg-muted/30 text-2xs text-muted-foreground">
        <div className="flex w-[46%] min-w-[200px] max-w-[330px] shrink-0 items-center gap-1.5 border-r border-border px-4 py-2 font-medium">
          <GitFork className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
          Steps
        </div>
        <div className="relative h-8 min-w-0 flex-1 overflow-hidden">
          {axis.ticks.map((tickMs, index) => {
            const leftPct = toPercent(tickMs);
            const isLast = index === axis.ticks.length - 1;
            return (
              <span
                key={tickMs}
                className={cn(
                  "absolute top-1/2 -translate-y-1/2 text-3xs tabular-nums",
                  isLast ? "-translate-x-full pr-2" : "pl-1.5",
                )}
                style={{ left: `${leftPct}%` }}
              >
                {formatAxisTick(tickMs)}
              </span>
            );
          })}
        </div>
      </div>

      {/* Waterfall Body */}
      <div className="relative divide-y divide-border/50">
        {/* Root Single-Agent Row */}
        <div className="group flex items-stretch hover:bg-accent/50">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="flex w-[46%] min-w-[200px] max-w-[330px] shrink-0 items-center gap-2 border-r border-border px-3 py-2.5 text-left"
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-warning-surface text-warning-foreground">
              <ProviderIcon provider={trace.provider} className="h-3.5 w-3.5" />
            </span>
            <span className="truncate text-xs font-semibold text-foreground">Resume Tailor</span>
            <span className="truncate text-2xs text-muted-foreground">
              {formatModelLabel(trace.model)}
            </span>
          </button>

          <div className="relative min-w-0 flex-1 px-2 py-2.5">
            {/* Vertical gridlines */}
            {axis.ticks.map((tickMs) => (
              <div
                key={`root-grid-${tickMs}`}
                className="pointer-events-none absolute inset-y-0 border-l border-border/40"
                style={{ left: `${toPercent(tickMs)}%` }}
              />
            ))}
            {isRunning ? (
              <div
                className="pointer-events-none absolute inset-y-0 z-10 w-px bg-info/60"
                style={{ left: `${playheadPercent}%` }}
              />
            ) : null}

            {/* Composite segmented summary bar */}
            <div className="relative flex h-5 items-center">
              {liveSpans.length === 0 ? (
                <div
                  className={cn(
                    "absolute h-[18px] rounded-[5px]",
                    isRunning ? "trace-bar-running border border-info/50" : "bg-muted",
                  )}
                  style={{
                    left: "0%",
                    width: `${Math.max(2, toPercent(liveDurationMs))}%`,
                  }}
                />
              ) : (
                liveSpans.map((span) => {
                  const leftPct = toPercent(span.startedAtMs);
                  const widthPct = Math.max(1.2, toPercent(span.durationMs));
                  return (
                    <div
                      key={`agg-${span.id}`}
                      className={cn(
                        "absolute flex h-[18px] items-center justify-center rounded-[4px]",
                        getSpanBarClasses(span),
                      )}
                      style={{
                        left: `${leftPct}%`,
                        width: `${Math.min(widthPct, 100 - leftPct)}%`,
                      }}
                    >
                      {span.status === "failed" || span.kind === "error" ? (
                        <X className="h-2.5 w-2.5 text-white" aria-hidden="true" />
                      ) : null}
                    </div>
                  );
                })
              )}

              <span
                className="absolute z-10 ml-2 whitespace-nowrap text-2xs font-medium text-muted-foreground tabular-nums"
                style={{ left: `${Math.min(playheadPercent, 84)}%` }}
              >
                {formatDuration(liveDurationMs)}
              </span>
            </div>
          </div>
        </div>

        {/* Child Step Rows */}
        {expanded ? (
          filteredSpans.length === 0 ? (
            <div className="px-4 py-5 text-xs text-muted-foreground">
              {searchQuery.trim().length > 0
                ? `No steps match "${searchQuery}".`
                : "Starting resume tailoring agent..."}
            </div>
          ) : (
            filteredSpans.map((span) => {
              const isSelected = selectedSpanId === span.id;
              const isSlowest = slowestSpanId === span.id;
              const leftPct = toPercent(span.startedAtMs);
              const rawWidthPct = toPercent(span.durationMs);
              const widthPct = Math.min(Math.max(1.4, rawWidthPct), 100 - leftPct);
              const labelLeftPct = Math.min(leftPct + widthPct, 78);

              return (
                <div key={span.id} className="bg-card">
                  <button
                    type="button"
                    onClick={() => setSelectedSpanId((prev) => (prev === span.id ? null : span.id))}
                    aria-expanded={isSelected}
                    className={cn(
                      "group flex w-full items-stretch text-left transition-colors hover:bg-accent/50",
                      isSelected && "bg-accent/60",
                    )}
                  >
                    <div className="flex w-[46%] min-w-[200px] max-w-[330px] shrink-0 items-center gap-2 border-r border-border py-2 pr-3 pl-5">
                      <span
                        className="h-full w-3 shrink-0 border-l border-border/80"
                        aria-hidden="true"
                      />
                      <SpanIcon span={span} provider={trace.provider} />
                      <span className="shrink-0 text-xs font-medium text-foreground">
                        {span.name}
                      </span>
                      {span.detail ? (
                        <span className="truncate text-2xs text-muted-foreground">
                          {span.detail}
                        </span>
                      ) : null}
                    </div>

                    <div className="relative min-w-0 flex-1 px-2 py-2">
                      {axis.ticks.map((tickMs) => (
                        <div
                          key={`${span.id}-grid-${tickMs}`}
                          className="pointer-events-none absolute inset-y-0 border-l border-border/40"
                          style={{ left: `${toPercent(tickMs)}%` }}
                        />
                      ))}
                      {isRunning ? (
                        <div
                          className="pointer-events-none absolute inset-y-0 z-10 w-px bg-info/40"
                          style={{ left: `${playheadPercent}%` }}
                        />
                      ) : null}

                      <div className="relative flex h-5 items-center">
                        <div
                          className={cn(
                            "absolute flex h-[18px] items-center justify-center rounded-[5px] transition-[width] duration-150",
                            getSpanBarClasses(span),
                          )}
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                          }}
                        >
                          {span.status === "failed" || span.kind === "error" ? (
                            <X className="h-3 w-3 text-white" aria-hidden="true" />
                          ) : null}
                        </div>

                        <span
                          className="absolute z-10 ml-2 flex items-center gap-1.5 whitespace-nowrap text-2xs text-muted-foreground tabular-nums"
                          style={{ left: `${labelLeftPct}%` }}
                        >
                          <span>{formatDuration(span.durationMs)}</span>
                          {isSlowest ? (
                            <span className="rounded bg-warning-surface px-1 py-0.5 text-3xs font-medium text-warning-foreground">
                              Slowest
                            </span>
                          ) : null}
                        </span>
                      </div>
                    </div>
                  </button>

                  {isSelected ? (
                    <div className="border-t border-border/60 bg-muted/30 px-4 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted-foreground">
                        <span>
                          Offset:{" "}
                          <strong className="font-medium text-foreground tabular-nums">
                            {formatDuration(span.startedAtMs)}
                          </strong>
                        </span>
                        <span>
                          Duration:{" "}
                          <strong className="font-medium text-foreground tabular-nums">
                            {formatDuration(span.durationMs)}
                          </strong>
                        </span>
                        {span.inputTokens !== null || span.outputTokens !== null ? (
                          <span>
                            Tokens:{" "}
                            <strong className="font-medium text-foreground tabular-nums">
                              {formatTokens((span.inputTokens ?? 0) + (span.outputTokens ?? 0))}
                            </strong>{" "}
                            ({formatTokens(span.inputTokens ?? 0)} in
                            {span.cachedInputTokens && span.cachedInputTokens > 0
                              ? `, ${formatTokens(span.cachedInputTokens)} cached`
                              : ""}{" "}
                            / {formatTokens(span.outputTokens ?? 0)} out)
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1.5 break-words font-mono text-2xs leading-relaxed text-foreground/90">
                        {span.summary}
                      </p>
                      {span.error ? (
                        <p className="mt-1.5 rounded-md border border-error/30 bg-error-surface px-2.5 py-1.5 font-mono text-2xs text-error-foreground">
                          {span.error}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })
          )
        ) : null}
      </div>

      {/* Error banner if whole run failed */}
      {trace.status === "failed" && trace.error ? (
        <div className="border-t border-error/30 bg-error-surface px-4 py-2.5 text-xs text-error-foreground">
          <span className="font-semibold">Tailoring failed:</span> {trace.error}
        </div>
      ) : null}

      {/* Footer Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/20 px-4 py-2.5 text-2xs text-muted-foreground">
        <div className="flex items-center gap-2">
          {isRunning ? (
            <>
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-info" />
              <span>Streaming live agent trace…</span>
            </>
          ) : trace.status === "succeeded" ? (
            <span>Finished in {formatDuration(trace.durationMs)}</span>
          ) : (
            <span className="text-error-foreground">
              Failed after {formatDuration(trace.durationMs)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3.5">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-4 rounded-[3px] bg-info" />
            Model call
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-4 rounded-[3px] bg-muted-foreground/45 dark:bg-muted-foreground/40" />
            Tool call
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-4 rounded-[3px] bg-success" />
            Validate
          </span>
          <span className="flex items-center gap-1.5">
            <span className="trace-bar-running h-2.5 w-4 rounded-[3px] border border-info/50" />
            Running
          </span>
          <span className="flex items-center gap-1.5">
            <span className="flex h-2.5 w-4 items-center justify-center rounded-[3px] bg-error">
              <X className="h-2 w-2 text-white" aria-hidden="true" />
            </span>
            Failed
          </span>
        </div>
      </div>
    </section>
  );
}
