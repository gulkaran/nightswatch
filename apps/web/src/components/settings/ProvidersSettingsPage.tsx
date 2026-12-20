import { ProvidersStep } from "@/components/onboarding/ProvidersStep";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { STAGE_META } from "@/lib/stages";
import type {
  CliProvider,
  ProviderHealth,
  RoutableStage,
  StageModelRoute,
  StagePromptEntry,
  ThinkingLevel,
} from "@nightswatch/shared";
import { Check, ChevronRight, Loader2, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ModelPickerPopover } from "./ModelPickerPopover";
import { PromptMarkdownEditor } from "./PromptMarkdownEditor";
import { SettingsCard, SettingsSection } from "./SettingsPrimitives";

const AUTOSAVE_DELAY_MS = 600;

type PromptSaveStatus = "idle" | "pending" | "saving" | "saved" | "empty" | "error";

export type PromptChange = { stage: RoutableStage; prompt: string | null };

type RouteChoice = { provider: CliProvider; model: string; thinkingLevel: ThinkingLevel };

/** Providers, then each stage's model route with its system prompt one click away. */
export function ProvidersSettingsPage({
  providers,
  routes,
  prompts,
  promptInFlight,
  isRefreshing,
  busyProvider,
  actionError,
  onRefresh,
  onToggleEnabled,
  onToggleFavoriteModel,
  onLogout,
  onUpdateRoute,
  onSavePrompt,
}: {
  providers: readonly ProviderHealth[];
  routes: readonly StageModelRoute[];
  prompts: readonly StagePromptEntry[];
  promptInFlight: PromptChange | undefined;
  isRefreshing: boolean;
  busyProvider: CliProvider | null;
  actionError: string | null;
  onRefresh: () => void;
  onToggleEnabled: (provider: CliProvider, enabled: boolean) => void;
  onToggleFavoriteModel: (provider: CliProvider, modelId: string) => void;
  onLogout: (provider: CliProvider) => void;
  onUpdateRoute: (stage: RoutableStage, next: RouteChoice) => void;
  onSavePrompt: (input: PromptChange) => Promise<StagePromptEntry>;
}) {
  const [openStage, setOpenStage] = useState<RoutableStage | null>(null);

  return (
    <div className="space-y-4">
      <SettingsCard>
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
      </SettingsCard>

      <SettingsSection title="Model routing">
        <div className="-mx-2 divide-y divide-border">
          {routes.map((route) => {
            const meta = STAGE_META[route.stage];
            const prompt = prompts.find((entry) => entry.stage === route.stage);
            const open = openStage === route.stage;
            return (
              <div key={route.stage}>
                <div className="flex min-h-12 items-center gap-3 px-2 py-1.5">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`stage-prompt-${route.stage}`}
                    onClick={() => setOpenStage(open ? null : route.stage)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1 text-left text-[13px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronRight
                      className={cn(
                        "size-3.5 shrink-0 text-icon-muted transition-transform duration-150",
                        open && "rotate-90",
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate">{meta.label}</span>
                  </button>
                  {prompt?.isCustom ? (
                    <span className="shrink-0 rounded-full bg-primary/12 px-1.5 py-px text-3xs font-medium text-primary">
                      Custom prompt
                    </span>
                  ) : null}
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
                </div>
                {open && prompt ? (
                  <div id={`stage-prompt-${route.stage}`} className="px-2 pb-3">
                    <StagePromptEditor
                      entry={prompt}
                      inFlight={promptInFlight}
                      onSavePrompt={onSavePrompt}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </SettingsSection>
    </div>
  );
}

/** One stage's system prompt in a Markdown editor that saves as you type. */
function StagePromptEditor({
  entry,
  inFlight,
  onSavePrompt,
}: {
  entry: StagePromptEntry;
  inFlight: PromptChange | undefined;
  onSavePrompt: (input: PromptChange) => Promise<StagePromptEntry>;
}) {
  const { stage, prompt: savedPrompt } = entry;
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
      await onSavePrompt({ stage, prompt });
      if (edit !== revision.current) return;
      if (prompt === null) setDraft(null);
      setSaveStatus(prompt === null ? "idle" : "saved");
    } catch {
      if (edit === revision.current) setSaveStatus("error");
    }
  };

  // Collapsing the row unmounts the editor, so save any pending edit first.
  useEffect(() => flushPendingSave, [flushPendingSave]);

  useEffect(() => {
    if (saveStatus !== "saved") return;
    const timer = window.setTimeout(() => setSaveStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [saveStatus]);

  const handleDraftChange = (value: string) => {
    revision.current++;
    setDraft(value);
    clearPendingSave();
    if (!value.trim()) {
      setSaveStatus("empty");
      return;
    }
    if (value.trim() === savedPrompt.trim() && inFlight?.stage !== stage) {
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

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background/60">
      <PromptMarkdownEditor
        resetKey={stage}
        value={draft ?? savedPrompt}
        ariaLabel={`${STAGE_META[stage].label} system prompt`}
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
              disabled={inFlight?.prompt === null || !entry.isCustom}
              onClick={handleReset}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset to default
            </Button>
          </>
        }
      />
    </div>
  );
}
