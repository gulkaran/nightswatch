import { ProviderIcon } from "@/components/brand/ProviderIcon";
import { ProvidersStep } from "@/components/onboarding/ProvidersStep";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type {
  CliProvider,
  ProviderHealth,
  ProviderUsageMetric,
  RoutableStage,
  StageModelRoute,
  StagePromptEntry,
  ThinkingLevel,
} from "@nightswatch/shared";
import { RotateCcw, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { ModelPickerPopover } from "./ModelPickerPopover";
import { SettingsRow, SettingsSection } from "./SettingsPrimitives";

const STAGE_META: Readonly<Record<RoutableStage, { label: string; description: string }>> = {
  extract_keywords: {
    label: "Keyword Extraction",
    description: "Fast model to highlight matched and missing skills on each posting.",
  },
  tailor_resume: {
    label: "Resume Tailoring",
    description: "Agentic LaTeX editing loop with Tectonic PDF layout validation.",
  },
  autofill: {
    label: "Form Autofill & Answers",
    description: "Answers ATS application questions and open-ended prompts.",
  },
  onboarding_conversion: {
    label: "Resume LaTeX Conversion",
    description: "Converts uploaded base resumes into the canonical LaTeX template.",
  },
  onboarding_research: {
    label: "Profile Research",
    description: "Extracts verified candidate facts from GitHub, portfolio, and docs.",
  },
};

function formatProviderLabel(provider: CliProvider): string {
  switch (provider) {
    case "codex":
      return "Codex";
    case "claude":
      return "Claude";
    case "agy":
      return "Antigravity";
    default: {
      const _exhaustive: never = provider;
      return _exhaustive;
    }
  }
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

export function ProvidersSettingsPage({
  providers,
  usage,
  isRefreshing,
  busyProvider,
  actionError,
  onRefresh,
  onToggleEnabled,
  onToggleFavoriteModel,
  onLogout,
}: {
  providers: readonly ProviderHealth[];
  usage: readonly ProviderUsageMetric[];
  isRefreshing: boolean;
  busyProvider: CliProvider | null;
  actionError: string | null;
  onRefresh: () => void;
  onToggleEnabled: (provider: CliProvider, enabled: boolean) => void;
  onToggleFavoriteModel: (provider: CliProvider, modelId: string) => void;
  onLogout: (provider: CliProvider) => void;
}) {
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <div>
          <h3 className="text-[13px] font-medium text-foreground">Subscription CLIs</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Manage installed CLI providers, authentication status, and starred models.
          </p>
        </div>
        <ProvidersStep
          providers={providers}
          isRefreshing={isRefreshing}
          busyProvider={busyProvider}
          actionError={actionError}
          compact
          onRefresh={onRefresh}
          onToggleEnabled={onToggleEnabled}
          onToggleFavoriteModel={onToggleFavoriteModel}
          onLogout={onLogout}
        />
      </section>

      <SettingsSection
        title="Usage metrics"
        description="Recorded pipeline runs and token counts across your local database."
      >
        {usage.map((metric) => (
          <SettingsRow
            key={metric.provider}
            label={formatProviderLabel(metric.provider)}
            description={`${formatNumber(metric.inputTokens)} input · ${formatNumber(metric.outputTokens)} output tokens`}
          >
            <div className="flex items-center gap-4 text-xs tabular-nums">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <ProviderIcon provider={metric.provider} className="h-3.5 w-3.5" />
                <span>{formatNumber(metric.runs)} runs</span>
              </div>
              <Badge variant="secondary">{formatNumber(metric.totalTokens)} tokens</Badge>
            </div>
          </SettingsRow>
        ))}
      </SettingsSection>
    </div>
  );
}

export function ModelRoutingSettingsPage({
  routes,
  providers,
  onUpdateRoute,
  onToggleFavoriteModel,
}: {
  routes: readonly StageModelRoute[];
  providers: readonly ProviderHealth[];
  onUpdateRoute: (
    stage: RoutableStage,
    next: { provider: CliProvider; model: string; thinkingLevel: ThinkingLevel },
  ) => void;
  onToggleFavoriteModel: (provider: CliProvider, modelId: string) => void;
}) {
  return (
    <div className="space-y-6">
      <SettingsSection
        title="Stage model routing"
        description="Assign a provider, model, and thinking level for each pipeline stage."
      >
        {routes.map((route) => {
          const meta = STAGE_META[route.stage];
          return (
            <SettingsRow key={route.stage} label={meta.label} description={meta.description}>
              <ModelPickerPopover
                ariaLabel={`Select model for ${meta.label}`}
                value={{
                  provider: route.provider,
                  model: route.model,
                  thinkingLevel: route.thinkingLevel,
                }}
                providers={providers}
                onChange={(next) => onUpdateRoute(route.stage, next)}
                onToggleFavorite={onToggleFavoriteModel}
              />
            </SettingsRow>
          );
        })}
      </SettingsSection>
    </div>
  );
}

export function PromptsSettingsPage({
  prompts,
  isSaving,
  onSavePrompt,
  onResetPrompt,
}: {
  prompts: readonly StagePromptEntry[];
  isSaving: boolean;
  onSavePrompt: (stage: RoutableStage, prompt: string) => void;
  onResetPrompt: (stage: RoutableStage) => void;
}) {
  const [selectedStage, setSelectedStage] = useState<RoutableStage>(
    prompts[0]?.stage ?? "extract_keywords",
  );
  const active = prompts.find((item) => item.stage === selectedStage) ?? prompts[0] ?? null;
  const [draft, setDraft] = useState(active?.prompt ?? "");

  const activePrompt = active?.prompt ?? "";
  useEffect(() => {
    setDraft(activePrompt);
  }, [activePrompt]);

  if (!active) {
    return null;
  }

  const isDirty = draft.trim() !== active.prompt.trim();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {prompts.map((item) => {
          const selected = item.stage === active.stage;
          return (
            <button
              key={item.stage}
              type="button"
              onClick={() => setSelectedStage(item.stage)}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                selected
                  ? "border-primary/50 bg-accent text-foreground"
                  : "border-border bg-card/50 text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              )}
            >
              <span>{item.label}</span>
              {item.isCustom ? (
                <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="Customized" />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card/60">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[13px] font-medium text-foreground">{active.label}</h3>
              <Badge variant={active.isCustom ? "info" : "secondary"}>
                {active.isCustom ? "Customized" : "Default"}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{active.description}</p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={isSaving || !active.isCustom}
              onClick={() => onResetPrompt(active.stage)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset to default
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={isSaving || !isDirty || draft.trim().length === 0}
              onClick={() => onSavePrompt(active.stage, draft)}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Save prompt
            </Button>
          </div>
        </div>

        <textarea
          aria-label={`${active.label} system prompt`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={18}
          spellCheck={false}
          className="w-full resize-y bg-transparent p-4 font-mono text-xs leading-relaxed text-foreground focus:outline-none"
        />
      </div>
    </div>
  );
}
