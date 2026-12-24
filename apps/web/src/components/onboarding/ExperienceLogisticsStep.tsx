import { TagPillInput } from "@/components/onboarding/TagPillInput";
import { STEP_CARD_CLASS } from "@/components/onboarding/step-card";
import type { ProfileFormState } from "@/components/onboarding/types";
import { SettingsField } from "@/components/settings/SettingsPrimitives";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/cn";
import { EEO_ETHNICITY_OPTIONS, EEO_GENDER_OPTIONS, EEO_STATUS_OPTIONS } from "@/lib/eeo-options";
import {
  type CandidateDemographics,
  type SalaryCurrency,
  type YesNoUnknown,
  defaultMaxRequiredExperienceYears,
} from "@nightswatch/shared";

const CURRENCIES: Record<SalaryCurrency, { flag: string; symbol: string }> = {
  USD: { flag: "🇺🇸", symbol: "$" },
  CAD: { flag: "🇨🇦", symbol: "$" },
  EUR: { flag: "🇪🇺", symbol: "€" },
  GBP: { flag: "🇬🇧", symbol: "£" },
};

const YES_NO_OPTIONS: readonly { value: YesNoUnknown; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unknown", label: "Unsure" },
];

const WORK_QUESTIONS = [
  { key: "workAuthorization", label: "Authorized to work?" },
  { key: "willingToRelocate", label: "Willing to relocate?" },
  { key: "sponsorshipNow", label: "Sponsorship now?" },
  { key: "sponsorshipLater", label: "Sponsorship later?" },
] as const;

const EEO_FIELDS: readonly {
  key: keyof CandidateDemographics;
  id: string;
  label: string;
  options: readonly { value: string; label: string }[];
}[] = [
  {
    key: "hispanicLatino",
    id: "onboard-eeo-hispanic",
    label: "Hispanic/Latino",
    options: EEO_STATUS_OPTIONS,
  },
  {
    key: "ethnicity",
    id: "onboard-eeo-ethnicity",
    label: "Race / Ethnicity",
    options: EEO_ETHNICITY_OPTIONS,
  },
  { key: "gender", id: "onboard-eeo-gender", label: "Gender", options: EEO_GENDER_OPTIONS },
  {
    key: "veteranStatus",
    id: "onboard-eeo-veteran",
    label: "Veteran status",
    options: EEO_STATUS_OPTIONS,
  },
  {
    key: "disabilityStatus",
    id: "onboard-eeo-disability",
    label: "Disability status",
    options: EEO_STATUS_OPTIONS,
  },
  { key: "lgbtqStatus", id: "onboard-eeo-lgbtq", label: "LGBTQ+", options: EEO_STATUS_OPTIONS },
];

function SegmentedBar({
  label,
  value,
  onChange,
}: {
  label: string;
  value: YesNoUnknown;
  onChange: (next: YesNoUnknown) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="whitespace-nowrap text-[13px] font-medium text-foreground">{label}</span>
      <fieldset
        aria-label={label}
        className="grid h-8 w-[156px] shrink-0 grid-cols-3 gap-0.5 rounded-md border border-input bg-transparent p-0.5"
      >
        {YES_NO_OPTIONS.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
              className={cn(
                "cursor-pointer rounded-sm text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "bg-info-surface text-info-foreground ring-1 ring-primary/50"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          );
        })}
      </fieldset>
    </div>
  );
}

export function withYearsExperienceText(text: string): Partial<ProfileFormState> {
  const years = Number(text);
  if (text.trim().length === 0 || !Number.isFinite(years) || years < 0) {
    return { yearsExperienceText: text };
  }
  return {
    yearsExperienceText: text,
    maxRequiredExperienceYears: defaultMaxRequiredExperienceYears(years),
  };
}

export function ExperienceLogisticsStep({
  form,
  onChange,
  preserveExperienceLimit = false,
}: {
  form: ProfileFormState;
  onChange: (patch: Partial<ProfileFormState>) => void;
  preserveExperienceLimit?: boolean;
}) {
  return (
    <div className="space-y-3">
      <section aria-label="Work and compensation" className={cn(STEP_CARD_CLASS, "space-y-3 p-4")}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <SettingsField
            label="Years of experience"
            htmlFor="onboard-yoe"
            className="sm:col-span-3"
          >
            <Input
              id="onboard-yoe"
              type="number"
              min={0}
              max={65}
              variant="subtle"
              value={form.yearsExperienceText}
              onChange={(event) =>
                onChange(
                  preserveExperienceLimit
                    ? { yearsExperienceText: event.target.value }
                    : withYearsExperienceText(event.target.value),
                )
              }
              placeholder="3"
            />
          </SettingsField>

          <SettingsField
            label="Minimum annual salary"
            htmlFor="onboard-min-salary"
            className="sm:col-span-5"
          >
            <div className="flex gap-2">
              <Input
                id="onboard-min-salary"
                type="number"
                min={0}
                step={5000}
                variant="subtle"
                className="min-w-0 flex-1"
                startIcon={
                  <span className="w-4 text-center text-sm">
                    {CURRENCIES[form.salaryCurrency].symbol}
                  </span>
                }
                value={form.minSalaryText}
                onChange={(event) => onChange({ minSalaryText: event.target.value })}
                placeholder="Optional"
              />
              <Select
                value={form.salaryCurrency}
                onValueChange={(next) => onChange({ salaryCurrency: next as SalaryCurrency })}
              >
                <SelectTrigger aria-label="Salary currency" variant="subtle" className="shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(CURRENCIES).map(([code, { flag }]) => (
                    <SelectItem key={code} value={code}>
                      {`${flag} ${code}`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </SettingsField>

          <SettingsField label="Notice period" htmlFor="onboard-notice" className="sm:col-span-4">
            <Input
              id="onboard-notice"
              variant="subtle"
              value={form.noticePeriod}
              onChange={(event) => onChange({ noticePeriod: event.target.value })}
              placeholder="e.g., 2 weeks"
            />
          </SettingsField>

          <SettingsField
            label="Citizenship"
            htmlFor="onboard-citizenship"
            className="sm:col-span-5"
          >
            <Input
              id="onboard-citizenship"
              variant="subtle"
              value={form.citizenship}
              onChange={(event) => onChange({ citizenship: event.target.value })}
              placeholder="e.g., Canada"
            />
          </SettingsField>

          <div className="sm:col-span-7">
            <TagPillInput
              compact
              id="onboard-auth-countries"
              label="Authorized countries"
              tone="blue"
              values={form.authorizedCountries}
              placeholder="e.g., United States"
              onChange={(authorizedCountries) => onChange({ authorizedCountries })}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
          {WORK_QUESTIONS.map(({ key, label }) => (
            <SegmentedBar
              key={key}
              label={label}
              value={form[key]}
              onChange={(next) => onChange({ [key]: next })}
            />
          ))}
        </div>
      </section>

      <section aria-labelledby="onboard-eeo-heading" className={cn(STEP_CARD_CLASS, "p-4")}>
        <h2 id="onboard-eeo-heading" className="mb-2.5 text-sm font-semibold text-foreground">
          Demographics &amp; EEO (optional)
        </h2>
        <div className="grid grid-cols-1 gap-x-3 gap-y-2.5 sm:grid-cols-3">
          {EEO_FIELDS.map(({ key, id, label, options }) => (
            <SettingsField key={key} label={label} htmlFor={id}>
              <Select
                value={form.demographics[key]}
                onValueChange={(next) =>
                  onChange({ demographics: { ...form.demographics, [key]: next } })
                }
              >
                <SelectTrigger
                  id={id}
                  variant="subtle"
                  size="sm"
                  className="h-8 w-full gap-1.5 px-2 font-normal"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsField>
          ))}
        </div>
      </section>
    </div>
  );
}
