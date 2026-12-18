import { NO_EXPERIENCE_LIMIT_YEARS } from "@nightswatch/shared";

const SLIDER_MIN = 0;
const SLIDER_MAX = NO_EXPERIENCE_LIMIT_YEARS;

export interface ExperienceLimitSliderProps {
  /** The most years a posting may require, or null to accept any requirement. */
  maxYears: number | null;
  onChange: (maxYears: number | null) => void;
}

function formatLimitLabel(maxYears: number | null): string {
  if (maxYears === null) return `${SLIDER_MAX}+ yrs`;
  return `${maxYears} ${maxYears === 1 ? "yr" : "yrs"}`;
}

/** Single-thumb slider for the most years of experience a posting may ask for (0 to 15+). */
export function ExperienceLimitSlider({ maxYears, onChange }: ExperienceLimitSliderProps) {
  const value =
    maxYears === null
      ? SLIDER_MAX
      : Math.max(SLIDER_MIN, Math.min(SLIDER_MAX, Math.round(maxYears)));
  const fillPct = ((value - SLIDER_MIN) / (SLIDER_MAX - SLIDER_MIN)) * 100;
  const label = formatLimitLabel(maxYears === null ? null : value);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[15px] font-medium text-foreground">
          Accept jobs asking for up to
        </span>
        <span className="rounded-md border border-border bg-secondary px-2.5 py-0.5 font-mono text-sm font-medium text-foreground tabular-nums">
          {label}
        </span>
      </div>

      <div className="relative flex h-7 items-center">
        {/* Base track */}
        <div className="h-1.5 w-full rounded-full bg-border" />
        {/* Accepted range fill */}
        <div
          className="absolute left-0 h-1.5 rounded-full bg-primary"
          style={{ right: `${100 - fillPct}%` }}
        />

        <input
          type="range"
          min={SLIDER_MIN}
          max={SLIDER_MAX}
          step={1}
          value={value}
          aria-label="Most years of experience a job may ask for"
          aria-valuetext={maxYears === null ? "Any amount of experience" : label}
          onChange={(event) => {
            const next = Number(event.target.value);
            onChange(next >= SLIDER_MAX ? null : next);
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
