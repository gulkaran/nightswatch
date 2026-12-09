import { cn } from "@/lib/cn";
import type { MissionControlMonthlyStats, MissionControlUsage } from "@nightswatch/shared";
import { Calendar, Gauge } from "lucide-react";

function formatResetLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "Resets daily";
  }
  const formatted = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
  return `Resets ${formatted}`;
}

function DeltaLabel({ delta }: { delta: number }) {
  if (delta === 0) {
    return <span className="tabular-nums text-xs font-medium text-muted-foreground">0</span>;
  }
  const positive = delta > 0;
  return (
    <span
      className={cn(
        "tabular-nums text-xs font-medium",
        positive ? "text-success-foreground" : "text-error-foreground",
      )}
    >
      {positive ? `+${delta}` : delta}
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
  const ratio = usage.dailyLimit > 0 ? Math.min(1, usage.submittedToday / usage.dailyLimit) : 0;
  const percentage = Math.round(ratio * 100);

  return (
    <section
      aria-label="Daily usage"
      className={cn(
        "mission-card-glass flex flex-col justify-between gap-4 rounded-2xl p-4",
        className,
      )}
    >
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Gauge className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
        <span>Usage</span>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-baseline gap-1.5">
          <span className="tabular-nums text-[22px] font-semibold tracking-tight text-foreground">
            {usage.submittedToday}
          </span>
          <span className="tabular-nums text-xs text-muted-foreground">
            / {usage.dailyLimit} daily cap
          </span>
        </div>

        <div
          aria-hidden="true"
          className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.08] dark:bg-white/[0.08]"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
            style={{ width: `${percentage}%` }}
          />
        </div>
      </div>

      <div className="text-xs text-secondary-label">{formatResetLabel(usage.resetsAt)}</div>
    </section>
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
        "mission-card-glass flex flex-col justify-between gap-4 rounded-2xl p-4",
        className,
      )}
    >
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Calendar className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
        <span>This month</span>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">Sent</div>
          <div className="flex items-baseline gap-1.5">
            <span className="tabular-nums text-[22px] font-semibold tracking-tight text-foreground">
              {thisMonth.submitted}
            </span>
            <DeltaLabel delta={thisMonth.submittedDelta} />
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">Matched</div>
          <div className="flex items-baseline gap-1.5">
            <span className="tabular-nums text-[22px] font-semibold tracking-tight text-foreground">
              {thisMonth.matched}
            </span>
            <DeltaLabel delta={thisMonth.matchedDelta} />
          </div>
        </div>
      </div>
    </section>
  );
}
