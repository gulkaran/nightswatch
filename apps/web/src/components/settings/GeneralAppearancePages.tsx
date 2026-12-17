import { Button } from "@/components/ui/button";
import {
  DEFAULT_GLASS_OPACITY,
  MAX_GLASS_OPACITY,
  MIN_GLASS_OPACITY,
  applyGlassOpacity,
  applyThemePreference,
} from "@/lib/appearance";
import { cn } from "@/lib/cn";
import type {
  AppSettings,
  DaemonState,
  ThemePreference,
  UpdateAppSettingsRequest,
} from "@nightswatch/shared";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SettingsRow, SettingsSection, SettingsSelect, SettingsToggle } from "./SettingsPrimitives";

const TIMEZONE_OPTIONS = [
  { value: "UTC", label: "UTC" },
  { value: "America/New_York", label: "America / New York (ET)" },
  { value: "America/Chicago", label: "America / Chicago (CT)" },
  { value: "America/Denver", label: "America / Denver (MT)" },
  { value: "America/Los_Angeles", label: "America / Los Angeles (PT)" },
  { value: "America/Toronto", label: "America / Toronto" },
  { value: "Europe/London", label: "Europe / London" },
  { value: "Europe/Berlin", label: "Europe / Berlin" },
  { value: "Asia/Tokyo", label: "Asia / Tokyo" },
  { value: "Asia/Kolkata", label: "Asia / Kolkata" },
] as const;

const LANGUAGE_OPTIONS = [
  { value: "en-US", label: "English (US)" },
  { value: "en-GB", label: "English (UK)" },
  { value: "en-CA", label: "English (Canada)" },
] as const;

function AutoPrepareWarningDialog({
  onConfirm,
  onCancel,
}: {
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  useEffect(() => {
    // Capture Escape before the Settings modal's window listener closes Settings.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [onCancel]);

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onCancel();
        }
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="auto-prepare-warning-title"
        aria-describedby="auto-prepare-warning-body"
        className="dialog-glass w-full max-w-sm space-y-3 rounded-2xl border p-5 text-foreground"
      >
        <h2 id="auto-prepare-warning-title" className="text-[14px] font-medium">
          Turn on Auto Prepare?
        </h2>
        <p id="auto-prepare-warning-body" className="text-xs leading-relaxed text-muted-foreground">
          Nightswatch will prepare every new finding that passes your filter without asking. Each
          preparation tailors a resume and drafts answers with your model providers, so it spends
          LLM usage on every one.
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <Button ref={cancelRef} variant="outline" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" onClick={onConfirm}>
            Turn on Auto Prepare
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function GeneralSettingsPage({
  settings,
  daemonState,
  isSaving,
  onUpdateSettings,
  onUpdateDaemonState,
}: {
  settings: AppSettings;
  daemonState: DaemonState;
  isSaving: boolean;
  onUpdateSettings: (patch: UpdateAppSettingsRequest) => void;
  onUpdateDaemonState: (daemonState: DaemonState) => void;
}) {
  const [confirmingAutoPrepare, setConfirmingAutoPrepare] = useState(false);
  const timezoneOptions = TIMEZONE_OPTIONS.some((opt) => opt.value === settings.timezone)
    ? TIMEZONE_OPTIONS
    : [{ value: settings.timezone, label: settings.timezone }, ...TIMEZONE_OPTIONS];

  return (
    <div className="space-y-6">
      <SettingsSection title="Daemon">
        <SettingsRow
          label="Background work"
          description="Pause or resume all polling, tailoring, and autofill runs. Synced with Mission Control."
        >
          <SettingsToggle
            checked={daemonState === "running"}
            disabled={isSaving}
            ariaLabel="Run background work"
            onChange={(running) => onUpdateDaemonState(running ? "running" : "paused")}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Applications">
        <SettingsRow
          label="Auto Prepare"
          description="Automatically tailor resumes and fill out new applications."
        >
          <SettingsToggle
            checked={settings.autoPrepare}
            disabled={isSaving}
            ariaLabel="Auto Prepare"
            onChange={(autoPrepare) =>
              autoPrepare
                ? setConfirmingAutoPrepare(true)
                : onUpdateSettings({ autoPrepare: false })
            }
          />
        </SettingsRow>

        <SettingsRow
          label="Auto Submit"
          description="Automatically submit completed applications on supported boards. Other boards need your action (use the browser extension to submit answers)."
        >
          <SettingsToggle
            checked={settings.autoSubmit}
            disabled={isSaving}
            ariaLabel="Auto Submit"
            onChange={(autoSubmit) => onUpdateSettings({ autoSubmit })}
          />
        </SettingsRow>
      </SettingsSection>

      {confirmingAutoPrepare ? (
        <AutoPrepareWarningDialog
          onConfirm={() => {
            setConfirmingAutoPrepare(false);
            onUpdateSettings({ autoPrepare: true });
          }}
          onCancel={() => setConfirmingAutoPrepare(false)}
        />
      ) : null}

      <SettingsSection title="Locale">
        <SettingsRow
          label="Time zone"
          description="Used for timestamps, daily submission caps, and scheduled windows."
        >
          <SettingsSelect
            ariaLabel="Time zone"
            value={settings.timezone}
            disabled={isSaving}
            options={timezoneOptions}
            onChange={(timezone) => onUpdateSettings({ timezone })}
          />
        </SettingsRow>

        <SettingsRow
          label="Language"
          description="Default language for generated answers and date formatting."
        >
          <SettingsSelect
            ariaLabel="Language"
            value={settings.language}
            disabled={isSaving}
            options={LANGUAGE_OPTIONS}
            onChange={(language) => onUpdateSettings({ language })}
          />
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}

function ThemePreviewCard({
  theme,
  label,
  selected,
  onSelect,
}: {
  theme: ThemePreference;
  label: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "group flex cursor-pointer flex-col overflow-hidden rounded-xl border p-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected
          ? "border-primary bg-primary/5"
          : "border-border bg-card/60 hover:border-foreground/25",
      )}
    >
      <div className="relative h-24 w-full overflow-hidden rounded-lg border border-border/70">
        {theme === "system" ? (
          <div className="grid h-full grid-cols-2">
            <div className="flex flex-col gap-1.5 bg-zinc-50 p-2.5">
              <div className="h-2 w-10 rounded-full bg-zinc-300" />
              <div className="h-2 w-14 rounded-full bg-zinc-200" />
              <div className="mt-auto h-4 w-full rounded bg-white shadow-2xs" />
            </div>
            <div className="flex flex-col gap-1.5 bg-neutral-950 p-2.5">
              <div className="h-2 w-10 rounded-full bg-neutral-700" />
              <div className="h-2 w-14 rounded-full bg-neutral-800" />
              <div className="mt-auto h-4 w-full rounded bg-neutral-900" />
            </div>
          </div>
        ) : theme === "light" ? (
          <div className="flex h-full bg-zinc-50">
            <div className="w-1/4 border-r border-zinc-200 bg-zinc-100 p-2">
              <div className="h-1.5 w-full rounded-full bg-zinc-300" />
              <div className="mt-1.5 h-1.5 w-3/4 rounded-full bg-zinc-200" />
            </div>
            <div className="flex flex-1 flex-col gap-1.5 p-2.5">
              <div className="h-2 w-16 rounded-full bg-zinc-300" />
              <div className="h-2 w-24 rounded-full bg-zinc-200" />
              <div className="mt-auto flex items-center justify-end rounded bg-white px-2 py-1 shadow-2xs">
                <div className="h-2 w-2 rounded-full bg-blue-500" />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex h-full bg-black">
            <div className="w-1/4 border-r border-white/10 bg-neutral-950 p-2">
              <div className="h-1.5 w-full rounded-full bg-neutral-700" />
              <div className="mt-1.5 h-1.5 w-3/4 rounded-full bg-neutral-800" />
            </div>
            <div className="flex flex-1 flex-col gap-1.5 p-2.5">
              <div className="h-2 w-16 rounded-full bg-neutral-700" />
              <div className="h-2 w-24 rounded-full bg-neutral-800" />
              <div className="mt-auto flex items-center justify-end rounded bg-neutral-900 px-2 py-1">
                <div className="h-2 w-2 rounded-full bg-blue-500" />
              </div>
            </div>
          </div>
        )}
      </div>
      <span className="mt-2 pb-1 text-center text-xs font-medium text-foreground">{label}</span>
    </button>
  );
}

const GLASS_OPACITY_PRESETS = [
  { label: "Glass", value: 45 },
  { label: "Balanced", value: DEFAULT_GLASS_OPACITY },
  { label: "Solid", value: 100 },
] as const;

export function AppearanceSettingsPage({
  settings,
  onUpdateSettings,
}: {
  settings: AppSettings;
  onUpdateSettings: (patch: UpdateAppSettingsRequest) => void;
}) {
  const [draftOpacity, setDraftOpacity] = useState(settings.glassOpacity);

  useEffect(() => {
    setDraftOpacity(settings.glassOpacity);
  }, [settings.glassOpacity]);

  const handleSelectTheme = (theme: ThemePreference) => {
    applyThemePreference(theme);
    onUpdateSettings({ theme });
  };

  const handlePreviewOpacity = (value: number) => {
    setDraftOpacity(value);
    applyGlassOpacity(value);
  };

  const handleCommitOpacity = (value: number) => {
    setDraftOpacity(value);
    applyGlassOpacity(value);
    if (value !== settings.glassOpacity) {
      onUpdateSettings({ glassOpacity: value });
    }
  };

  return (
    <div className="space-y-6">
      <section className="space-y-2.5">
        <h3 className="text-[13px] font-medium text-foreground">Color scheme</h3>
        <div className="grid grid-cols-3 gap-3">
          <ThemePreviewCard
            theme="system"
            label="System"
            selected={settings.theme === "system"}
            onSelect={() => handleSelectTheme("system")}
          />
          <ThemePreviewCard
            theme="light"
            label="Light"
            selected={settings.theme === "light"}
            onSelect={() => handleSelectTheme("light")}
          />
          <ThemePreviewCard
            theme="dark"
            label="Dark"
            selected={settings.theme === "dark"}
            onSelect={() => handleSelectTheme("dark")}
          />
        </div>
      </section>

      <SettingsSection
        title="Surfaces"
        description="Controls translucency across cards, floating panels, dialogs, and dropdowns."
      >
        <SettingsRow
          label="Glass opacity"
          description="Lower values let more background bleed through frosted surfaces; 100% makes them solid."
        >
          <div className="flex items-center gap-3">
            <input
              type="range"
              aria-label="Glass opacity"
              min={MIN_GLASS_OPACITY}
              max={MAX_GLASS_OPACITY}
              step={5}
              value={draftOpacity}
              onChange={(event) => handlePreviewOpacity(Number(event.target.value))}
              onPointerUp={(event) => handleCommitOpacity(Number(event.currentTarget.value))}
              onKeyUp={(event) => handleCommitOpacity(Number(event.currentTarget.value))}
              onBlur={(event) => handleCommitOpacity(Number(event.currentTarget.value))}
              className="h-1.5 w-32 cursor-pointer accent-primary"
            />
            <span className="w-10 text-right font-mono text-xs tabular-nums text-foreground">
              {draftOpacity}%
            </span>
          </div>
        </SettingsRow>
        <SettingsRow
          label="Presets"
          description="Quickly switch between translucent and solid surfaces."
        >
          <div className="flex items-center gap-1.5">
            {GLASS_OPACITY_PRESETS.map((preset) => {
              const active = draftOpacity === preset.value;
              return (
                <button
                  key={preset.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleCommitOpacity(preset.value)}
                  className={cn(
                    "cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-primary/40 bg-primary/10 text-foreground"
                      : "border-border bg-secondary/60 text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}

export function NotificationsSettingsPage({
  settings,
  isSaving,
  onUpdateSettings,
}: {
  settings: AppSettings;
  isSaving: boolean;
  onUpdateSettings: (patch: UpdateAppSettingsRequest) => void;
}) {
  return (
    <div className="space-y-6">
      <SettingsSection
        title="Alert rules"
        description="Minimal alerts only. Email alerts and daily/weekly recaps are intentionally disabled."
      >
        <SettingsRow
          label="Needs Your Input blockers (Linq)"
          description="Send an iMessage alert via Linq when an application pauses for approval or hits a blocker."
        >
          <SettingsToggle
            checked={settings.notifications.applicationNeedsInput}
            disabled={isSaving}
            ariaLabel="Send Linq alerts for Needs Your Input blockers"
            onChange={(applicationNeedsInput) =>
              onUpdateSettings({ notifications: { applicationNeedsInput } })
            }
          />
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}
