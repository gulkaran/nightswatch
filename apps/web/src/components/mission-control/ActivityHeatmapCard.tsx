import { cn } from "@/lib/cn";
import { WEEKDAYS, addDays, daysEndingOn, formatDay, weekdayOf } from "@/lib/date-key";
import { countOf } from "@/lib/plural";
import type { MissionControlActivity, MissionControlMonthlyStats } from "@nightswatch/shared";
import { useNavigate } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import { useMemo } from "react";
import { HERO_GRADIENT_TEXT_CLASS, StatCard, StatCardHeader, StatCardLink } from "./StatCard";
import { useDayButtons } from "./useDayButtons";

const number = new Intl.NumberFormat();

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

function countSizeClass(formatted: string): string {
  if (formatted.length <= 2) return "text-[clamp(3.75rem,44cqi,5.75rem)]";
  if (formatted.length === 3) return "text-[clamp(3.25rem,36cqi,4.75rem)]";
  return "text-[clamp(2.5rem,28cqi,3.75rem)]";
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
  thisMonth,
}: {
  activity: MissionControlActivity;
  thisMonth: MissionControlMonthlyStats;
}) {
  const navigate = useNavigate();
  const { today } = activity;
  const { submitted } = thisMonth;
  const submittedText = number.format(submitted);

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
      <StatCardLink
        to="/submitted"
        aria-label={`Activity: ${countOf(submitted, "application")} sent this month. View submitted applications`}
      >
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

      <div className="@container flex flex-1 flex-col">
        <div className="grid flex-1 grid-cols-1 items-center gap-4 @sm:grid-cols-[auto_1fr]">
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot lay its children out as a grid. */}
          <div
            role="group"
            ref={groupRef}
            aria-label={`Applications sent per day over the last ${WEEKS_TO_SHOW} weeks`}
            className="relative z-10 mx-auto grid w-full max-w-[12.5rem] grid-cols-7 gap-1 @sm:w-[min(12.5rem,43cqi)]"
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
                    className="aspect-square rounded-[5px] bg-foreground/[0.025] dark:bg-white/[0.02]"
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
                    "aspect-square cursor-pointer rounded-[5px] hover:ring-2 hover:ring-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 motion-safe:transition-transform motion-safe:duration-100 motion-safe:ease-out motion-safe:hover:scale-110",
                    intensityClass(count),
                    day === today && "ring-1 ring-foreground/40",
                  )}
                  {...dayButtonProps(day)}
                />
              );
            })}
          </div>

          <div
            aria-hidden="true"
            className="@container flex flex-col items-center justify-center gap-1.5 text-center"
          >
            <span
              className={cn(
                countSizeClass(submittedText),
                HERO_GRADIENT_TEXT_CLASS,
                "tracking-[-0.04em]",
              )}
            >
              {submittedText}
            </span>
            <span className="text-[13px] font-medium text-muted-foreground">
              {submitted === 1 ? "application sent" : "applications sent"}
            </span>
          </div>
        </div>
      </div>
    </StatCard>
  );
}
