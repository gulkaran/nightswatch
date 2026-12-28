import { ProviderIcon } from "@/components/brand/ProviderIcon";
import { formatThinkingLevel } from "@/components/settings/ModelPickerPopover";
import { cn } from "@/lib/cn";
import type {
  CliProvider,
  EvalLetterGrade,
  RoutableStage,
  ThinkingLevel,
} from "@nightswatch/shared";
import type { HTMLAttributes } from "react";
import { STAGE_ORB_CLASS, type ScoreTone, formatScore, scoreTone } from "./eval-meta";

export function EvalCard({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <section className={cn("rounded-xl border border-border p-4", className)} {...props} />;
}

export function SectionHeading({ title, caption }: { title: string; caption?: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
      <h2 className="text-sm font-semibold">{title}</h2>
      {caption ? <p className="text-xs text-muted-foreground">{caption}</p> : null}
    </div>
  );
}

export function StageOrb({
  stage,
  className,
}: {
  stage: RoutableStage;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-8 shrink-0 rounded-full bg-radial-[at_32%_28%] shadow-[inset_0_-2px_4px_rgb(0_0_0/0.12)]",
        STAGE_ORB_CLASS[stage],
        className,
      )}
    />
  );
}

export function GradePill({
  grade,
  className,
}: {
  grade: EvalLetterGrade | null;
  className?: string;
}) {
  return (
    <span
      title="Letter grade"
      className={cn(
        "inline-grid size-9 shrink-0 place-items-center rounded-lg bg-info-surface text-[15px] font-semibold text-info-foreground",
        className,
      )}
    >
      {grade ?? "—"}
    </span>
  );
}

const TONE_STROKE: Record<ScoreTone, string> = {
  good: "stroke-success",
  fair: "stroke-warning",
  poor: "stroke-error",
};

export function ScoreRing({ score }: { score: number | null }) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const filled = score === null ? 0 : (score / 100) * circumference;
  return (
    <div className="relative size-[88px] shrink-0">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={radius} className="fill-none stroke-accent" strokeWidth="6" />
        {score !== null ? (
          <circle
            cx="50"
            cy="50"
            r={radius}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${filled} ${circumference}`}
            className={cn("fill-none", TONE_STROKE[scoreTone(score)])}
          />
        ) : null}
      </svg>
      <span className="absolute inset-0 grid place-items-center text-lg font-semibold tabular-nums tracking-tight">
        {formatScore(score)}
      </span>
    </div>
  );
}

export function MetricBar({
  label,
  value,
  className,
}: {
  label: string;
  value: number | null;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="truncate text-muted-foreground">{label}</span>
        <span className="font-medium tabular-nums">{formatScore(value)}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-accent">
        <div className="h-full rounded-full bg-primary/75" style={{ width: `${value ?? 0}%` }} />
      </div>
    </div>
  );
}

export function Sparkline({ values }: { values: readonly number[] }) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1);
  const points = values.map((value, index) => {
    const x = values.length === 1 ? 50 : (index / (values.length - 1)) * 100;
    const y = 26 - ((value - min) / span) * 20;
    return [x, y] as const;
  });
  const last = points.at(-1);
  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      className="h-8 w-full overflow-visible"
      role="img"
      aria-label={`Score trend ${values.map((value) => value.toFixed(1)).join(", ")}`}
    >
      <polygon
        points={`0,32 ${points.map(([x, y]) => `${x},${y}`).join(" ")} 100,32`}
        className="fill-primary/8"
      />
      <polyline
        points={points.map(([x, y]) => `${x},${y}`).join(" ")}
        vectorEffect="non-scaling-stroke"
        className="fill-none stroke-primary/70"
        strokeWidth="1.5"
      />
      {last ? (
        <circle
          cx={last[0]}
          cy={last[1]}
          r="1.8"
          vectorEffect="non-scaling-stroke"
          className="fill-primary"
        />
      ) : null}
    </svg>
  );
}

export function ModelLabel({
  provider,
  model,
  thinkingLevel,
  className,
}: {
  provider: CliProvider;
  model: string;
  thinkingLevel?: ThinkingLevel | null;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <ProviderIcon provider={provider} className="size-3.5" />
      <span className="truncate">{model}</span>
      {thinkingLevel ? (
        <span className="text-muted-foreground">{formatThinkingLevel(thinkingLevel)}</span>
      ) : null}
    </span>
  );
}

export function RegressionPill({ count }: { count: number }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-1.5 py-0.5 text-2xs font-medium",
        count > 0
          ? "bg-error-surface text-error-foreground"
          : "bg-success-surface text-success-foreground",
      )}
    >
      {count === 0 ? "No regressions" : count === 1 ? "1 regression" : `${count} regressions`}
    </span>
  );
}
