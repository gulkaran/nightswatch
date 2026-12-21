import { cn } from "@/lib/cn";
import {
  CAREER_LEVEL_PRESETS,
  type CareerLevelId,
  type DiscoveryPresetFields,
  ROLE_PRESETS,
  type RolePresetId,
  applyCareerLevelPreset,
  applyRolePreset,
  matchCareerLevelPreset,
  matchRolePreset,
} from "@nightswatch/shared";

export interface DiscoveryPresetsProps {
  targetRoles: readonly string[];
  excludedTitleKeywords: readonly string[];
  maxRequiredExperienceYears: number | null;
  compact?: boolean;
  onApply: (next: DiscoveryPresetFields) => void;
  onSelectCustom?: () => void;
  onSelectCareerLevel?: () => void;
}

export function DiscoveryPresets({
  targetRoles,
  excludedTitleKeywords,
  maxRequiredExperienceYears,
  compact = false,
  onApply,
  onSelectCustom,
  onSelectCareerLevel,
}: DiscoveryPresetsProps) {
  const current = {
    targetRoles,
    excludedTitleKeywords,
    maxRequiredExperienceYears,
  };
  const activeRole = matchRolePreset(targetRoles);
  const activeLevel = matchCareerLevelPreset(current);

  const handleSelectRole = (roleId: RolePresetId) => {
    onApply(applyRolePreset(current, roleId));
    if (roleId === "custom") {
      onSelectCustom?.();
    }
  };

  const handleSelectLevel = (levelId: CareerLevelId) => {
    onApply(applyCareerLevelPreset(current, levelId));
    onSelectCareerLevel?.();
  };

  const chipClass = (selected: boolean) =>
    cn(
      "inline-flex cursor-pointer items-center gap-1.5 border font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      compact ? "rounded-md px-2.5 py-1 text-xs" : "rounded-lg px-2.5 py-1.5 text-sm",
      selected
        ? "border-primary/60 bg-info-surface text-info-foreground"
        : "border-border/80 bg-background/40 text-muted-foreground hover:bg-accent hover:text-foreground dark:border-white/10 dark:bg-white/[0.04]",
    );

  return (
    <div className={compact ? "space-y-3" : "space-y-4"}>
      <div className={compact ? "space-y-1.5" : "space-y-2"}>
        <span
          className={cn("block font-medium text-foreground", compact ? "text-[13px]" : "text-sm")}
        >
          Role preset
        </span>
        <fieldset
          aria-label="Role preset"
          className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0"
        >
          {ROLE_PRESETS.map((preset) => {
            const selected = activeRole === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={selected}
                onClick={() => handleSelectRole(preset.id)}
                className={chipClass(selected)}
              >
                {preset.label}
              </button>
            );
          })}
        </fieldset>
      </div>

      <div className={compact ? "space-y-1.5" : "space-y-2"}>
        <span
          className={cn("block font-medium text-foreground", compact ? "text-[13px]" : "text-sm")}
        >
          Career level
        </span>
        <fieldset
          aria-label="Career level"
          className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0"
        >
          {CAREER_LEVEL_PRESETS.map((preset) => {
            const selected = activeLevel === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={selected}
                onClick={() => handleSelectLevel(preset.id)}
                className={chipClass(selected)}
              >
                <span>{preset.label}</span>
                <span
                  className={cn(
                    "font-normal tabular-nums",
                    compact ? "text-[11px]" : "text-xs",
                    selected ? "text-info-foreground/75" : "text-muted-foreground/75",
                  )}
                >
                  {preset.rangeLabel}
                </span>
              </button>
            );
          })}
        </fieldset>
      </div>
    </div>
  );
}
