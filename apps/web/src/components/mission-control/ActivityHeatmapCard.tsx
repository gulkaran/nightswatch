import { cn } from "@/lib/cn";
import type { MissionControlActivity } from "@nightswatch/shared";
import { CalendarDays } from "lucide-react";
import { useMemo, useState } from "react";

const WEEKS_TO_SHOW = 30;
const DAYS_PER_WEEK = 7;

interface HeatmapCell {
  dateKey: string;
  label: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  isFuture: boolean;
}

function getIntensityLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) {
    return 0;
  }
  if (count === 1) {
    return 1;
  }
  if (count <= 3) {
    return 2;
  }
  if (count <= 5) {
    return 3;
  }
  return 4;
}

function getLevelClass(level: 0 | 1 | 2 | 3 | 4, isFuture: boolean): string {
  if (isFuture) {
    return "bg-foreground/[0.025] dark:bg-white/[0.02]";
  }
  switch (level) {
    case 0:
      return "bg-foreground/[0.06] dark:bg-white/[0.045]";
    case 1:
      return "bg-primary/30";
    case 2:
      return "bg-primary/55";
    case 3:
      return "bg-primary/80";
    case 4:
      return "bg-primary";
  }
}

function formatUtcDateLabel(date: Date): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatMonthRange(startDate: Date, endDate: Date): string {
  const formatter = new Intl.DateTimeFormat(undefined, {
    month: "short",
    timeZone: "UTC",
  });
  return `${formatter.format(startDate)} – ${formatter.format(endDate)}`;
}

export function ActivityHeatmapCard({
  activity,
  className,
}: {
  activity: MissionControlActivity;
  className?: string;
}) {
  const [hoveredCell, setHoveredCell] = useState<HeatmapCell | null>(null);

  const { cells, rangeLabel } = useMemo(() => {
    const countByDate = new Map<string, number>();
    for (const day of activity.days) {
      countByDate.set(day.date, day.count);
    }

    const now = new Date();
    const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const todayDow = todayUtc.getUTCDay(); // 0 = Sun .. 6 = Sat
    const endOfCurrentWeek = new Date(todayUtc);
    endOfCurrentWeek.setUTCDate(todayUtc.getUTCDate() + (6 - todayDow));

    const totalCells = WEEKS_TO_SHOW * DAYS_PER_WEEK;
    const startUtc = new Date(endOfCurrentWeek);
    startUtc.setUTCDate(endOfCurrentWeek.getUTCDate() - (totalCells - 1));

    const built: HeatmapCell[] = [];
    for (let i = 0; i < totalCells; i += 1) {
      const cellDate = new Date(startUtc);
      cellDate.setUTCDate(startUtc.getUTCDate() + i);
      const dateKey = cellDate.toISOString().slice(0, 10);
      const isFuture = cellDate.getTime() > todayUtc.getTime();
      const count = isFuture ? 0 : (countByDate.get(dateKey) ?? 0);

      built.push({
        dateKey,
        label: formatUtcDateLabel(cellDate),
        count,
        level: getIntensityLevel(count),
        isFuture,
      });
    }

    return {
      cells: built,
      rangeLabel: formatMonthRange(startUtc, todayUtc),
    };
  }, [activity.days]);

  return (
    <section
      aria-label="Application activity"
      className={cn(
        "mission-card-glass flex flex-col justify-between gap-3.5 rounded-2xl p-4",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5 text-icon-muted" aria-hidden="true" />
          <span>Activity</span>
        </div>
        <span className="h-4 text-right text-2xs tabular-nums text-muted-foreground">
          {hoveredCell
            ? hoveredCell.isFuture
              ? hoveredCell.label
              : `${hoveredCell.count} ${hoveredCell.count === 1 ? "application" : "applications"} · ${hoveredCell.label}`
            : null}
        </span>
      </div>

      <div
        className="grid grid-flow-col grid-rows-7 gap-[3px]"
        role="img"
        aria-label={`Application submission activity over the last ${WEEKS_TO_SHOW} weeks: ${activity.totalSubmitted} applications sent`}
        onMouseLeave={() => setHoveredCell(null)}
      >
        {cells.map((cell) => (
          <div
            key={cell.dateKey}
            onMouseEnter={() => setHoveredCell(cell)}
            title={
              cell.isFuture
                ? cell.label
                : `${cell.count} ${cell.count === 1 ? "application" : "applications"} on ${cell.label}`
            }
            className={cn(
              "aspect-square w-full rounded-[2.5px] transition-[transform,filter] duration-100 ease-out",
              !cell.isFuture && "hover:scale-110 hover:brightness-125",
              getLevelClass(cell.level, cell.isFuture),
            )}
          />
        ))}
      </div>

      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span className="truncate tabular-nums">
          {activity.totalSubmitted} sent · {activity.totalMatched} matched ·{" "}
          {activity.totalInterviews} interviews
        </span>
        <span className="shrink-0 tabular-nums text-secondary-label">{rangeLabel}</span>
      </div>
    </section>
  );
}
