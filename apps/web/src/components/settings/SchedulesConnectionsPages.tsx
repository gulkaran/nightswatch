import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { queryKeys, setConnectionSecret, testGmailConnection, updateAppSettings } from "@/lib/api";
import { cn } from "@/lib/cn";
import type {
  AppSettings,
  CandidateProfile,
  ConnectionSecretsStatus,
  GmailConnectionConfig,
  ScheduleDay,
  ScheduleWindow,
  SettingsResponse,
  UpdateAppSettingsRequest,
} from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Globe, ImageIcon, Mail, MessageSquare, Plus, Save, Trash2 } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { ExtensionPairingSection } from "./ExtensionPairingSection";
import { JobBoardsSection } from "./JobBoardsSection";
import { SettingsRow, SettingsSection, SettingsToggle } from "./SettingsPrimitives";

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
  const [windows, setWindows] = useState<ScheduleWindow[]>(settings.schedules);

  useEffect(() => {
    setWindows(settings.schedules);
  }, [settings.schedules]);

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
    setWindows(updated);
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
    setWindows(updated);
    onUpdateSettings({ schedules: updated });
  };

  return (
    <div className="space-y-6">
      <SettingsSection title="Schedules & Night Mode">
        <SettingsRow
          label="Enable schedules"
          description="When enabled, Nightswatch polls boards only inside active time windows. Global Pause still acts as a kill-switch."
        >
          <SettingsToggle
            checked={settings.schedulesEnabled}
            disabled={isSaving}
            ariaLabel="Enable schedules"
            onChange={(schedulesEnabled) => onUpdateSettings({ schedulesEnabled })}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title="Work windows"
        description="Configure recurring windows or one-time sessions for polling."
        action={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={addWindow}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add window
            </Button>
            <Button
              size="sm"
              disabled={isSaving}
              onClick={() => onUpdateSettings({ schedules: windows })}
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Save
            </Button>
          </div>
        }
      >
        {windows.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-muted-foreground">
            No schedule windows configured yet. Add one to automate Night Mode.
          </div>
        ) : (
          windows.map((win) => (
            <div key={win.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Input
                  size="sm"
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
                      <button
                        key={day.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleDay(win.id, day.value)}
                        className={cn(
                          "flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border text-2xs font-medium transition-colors",
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-card text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {day.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="time"
                    aria-label="Start time"
                    value={win.startTime}
                    onChange={(event) => updateWindow(win.id, { startTime: event.target.value })}
                    className="h-7 rounded-md border border-border bg-card px-2 text-xs text-foreground dark:bg-muted"
                  />
                  <span>to</span>
                  <input
                    type="time"
                    aria-label="End time"
                    value={win.endTime}
                    onChange={(event) => updateWindow(win.id, { endTime: event.target.value })}
                    className="h-7 rounded-md border border-border bg-card px-2 text-xs text-foreground dark:bg-muted"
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
    },
  });

  const handleSave = (event: FormEvent) => {
    event.preventDefault();
    const value = draft.trim();
    if (value.length > 0) {
      keyMutation.mutate(value);
    }
  };

  return (
    <SettingsSection
      title="Company logos"
      description="Nightswatch fetches company logos on this server and caches them. Hunter needs no key. A logo.dev key finds logos for more companies."
    >
      <SettingsRow
        label="Logo provider"
        description={
          logoDevKeySaved
            ? "Tries logo.dev first, then Hunter, then the company site's favicon."
            : "Tries Hunter first, then the company site's favicon."
        }
      >
        <div className="flex items-center gap-2.5">
          <ImageIcon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Badge variant={logoDevKeySaved ? "matched" : "secondary"}>
            {logoDevKeySaved ? "Using logo.dev" : "Using Hunter (free)"}
          </Badge>
        </div>
      </SettingsRow>

      <form className="space-y-2 px-4 py-3" onSubmit={handleSave}>
        <label htmlFor="conn-logo-dev-key" className="text-xs font-medium text-foreground">
          logo.dev publishable key
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="conn-logo-dev-key"
            size="sm"
            type="password"
            autoComplete="off"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={logoDevKeySaved ? "Key saved. Paste a new key to replace it." : "pk_..."}
            className="min-w-0 flex-1"
          />
          <Button size="sm" type="submit" disabled={keyMutation.isPending || draft.trim() === ""}>
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Save
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={keyMutation.isPending || !logoDevKeySaved}
            onClick={() => keyMutation.mutate(null)}
          >
            Clear
          </Button>
        </div>
        <p className="text-2xs text-muted-foreground">
          Create a publishable key on the{" "}
          <a
            href="https://www.logo.dev/dashboard/api-keys"
            target="_blank"
            rel="noreferrer"
            className="text-foreground underline underline-offset-2"
          >
            logo.dev API keys page
          </a>
          . The key stays on this server and is never shown again.
        </p>
        {keyMutation.error ? (
          <p className="text-xs text-error-foreground" role="alert">
            {keyMutation.error.message}
          </p>
        ) : null}
      </form>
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
      const pendingPassword = passwordDraft.trim();
      if (pendingPassword.length > 0) {
        const { connectionSecrets } = await setConnectionSecret(
          "gmail_app_password",
          pendingPassword,
        );
        setPasswordDraft("");
        queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
          prev ? { ...prev, connectionSecrets } : prev,
        );
      }
      return testGmailConnection();
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
    },
  });

  const badge = getGmailBadgeMeta(gmail, appPasswordSaved);

  const handleSavePassword = (event: FormEvent) => {
    event.preventDefault();
    const value = passwordDraft.trim();
    if (value.length > 0) {
      secretMutation.mutate(value);
    }
  };

  return (
    <SettingsSection title="Gmail (IMAP)">
      <SettingsRow
        label="Recruiting email feed & verification codes"
        description="Links recruiting replies to applications, advances stages automatically, and fetches ATS verification codes."
      >
        <div className="flex items-center gap-2.5">
          <Mail className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <Badge variant={badge.variant}>{badge.label}</Badge>
          <SettingsToggle
            checked={gmail.enabled}
            ariaLabel="Enable Gmail IMAP"
            onChange={(enabled) => onChange((prev) => ({ ...prev, enabled }))}
          />
        </div>
      </SettingsRow>

      <div className="space-y-1.5 px-4 py-3 text-xs text-muted-foreground">
        <p className="text-foreground">
          Gmail IMAP uses a Google App Password, not Sign in with Google.
        </p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>Turn on 2-Step Verification in your Google Account.</li>
          <li>
            Create an App Password named Nightswatch at{" "}
            <a
              href="https://myaccount.google.com/apppasswords"
              target="_blank"
              rel="noreferrer"
              className="text-foreground underline underline-offset-2"
            >
              myaccount.google.com/apppasswords
            </a>
            .
          </li>
          <li>
            Enter your Gmail address, save the 16-character App Password, then test the connection.
          </li>
        </ul>
      </div>

      <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-4">
        <div className="space-y-1 sm:col-span-2">
          <label htmlFor="conn-gmail-email" className="text-xs font-medium text-foreground">
            Gmail address
          </label>
          <Input
            id="conn-gmail-email"
            size="sm"
            type="email"
            value={gmail.email}
            onChange={(event) => onChange((prev) => ({ ...prev, email: event.target.value }))}
            placeholder="you@gmail.com"
          />
        </div>
        <div className="space-y-1">
          <label htmlFor="conn-gmail-host" className="text-xs font-medium text-foreground">
            IMAP host
          </label>
          <Input
            id="conn-gmail-host"
            size="sm"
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
        </div>
        <div className="space-y-1">
          <label htmlFor="conn-gmail-port" className="text-xs font-medium text-foreground">
            IMAP port
          </label>
          <Input
            id="conn-gmail-port"
            size="sm"
            type="number"
            value={String(gmail.imapPort)}
            onChange={(event) =>
              onChange((prev) => ({ ...prev, imapPort: Number(event.target.value) || 993 }))
            }
          />
        </div>
      </div>

      <form className="space-y-2 px-4 py-3" onSubmit={handleSavePassword}>
        <div className="flex items-center gap-2">
          <label htmlFor="conn-gmail-app-password" className="text-xs font-medium text-foreground">
            App Password
          </label>
          {appPasswordSaved ? <Badge variant="matched">Saved</Badge> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="conn-gmail-app-password"
            size="sm"
            type="password"
            autoComplete="off"
            value={passwordDraft}
            onChange={(event) => setPasswordDraft(event.target.value)}
            placeholder={
              appPasswordSaved
                ? "Saved — enter a new App Password to replace"
                : "xxxx xxxx xxxx xxxx"
            }
            className="min-w-0 flex-1"
          />
          <Button
            size="sm"
            type="submit"
            disabled={secretMutation.isPending || passwordDraft.trim() === ""}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Save
          </Button>
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={secretMutation.isPending || !appPasswordSaved}
            onClick={() => secretMutation.mutate(null)}
          >
            Clear
          </Button>
        </div>
        {secretMutation.error ? (
          <p className="text-xs text-error-foreground" role="alert">
            {secretMutation.error.message}
          </p>
        ) : null}
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1 text-xs">
          {testMutation.error ? (
            <p className="text-error-foreground" role="alert">
              {testMutation.error.message}
            </p>
          ) : testMutation.data ? (
            <p
              className={testMutation.data.ok ? "text-success-foreground" : "text-error-foreground"}
              role={testMutation.data.ok ? "status" : "alert"}
            >
              {testMutation.data.message}
            </p>
          ) : gmail.error ? (
            <p className="text-error-foreground" role="alert">
              {gmail.error}
            </p>
          ) : (
            <p className="text-muted-foreground">
              Save your Gmail address and App Password, then test the IMAP login.
            </p>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          type="button"
          disabled={testMutation.isPending}
          onClick={() => testMutation.mutate()}
        >
          {testMutation.isPending ? "Testing..." : "Test connection"}
        </Button>
      </div>
    </SettingsSection>
  );
}

export function ConnectionsSettingsPage({
  settings,
  connectionSecrets,
  profile,
  isSaving,
  onUpdateSettings,
}: {
  settings: AppSettings;
  connectionSecrets: ConnectionSecretsStatus;
  profile: CandidateProfile | null;
  isSaving: boolean;
  onUpdateSettings: (patch: UpdateAppSettingsRequest) => void;
}) {
  const queryClient = useQueryClient();
  const [gmail, setGmail] = useState(settings.connections.gmail);
  const [linq, setLinq] = useState(settings.connections.linq);

  useEffect(() => {
    setGmail(settings.connections.gmail);
    setLinq(settings.connections.linq);
  }, [settings.connections]);

  const persistGmailDraft = async () => {
    const normalized: GmailConnectionConfig = {
      ...gmail,
      email: gmail.email.trim(),
      imapHost: gmail.imapHost.trim() || "imap.gmail.com",
    };
    const updated = await updateAppSettings({
      connections: {
        gmail: normalized,
        linq,
      },
    });
    queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
      prev ? { ...prev, settings: updated } : prev,
    );
  };

  const handleSaveConnections = () => {
    onUpdateSettings({
      connections: {
        gmail,
        linq,
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Connect recruiting email, iMessage alerts, the browser extension, job boards, company
          logos, and candidate portfolio sources.
        </p>
        <Button size="sm" disabled={isSaving} onClick={handleSaveConnections}>
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          {isSaving ? "Saving..." : "Save connections"}
        </Button>
      </div>

      <GmailConnectionSection
        gmail={gmail}
        appPasswordSaved={connectionSecrets.gmail_app_password}
        onChange={setGmail}
        onPersistGmail={persistGmailDraft}
      />

      <SettingsSection title="iMessage (Linq)">
        <SettingsRow
          label="Blocker alerts & status queries"
          description="Receive Needs Your Input notifications and ask status questions over iMessage."
        >
          <div className="flex items-center gap-2.5">
            <MessageSquare className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Badge variant={linq.enabled ? "matched" : "secondary"}>
              {linq.enabled ? "Configured" : "Disconnected"}
            </Badge>
            <SettingsToggle
              checked={linq.enabled}
              ariaLabel="Enable Linq iMessage"
              onChange={(enabled) => setLinq((prev) => ({ ...prev, enabled }))}
            />
          </div>
        </SettingsRow>

        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="conn-linq-endpoint" className="text-xs font-medium text-foreground">
              Linq webhook / API URL
            </label>
            <Input
              id="conn-linq-endpoint"
              size="sm"
              value={linq.endpointUrl}
              onChange={(event) =>
                setLinq((prev) => ({ ...prev, endpointUrl: event.target.value }))
              }
              placeholder="https://api.linqapp.com/..."
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="conn-linq-recipient" className="text-xs font-medium text-foreground">
              Recipient phone or handle
            </label>
            <Input
              id="conn-linq-recipient"
              size="sm"
              value={linq.recipientHandle}
              onChange={(event) =>
                setLinq((prev) => ({ ...prev, recipientHandle: event.target.value }))
              }
              placeholder="+1 (555) 123-4567"
            />
          </div>
        </div>
      </SettingsSection>

      <ExtensionPairingSection />

      <JobBoardsSection />

      <CompanyLogosSection logoDevKeySaved={connectionSecrets.logo_dev} />

      <SettingsSection title="Portfolio sources">
        <SettingsRow
          label="Portfolio & public profiles"
          description={
            [profile?.github, profile?.linkedin, profile?.website].filter(Boolean).join(" · ") ||
            "Add GitHub, LinkedIn, or website links in Profile."
          }
        >
          <div className="flex items-center gap-2">
            <Globe className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <Badge
              variant={
                profile?.github || profile?.linkedin || profile?.website ? "matched" : "secondary"
              }
            >
              {[profile?.github, profile?.linkedin, profile?.website].filter(Boolean).length} linked
            </Badge>
          </div>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}
