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
}: {
  form: ProfileFormState;
  onChange: (patch: Partial<ProfileFormState>) => void;
}) {
  const toggleRemotePolicy = (policy: RemotePolicyKind) => {
    const next = form.allowedRemotePolicies.includes(policy)
      ? form.allowedRemotePolicies.filter((item) => item !== policy)
      : [...form.allowedRemotePolicies, policy];
    onChange({ allowedRemotePolicies: next });
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-x-5 gap-y-4 sm:grid-cols-2">
        <TagPillInput
          variant="subtle"
          id="onboard-target-roles"
          label="Target roles"
          hint="Enter to add"
          tone="blue"
          values={form.targetRoles}
          placeholder="Software Engineer, Full-Stack Engineer"
          onChange={(targetRoles) => onChange({ targetRoles })}
        />

        <TagPillInput
          variant="subtle"
          id="onboard-excluded-keywords"
          label="Excluded title keywords"
          hint="Enter to add"
          tone="gray"
          values={form.excludedKeywords}
          placeholder="Intern, Staff, Sales"
          onChange={(excludedKeywords) => onChange({ excludedKeywords })}
        />

        <TagPillInput
          variant="subtle"
          id="onboard-required-seniority"
          label="Required seniority (optional)"
          hint="Enter to add"
          tone="blue"
          values={form.requiredSeniority}
          placeholder="Senior, Mid-level"
          onChange={(requiredSeniority) => onChange({ requiredSeniority })}
        />

        <TagPillInput
          variant="subtle"
          id="onboard-target-locations"
          label="Target locations"
          hint="Enter to add"
          tone="blue"
          values={form.targetLocations}
          placeholder="Toronto, San Francisco, United States"
          onChange={(targetLocations) => onChange({ targetLocations })}
        />
      </div>

      <div className="space-y-2">
        <span className="block text-sm font-medium text-foreground">Work policy</span>
        <div className="grid grid-cols-3 gap-2">
          {REMOTE_POLICIES.map((policy) => {
            const selected = form.allowedRemotePolicies.includes(policy.value);
            return (
              <button
                key={policy.value}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleRemotePolicy(policy.value)}
                className={cn(
                  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors",
                  selected
                    ? "border-primary/60 bg-info-surface text-info-foreground"
                    : "border-border/80 bg-background/40 text-muted-foreground hover:bg-accent hover:text-foreground dark:border-white/10 dark:bg-white/[0.04]",
                )}
              >
                {selected ? <Check className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
                <span>{policy.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
