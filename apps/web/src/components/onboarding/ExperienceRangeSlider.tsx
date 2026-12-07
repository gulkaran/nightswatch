const SLIDER_MIN = 0;
const SLIDER_MAX = 15;

export interface ExperienceRangeSliderProps {
  minYears: number;
  maxYears: number | null;
  onChange: (next: { minYears: number; maxYears: number | null }) => void;
}

function formatRangeLabel(minYears: number, maxYears: number | null): string {
  if (maxYears === null || maxYears >= SLIDER_MAX) {
    return minYears === 0 ? "Any experience" : `${minYears}+ yrs`;
  }
  if (minYears === maxYears) {
    return `${minYears} ${minYears === 1 ? "yr" : "yrs"}`;
  }
  return `${minYears} – ${maxYears} yrs`;
}

/** Dual-thumb slider for target job experience range (0 to 15+ years). */
export function ExperienceRangeSlider({
  minYears,
  maxYears,
  onChange,
}: ExperienceRangeSliderProps) {
  const clampedMin = Math.max(SLIDER_MIN, Math.min(SLIDER_MAX, Math.round(minYears)));
  const clampedMax =
    maxYears === null
      ? SLIDER_MAX
      : Math.max(clampedMin, Math.min(SLIDER_MAX, Math.round(maxYears)));

  const leftPct = ((clampedMin - SLIDER_MIN) / (SLIDER_MAX - SLIDER_MIN)) * 100;
  const rightPct = 100 - ((clampedMax - SLIDER_MIN) / (SLIDER_MAX - SLIDER_MIN)) * 100;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[15px] font-medium text-foreground">Target job experience range</span>
        <span className="rounded-md border border-border bg-secondary px-2.5 py-0.5 font-mono text-sm font-medium text-foreground tabular-nums">
          {formatRangeLabel(clampedMin, maxYears)}
        </span>
      </div>

      <div className="relative flex h-7 items-center">
        {/* Base track */}
        <div className="h-1.5 w-full rounded-full bg-border" />
        {/* Active range fill */}
        <div
          className="absolute h-1.5 rounded-full bg-primary"
          style={{ left: `${leftPct}%`, right: `${rightPct}%` }}
        />

        <input
          type="range"
          min={SLIDER_MIN}
          max={SLIDER_MAX}
          step={1}
          value={clampedMin}
          aria-label="Minimum job experience years"
          onChange={(event) => {
            const nextMin = Number(event.target.value);
            const boundedMin = Math.min(nextMin, clampedMax);
            onChange({ minYears: boundedMin, maxYears });
          }}
          className="range-slider-thumb absolute inset-0 w-full"
        />

        <input
          type="range"
          min={SLIDER_MIN}
          max={SLIDER_MAX}
          step={1}
          value={clampedMax}
          aria-label="Maximum job experience years"
          onChange={(event) => {
            const nextMax = Number(event.target.value);
            const boundedMax = Math.max(nextMax, clampedMin);
            onChange({
              minYears: clampedMin,
              maxYears: boundedMax >= SLIDER_MAX ? null : boundedMax,
            });
          }}
          className="range-slider-thumb absolute inset-0 w-full"
        />
      </div>

      <div className="flex justify-between font-mono text-xs text-muted-foreground tabular-nums">
        <span>0 yrs</span>
        <span>5 yrs</span>
        <span>10 yrs</span>
        <span>15+ yrs (Any)</span>
      </div>
    </div>
  );
}
