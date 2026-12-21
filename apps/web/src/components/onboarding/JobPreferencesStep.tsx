import { TagPillInput } from "@/components/onboarding/TagPillInput";
import type { ProfileFormState } from "@/components/onboarding/types";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/cn";
import {
  CAREER_LEVEL_PRESETS,
  type CareerLevelId,
  ROLE_PRESETS,
  type RemotePolicyKind,
  type RolePresetId,
  applyCareerLevelPreset,
  applyRolePreset,
  filterConflictingExclusions,
  matchCareerLevelPreset,
  matchRolePreset,
} from "@nightswatch/shared";
import { Check, ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const REMOTE_POLICIES: ReadonlyArray<{ value: RemotePolicyKind; label: string }> = [
  { value: "remote", label: "Remote" },
  { value: "hybrid", label: "Hybrid" },
  { value: "onsite", label: "On-site" },
];

const SETTINGS_HINT = "You can adjust roles, exclusions, and limits later in Settings.";

function pillDelay(index: number) {
  return { animationDelay: `${Math.min(index * 16, 360)}ms` };
}

function experienceBadge(years: number | null): string {
  if (years === null) {
    return "Any experience";
  }
  return `Up to ${years} ${years === 1 ? "yr" : "yrs"}`;
}

function experienceSummary(years: number | null): string {
  if (years === null) {
    return `We'll accept jobs at any experience level. ${SETTINGS_HINT}`;
  }
  return `We'll accept jobs requiring up to ${years} ${years === 1 ? "year" : "years"} of experience. ${SETTINGS_HINT}`;
}

export function JobPreferencesStep({
  form,
  onChange,
  onExperienceLimitTouched,
}: {
  form: ProfileFormState;
  onChange: (patch: Partial<ProfileFormState>) => void;
  onExperienceLimitTouched?: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [cascadeKey, setCascadeKey] = useState(0);
  const [customDraft, setCustomDraft] = useState("");
  const focusCustomRef = useRef(false);

  const current = {
    targetRoles: form.targetRoles,
    excludedTitleKeywords: form.excludedKeywords,
    maxRequiredExperienceYears: form.maxRequiredExperienceYears,
  };
  const activeRole = matchRolePreset(form.targetRoles);
  const activeLevel = matchCareerLevelPreset(current);
  const isCustom = activeRole === "custom";

  useEffect(() => {
    if (focusCustomRef.current && isCustom) {
      focusCustomRef.current = false;
      document.getElementById("onboard-custom-roles")?.focus();
    }
  });

  const applyPreset = (next: ReturnType<typeof applyRolePreset>) => {
    onChange({
      targetRoles: next.targetRoles,
      excludedKeywords: next.excludedTitleKeywords,
      maxRequiredExperienceYears: next.maxRequiredExperienceYears,
    });
    setCascadeKey((key) => key + 1);
  };

  const handleSelectRole = (roleId: RolePresetId) => {
    applyPreset(applyRolePreset(current, roleId));
    if (roleId === "custom") {
      setExpanded(true);
      focusCustomRef.current = true;
    }
  };

  const handleSelectLevel = (levelId: CareerLevelId) => {
    applyPreset(applyCareerLevelPreset(current, levelId));
    onExperienceLimitTouched?.();
  };

  const commitCustomRoles = (raw: string) => {
    const seen = new Set(form.targetRoles.map((role) => role.toLowerCase()));
    const additions: string[] = [];
    for (const part of raw.split(",")) {
      const role = part.trim();
      if (role.length === 0 || seen.has(role.toLowerCase())) {
        continue;
      }
      seen.add(role.toLowerCase());
      additions.push(role);
    }
    setCustomDraft("");
    if (additions.length === 0) {
      return;
    }
    const targetRoles = [...form.targetRoles, ...additions];
    onChange({
      targetRoles,
      excludedKeywords: filterConflictingExclusions(form.excludedKeywords, targetRoles),
    });
  };

  const removeCustomRole = (target: string) => {
    onChange({ targetRoles: form.targetRoles.filter((role) => role !== target) });
  };

  const toggleRemotePolicy = (policy: RemotePolicyKind) => {
    const next = form.allowedRemotePolicies.includes(policy)
      ? form.allowedRemotePolicies.filter((item) => item !== policy)
      : [...form.allowedRemotePolicies, policy];
    onChange({ allowedRemotePolicies: next });
  };

  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label
            htmlFor="onboard-role-preset"
            className="block text-[13px] font-medium text-foreground"
          >
            Role
          </label>
          <Select
            value={activeRole}
            onValueChange={(value) => handleSelectRole(value as RolePresetId)}
          >
            <SelectTrigger id="onboard-role-preset" variant="subtle" className="h-10 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLE_PRESETS.map((preset) => (
                <SelectItem key={preset.id} value={preset.id}>
                  {preset.id === "custom" ? "Custom role..." : preset.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="onboard-career-level"
            className="block text-[13px] font-medium text-foreground"
          >
            Career level
          </label>
          <Select
            value={activeLevel ?? ""}
            onValueChange={(value) => handleSelectLevel(value as CareerLevelId)}
          >
            <SelectTrigger id="onboard-career-level" variant="subtle" className="h-10 w-full">
              <SelectValue placeholder="Custom level" />
            </SelectTrigger>
            <SelectContent>
              {CAREER_LEVEL_PRESETS.map((preset) => (
                <SelectItem key={preset.id} value={preset.id}>
                  {`${preset.label} (${preset.rangeLabel})`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="rounded-lg border border-border/80 bg-background/40 dark:border-white/10 dark:bg-white/[0.03]">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left"
        >
          <span className="flex min-w-0 items-center gap-2">
            <ChevronRight
              className={cn(
                "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200",
                expanded && "rotate-90",
              )}
              aria-hidden="true"
            />
            <span className="text-sm font-medium text-foreground">Your filter profile</span>
            <span className="truncate text-xs text-muted-foreground">
              {`(${form.targetRoles.length} included, ${form.excludedKeywords.length} excluded)`}
            </span>
          </span>
          <span className="shrink-0 rounded-md border border-border bg-secondary px-2 py-0.5 font-mono text-xs font-medium text-foreground tabular-nums">
            {experienceBadge(form.maxRequiredExperienceYears)}
          </span>
        </button>

        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
            expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden">
            <div className="space-y-3 border-t border-border/70 px-3.5 py-3 dark:border-white/10">
              {isCustom ? (
                <div className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <label
                      htmlFor="onboard-custom-roles"
                      className="block text-[13px] font-medium text-foreground"
                    >
                      Add target roles
                    </label>
                    <span className="text-xs text-muted-foreground">Enter to add</span>
                  </div>
                  <Input
                    id="onboard-custom-roles"
                    variant="subtle"
                    size="default"
                    value={customDraft}
                    tabIndex={expanded ? undefined : -1}
                    onChange={(event) => setCustomDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitCustomRoles(customDraft);
                      }
                    }}
                    onBlur={() => {
                      if (customDraft.trim().length > 0) {
                        commitCustomRoles(customDraft);
                      }
                    }}
                    placeholder="Type a job title and press Enter..."
                  />
                </div>
              ) : null}

              {isCustom && form.targetRoles.length === 0 ? (
                <p className="text-xs text-muted-foreground">Add one or more job titles above.</p>
              ) : null}

              <div key={cascadeKey} className="flex flex-wrap gap-1.5">
                {form.targetRoles.map((role, index) => (
                  <span
                    key={`role-${role}`}
                    data-pill="target"
                    className={cn(
                      "discovery-pill-enter inline-flex items-center gap-1 rounded-full border border-info/35 bg-info-surface py-0.5 text-xs font-medium text-info-foreground",
                      isCustom ? "pr-1 pl-2" : "px-2",
                    )}
                    style={pillDelay(index)}
                  >
                    <span>{role}</span>
                    {isCustom ? (
                      <button
                        type="button"
                        aria-label={`Remove ${role}`}
                        tabIndex={expanded ? undefined : -1}
                        onClick={() => removeCustomRole(role)}
                        className="inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-full text-info-foreground/75 transition-colors hover:bg-info/20 hover:text-info-foreground"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </span>
                ))}
                {form.excludedKeywords.map((keyword, index) => (
                  <span
                    key={`excluded-${keyword}`}
                    data-pill="excluded"
                    className="discovery-pill-enter inline-flex items-center rounded-full border border-error/30 bg-error-surface px-2 py-0.5 text-xs font-medium text-error-foreground line-through decoration-1"
                    style={pillDelay(form.targetRoles.length + index)}
                  >
                    {keyword}
                  </span>
                ))}
              </div>

              <p className="text-xs text-muted-foreground">
                {experienceSummary(form.maxRequiredExperienceYears)}
              </p>
            </div>
          </div>
        </div>
      </div>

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
