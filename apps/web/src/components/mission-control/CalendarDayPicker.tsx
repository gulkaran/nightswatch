import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { WEEKDAYS, addDays, formatDay, formatMonth, startOfMonth, weekdayOf } from "@/lib/date-key";
import { countOf } from "@/lib/plural";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useDayButtons } from "./useDayButtons";

function daysInMonth(monthStart: string): string[] {
  const nextMonth = startOfMonth(monthStart, 1);
  const days: string[] = [];
  for (let day = monthStart; day < nextMonth; day = addDays(day, 1)) days.push(day);
  return days;
}

export function CalendarDayPicker({
  today,
  selected,
  countByDay,
  onSelect,
}: {
  today: string;
  selected: string | null;
  countByDay: ReadonlyMap<string, number>;
  onSelect: (day: string | null) => void;
}) {
  const [month, setMonth] = useState(() => startOfMonth(selected ?? today));
  const days = daysInMonth(month);
  const selectableDays = days.filter((day) => day <= today);
  const { groupRef, dayButtonProps } = useDayButtons({
    days: selectableDays,
    initialDay:
      selected && selectableDays.includes(selected) ? selected : (selectableDays.at(-1) ?? month),
    daysPerRow: 7,
  });

  const select = (day: string) => {
    onSelect(day === selected ? null : day);
    setMonth(startOfMonth(day));
  };

  return (
    <div className="space-y-2 p-2">
      <div className="grid grid-cols-2 gap-1.5">
        {[
          { label: "Today", day: today },
          { label: "Yesterday", day: addDays(today, -1) },
        ].map(({ label, day }) => (
          <button
            key={label}
            type="button"
            aria-pressed={day === selected}
            onClick={() => select(day)}
            className={cn(
              "flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              day === selected
                ? "border-primary bg-primary/15"
                : "border-border hover:bg-foreground/[0.06]",
            )}
          >
            {label}
            <span className="tabular-nums text-2xs text-muted-foreground">
              {countByDay.get(day) ?? 0}
            </span>
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Previous month"
          onClick={() => setMonth(startOfMonth(month, -1))}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <span className="text-xs font-medium text-foreground" aria-live="polite">
          {formatMonth(month)}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Next month"
          disabled={month >= startOfMonth(today)}
          onClick={() => setMonth(startOfMonth(month, 1))}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>

      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot lay its children out as a grid. */}
      <div
        role="group"
        ref={groupRef}
        aria-label={formatMonth(month)}
        className="grid grid-cols-7 gap-0.5"
      >
        {WEEKDAYS.map(({ name, initial }) => (
          <span
            key={name}
            aria-hidden="true"
            className="pb-1 text-center text-3xs font-medium text-secondary-label"
          >
            {initial}
          </span>
        ))}
        {days.map((day, index) => {
          const count = countByDay.get(day) ?? 0;
          const isSelected = day === selected;
          return (
            <button
              key={day}
              type="button"
              aria-label={`${formatDay(day, today)}, ${countOf(count, "application")}`}
              aria-pressed={isSelected}
              aria-current={day === today ? "date" : undefined}
              disabled={day > today}
              onClick={() => select(day)}
              style={index === 0 ? { gridColumnStart: weekdayOf(day) + 1 } : undefined}
              className={cn(
                "relative grid h-8 cursor-pointer place-items-center rounded-md text-xs tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35",
                isSelected
                  ? "bg-primary font-semibold text-primary-foreground"
                  : cn(
                      "hover:bg-foreground/[0.08]",
                      count > 0 ? "font-medium text-foreground" : "text-muted-foreground",
                      day === today && "ring-1 ring-inset ring-foreground/25",
                    ),
              )}
              {...dayButtonProps(day)}
            >
              {Number(day.slice(8))}
              {count > 0 ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute bottom-1 size-1 rounded-full",
                    isSelected ? "bg-primary-foreground" : "bg-primary",
                  )}
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
