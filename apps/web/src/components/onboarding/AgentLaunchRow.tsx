import { AgentMascot } from "@/components/onboarding/AgentMascot";
import { STEP_CARD_CLASS } from "@/components/onboarding/step-card";
import {
  ModelPickerPopover,
  type ModelPickerValue,
} from "@/components/settings/ModelPickerPopover";
import { cn } from "@/lib/cn";
import type { CliProvider, OnboardingAgentKind, ProviderHealth } from "@nightswatch/shared";

/** One setup agent before it runs: what it does, and the model it will run on. */
export function AgentLaunchRow({
  kind,
  title,
  description,
  model,
  providers,
  isStarting,
  onModelChange,
  onToggleFavorite,
}: {
  kind: OnboardingAgentKind;
  title: string;
  description: string;
  model: ModelPickerValue | null;
  providers: readonly ProviderHealth[];
  isStarting: boolean;
  onModelChange: (next: ModelPickerValue) => void;
  onToggleFavorite: (provider: CliProvider, modelId: string) => void;
}) {
  return (
    <article
      aria-label={title}
      className={cn(
        STEP_CARD_CLASS,
        "flex flex-col items-start justify-between gap-x-4 gap-y-2 px-4 py-3.5 sm:flex-row sm:items-center",
      )}
    >
      <div className="flex max-w-full min-w-0 items-center gap-3">
        <AgentMascot kind={kind} />
        <div className="min-w-0">
          <div className="truncate text-[15px] font-medium tracking-tight text-foreground">
            {title}
          </div>
          <div className="truncate text-xs text-muted-foreground">{description}</div>
        </div>
      </div>
      {isStarting ? (
        <span className="thinking-shimmer shrink-0 text-sm font-medium">Starting...</span>
      ) : model ? (
        <ModelPickerPopover
          ariaLabel={`Model for ${title}`}
          value={model}
          providers={providers}
          onChange={onModelChange}
          onToggleFavorite={onToggleFavorite}
        />
      ) : (
        <span className="shrink-0 text-xs text-muted-foreground">No provider signed in</span>
      )}
    </article>
  );
}
