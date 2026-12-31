import {
  PROVIDER_LABELS,
  PROVIDER_TEXT_COLORS,
  ProviderIcon,
} from "@/components/brand/ProviderIcon";
import { formatUsd } from "@/components/evals/eval-meta";
import { type Point, apportion, monotonePath } from "@/lib/chart-math";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/date-key";
import { countOf } from "@/lib/plural";
import { formatCompactTokens } from "@/lib/tokens";
import {
  CliProviderSchema,
  type MissionControlFunnel,
  type MissionControlUsage,
  type MissionControlUsageDay,
} from "@nightswatch/shared";
import { useNavigate } from "@tanstack/react-router";
import { Gauge, MailOpen } from "lucide-react";
import { type PointerEvent, useId, useMemo, useState } from "react";
import {
  StatCard,
  StatCardHeader,
  StatCardHero,
  StatCardLegend,
  StatCardLegendItem,
  StatCardLink,
} from "./StatCard";

const number = new Intl.NumberFormat();

const RING_TICKS = 28;

type FunnelStage = "offer" | "interviewing" | "screening" | "rejected" | "awaiting";

const FUNNEL_STAGES: readonly {
  key: FunnelStage;
  label: string;
  tone: string;
  statusQuery: string;
}[] = [
  { key: "offer", label: "Offer", tone: "text-success", statusQuery: "offer" },
  {
    key: "interviewing",
    label: "Interview",
    tone: "text-primary",
    statusQuery: "interviewing,post_interview",
  },
  {
    key: "screening",
    label: "Screening",
    tone: "text-cyan-600 dark:text-cyan-400",
    statusQuery: "screening",
  },
  { key: "rejected", label: "Rejected", tone: "text-error", statusQuery: "rejected,withdrawn" },
  { key: "awaiting", label: "Awaiting", tone: "text-foreground/20", statusQuery: "submitted" },
];

function FunnelRing({
  funnel,
  active,
  onSelectStatus,
}: {
  funnel: MissionControlFunnel;
  active: number;
  onSelectStatus: (status: string) => void;
}) {
  const [hovered, setHovered] = useState<FunnelStage | null>(null);
  const hoveredStage = FUNNEL_STAGES.find(({ key }) => key === hovered);
  const shares = apportion(
    FUNNEL_STAGES.map(({ key }) => funnel[key]),
    RING_TICKS,
  );
  const ticks = FUNNEL_STAGES.flatMap((stage, index) =>
    Array.from({ length: shares[index] ?? 0 }, () => stage),
  );

  return (
    <div className="relative z-10 size-[min(9.5rem,72cqi)] shrink-0">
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
                stage && "cursor-pointer",
                stage && stage.key !== "awaiting" && "dark:drop-shadow-[0_0_3px_currentColor]",
                stage && hovered && stage.key !== hovered && "opacity-25",
              )}
              onPointerEnter={() => setHovered(stage?.key ?? null)}
              onPointerLeave={() => setHovered(null)}
              onClick={stage ? () => onSelectStatus(stage.statusQuery) : undefined}
              onKeyDown={
                stage
                  ? (event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectStatus(stage.statusQuery);
                      }
                    }
                  : undefined
              }
            >
              <line {...line} stroke="currentColor" strokeWidth={4.4} strokeLinecap="round" />
              <line {...line} stroke="transparent" strokeWidth={10} />
            </g>
          );
        })}
      </svg>
      {active > 0 ? (
        <button
          type="button"
          aria-label={`View ${countOf(active, "active application")}`}
          onClick={() => onSelectStatus("active")}
          className="absolute inset-[22%] grid cursor-pointer place-content-center rounded-full text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="text-[2rem] font-semibold leading-none tracking-tight tabular-nums text-foreground">
            {number.format(hoveredStage ? funnel[hoveredStage.key] : active)}
          </span>
          <span className="mt-1 text-3xs font-medium uppercase tracking-wide text-muted-foreground">
            {hoveredStage?.label ?? "Active"}
          </span>
        </button>
      ) : (
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <span className="text-[2rem] font-semibold leading-none tracking-tight tabular-nums text-foreground">
            {number.format(hoveredStage ? funnel[hoveredStage.key] : active)}
          </span>
          <span className="mt-1 text-3xs font-medium uppercase tracking-wide text-muted-foreground">
            {hoveredStage?.label ?? "Active"}
          </span>
        </div>
      )}
    </div>
  );
}

export function ResponsesCard({
  funnel,
}: {
  funnel: MissionControlFunnel;
}) {
  const navigate = useNavigate();
  const active = funnel.screening + funnel.interviewing + funnel.offer;
  const heardBack = active + funnel.rejected;
  const rate = funnel.submitted > 0 ? Math.round((heardBack / funnel.submitted) * 100) : 0;
  const stageCounts = FUNNEL_STAGES.map(
    ({ key, label }) => `${funnel[key]} ${label.toLowerCase()}`,
  ).join(", ");

  return (
    <StatCard aria-label="Responses" className="@container gap-2">
      <StatCardLink
        to={funnel.gmailConnected ? "/gmail" : "/submitted"}
        aria-label={`Responses: ${rate}% response rate, ${heardBack} of ${countOf(funnel.submitted, "application")} heard back. ${stageCounts}. ${funnel.gmailConnected ? "Open Gmail" : "View submitted applications"}`}
      >
        <StatCardHeader icon={MailOpen} title="Responses" caption="Funnel" />
      </StatCardLink>
      <div className="flex flex-1 items-center justify-center">
        <FunnelRing
          funnel={funnel}
          active={active}
          onSelectStatus={(status) => void navigate({ to: "/submitted", search: { status } })}
        />
      </div>
    </StatCard>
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
      <div className="grid min-h-12 flex-1 place-items-center border-b border-dashed border-foreground/20 text-2xs text-muted-foreground">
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
      className="relative z-10 min-h-12 flex-1 border-b border-foreground/10"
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
            className="flex h-4 min-w-0 flex-wrap gap-x-1 overflow-hidden text-2xs leading-4 tabular-nums text-muted-foreground"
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
                title={PROVIDER_LABELS[provider]}
              />
            ))}
          </StatCardLegend>
        )}
      </StatCardLink>
    </StatCard>
  );
}
