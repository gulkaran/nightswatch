import { AgentLaunchRow } from "@/components/onboarding/AgentLaunchRow";
import { OnboardingAgentCard } from "@/components/onboarding/OnboardingAgentCard";
import { PersonalInfoStep } from "@/components/onboarding/PersonalInfoStep";
import type { OnboardingAgentsPhase } from "@/components/onboarding/agents-phase";
import type { ProfileFormState } from "@/components/onboarding/types";
import {
  ModelPickerPopover,
  type ModelPickerValue,
} from "@/components/settings/ModelPickerPopover";
import { cn } from "@/lib/cn";
import type {
  CliProvider,
  OnboardingAgentKind,
  OnboardingAgentsState,
  ProviderHealth,
} from "@nightswatch/shared";
import { useEffect, useRef, useState } from "react";

const AGENTS = [
  {
    kind: "resume_conversion",
    run: "conversion",
    title: "Convert resume to LaTeX",
    description: "Rebuilds your resume in the LaTeX template and checks it compiles.",
  },
  {
    kind: "resume_research",
    run: "research",
    title: "Research online profiles",
    description: "Reads your GitHub, LinkedIn and site to fill in your profile.",
  },
] as const satisfies readonly {
  kind: OnboardingAgentKind;
  run: keyof OnboardingAgentsState;
  title: string;
  description: string;
}[];

/**
 * The two setup agents and the profile they fill in. Mounted fresh for each phase, so an
 * agent opened while it ran does not stay open over the finished form.
 */
export function PrepareProfileStep({
  phase,
  agents,
  isStarting,
  agentModels,
  providers,
  form,
  onModelChange,
  onToggleFavorite,
  onRetry,
  onFormChange,
}: {
  phase: OnboardingAgentsPhase;
  agents: OnboardingAgentsState;
  isStarting: boolean;
  agentModels: Record<OnboardingAgentKind, ModelPickerValue | null>;
  providers: readonly ProviderHealth[];
  form: ProfileFormState;
  onModelChange: (kind: OnboardingAgentKind, next: ModelPickerValue) => void;
  onToggleFavorite: (provider: CliProvider, modelId: string) => void;
  onRetry: (kind: OnboardingAgentKind) => void;
  onFormChange: (patch: Partial<ProfileFormState>) => void;
}) {
  const [expandedKind, setExpandedKind] = useState<OnboardingAgentKind | null>(null);
  const agentsRef = useRef<HTMLElement>(null);
  const compact = phase === "ready";
  const detailFloats = compact && expandedKind !== null;

  // Once the agents finish, an open one floats its detail over the form.
  useEffect(() => {
    if (!detailFloats) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (!agentsRef.current?.contains(event.target as Node)) {
        setExpandedKind(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setExpandedKind(null);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [detailFloats]);

  return (
    <div className="space-y-3">
      <section
        ref={agentsRef}
        aria-label="Setup agents"
        className={cn("relative grid grid-cols-1 gap-2.5", compact && "sm:grid-cols-2")}
      >
        {AGENTS.map(({ kind, run: runKey, title, description }) => {
          const run = agents[runKey];
          const model = agentModels[kind];
          if (!run) {
            return (
              <AgentLaunchRow
                key={kind}
                kind={kind}
                title={title}
                description={description}
                model={model}
                providers={providers}
                isStarting={isStarting}
                onModelChange={(next) => onModelChange(kind, next)}
                onToggleFavorite={onToggleFavorite}
              />
            );
          }
          return (
            <OnboardingAgentCard
              key={kind}
              run={run}
              compact={compact}
              expanded={expandedKind === kind}
              onToggle={() => setExpandedKind((prev) => (prev === kind ? null : kind))}
              isRetrying={isStarting}
              onRetry={() => onRetry(kind)}
              modelPicker={
                model ? (
                  <ModelPickerPopover
                    ariaLabel={`Model for ${run.title}`}
                    value={model}
                    providers={providers}
                    onChange={(next) => onModelChange(kind, next)}
                    onToggleFavorite={onToggleFavorite}
                  />
                ) : null
              }
            />
          );
        })}
      </section>

      {phase === "ready" ? <PersonalInfoStep form={form} onChange={onFormChange} /> : null}
    </div>
  );
}
