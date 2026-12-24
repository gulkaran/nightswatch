import { type KeyboardEvent, useRef, useState } from "react";

export function useDayButtons({
  days,
  initialDay,
  daysPerRow = 1,
}: {
  days: readonly string[];
  initialDay: string;
  daysPerRow?: number;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const [activeDay, setActiveDay] = useState<string | null>(null);
  const [lastFocused, setLastFocused] = useState(initialDay);
  const tabStop = days.includes(lastFocused) ? lastFocused : initialDay;

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, day: string) => {
    const step = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -daysPerRow,
      ArrowDown: daysPerRow,
    }[event.key];
    const target = step && days[days.indexOf(day) + step];
    if (!target) return;
    event.preventDefault();
    groupRef.current?.querySelector<HTMLElement>(`[data-day="${target}"]`)?.focus();
  };

  return {
    groupRef,
    activeDay,
    dayButtonProps: (day: string) => ({
      "data-day": day,
      tabIndex: day === tabStop ? 0 : -1,
      onPointerEnter: () => setActiveDay(day),
      onPointerLeave: () => setActiveDay(null),
      onFocus: () => {
        setLastFocused(day);
        setActiveDay(day);
      },
      onBlur: () => setActiveDay(null),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => handleKeyDown(event, day),
    }),
  };
}
