import {
  PROVIDER_LABELS,
  PROVIDER_TEXT_COLORS,
  ProviderIcon,
} from "@/components/brand/ProviderIcon";
import { formatUsd } from "@/components/evals/eval-meta";
import { Badge } from "@/components/ui/badge";
import { type Point, apportion, monotonePath } from "@/lib/chart-math";
import { cn } from "@/lib/cn";
import { daysEndingOn, formatDay } from "@/lib/date-key";
import { countOf } from "@/lib/plural";
import { formatCompactTokens } from "@/lib/tokens";
import {
  CliProviderSchema,
  type MissionControlActivity,
  type MissionControlFunnel,
  type MissionControlMonthlyStats,
  type MissionControlUsage,
  type MissionControlUsageDay,
} from "@nightswatch/shared";
import { useNavigate } from "@tanstack/react-router";
import { Gauge, MailOpen, Send } from "lucide-react";
import { type PointerEvent, useId, useMemo, useState } from "react";
import {
  StatCard,
  StatCardHeader,
  StatCardHero,
  StatCardLegend,
  StatCardLegendItem,
  StatCardLink,
} from "./StatCard";
import { useDayButtons } from "./useDayButtons";

const number = new Intl.NumberFormat();

const HERO_CONTEXT_CLASS = "min-w-0 truncate text-2xs tabular-nums text-muted-foreground";

const DAYS_OF_BARS = 14;

export function SentCard({
  thisMonth,
  activity,
}: {
  thisMonth: MissionControlMonthlyStats;
  activity: MissionControlActivity;
}) {
  const navigate = useNavigate();
  const { today } = activity;
  const { submitted, submittedDelta, todaySubmitted, dailyCap } = thisMonth;

  const bars = useMemo(() => {
    const countByDay = new Map(activity.days.map((day) => [day.date, day.count]));
    return daysEndingOn(today, DAYS_OF_BARS).map((date) => ({
      date,
      count: countByDay.get(date) ?? 0,
    }));
  }, [activity.days, today]);
  const { groupRef, activeDay, dayButtonProps } = useDayButtons({
    days: bars.map((bar) => bar.date),
    initialDay: today,
  });

  const average = bars.reduce((sum, bar) => sum + bar.count, 0) / DAYS_OF_BARS;
  const benchmark =
    dailyCap !== null
      ? { value: dailyCap, label: `cap ${dailyCap}` }
      : average > 0
        ? { value: average, label: `avg ${average.toFixed(1)}` }
        : null;
  const scaleMax = Math.max(1, benchmark?.value ?? 0, ...bars.map((bar) => bar.count));
  const activeBar = bars.find((bar) => bar.date === activeDay);
  const delta =
    submittedDelta === 0
      ? null
      : `${submittedDelta > 0 ? "+" : "-"}${number.format(Math.abs(submittedDelta))}`;

  return (
    <StatCard aria-label="Applications sent">
      <StatCardLink
        to="/submitted"
        aria-label={`Sent this month: ${countOf(submitted, "application")}${delta ? `, ${delta} from last month` : ""}, ${todaySubmitted} today. View submitted applications`}
      >
        <StatCardHeader
          icon={Send}
          title="Sent"
          caption="This month"
          readout={activeBar && `${formatDay(activeBar.date)} · ${activeBar.count} sent`}
        />
        <StatCardHero value={number.format(submitted)}>
          {delta ? (
            <Badge
              variant={submittedDelta > 0 ? "matched" : "missing"}
              className="self-center tabular-nums"
              title={`${delta} from last month`}
            >
              {delta}
            </Badge>
          ) : null}
          <span className={HERO_CONTEXT_CLASS}>
            {dailyCap === null ? todaySubmitted : `${todaySubmitted} / ${dailyCap}`} today
          </span>
        </StatCardHero>
      </StatCardLink>

      <div className="flex flex-1 flex-col gap-2">
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot lay its children out as a flex row. */}
        <div
          role="group"
          ref={groupRef}
          aria-label={`Applications sent per day over the last ${DAYS_OF_BARS} days`}
          className="relative z-10 flex min-h-20 flex-1"
        >
          {bars.map(({ date, count }) => (
            <button
              key={date}
              type="button"
              aria-label={`View ${count > 0 ? countOf(count, "application") : "applications"} sent on ${formatDay(date)}`}
              aria-current={date === today ? "date" : undefined}
              onClick={() => void navigate({ to: "/submitted", search: { date } })}
              className="group/bar flex flex-1 cursor-pointer justify-center focus-visible:outline-none"
              {...dayButtonProps(date)}
            >
              <span className="flex h-full w-3/5 max-w-3 items-end rounded-full bg-foreground/[0.06] group-hover/bar:bg-foreground/[0.12] group-focus-visible/bar:ring-2 group-focus-visible/bar:ring-ring dark:bg-white/[0.05] dark:group-hover/bar:bg-white/[0.12]">
                {count > 0 ? (
                  <span
                    data-count={count}
                    style={{ height: `max(${(count / scaleMax) * 100}%, 0.5rem)` }}
                    className={cn(
                      "w-full rounded-full group-hover/bar:brightness-125",
                      date === today
                        ? "bg-primary shadow-[0_0_12px_-1px_var(--primary),inset_0_1px_rgb(255_255_255/45%)]"
                        : "bg-primary/60 group-hover/bar:bg-primary",
                    )}
                  />
                ) : null}
              </span>
            </button>
          ))}
          {benchmark ? (
            <span
              aria-hidden="true"
              data-benchmark={benchmark.label}
              style={{ bottom: `${(benchmark.value / scaleMax) * 100}%` }}
              className="pointer-events-none absolute inset-x-0 border-t border-dashed border-foreground/35"
            />
          ) : null}
        </div>
        <div
          aria-hidden="true"
          className="flex items-center justify-between text-3xs tabular-nums text-secondary-label"
        >
          <span>{formatDay(bars[0]?.date ?? today)}</span>
          {benchmark ? (
            <span className="flex items-center gap-1">
              <span className="w-3 border-t border-dashed border-foreground/50" />
              {benchmark.label}
            </span>
          ) : null}
          <span>Today</span>
        </div>
      </div>
    </StatCard>
  );
}

const RING_TICKS = 28;

type FunnelStage = "offer" | "interviewing" | "screening" | "rejected" | "awaiting";

const FUNNEL_STAGES: readonly { key: FunnelStage; label: string; tone: string }[] = [
  { key: "offer", label: "Offer", tone: "text-success" },
  { key: "interviewing", label: "Interview", tone: "text-primary" },
  { key: "screening", label: "Screening", tone: "text-cyan-600 dark:text-cyan-400" },
  { key: "rejected", label: "Rejected", tone: "text-error" },
  { key: "awaiting", label: "Awaiting", tone: "text-foreground/20" },
];

const ACTIVE_STAGES: readonly FunnelStage[] = ["offer", "interviewing", "screening"];

interface FunnelGroup {
  label: string;
  count: number;
  stages: readonly FunnelStage[];
}

function FunnelRing({
  funnel,
  center,
  highlighted,
  onHighlight,
}: {
  funnel: MissionControlFunnel;
  center: FunnelGroup;
  highlighted: readonly FunnelStage[] | null;
  onHighlight: (group: FunnelGroup | null) => void;
}) {
  const shares = apportion(
    FUNNEL_STAGES.map(({ key }) => funnel[key]),
    RING_TICKS,
  );
  const ticks = FUNNEL_STAGES.flatMap((stage, index) =>
    Array.from({ length: shares[index] ?? 0 }, () => stage),
  );

  return (
    <div className="relative z-10 size-28 shrink-0">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
        {Array.from({ length: RING_TICKS }, (_, index) => {
          const stage = ticks[index];
          const angle = (index / RING_TICKS) * 2 * Math.PI;
          const line = {
            x1: 50 + 37 * Math.cos(angle),
            y1: 50 + 37 * Math.sin(angle),
            x2: 50 + 46 * Math.cos(angle),
            y2: 50 + 46 * Math.sin(angle),
          };
          return (
            <g
              key={angle}
              data-stage={stage?.key}
              className={cn(
                "motion-safe:transition-opacity motion-safe:duration-150",
                stage?.tone ?? "text-foreground/10",
                stage && stage.key !== "awaiting" && "dark:drop-shadow-[0_0_3px_currentColor]",
                stage && highlighted && !highlighted.includes(stage.key) && "opacity-25",
              )}
              onPointerEnter={() =>
                stage &&
                onHighlight({ label: stage.label, count: funnel[stage.key], stages: [stage.key] })
              }
              onPointerLeave={() => onHighlight(null)}
            >
              <line {...line} stroke="currentColor" strokeWidth={4.4} strokeLinecap="round" />
              <line {...line} stroke="transparent" strokeWidth={10} />
            </g>
          );
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
        <span className="text-2xl font-semibold leading-none tracking-tight tabular-nums text-foreground">
          {number.format(center.count)}
        </span>
        <span className="mt-1 text-3xs font-medium uppercase tracking-wide text-muted-foreground">
          {center.label}
        </span>
      </div>
    </div>
  );
}

export function ResponsesCard({
  funnel,
}: {
  funnel: MissionControlFunnel;
}) {
  const [hovered, setHovered] = useState<FunnelGroup | null>(null);

  const active: FunnelGroup = {
    label: "Active",
    count: funnel.screening + funnel.interviewing + funnel.offer,
    stages: ACTIVE_STAGES,
  };
  const legend: FunnelGroup[] = [
    active,
    { label: "Awaiting", count: funnel.awaiting, stages: ["awaiting"] },
    { label: "Rejected", count: funnel.rejected, stages: ["rejected"] },
    ...(funnel.offer > 0
      ? [{ label: "Offer", count: funnel.offer, stages: ["offer" as const] }]
      : []),
  ];
  const heardBack = active.count + funnel.rejected;
  const rate = funnel.submitted > 0 ? Math.round((heardBack / funnel.submitted) * 100) : 0;

  return (
    <StatCard aria-label="Responses">
      <StatCardLink
        to={funnel.gmailConnected ? "/gmail" : "/submitted"}
        aria-label={`Responses: ${rate}% response rate, ${heardBack} of ${countOf(funnel.submitted, "application")} heard back. ${legend.map((group) => `${group.count} ${group.label.toLowerCase()}`).join(", ")}. ${funnel.gmailConnected ? "Open Gmail" : "View submitted applications"}`}
        className="flex-1"
      >
        <StatCardHeader icon={MailOpen} title="Responses" caption="Funnel" />
        <div className="flex flex-1 items-center justify-between gap-2">
          <StatCardHero value={`${rate}%`} className="flex-col gap-1.5 self-start">
            <span className={cn(HERO_CONTEXT_CLASS, "max-w-full")}>
              {heardBack > 0
                ? `${number.format(heardBack)} of ${number.format(funnel.submitted)}`
                : "No replies yet"}
            </span>
          </StatCardHero>
          <FunnelRing
            funnel={funnel}
            center={hovered ?? active}
            highlighted={hovered?.stages ?? null}
            onHighlight={setHovered}
          />
        </div>
        <StatCardLegend className="relative z-10">
          {legend.map((group) => (
            <StatCardLegendItem
              key={group.label}
              value={number.format(group.count)}
              label={group.label}
              onPointerEnter={() => setHovered(group)}
              onPointerLeave={() => setHovered(null)}
              marker={<FunnelDots stages={group.stages} funnel={funnel} />}
            />
          ))}
        </StatCardLegend>
      </StatCardLink>
    </StatCard>
  );
}

function FunnelDots({
  stages,
  funnel,
}: { stages: readonly FunnelStage[]; funnel: MissionControlFunnel }) {
  const present = stages.filter((stage) => funnel[stage] > 0);
  const shown = present.length > 0 ? present : stages.slice(-1);
  return (
    <span className="flex -space-x-0.5" aria-hidden="true">
      {FUNNEL_STAGES.filter(({ key }) => shown.includes(key)).map(({ key, tone }) => (
        <span key={key} className={cn("size-1.5 rounded-full bg-current", tone)} />
      ))}
    </span>
  );
}

const CHART_TOP_PADDING = 8;

function UsageLines({
  series,
  activeIndex,
  onActiveIndex,
}: {
  series: readonly MissionControlUsageDay[];
  activeIndex: number | null;
  onActiveIndex: (index: number | null) => void;
}) {
  const gradientId = useId();
  const lines = useMemo(() => {
    const byProvider = CliProviderSchema.options.map((provider) => ({
      provider,
      tokens: series.map(
        (day) => day.providers.find((entry) => entry.provider === provider)?.tokens ?? 0,
      ),
    }));
    const peak = Math.max(1, ...byProvider.flatMap((line) => line.tokens));
    return byProvider
      .filter((line) => line.tokens.some((tokens) => tokens > 0))
      .map(({ provider, tokens }) => {
        const points = tokens.map(
          (value, index): Point => ({
            x: (index / Math.max(1, tokens.length - 1)) * 100,
            y: 100 - (value / peak) * (100 - CHART_TOP_PADDING),
          }),
        );
        return { provider, points, path: monotonePath(points) };
      });
  }, [series]);

  if (lines.length === 0) {
    return (
      <div className="grid min-h-16 flex-1 place-items-center border-b border-dashed border-foreground/20 text-2xs text-muted-foreground">
        No usage yet
      </div>
    );
  }

  const scrub = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const position = width > 0 ? (event.clientX - left) / width : 0;
    const index = Math.round(position * (series.length - 1));
    onActiveIndex(Math.min(series.length - 1, Math.max(0, index)));
  };

  return (
    <div
      data-testid="usage-lines"
      onPointerMove={scrub}
      onPointerLeave={() => onActiveIndex(null)}
      className="relative z-10 min-h-16 flex-1 border-b border-foreground/10"
    >
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="absolute inset-0 size-full overflow-visible"
        aria-hidden="true"
      >
        {lines.map(({ provider, path }) => (
          <g key={provider} data-provider={provider} className={PROVIDER_TEXT_COLORS[provider]}>
            <linearGradient id={`${gradientId}-${provider}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.22" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
            <path d={`${path}L100,100L0,100Z`} fill={`url(#${gradientId}-${provider})`} />
            <path
              d={path}
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ))}
      </svg>
      {activeIndex === null ? null : (
        <>
          <span
            style={{ left: `${(activeIndex / Math.max(1, series.length - 1)) * 100}%` }}
            className="pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-foreground/30"
          />
          {lines.map(({ provider, points }) => {
            const point = points[activeIndex];
            return point ? (
              <span
                key={provider}
                data-dot={provider}
                style={{ left: `${point.x}%`, top: `${point.y}%` }}
                className={cn(
                  "pointer-events-none absolute size-2 -translate-1/2 rounded-full bg-current shadow-[0_0_8px_currentColor] ring-2 ring-background",
                  PROVIDER_TEXT_COLORS[provider],
                )}
              />
            ) : null;
          })}
        </>
      )}
    </div>
  );
}

export function UsageCard({
  usage,
}: {
  usage: MissionControlUsage;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const activeDay = activeIndex === null ? undefined : usage.dailySeries[activeIndex];
  const runs = countOf(usage.totalRuns, "run");
  const cost = usage.totalCostUsd > 0 ? formatUsd(usage.totalCostUsd) : null;
  const context = cost ? `${runs} · ${cost}` : runs;

  return (
    <StatCard aria-label="Token usage">
      <StatCardLink
        to="/agents/usage"
        aria-label={`Usage this month: ${countOf(usage.totalTokens, "token")}, ${context}. Open the usage report`}
        className="flex-1"
      >
        <StatCardHeader
          icon={Gauge}
          title="Usage"
          caption="This month"
          readout={
            activeDay &&
            `${formatDay(activeDay.date)} · ${formatCompactTokens(activeDay.totalTokens)}`
          }
        />
        <StatCardHero
          value={formatCompactTokens(usage.totalTokens)}
          title={countOf(usage.totalTokens, "token")}
        >
          <span
            title={context}
            className={cn(
              HERO_CONTEXT_CLASS,
              "flex h-4 flex-wrap gap-x-1 overflow-hidden leading-4",
            )}
          >
            <span>{runs}</span>
            {cost ? <span>· {cost}</span> : null}
          </span>
        </StatCardHero>
        <UsageLines
          series={usage.dailySeries}
          activeIndex={activeIndex}
          onActiveIndex={setActiveIndex}
        />
        {usage.providers.length === 0 ? (
          <span className="text-2xs text-muted-foreground">No enabled providers</span>
        ) : (
          <StatCardLegend>
            {usage.providers.map(({ provider, totalTokens }) => (
              <StatCardLegendItem
                key={provider}
                marker={<ProviderIcon provider={provider} className="size-3" />}
                value={formatCompactTokens(totalTokens)}
                label={PROVIDER_LABELS[provider]}
              />
            ))}
          </StatCardLegend>
        )}
      </StatCardLink>
    </StatCard>
  );
}
