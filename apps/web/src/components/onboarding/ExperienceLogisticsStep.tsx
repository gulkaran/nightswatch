import { ExperienceRangeSlider } from "@/components/onboarding/ExperienceRangeSlider";
import { TagPillInput } from "@/components/onboarding/TagPillInput";
import type { ProfileFormState } from "@/components/onboarding/types";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import type { SalaryCurrency, YesNoUnknown } from "@nightswatch/shared";
import { ChevronDown } from "lucide-react";

const CURRENCY_OPTIONS: ReadonlyArray<{
  code: SalaryCurrency;
  flag: string;
  symbol: string;
}> = [
  { code: "USD", flag: "🇺🇸", symbol: "$" },
  { code: "CAD", flag: "🇨🇦", symbol: "$" },
  { code: "EUR", flag: "🇪🇺", symbol: "€" },
  { code: "GBP", flag: "🇬🇧", symbol: "£" },
];

const YES_NO_OPTIONS: ReadonlyArray<{ value: YesNoUnknown; label: string }> = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unknown", label: "Unsure" },
];

function SegmentedBar<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <span className="block text-sm font-medium text-foreground">{label}</span>
      <div className="grid grid-cols-3 gap-1 rounded-lg border border-border/80 bg-background/40 p-1 dark:border-white/10 dark:bg-white/[0.04]">
        {options.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              className={cn(
                "cursor-pointer rounded-md border px-2 py-1.5 text-sm font-medium transition-colors",
                selected
                  ? "border-primary/50 bg-info-surface text-info-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ExperienceLogisticsStep({
  form,
  onChange,
}: {
  form: ProfileFormState;
  onChange: (patch: Partial<ProfileFormState>) => void;
}) {
  const activeCurrency =
    CURRENCY_OPTIONS.find((item) => item.code === form.salaryCurrency) ?? CURRENCY_OPTIONS[0];

  return (
    <div className="space-y-5 rounded-xl context-glass p-6">
      <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="onboard-yoe" className="block text-sm font-medium text-foreground">
            Your years of experience
          </label>
          <Input
            id="onboard-yoe"
            type="number"
            min={0}
            max={65}
            variant="glass"
            size="lg"
            value={form.yearsExperienceText}
            onChange={(event) => onChange({ yearsExperienceText: event.target.value })}
            placeholder="3"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onboard-min-salary" className="block text-sm font-medium text-foreground">
            Minimum annual salary
          </label>
          <div className="flex items-stretch gap-2">
            <div className="relative flex-1">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-base font-medium text-muted-foreground"
              >
                {activeCurrency?.symbol ?? "$"}
              </span>
              <input
                id="onboard-min-salary"
                type="number"
                min={0}
                step={5000}
                value={form.minSalaryText}
                onChange={(event) => onChange({ minSalaryText: event.target.value })}
                placeholder="150000"
                className="h-10 w-full rounded-md border border-border/80 bg-background/60 pr-3 pl-7 text-base text-foreground placeholder:text-placeholder hover:bg-accent/60 focus:border-ring focus:bg-card focus:outline-none dark:border-white/10 dark:bg-white/[0.05] dark:hover:bg-white/[0.08] dark:focus:bg-white/[0.09]"
              />
            </div>
            <div className="relative shrink-0">
              <select
                aria-label="Salary currency"
                value={form.salaryCurrency}
                onChange={(event) =>
                  onChange({ salaryCurrency: event.target.value as SalaryCurrency })
                }
                className="h-10 cursor-pointer appearance-none rounded-md border border-border/80 bg-background/60 pr-8 pl-3 text-base font-medium text-foreground hover:bg-accent/60 focus:border-ring focus:bg-card focus:outline-none dark:border-white/10 dark:bg-white/[0.05] dark:hover:bg-white/[0.08]"
              >
                {CURRENCY_OPTIONS.map((currency) => (
                  <option key={currency.code} value={currency.code}>
                    {currency.flag} {currency.code}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute top-1/2 right-2.5 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>
      </div>

      <ExperienceRangeSlider
        minYears={form.experienceMinYears}
        maxYears={form.experienceMaxYears}
        onChange={({ minYears, maxYears }) =>
          onChange({ experienceMinYears: minYears, experienceMaxYears: maxYears })
        }
      />

      <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="onboard-work-auth" className="block text-sm font-medium text-foreground">
            Work authorization
          </label>
          <Input
            id="onboard-work-auth"
            variant="glass"
            size="lg"
            value={form.workAuthorization}
            onChange={(event) => onChange({ workAuthorization: event.target.value })}
            placeholder="Authorized to work without sponsorship"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="onboard-notice" className="block text-sm font-medium text-foreground">
            Notice period
          </label>
          <Input
            id="onboard-notice"
            variant="glass"
            size="lg"
            value={form.noticePeriod}
            onChange={(event) => onChange({ noticePeriod: event.target.value })}
            placeholder="2 weeks"
          />
        </div>

        <div className="sm:col-span-2">
          <TagPillInput
            id="onboard-auth-countries"
            label="Authorized countries"
            hint="Enter to add"
            tone="blue"
            values={form.authorizedCountries}
            placeholder="United States, Canada"
            onChange={(authorizedCountries) => onChange({ authorizedCountries })}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SegmentedBar
          label="Sponsorship now?"
          value={form.sponsorshipNow}
          options={YES_NO_OPTIONS}
          onChange={(next) => onChange({ sponsorshipNow: next })}
        />
        <SegmentedBar
          label="Sponsorship later?"
          value={form.sponsorshipLater}
          options={YES_NO_OPTIONS}
          onChange={(next) => onChange({ sponsorshipLater: next })}
        />
        <SegmentedBar
          label="Willing to relocate?"
          value={form.willingToRelocate}
          options={YES_NO_OPTIONS}
          onChange={(next) => onChange({ willingToRelocate: next })}
        />
      </div>
    </div>
  );
}
