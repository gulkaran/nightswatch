import { cn } from "@/lib/cn";
import { WEEKDAYS, addDays, daysEndingOn, formatDay, weekdayOf } from "@/lib/date-key";
import { countOf } from "@/lib/plural";
import type { MissionControlActivity } from "@nightswatch/shared";
import { useNavigate } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import { useMemo } from "react";
import { StatCard, StatCardHeader, StatCardLink } from "./StatCard";
import { useDayButtons } from "./useDayButtons";

const DAYS_PER_WEEK = 7;
const WEEKS_TO_SHOW = 5;

function intensityClass(count: number): string {
  if (count <= 0) return "bg-foreground/[0.06] dark:bg-white/[0.05]";
  if (count === 1) return "bg-primary/30";
  if (count <= 3) return "bg-primary/55";
  if (count <= 5) {
    return "bg-primary/80 dark:shadow-[0_0_10px_-2px_var(--primary)]";
  }
  return "bg-primary dark:shadow-[0_0_14px_-1px_var(--primary)]";
}

function currentStreak(countByDay: ReadonlyMap<string, number>, today: string): number {
  let day = countByDay.get(today) ? today : addDays(today, -1);
  let streak = 0;
  while (countByDay.get(day)) {
    streak += 1;
    day = addDays(day, -1);
  }
  return streak;
}

export function ActivityHeatmapCard({
  activity,
}: {
  activity: MissionControlActivity;
}) {
  const navigate = useNavigate();
  const { today } = activity;

  const { days, pastDays, countByDay, caption } = useMemo(() => {
    const counts = new Map(activity.days.map((day) => [day.date, day.count]));
    const endOfWeek = addDays(today, DAYS_PER_WEEK - 1 - weekdayOf(today));
    const shown = daysEndingOn(endOfWeek, WEEKS_TO_SHOW * DAYS_PER_WEEK);
    const streak = currentStreak(counts, today);
    return {
      days: shown,
      pastDays: shown.filter((day) => day <= today),
      countByDay: counts,
      caption:
        streak > 1 ? `${streak}d streak` : `${formatDay(shown[0] ?? today)} – ${formatDay(today)}`,
    };
  }, [activity.days, today]);

  const { groupRef, activeDay, dayButtonProps } = useDayButtons({
    days: pastDays,
    initialDay: today,
    daysPerRow: DAYS_PER_WEEK,
  });

  return (
    <StatCard aria-label="Application activity">
      <StatCardLink to="/submitted" aria-label="Activity: view submitted applications">
        <StatCardHeader
          icon={CalendarDays}
          title="Activity"
          caption={caption}
          readout={
            activeDay &&
            `${countOf(countByDay.get(activeDay) ?? 0, "application")} · ${formatDay(activeDay)}`
          }
        />
      </StatCardLink>

      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot lay its children out as a grid. */}
      <div
        role="group"
        ref={groupRef}
        aria-label={`Applications sent per day over the last ${WEEKS_TO_SHOW} weeks`}
        className="relative z-10 grid flex-1 grid-cols-7 grid-rows-[auto_repeat(5,minmax(1.5625rem,1fr))] gap-1"
      >
        {WEEKDAYS.map(({ name, initial }) => (
          <span
            key={name}
            aria-hidden="true"
            className="text-center text-3xs font-medium text-secondary-label"
          >
            {initial}
          </span>
        ))}
        {days.map((day) => {
          if (day > today) {
            return (
              <span
                key={day}
                aria-hidden="true"
                className="rounded-[5px] bg-foreground/[0.025] dark:bg-white/[0.02]"
              />
            );
          }
          const count = countByDay.get(day) ?? 0;
          return (
            <button
              key={day}
              type="button"
              aria-label={`View ${count > 0 ? countOf(count, "application") : "applications"} submitted on ${formatDay(day)}`}
              aria-current={day === today ? "date" : undefined}
              onClick={() => void navigate({ to: "/submitted", search: { date: day } })}
              className={cn(
                "cursor-pointer rounded-[5px] hover:ring-2 hover:ring-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 motion-safe:transition-transform motion-safe:duration-100 motion-safe:ease-out motion-safe:hover:scale-110",
                intensityClass(count),
                day === today && "ring-1 ring-foreground/40",
              )}
              {...dayButtonProps(day)}
            />
          );
        })}
      </div>
    </StatCard>
  );
}
