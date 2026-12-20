import { PROVIDER_LABELS, ProviderIcon } from "@/components/brand/ProviderIcon";
import { ProvidersStep } from "@/components/onboarding/ProvidersStep";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { STAGE_META } from "@/lib/stages";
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
    <div className="space-y-10">
      <section>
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

      <SettingsSection title="Usage">
        {usage.map((metric) => (
          <SettingsRow
            key={metric.provider}
            label={
              <span className="flex items-center gap-2">
                <ProviderIcon provider={metric.provider} className="h-4 w-4" />
                {PROVIDER_LABELS[metric.provider]}
              </span>
            }
          >
            <span
              className="text-xs text-muted-foreground tabular-nums"
              title={`${formatNumber(metric.inputTokens)} input · ${formatNumber(metric.outputTokens)} output tokens`}
            >
              {formatNumber(metric.runs)} runs · {formatNumber(metric.totalTokens)} tokens
            </span>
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
    <div className="flex flex-col gap-1">
      {routes.map((route) => {
        const meta = STAGE_META[route.stage];
        return (
          <SettingsRow key={route.stage} label={meta.label}>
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
    </div>
  );
}

const AUTOSAVE_DELAY_MS = 600;

type PromptSaveStatus = "idle" | "pending" | "saving" | "saved" | "empty" | "error";

export type PromptChange = { stage: RoutableStage; prompt: string | null };

export function PromptsSettingsPage({
  prompts,
  inFlight,
  onSavePrompt,
}: {
  prompts: readonly StagePromptEntry[];
  inFlight: PromptChange | undefined;
  onSavePrompt: (input: PromptChange) => Promise<StagePromptEntry>;
}) {
  const [selectedStage, setSelectedStage] = useState<RoutableStage>(
    prompts[0]?.stage ?? "extract_keywords",
  );
  const active = prompts.find((item) => item.stage === selectedStage) ?? prompts[0] ?? null;
  const activeStage = active?.stage ?? "extract_keywords";
  const activePrompt = active?.prompt ?? "";

  const [draft, setDraft] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<PromptSaveStatus>("idle");
  const pendingSave = useRef<{ timer: number; save: () => Promise<void> } | null>(null);
  const revision = useRef(0);

  const clearPendingSave = useCallback(() => {
    const pending = pendingSave.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingSave.current = null;
    return pending.save;
  }, []);

  const flushPendingSave = useCallback(() => {
    const save = clearPendingSave();
    if (save) void save();
  }, [clearPendingSave]);

  const persistPrompt = async (prompt: string | null) => {
    const edit = revision.current;
    setSaveStatus("saving");
    try {
      await onSavePrompt({ stage: activeStage, prompt });
      if (edit !== revision.current) return;
      if (prompt === null) setDraft(null);
      setSaveStatus(prompt === null ? "idle" : "saved");
    } catch {
      if (edit === revision.current) setSaveStatus("error");
    }
  };

  useEffect(() => flushPendingSave, [flushPendingSave]);

  useEffect(() => {
    if (saveStatus !== "saved") return;
    const timer = window.setTimeout(() => setSaveStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [saveStatus]);

  const handleSelectStage = (stage: RoutableStage) => {
    if (stage === activeStage) return;
    flushPendingSave();
    revision.current++;
    setSelectedStage(stage);
    setDraft(null);
    setSaveStatus("idle");
  };

  const handleDraftChange = (value: string) => {
    revision.current++;
    setDraft(value);
    clearPendingSave();
    if (!value.trim()) {
      setSaveStatus("empty");
      return;
    }
    if (value.trim() === activePrompt.trim() && inFlight?.stage !== activeStage) {
      setSaveStatus("idle");
      return;
    }
    setSaveStatus("pending");
    pendingSave.current = {
      timer: window.setTimeout(flushPendingSave, AUTOSAVE_DELAY_MS),
      save: () => persistPrompt(value),
    };
  };

  const handleReset = () => {
    clearPendingSave();
    revision.current++;
    void persistPrompt(null);
  };

  if (!active) {
    return null;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-1">
        {prompts.map((item) => {
          const selected = item.stage === active.stage;
          return (
            <Button
              key={item.stage}
              variant="ghost"
              size="sm"
              aria-pressed={selected}
              onClick={() => handleSelectStage(item.stage)}
              className={cn(selected && "bg-accent text-foreground")}
            >
              {STAGE_META[item.stage].label}
              {item.isCustom ? (
                <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="Customized" />
              ) : null}
            </Button>
          );
        })}
      </div>

      <div className="overflow-hidden rounded-xl border border-border">
        <PromptMarkdownEditor
          resetKey={active.stage}
          value={draft ?? activePrompt}
          ariaLabel={`${STAGE_META[active.stage].label} system prompt`}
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
                disabled={inFlight?.prompt === null || !active.isCustom}
                onClick={handleReset}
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
