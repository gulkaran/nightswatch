import { PROVIDER_LABELS, ProviderIcon } from "@/components/brand/ProviderIcon";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { fetchUsage, fetchUsagePlans, queryKeys } from "@/lib/api";
import { cn } from "@/lib/cn";
import { countOf } from "@/lib/plural";
import { STAGE_META } from "@/lib/stages";
import { formatCompactTokens } from "@/lib/tokens";
import {
  type CliProvider,
  CliProviderSchema,
  type UsageRange,
  type UsageResponse,
  type UsageTotals,
} from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import { RotateCw } from "lucide-react";
import { useState } from "react";

const ranges = [
  ["7d", "7 days"],
  ["month", "Month"],
  ["all", "All time"],
] as const;
const metrics = [
  ["tokens", "Tokens"],
  ["costUsd", "Est. cost"],
  ["runs", "Runs"],
] as const;
type Metric = (typeof metrics)[number][0];
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function formatMetric(value: number, metric: Metric) {
  if (metric === "runs") return value.toLocaleString();
  if (metric === "tokens") return formatCompactTokens(value);
  return value > 0 && value < 0.01 ? "<$0.01" : usd.format(value);
}

function figure(totals: UsageTotals, metric: Metric) {
  const missing =
    metric === "tokens" ? totals.unmeteredRuns : metric === "costUsd" ? totals.unpricedRuns : 0;
  if (missing > 0 && missing === totals.runs) return "—";
  const value = formatMetric(totals[metric], metric);
  return missing ? `${value}+` : value;
}

function detail(totals: UsageTotals) {
  return [
    totals.unmeteredRuns < totals.runs && countOf(totals.tokens, "token"),
    countOf(totals.runs, "run"),
    totals.unmeteredRuns && `${countOf(totals.unmeteredRuns, "run")} without token data`,
    totals.unpricedRuns && `${countOf(totals.unpricedRuns, "run")} without pricing`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function UsageTooltip({
  label,
  bucket,
  metric,
}: {
  label: string;
  bucket: UsageResponse["series"][number];
  metric: Metric;
}) {
  return (
    <TooltipContent className="pointer-events-none space-y-2 tabular-nums">
      <div>
        <div className="font-semibold">{label}</div>
        <div className="text-muted-foreground">
          {figure(bucket, "tokens")} tokens · {figure(bucket, "costUsd")} ·{" "}
          {countOf(bucket.runs, "run")}
        </div>
      </div>
      {bucket.providers.map((row) => (
        <div key={row.provider} className="flex items-center gap-2">
          <span aria-hidden="true">
            <ProviderIcon provider={row.provider} />
          </span>
          {PROVIDER_LABELS[row.provider]}
          <span className="ml-auto pl-4 font-medium">
            {metric === "runs" ? countOf(row.runs, "run") : figure(row, metric)}
            {metric === "tokens" && " tokens"}
          </span>
        </div>
      ))}
    </TooltipContent>
  );
}

function UsageChart({
  data,
  range,
  metric,
  setMetric,
}: {
  data: UsageResponse;
  range: UsageRange;
  metric: Metric;
  setMetric: (metric: Metric) => void;
}) {
  const [openDate, setOpenDate] = useState<string | null>(null);
  const { series, totals } = data;
  const peak = Math.max(0, ...series.map((bucket) => bucket[metric]));
  const date = new Intl.DateTimeFormat(undefined, {
    month: "short",
    ...(range === "all" ? { year: "numeric" } : { day: "numeric" }),
    timeZone: "UTC",
  });
  const providers = CliProviderSchema.options.filter((provider) =>
    series.some((bucket) => bucket.providers.some((row) => row.provider === provider)),
  );
  return (
    <section
      aria-label="Usage over time"
      className="grid gap-5 @2xl:grid-cols-[10rem_1fr] @2xl:gap-10"
    >
      <div className="grid grid-cols-3 gap-1 @2xl:grid-cols-1">
        {metrics.map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={metric === key}
            title={detail(totals)}
            onClick={() => setMetric(key)}
            className={cn(
              "flex cursor-pointer flex-col items-start justify-center rounded-xl px-2 py-2 text-left focus-visible:outline-ring @sm:px-4",
              metric === key ? "bg-accent" : "hover:bg-accent/60",
            )}
          >
            <span className="text-xs font-medium text-muted-foreground">{label}</span>
            <span className="text-lg font-semibold tracking-tight @sm:text-2xl">
              {figure(totals, key)}
            </span>
          </button>
        ))}
      </div>
      {peak === 0 ? (
        <p className="grid h-48 place-items-center text-sm text-muted-foreground">
          {totals.runs
            ? metric === "tokens"
              ? "No tokens recorded"
              : "No cost recorded"
            : "No usage in this period"}
        </p>
      ) : (
        <div className="flex min-w-0 flex-col text-xs text-muted-foreground">
          <div className="mb-2 flex min-h-6 flex-wrap items-center justify-end gap-x-4 gap-y-1">
            {providers.map((provider) => (
              <span key={provider} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn("size-2 rounded-full", providerColors[provider])}
                />
                {PROVIDER_LABELS[provider]}
              </span>
            ))}
          </div>
          <div className="flex min-h-36 flex-1 gap-2 pb-6">
            <div aria-hidden="true" className="flex flex-col justify-between text-right text-2xs">
              <span>{formatMetric(peak, metric)}</span>
              <span>0</span>
            </div>
            <div className="flex flex-1">
              <TooltipProvider delayDuration={0} disableHoverableContent>
                {series.map((bucket, index) => {
                  const label = date.format(new Date(bucket.date));
                  return (
                    <Tooltip
                      key={bucket.date}
                      open={openDate === bucket.date}
                      onOpenChange={(open) => setOpenDate(open ? bucket.date : null)}
                    >
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={`${label} · ${detail(bucket)} · ${figure(bucket, "costUsd")}`}
                          className="relative flex min-w-0 flex-1 cursor-crosshair items-end justify-center rounded-sm hover:bg-accent/60 focus-visible:outline-ring"
                          onClick={(event) => {
                            event.preventDefault();
                            setOpenDate(bucket.date);
                          }}
                        >
                          <span
                            aria-hidden="true"
                            className="flex w-3/4 max-w-12 flex-col-reverse overflow-hidden rounded-t-[3px]"
                            style={{ height: `${(bucket[metric] / peak) * 100}%` }}
                          >
                            {bucket.providers.map((row) => (
                              <span
                                key={row.provider}
                                className={providerColors[row.provider]}
                                style={{
                                  height: bucket[metric]
                                    ? `${(row[metric] / bucket[metric]) * 100}%`
                                    : 0,
                                }}
                              />
                            ))}
                          </span>
                          <span
                            aria-hidden="true"
                            className={cn(
                              "absolute top-full mt-2 whitespace-nowrap text-2xs",
                              series.length > 1 && index === 0 && "left-0",
                              series.length > 1 && index === series.length - 1 && "right-0",
                              series.length <= 7 && "@sm:inset-x-auto",
                              index > 0 && index < series.length - 1 && "hidden",
                              (series.length <= 7 || index === Math.floor(series.length / 2)) &&
                                "@sm:block",
                            )}
                          >
                            {label}
                          </span>
                        </button>
                      </TooltipTrigger>
                      <UsageTooltip label={label} bucket={bucket} metric={metric} />
                    </Tooltip>
                  );
                })}
              </TooltipProvider>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

const providerColors: Record<CliProvider, string> = {
  codex: "bg-foreground",
  claude: "bg-[#D97757]",
  agy: "bg-purple-500",
};

function StageBreakdown({ stages }: Pick<UsageResponse, "stages">) {
  const peak = Math.max(0, ...stages.map((stage) => stage.costUsd));
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold">By stage</h2>
      {peak > 0 && (
        <p className="mb-2 text-[13px] text-muted-foreground">
          Bars compare estimated cost by provider.
        </p>
      )}
      <table aria-label="Usage by stage" className="w-full text-right text-[13px]">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="text-left font-normal">
              Stage
            </th>
            {metrics.map(([key, label]) => (
              <th key={key} scope="col" className="whitespace-nowrap pl-2 font-normal">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        {stages.map((stage) => (
          <tbody key={stage.stage} aria-label={STAGE_META[stage.stage].label}>
            <tr title={detail(stage)} className="font-medium hover:bg-accent/50">
              <th scope="rowgroup" className="pb-1 pt-4 text-left font-medium">
                {STAGE_META[stage.stage].label}
              </th>
              {metrics.map(([key]) => (
                <td key={key} className="whitespace-nowrap pb-1 pl-2 pt-4">
                  {figure(stage, key)}
                </td>
              ))}
            </tr>
            {stage.costUsd > 0 && (
              <tr>
                <td colSpan={metrics.length + 1} className="py-1">
                  <div
                    aria-hidden="true"
                    className="flex h-1.5 overflow-hidden rounded-full bg-accent"
                  >
                    {stage.providers.map(({ provider, costUsd }) => (
                      <span
                        key={provider}
                        className={providerColors[provider]}
                        style={{ width: `${(costUsd / peak) * 100}%` }}
                      />
                    ))}
                  </div>
                </td>
              </tr>
            )}
            {stage.providers.map((row) => (
              <tr
                key={row.provider}
                title={detail(row)}
                className="text-foreground/75 hover:bg-accent/50"
              >
                <th scope="row" className="py-1 text-left font-normal">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mr-2 inline-block size-2 rounded-full",
                      providerColors[row.provider],
                    )}
                  />
                  {PROVIDER_LABELS[row.provider]}
                </th>
                {metrics.map(([key]) => (
                  <td key={key} className="whitespace-nowrap pl-2">
                    {figure(row, key)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </section>
  );
}

function resetCountdown(remainingMs: number) {
  if (remainingMs <= 0) return "Now";
  if (remainingMs < 60_000) return "<1m";
  const minutes = Math.floor(remainingMs / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

function PlanBalances() {
  const plans = useQuery({
    queryKey: queryKeys.usagePlans,
    queryFn: () => fetchUsagePlans(),
    refetchInterval: 60_000,
  });
  return (
    <section className="space-y-4 text-xs">
      <h2 className="text-sm font-semibold">Remaining by plan</h2>
      {plans.isPending ? (
        <Skeleton className="h-28" />
      ) : plans.isError ? (
        <Button variant="outline" size="sm" onClick={() => void plans.refetch()}>
          Retry plans
        </Button>
      ) : plans.data.plans.length === 0 ? (
        <p className="text-muted-foreground">No enabled providers</p>
      ) : (
        plans.data.plans.map(({ provider, windows }) => (
          <div key={provider} className="space-y-2">
            <div className="flex items-center gap-2 text-[13px] font-medium">
              <span aria-hidden="true">
                <ProviderIcon provider={provider} />
              </span>
              {PROVIDER_LABELS[provider]}
              {!windows.length && (
                <span className="ml-auto text-xs font-normal text-muted-foreground">
                  Unavailable
                </span>
              )}
            </div>
            {windows.map(({ label, remainingPercent, resetsAt }) => (
              <div key={label} className="flex items-center gap-2 @sm:gap-3">
                <span className="shrink-0 text-muted-foreground">{label}</span>
                <span className="ml-auto h-1.5 w-1/4 shrink overflow-hidden rounded-full bg-accent">
                  <span
                    className="block h-full rounded-full bg-primary/80"
                    style={{ width: `${remainingPercent}%` }}
                  />
                </span>
                <span className="w-9 shrink-0 text-right">{Math.round(remainingPercent)}%</span>
                {resetsAt ? (
                  <time
                    dateTime={resetsAt}
                    title={`Resets ${new Date(resetsAt).toLocaleString()}`}
                    className="flex w-20 shrink-0 items-center justify-end gap-1 text-muted-foreground"
                  >
                    <RotateCw className="size-3.5" aria-hidden="true" />
                    <span className="sr-only">Resets in </span>
                    {resetCountdown(Date.parse(resetsAt) - plans.dataUpdatedAt)}
                  </time>
                ) : (
                  <span
                    className="w-20 shrink-0 text-right text-muted-foreground"
                    title="Reset time unavailable"
                  >
                    —
                  </span>
                )}
              </div>
            ))}
          </div>
        ))
      )}
    </section>
  );
}

export function UsagePage() {
  const [metric, setMetric] = useState<Metric>("tokens");
  const [range, setRange] = useState<UsageRange>("7d");
  const usage = useQuery({ queryKey: queryKeys.usage(range), queryFn: () => fetchUsage(range) });
  return (
    <div className="@container mx-auto max-w-5xl space-y-9 px-4 py-8 tabular-nums sm:px-6 sm:py-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[22px] font-semibold tracking-tight">Usage</h1>
        <div className="flex gap-1">
          {ranges.map(([value, label]) => (
            <Button
              key={value}
              variant={range === value ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={range === value}
              onClick={() => setRange(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </header>
      {usage.data ? (
        <UsageChart data={usage.data} range={range} metric={metric} setMetric={setMetric} />
      ) : usage.isPending ? (
        <Skeleton className="h-52" />
      ) : (
        <Button variant="outline" size="sm" onClick={() => void usage.refetch()}>
          Retry usage
        </Button>
      )}
      <div className="grid gap-9 @3xl:grid-cols-[1.25fr_1fr] @3xl:gap-14">
        {usage.data && <StageBreakdown stages={usage.data.stages} />}
        <PlanBalances />
      </div>
    </div>
  );
}
