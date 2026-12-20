import { DiscoveryPresets } from "@/components/onboarding/DiscoveryPresets";
import { ExperienceLimitSlider } from "@/components/onboarding/ExperienceLimitSlider";
import { TagPillInput } from "@/components/onboarding/TagPillInput";
import type { ProfileFormState } from "@/components/onboarding/types";
import { cn } from "@/lib/cn";
import type { RemotePolicyKind } from "@nightswatch/shared";
import { Check } from "lucide-react";

const REMOTE_POLICIES: ReadonlyArray<{ value: RemotePolicyKind; label: string }> = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
];

export function JobPreferencesStep({
  form,
  onChange,
  onExperienceLimitTouched,
}: {
  form: ProfileFormState;
  onChange: (patch: Partial<ProfileFormState>) => void;
  onExperienceLimitTouched?: () => void;
}) {
  const toggleRemotePolicy = (policy: RemotePolicyKind) => {
    const next = form.allowedRemotePolicies.includes(policy)
      ? form.allowedRemotePolicies.filter((item) => item !== policy)
      : [...form.allowedRemotePolicies, policy];
    onChange({ allowedRemotePolicies: next });
  };

  return (
    <div className="space-y-3.5">
      <DiscoveryPresets
        compact
        targetRoles={form.targetRoles}
        excludedTitleKeywords={form.excludedKeywords}
        maxRequiredExperienceYears={form.maxRequiredExperienceYears}
        onApply={(next) =>
          onChange({
            targetRoles: next.targetRoles,
            excludedKeywords: next.excludedTitleKeywords,
            maxRequiredExperienceYears: next.maxRequiredExperienceYears,
          })
        }
        onSelectCustom={() => document.getElementById("onboard-target-roles")?.focus()}
        onSelectCareerLevel={onExperienceLimitTouched}
      />

      <TagPillInput
        variant="subtle"
        compact
        id="onboard-target-roles"
        label="Target roles"
        hint="Enter to add"
        tone="blue"
        values={form.targetRoles}
        placeholder="Software Engineer, Product Designer, Product Manager..."
        onChange={(targetRoles) => onChange({ targetRoles })}
      />

      <TagPillInput
        variant="subtle"
        compact
        id="onboard-excluded-keywords"
        label="Excluded title keywords"
        hint="Enter to add"
        tone="gray"
        values={form.excludedKeywords}
        placeholder="Intern, Senior, Staff, Manager..."
        onChange={(excludedKeywords) => onChange({ excludedKeywords })}
      />

      <ExperienceLimitSlider
        maxYears={form.maxRequiredExperienceYears}
        onChange={(maxRequiredExperienceYears) => {
          onExperienceLimitTouched?.();
          onChange({ maxRequiredExperienceYears });
        }}
      />

      <div className="grid grid-cols-1 items-start gap-x-5 gap-y-3.5 sm:grid-cols-[1.25fr_1fr]">
        <TagPillInput
          variant="subtle"
          compact
          id="onboard-target-locations"
          label="Target locations"
          hint="Enter to add"
          tone="blue"
          values={form.targetLocations}
          placeholder="Toronto, San Francisco, United States"
          onChange={(targetLocations) => onChange({ targetLocations })}
        />

        <div className="space-y-1.5">
          <span className="block text-[13px] font-medium text-foreground">Work policy</span>
          <div className="grid grid-cols-3 gap-1.5">
            {REMOTE_POLICIES.map((policy) => {
              const selected = form.allowedRemotePolicies.includes(policy.value);
              return (
                <button
                  key={policy.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleRemotePolicy(policy.value)}
                  className={cn(
                    "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors",
                    selected
                      ? "border-primary/60 bg-info-surface text-info-foreground"
                      : "border-border/80 bg-background/40 text-muted-foreground hover:bg-accent hover:text-foreground dark:border-white/10 dark:bg-white/[0.04]",
                  )}
                >
                  {selected ? <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
                  <span>{policy.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
