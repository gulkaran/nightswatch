import { ThinkingGridIcon } from "@/components/ThinkingGridIcon";
import { PROVIDER_LABELS, ProviderIcon } from "@/components/brand/ProviderIcon";
import { cn } from "@/lib/cn";
import { formatAgentElapsed } from "@/lib/format-elapsed";
import { countOf } from "@/lib/plural";
import { describeTraceSpan, formatTraceDuration } from "@/lib/trace-span-display";
import type { CliProvider, TailorTraceSnapshot, TailorTraceSpan } from "@nightswatch/shared";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";

/** Steps shown before older ones fold under a `+N earlier steps` row. */
export const VISIBLE_SPANS = 5;

/** The live thinking state of a running composer turn: elapsed time and its trace steps. */
export function ThinkingState({
  startedAt,
  trace,
}: {
  startedAt: number;
  trace: TailorTraceSnapshot | null;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, []);

  const spans = trace?.spans ?? [];
  const hidden = showAll ? 0 : Math.max(0, spans.length - VISIBLE_SPANS);
  const visible = spans.slice(hidden);

  return (
    <div aria-live="polite" className="space-y-2">
      <div className="flex items-center gap-2 text-[13px] tabular-nums">
        <ThinkingGridIcon state="working" />
        <span className="thinking-shimmer font-medium">
          Working for {formatAgentElapsed(nowMs - startedAt)}
        </span>
        {trace ? (
          <span
            className="ml-auto flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground"
            title={trace.model ?? PROVIDER_LABELS[trace.provider]}
          >
            {spans.length > 0 ? <span>{countOf(spans.length, "step")}</span> : null}
            <ProviderIcon provider={trace.provider} className="h-3.5 w-3.5" />
          </span>
        ) : null}
      </div>
      {spans.length > 0 ? (
        <div className="pl-[1px]">
          {spans.length > VISIBLE_SPANS ? (
            <button
              type="button"
              aria-expanded={showAll}
              onClick={() => setShowAll((prev) => !prev)}
              className="mb-1 flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronDown
                strokeWidth={1.75}
                className={cn(
                  "h-3 w-3 transition-transform duration-200 motion-reduce:transition-none",
                  showAll && "rotate-180",
                )}
                aria-hidden="true"
              />
              {showAll
                ? "Show fewer steps"
                : `+${countOf(spans.length - VISIBLE_SPANS, "earlier step")}`}
            </button>
          ) : null}
          <ol
            aria-label="Agent steps"
            className={cn(showAll && "max-h-56 overflow-y-auto overscroll-contain pr-1")}
          >
            {visible.map((span, index) => (
              <TraceStep
                key={span.id}
                span={span}
                provider={trace?.provider ?? null}
                last={index === visible.length - 1}
              />
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

function TraceStep({
  span,
  provider,
  last,
}: {
  span: TailorTraceSpan;
  provider: CliProvider | null;
  last: boolean;
}) {
  const display = describeTraceSpan(span);
  const failed = span.status === "failed" || span.kind === "error";
  const running = !failed && span.status === "running";
  const title = display.detail ? `${display.label} · ${display.detail}` : display.label;

  return (
    <li data-status={failed ? "failed" : span.status} className="thinking-step-enter flex gap-2.5">
      <div className="flex w-5 shrink-0 flex-col items-center">
        <span
          className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border transition-colors",
            failed
              ? "border-error/30 bg-error-surface text-error-foreground"
              : running
                ? "border-info/40 bg-info-surface text-info-foreground ring-2 ring-info/15 motion-safe:animate-pulse"
                : "border-border/70 bg-secondary/60 text-muted-foreground",
          )}
        >
          {display.glyph.kind === "provider" && provider ? (
            <ProviderIcon provider={provider} className="h-3 w-3" />
          ) : display.glyph.kind === "icon" ? (
            <display.glyph.Icon strokeWidth={1.75} className="h-3 w-3" aria-hidden="true" />
          ) : (
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          )}
        </span>
        {last ? null : <span className="my-0.5 w-px flex-1 bg-border" aria-hidden="true" />}
      </div>
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 text-xs leading-5",
          !last && "pb-1.5",
        )}
        title={title}
      >
        <span
          className={cn(
            "shrink-0 font-medium",
            failed
              ? "text-error-foreground"
              : running
                ? "thinking-shimmer"
                : "text-muted-foreground",
          )}
        >
          {display.label}
        </span>
        {display.detail ? (
          <span
            className={cn(
              "min-w-0 truncate",
              display.monoDetail
                ? "rounded-[4px] bg-secondary/70 px-1 font-mono text-[11px] leading-4 text-muted-foreground"
                : "text-2xs text-placeholder",
              failed && !display.monoDetail && "text-error-foreground/80",
            )}
          >
            {display.detail}
          </span>
        ) : null}
        <StepStatus span={span} failed={failed} running={running} />
      </div>
    </li>
  );
}

function StepStatus({
  span,
  failed,
  running,
}: {
  span: TailorTraceSpan;
  failed: boolean;
  running: boolean;
}) {
  if (running) {
    return (
      <span className="ml-auto flex shrink-0 items-center gap-1 text-2xs text-info-foreground">
        <span
          className="h-1.5 w-1.5 rounded-full bg-info motion-safe:animate-pulse"
          aria-hidden="true"
        />
        <span className="sr-only">Running</span>
      </span>
    );
  }
  return (
    <span
      className={cn(
        "ml-auto flex shrink-0 items-center gap-1 text-2xs tabular-nums",
        failed ? "text-error-foreground" : "text-placeholder",
      )}
    >
      {failed ? (
        "Failed"
      ) : (
        <Check strokeWidth={1.75} className="h-3 w-3 text-success" aria-label="Done" />
      )}
      {span.durationMs > 0 ? <span>{formatTraceDuration(span.durationMs)}</span> : null}
    </span>
  );
}
