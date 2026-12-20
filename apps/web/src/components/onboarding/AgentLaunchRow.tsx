import { AgentMascot } from "@/components/onboarding/AgentMascot";
import type { AgentModelChoice } from "@/components/onboarding/agent-model";
import { ModelPickerPopover } from "@/components/settings/ModelPickerPopover";
import type { CliProvider, OnboardingAgentKind, ProviderHealth } from "@nightswatch/shared";

/** One setup agent before it runs: what it does, and the model it will run on. */
export function AgentLaunchRow({
  kind,
  title,
  description,
  model,
  providers,
  onModelChange,
  onToggleFavorite,
}: {
  kind: OnboardingAgentKind;
  title: string;
  description: string;
  model: AgentModelChoice | null;
  providers: readonly ProviderHealth[];
  onModelChange: (next: AgentModelChoice) => void;
  onToggleFavorite: (provider: CliProvider, modelId: string) => void;
}) {
  return (
    <article
      aria-label={title}
      className="flex items-center justify-between gap-4 rounded-xl border border-border px-4 py-3.5"
    >
      <div className="flex min-w-0 items-center gap-3">
        <AgentMascot kind={kind} />
        <div className="min-w-0">
          <div className="truncate text-[15px] font-medium tracking-tight text-foreground">
            {title}
          </div>
          <div className="truncate text-xs text-muted-foreground">{description}</div>
        </div>
      </div>
      {model ? (
        <ModelPickerPopover
          ariaLabel={`Model for ${title}`}
          value={{ ...model, thinkingLevel: "medium" }}
          providers={providers}
          showThinkingLevel={false}
          onChange={({ provider, model: id }) => onModelChange({ provider, model: id })}
          onToggleFavorite={onToggleFavorite}
        />
      ) : (
        <span className="shrink-0 text-xs text-muted-foreground">No provider signed in</span>
      )}
    </article>
  );
}
