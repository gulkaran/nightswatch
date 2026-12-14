import { ProviderIcon } from "@/components/brand/ProviderIcon";
import { cn } from "@/lib/cn";
import { countOf } from "@/lib/plural";
import type {
  CliProvider,
  MissionControlMonthlyStats,
  MissionControlUsage,
} from "@nightswatch/shared";
import { Calendar, Gauge } from "lucide-react";

const PROVIDER_LABELS: Readonly<Record<CliProvider, string>> = {
  codex: "Codex",
  claude: "Claude",
  agy: "Antigravity",
};

function formatCompactCount(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000_000) {
    const scaled = abs / 1_000_000_000;
    return `${sign}${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    const scaled = abs / 1_000_000;
    return `${sign}${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)}M`;
  }
  if (abs >= 10_000) {
    const scaled = abs / 1_000;
    return `${sign}${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)}K`;
  }
  return new Intl.NumberFormat().format(value);
}

function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000_000) {
    const scaled = tokens / 1_000_000_000;
    return `${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)}B`;
  }
  if (tokens >= 1_000_000) {
    const scaled = tokens / 1_000_000;
    return `${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)}M`;
  }
  if (tokens >= 1_000) {
    const scaled = tokens / 1_000;
    return `${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)}K`;
  }
  return new Intl.NumberFormat().format(tokens);
}

function formatDeltaText(delta: number): string | null {
  if (delta === 0) {
    return null;
  }
  const compact = formatCompactCount(Math.abs(delta));
  return delta > 0 ? `+${compact}` : `-${compact}`;
}

/** Scales number size smoothly with both digit count and column width so digits never clip. */
function monthlyNumberSizeClass(valueText: string): string {
  const len = valueText.length;
  if (len <= 2) return "text-[clamp(1.5rem,34cqi,2rem)]";
  if (len === 3) return "text-[clamp(1.375rem,28cqi,1.875rem)]";
  if (len === 4) return "text-[clamp(1.125rem,22cqi,1.625rem)]";
  return "text-[clamp(1rem,18cqi,1.375rem)]";
}

function heroTokenSizeClass(valueText: string): string {
  if (valueText.length <= 4) return "text-[clamp(1.375rem,14cqi,1.75rem)]";
  if (valueText.length <= 6) return "text-[clamp(1.25rem,12cqi,1.5rem)]";
  return "text-[clamp(1.125rem,10cqi,1.375rem)]";
}

function DeltaLabel({ delta }: { delta: number }) {
  const formatted = formatDeltaText(delta);
  if (!formatted) {
    return null;
  }
  return (
    <span
      className={cn(
        "shrink-0 tabular-nums text-xs font-medium",
        delta > 0 ? "text-success-foreground" : "text-error-foreground",
      )}
    >
      {formatted}
    </span>
  );
}

export function UsageCard({
  usage,
  className,
}: {
  usage: MissionControlUsage;
  className?: string;
}) {
  const totalTokensLabel = formatCompactTokens(usage.totalTokens);

  return (
    <section
      aria-label="Token usage this month"
      className={cn(
        "@container context-glass flex min-w-0 flex-col justify-between gap-2.5 overflow-hidden rounded-2xl p-4",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
        <span className="flex items-center gap-2">
          <Gauge className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
          <span>Usage</span>
        </span>
        <span className="text-2xs font-normal text-secondary-label">This month</span>
      </div>

      <div className="flex min-w-0 items-baseline gap-2">
        <span
          className={cn(
            "whitespace-nowrap font-semibold leading-none tracking-tight tabular-nums text-foreground",
            heroTokenSizeClass(totalTokensLabel),
          )}
          title={`${new Intl.NumberFormat().format(usage.totalTokens)} tokens`}
        >
          {totalTokensLabel}
        </span>
        <span className="truncate text-xs tabular-nums text-muted-foreground">
          {countOf(usage.totalRuns, "run")}
        </span>
      </div>

      {usage.providers.length === 0 ? (
        <div className="text-xs text-muted-foreground">No enabled providers</div>
      ) : (
        <ul className="space-y-1.5">
          {usage.providers.map((item) => {
            const label = PROVIDER_LABELS[item.provider];
            const tokensLabel = formatCompactTokens(item.totalTokens);

            return (
              <li
                key={item.provider}
                className="flex min-w-0 items-center justify-between gap-2 leading-tight"
              >
                <div className="flex min-w-0 items-baseline gap-1.5">
                  <ProviderIcon
                    provider={item.provider}
                    className="h-3.5 w-3.5 shrink-0 self-center"
                  />
                  <span className="truncate text-xs font-medium text-foreground">{label}</span>
                  <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                    {countOf(item.runs, "run")}
                  </span>
                </div>
                <span
                  className="shrink-0 text-xs font-medium tabular-nums text-foreground"
                  title={`${new Intl.NumberFormat().format(item.totalTokens)} tokens`}
                >
                  {tokensLabel}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function MonthlySplitColumn({
  label,
  value,
  delta,
  className,
}: {
  label: string;
  value: number;
  delta: number;
  className?: string;
}) {
  const formattedValue = formatCompactCount(value);

  return (
    <div className={cn("@container flex min-w-0 flex-col justify-end gap-1.5", className)}>
      <div className="truncate text-xs text-muted-foreground">{label}</div>
      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
        <span
          className={cn(
            "whitespace-nowrap font-semibold leading-none tracking-tight tabular-nums text-foreground",
            monthlyNumberSizeClass(formattedValue),
          )}
          title={new Intl.NumberFormat().format(value)}
        >
          {formattedValue}
        </span>
        <DeltaLabel delta={delta} />
      </div>
    </div>
  );
}

export function ThisMonthCard({
  thisMonth,
  className,
}: {
  thisMonth: MissionControlMonthlyStats;
  className?: string;
}) {
  return (
    <section
      aria-label="This month statistics"
      className={cn(
        "context-glass flex min-w-0 flex-col justify-between gap-3 overflow-hidden rounded-2xl p-4",
        className,
      )}
    >
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Calendar className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
        <span>This month</span>
      </div>

      <div className="grid grid-cols-2 divide-x divide-border/70">
        <MonthlySplitColumn
          label="Sent"
          value={thisMonth.submitted}
          delta={thisMonth.submittedDelta}
          className="pr-3"
        />
        <MonthlySplitColumn
          label="Matched"
          value={thisMonth.matched}
          delta={thisMonth.matchedDelta}
          className="pl-3"
        />
      </div>
    </section>
  );
}
