import { ConnectionIcon } from "@/components/brand/ConnectionIcon";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, inputVariants } from "@/components/ui/input";
import { queryKeys, setConnectionSecret, testGmailConnection } from "@/lib/api";
import { cn } from "@/lib/cn";
import type {
  AppSettings,
  ConnectionSecretsStatus,
  GmailConnectionConfig,
  MissionControlResponse,
  ScheduleDay,
  ScheduleWindow,
  SettingsResponse,
  UpdateAppSettingsRequest,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { ExtensionPairingSection } from "./ExtensionPairingSection";
import { JobBoardsSection } from "./JobBoardsSection";
import { LinqConnectionSection } from "./LinqConnectionSection";
import { MobilePairingSection } from "./MobilePairingSection";
import { SettingsField, SettingsRow, SettingsSection, SettingsToggle } from "./SettingsPrimitives";

const SCHEDULE_DAYS: readonly { value: ScheduleDay; label: string }[] = [
  { value: "mon", label: "M" },
  { value: "tue", label: "T" },
  { value: "wed", label: "W" },
  { value: "thu", label: "T" },
  { value: "fri", label: "F" },
  { value: "sat", label: "S" },
  { value: "sun", label: "S" },
];

export function SchedulesSettingsPage({
  settings,
  isSaving,
  onUpdateSettings,
}: {
  settings: AppSettings;
  isSaving: boolean;
  onUpdateSettings: (patch: UpdateAppSettingsRequest) => void;
}) {
  const windows = settings.schedules;
  const setWindows = (update: (items: ScheduleWindow[]) => ScheduleWindow[]) =>
    onUpdateSettings({ schedules: update(windows) });

  const addWindow = () => {
    const next: ScheduleWindow = {
      id: `sched-${Date.now()}`,
      name: "Night Mode",
      kind: "recurring",
      days: ["mon", "tue", "wed", "thu", "fri"],
      date: null,
      startTime: "22:00",
      endTime: "07:00",
      timezone: settings.timezone,
      enabled: true,
    };
    const updated = [...windows, next];
    onUpdateSettings({ schedules: updated });
  };

  const updateWindow = (id: string, patch: Partial<ScheduleWindow>) => {
    setWindows((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const toggleDay = (id: string, day: ScheduleDay) => {
    setWindows((prev) =>
      prev.map((item) => {
        if (item.id !== id) {
          return item;
        }
        const exists = item.days.includes(day);
        const days = exists ? item.days.filter((d) => d !== day) : [...item.days, day];
        return { ...item, days };
      }),
    );
  };

  const removeWindow = (id: string) => {
    const updated = windows.filter((item) => item.id !== id);
    onUpdateSettings({ schedules: updated });
  };

  return (
    <div className="space-y-4">
      <SettingsSection title="Night Mode">
        <SettingsRow label="Poll only inside windows">
          <SettingsToggle
            checked={settings.schedulesEnabled}
            disabled={isSaving}
            ariaLabel="Enable schedules"
            onChange={(schedulesEnabled) => onUpdateSettings({ schedulesEnabled })}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title="Windows"
        action={
          <Button variant="ghost" size="sm" onClick={addWindow}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add
          </Button>
        }
      >
        {windows.length === 0 ? (
          <p className="py-1 text-[13px] text-muted-foreground">No windows</p>
        ) : (
          windows.map((win) => (
            <div key={win.id} className="space-y-2 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Input
                  variant="ghost"
                  value={win.name}
                  aria-label="Window name"
                  onChange={(event) => updateWindow(win.id, { name: event.target.value })}
                  className="w-48"
                />
                <div className="flex items-center gap-2">
                  <SettingsToggle
                    checked={win.enabled}
                    ariaLabel={`Enable ${win.name}`}
                    onChange={(enabled) => updateWindow(win.id, { enabled })}
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete ${win.name}`}
                    onClick={() => removeWindow(win.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                  {SCHEDULE_DAYS.map((day) => {
                    const active = win.days.includes(day.value);
                    return (
                      <Button
                        key={day.value}
                        variant="ghost"
                        size="icon-sm"
                        aria-pressed={active}
                        onClick={() => toggleDay(win.id, day.value)}
                        className={cn(active && "bg-accent text-foreground")}
                      >
                        {day.label}
                      </Button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="time"
                    aria-label="Start time"
                    value={win.startTime}
                    onChange={(event) => updateWindow(win.id, { startTime: event.target.value })}
                    className={inputVariants({
                      variant: "subtle",
                      size: "default",
                      className: "w-auto",
                    })}
                  />
                  <span>to</span>
                  <input
                    type="time"
                    aria-label="End time"
                    value={win.endTime}
                    onChange={(event) => updateWindow(win.id, { endTime: event.target.value })}
                    className={inputVariants({
                      variant: "subtle",
                      size: "default",
                      className: "w-auto",
                    })}
                  />
                </div>
              </div>
            </div>
          ))
        )}
      </SettingsSection>
    </div>
  );
}

function CompanyLogosSection({ logoDevKeySaved }: { logoDevKeySaved: boolean }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const keyMutation = useMutation({
    mutationFn: (value: string | null) => setConnectionSecret("logo_dev", value),
    onSuccess: ({ connectionSecrets, logoVersion }) => {
      setDraft("");
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
        prev ? { ...prev, connectionSecrets, logoVersion } : prev,
      );
      queryClient.setQueryData<MissionControlResponse>(queryKeys.missionControl, (prev) =>
        prev ? { ...prev, logoVersion } : prev,
      );
    },
  });

  const handleSave = () => {
    const value = draft.trim();
    if (value.length > 0) {
      keyMutation.mutate(value);
    }
  };

  return (
    <SettingsSection
      title="Company logos"
      icon={<ConnectionIcon brand="logo_dev" />}
      action={
        <a
          href="https://www.logo.dev/dashboard/api-keys"
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          Get a key
        </a>
      }
    >
      <SettingsRow label="logo.dev key">
        <Input
          id="conn-logo-dev-key"
          variant="subtle"
          type="password"
          autoComplete="off"
          aria-label="logo.dev publishable key"
          value={draft}
          disabled={keyMutation.isPending}
          onBlur={handleSave}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={logoDevKeySaved ? "Saved" : "pk_..."}
          className="w-60"
        />
        {logoDevKeySaved ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={keyMutation.isPending}
            onClick={() => keyMutation.mutate(null)}
          >
            Clear
          </Button>
        ) : null}
      </SettingsRow>
      {keyMutation.error ? (
        <p className="text-xs text-error-foreground" role="alert">
          {keyMutation.error.message}
        </p>
      ) : null}
    </SettingsSection>
  );
}

function getGmailBadgeMeta(
  gmail: GmailConnectionConfig,
  appPasswordSaved: boolean,
): { label: string; variant: "matched" | "missing" | "secondary" } {
  if (gmail.status === "connected") {
    return { label: "Connected", variant: "matched" };
  }
  if (gmail.status === "error") {
    return { label: "Error", variant: "missing" };
  }
  if (gmail.enabled && appPasswordSaved) {
    return { label: "Configured", variant: "matched" };
  }
  return { label: "Disconnected", variant: "secondary" };
}

function GmailConnectionSection({
  gmail,
  appPasswordSaved,
  onChange,
  onPersistGmail,
}: {
  gmail: GmailConnectionConfig;
  appPasswordSaved: boolean;
  onChange: (updater: (prev: GmailConnectionConfig) => GmailConnectionConfig) => void;
  onPersistGmail: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const [passwordDraft, setPasswordDraft] = useState("");

  const secretMutation = useMutation({
    mutationFn: async (value: string | null) => {
      if (value !== null) {
        await onPersistGmail();
      }
      return setConnectionSecret("gmail_app_password", value);
    },
    onSuccess: ({ connectionSecrets }) => {
      setPasswordDraft("");
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
        prev ? { ...prev, connectionSecrets } : prev,
      );
    },
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      await onPersistGmail();
      return testGmailConnection();
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
    },
  });

  const badge = getGmailBadgeMeta(gmail, appPasswordSaved);

  const handleSavePassword = () => {
    const value = passwordDraft.replace(/\s/g, "");
    if (value.length === 16) {
      secretMutation.mutate(value);
    }
  };

  return (
    <SettingsSection
      title="Gmail"
      icon={<ConnectionIcon brand="gmail" />}
      status={<Badge variant={badge.variant}>{badge.label}</Badge>}
      action={
        <SettingsToggle
          checked={gmail.enabled}
          ariaLabel="Enable Gmail IMAP"
          onChange={(enabled) => onChange((prev) => ({ ...prev, enabled }))}
        />
      }
    >
      <div className="grid grid-cols-1 gap-x-6 gap-y-4 py-1 sm:grid-cols-4">
        <SettingsField label="Gmail address" htmlFor="conn-gmail-email" className="sm:col-span-2">
          <Input
            id="conn-gmail-email"
            variant="subtle"
            type="email"
            value={gmail.email}
            onChange={(event) => onChange((prev) => ({ ...prev, email: event.target.value }))}
            placeholder="you@gmail.com"
          />
        </SettingsField>
        <SettingsField label="IMAP host" htmlFor="conn-gmail-host">
          <Input
            id="conn-gmail-host"
            variant="subtle"
            value={gmail.imapHost}
            onChange={(event) => onChange((prev) => ({ ...prev, imapHost: event.target.value }))}
            onBlur={() =>
              onChange((prev) => ({
                ...prev,
                imapHost: prev.imapHost.trim() || "imap.gmail.com",
              }))
            }
            placeholder="imap.gmail.com"
          />
        </SettingsField>
        <SettingsField label="IMAP port" htmlFor="conn-gmail-port">
          <Input
            id="conn-gmail-port"
            variant="subtle"
            type="number"
            value={String(gmail.imapPort)}
            onChange={(event) =>
              onChange((prev) => ({ ...prev, imapPort: Number(event.target.value) || 993 }))
            }
          />
        </SettingsField>
        <div className="space-y-1.5 sm:col-span-4">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="conn-gmail-app-password"
              className="text-[13px] font-medium text-foreground"
            >
              App Password
            </label>
            <a
              href="https://myaccount.google.com/apppasswords"
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              Create one
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="conn-gmail-app-password"
              variant="subtle"
              type="password"
              autoComplete="off"
              value={passwordDraft}
              disabled={secretMutation.isPending}
              onBlur={handleSavePassword}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
              onChange={(event) => setPasswordDraft(event.target.value)}
              placeholder={appPasswordSaved ? "Saved" : "xxxx xxxx xxxx xxxx"}
              className="min-w-0 flex-1"
            />
            {appPasswordSaved ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={secretMutation.isPending}
                onClick={() => secretMutation.mutate(null)}
              >
                Clear
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              disabled={
                testMutation.isPending || secretMutation.isPending || !!passwordDraft.trim()
              }
              onClick={() => testMutation.mutate()}
            >
              {testMutation.isPending ? "Testing..." : "Test"}
            </Button>
          </div>
        </div>
      </div>
      {secretMutation.error ? (
        <p className="text-xs text-error-foreground" role="alert">
          {secretMutation.error.message}
        </p>
      ) : testMutation.error ? (
        <p className="text-xs text-error-foreground" role="alert">
          {testMutation.error.message}
        </p>
      ) : testMutation.data ? (
        <p
          className={cn(
            "text-xs",
            testMutation.data.ok ? "text-success-foreground" : "text-error-foreground",
          )}
          role={testMutation.data.ok ? "status" : "alert"}
        >
          {testMutation.data.message}
        </p>
      ) : gmail.error ? (
        <p className="text-xs text-error-foreground" role="alert">
          {gmail.error}
        </p>
      ) : null}
    </SettingsSection>
  );
}

export function ConnectionsSettingsPage({
  settings,
  connectionSecrets,
  isSaving,
  onUpdateLinq,
  persistGmailDraft,
  onUpdateSettings,
}: {
  settings: AppSettings;
  connectionSecrets: ConnectionSecretsStatus;
  isSaving: boolean;
  onUpdateLinq: (patch: UpdateAppSettingsRequest) => void;
  persistGmailDraft: () => Promise<void>;
  onUpdateSettings: (patch: UpdateAppSettingsRequest) => void;
}) {
  const { gmail } = settings.connections;
  const setGmail = (update: (value: GmailConnectionConfig) => GmailConnectionConfig) =>
    onUpdateSettings({ connections: { gmail: update(gmail) } });

  return (
    <div className="space-y-4">
      <GmailConnectionSection
        gmail={gmail}
        appPasswordSaved={connectionSecrets.gmail_app_password}
        onChange={setGmail}
        onPersistGmail={persistGmailDraft}
      />

      <LinqConnectionSection
        linq={settings.connections.linq}
        keySaved={connectionSecrets.linq_api_key}
        isSaving={isSaving}
        onChange={(linq) => onUpdateLinq({ connections: { linq } })}
      />

      <ExtensionPairingSection />

      <MobilePairingSection />

      <CompanyLogosSection logoDevKeySaved={connectionSecrets.logo_dev} />

      <JobBoardsSection />
    </div>
  );
}
