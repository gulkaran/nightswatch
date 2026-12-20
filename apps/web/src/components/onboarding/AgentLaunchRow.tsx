import { ProviderIcon } from "@/components/brand/ProviderIcon";
import type { AgentModelChoice } from "@/components/onboarding/agent-model";
import { ModelPickerPopover } from "@/components/settings/ModelPickerPopover";
import type { CliProvider, ProviderHealth } from "@nightswatch/shared";
import { Sparkles } from "lucide-react";

/** One setup agent before it runs: what it does, and the model it will run on. */
export function AgentLaunchRow({
  title,
  description,
  model,
  providers,
  onModelChange,
  onToggleFavorite,
}: {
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
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-secondary/50">
          {model ? (
            <ProviderIcon provider={model.provider} className="h-4 w-4" />
          ) : (
            <Sparkles className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          )}
        </span>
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
