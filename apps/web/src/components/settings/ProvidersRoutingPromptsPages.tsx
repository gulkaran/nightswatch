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
import { Check, Loader2, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ModelPickerPopover } from "./ModelPickerPopover";
import { PromptMarkdownEditor } from "./PromptMarkdownEditor";
import { SettingsRow, SettingsSection } from "./SettingsPrimitives";

const STAGE_META: Readonly<Record<RoutableStage, { label: string; description: string }>> = {
  extract_keywords: {
    label: "Keyword Extraction",
    description: "Fast model to highlight matched and missing skills on each posting.",
  },
  rank_findings: {
    label: "Rank Findings",
    description: "Orders one company's findings by fit from their extracted keywords.",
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

const AUTOSAVE_DELAY_MS = 600;

type PromptSaveStatus = "idle" | "pending" | "saving" | "saved" | "empty" | "error";

export function PromptsSettingsPage({
  prompts,
  isResetting,
  onSavePrompt,
  onResetPrompt,
}: {
  prompts: readonly StagePromptEntry[];
  isResetting: boolean;
  onSavePrompt: (stage: RoutableStage, prompt: string) => Promise<StagePromptEntry>;
  onResetPrompt: (stage: RoutableStage) => Promise<StagePromptEntry>;
}) {
  const [selectedStage, setSelectedStage] = useState<RoutableStage>(
    prompts[0]?.stage ?? "extract_keywords",
  );
  const active = prompts.find((item) => item.stage === selectedStage) ?? prompts[0] ?? null;
  const activeStage = active?.stage ?? "extract_keywords";
  const activePrompt = active?.prompt ?? "";

  const [draft, setDraft] = useState(activePrompt);
  const [saveStatus, setSaveStatus] = useState<PromptSaveStatus>("idle");

  const debounceTimerRef = useRef<number | null>(null);
  const savedBadgeTimerRef = useRef<number | null>(null);
  const lastPersistedRef = useRef<{ stage: RoutableStage; prompt: string }>({
    stage: activeStage,
    prompt: activePrompt,
  });
  const latestDraftRef = useRef<{ stage: RoutableStage; prompt: string }>({
    stage: activeStage,
    prompt: activePrompt,
  });

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const persistPrompt = useCallback(
    async (stage: RoutableStage, promptText: string) => {
      const trimmed = promptText.trim();
      if (trimmed.length === 0) {
        setSaveStatus("empty");
        return;
      }
      if (
        lastPersistedRef.current.stage === stage &&
        lastPersistedRef.current.prompt.trim() === trimmed
      ) {
        return;
      }

      setSaveStatus("saving");
      try {
        const entry = await onSavePrompt(stage, promptText);
        if (lastPersistedRef.current.stage === stage) {
          lastPersistedRef.current = { stage, prompt: entry.prompt };
        }
        if (
          latestDraftRef.current.stage === stage &&
          latestDraftRef.current.prompt.trim() === trimmed
        ) {
          setSaveStatus("saved");
          if (savedBadgeTimerRef.current !== null) {
            window.clearTimeout(savedBadgeTimerRef.current);
          }
          savedBadgeTimerRef.current = window.setTimeout(() => {
            setSaveStatus((prev) => (prev === "saved" ? "idle" : prev));
          }, 1800);
        }
      } catch {
        setSaveStatus("error");
      }
    },
    [onSavePrompt],
  );

  const flushPendingSave = useCallback(() => {
    clearDebounce();
    const { stage, prompt } = latestDraftRef.current;
    if (
      prompt.trim().length > 0 &&
      (lastPersistedRef.current.stage !== stage ||
        lastPersistedRef.current.prompt.trim() !== prompt.trim())
    ) {
      void persistPrompt(stage, prompt);
    }
  }, [clearDebounce, persistPrompt]);

  useEffect(() => {
    return () => {
      flushPendingSave();
      if (savedBadgeTimerRef.current !== null) {
        window.clearTimeout(savedBadgeTimerRef.current);
      }
    };
  }, [flushPendingSave]);

  const handleSelectStage = (nextStage: RoutableStage) => {
    if (nextStage === activeStage) {
      return;
    }
    flushPendingSave();
    const nextEntry = prompts.find((item) => item.stage === nextStage);
    const nextPrompt = nextEntry?.prompt ?? "";
    setSelectedStage(nextStage);
    setDraft(nextPrompt);
    setSaveStatus("idle");
    lastPersistedRef.current = { stage: nextStage, prompt: nextPrompt };
    latestDraftRef.current = { stage: nextStage, prompt: nextPrompt };
  };

  const handleDraftChange = (nextValue: string) => {
    setDraft(nextValue);
    latestDraftRef.current = { stage: activeStage, prompt: nextValue };
    clearDebounce();

    if (nextValue.trim().length === 0) {
      setSaveStatus("empty");
      return;
    }

    if (
      lastPersistedRef.current.stage === activeStage &&
      lastPersistedRef.current.prompt.trim() === nextValue.trim()
    ) {
      setSaveStatus("idle");
      return;
    }

    setSaveStatus("pending");
    const targetStage = activeStage;
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void persistPrompt(targetStage, nextValue);
    }, AUTOSAVE_DELAY_MS);
  };

  const handleReset = async () => {
    clearDebounce();
    const entry = await onResetPrompt(activeStage);
    setDraft(entry.prompt);
    lastPersistedRef.current = { stage: activeStage, prompt: entry.prompt };
    latestDraftRef.current = { stage: activeStage, prompt: entry.prompt };
    setSaveStatus("idle");
  };

  if (!active) {
    return null;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {prompts.map((item) => {
          const selected = item.stage === active.stage;
          return (
            <button
              key={item.stage}
              type="button"
              onClick={() => handleSelectStage(item.stage)}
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
        <PromptMarkdownEditor
          resetKey={active.stage}
          value={draft}
          ariaLabel={`${active.label} system prompt`}
          onChange={handleDraftChange}
          onBlur={flushPendingSave}
          toolbarRight={
            <>
              <span
                aria-live="polite"
                className={cn(
                  "inline-flex items-center gap-1 text-[11px] transition-opacity",
                  saveStatus === "idle" && "opacity-0",
                  saveStatus === "pending" && "text-muted-foreground",
                  saveStatus === "saving" && "text-muted-foreground",
                  saveStatus === "saved" && "text-success-foreground",
                  saveStatus === "empty" && "text-warning-foreground",
                  saveStatus === "error" && "text-error-foreground",
                )}
              >
                {saveStatus === "saving" ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    Saving…
                  </>
                ) : saveStatus === "saved" ? (
                  <>
                    <Check className="h-3 w-3" aria-hidden="true" />
                    Saved
                  </>
                ) : saveStatus === "pending" ? (
                  "Unsaved…"
                ) : saveStatus === "empty" ? (
                  "Cannot be empty"
                ) : saveStatus === "error" ? (
                  "Save failed"
                ) : null}
              </span>

              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px]"
                disabled={isResetting || !active.isCustom}
                onClick={() => void handleReset()}
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Reset to default
              </Button>
            </>
          }
        />
      </div>
    </div>
  );
}
