import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  createKnowledgeStory,
  deleteKnowledgeStory,
  deleteSupportingDoc,
  fetchProvidersHealth,
  fetchSettings,
  logoutProvider,
  queryKeys,
  resetStagePrompt,
  updateAppSettings,
  updateDaemonState,
  updateProfileSettings,
  updateProviderPreference,
  updateStageModelRoute,
  updateStagePrompt,
  uploadSupportingDoc,
} from "@/lib/api";
import { applyGlassOpacity, applyThemePreference } from "@/lib/appearance";
import { cn } from "@/lib/cn";
import type {
  CliProvider,
  DaemonState,
  ProvidersHealthResponse,
  RoutableStage,
  SettingsResponse,
  ThinkingLevel,
  UpdateAppSettingsRequest,
  UpdateProfileSettingsInput,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Compass,
  Cpu,
  FileCode2,
  GitFork,
  type LucideIcon,
  Moon,
  Palette,
  Plug,
  Search,
  SlidersHorizontal,
  User,
  X,
} from "lucide-react";
import { createContext, useEffect, useMemo, useRef, useState } from "react";
import { AppearanceSettingsPage, GeneralSettingsPage } from "./GeneralAppearancePages";
import { NotificationsSettingsPage } from "./NotificationsSettingsPage";
import {
  JobDiscoverySettingsPage,
  ProfileSettingsPage,
  createProfileDraft,
} from "./ProfileDiscoveryPages";
import {
  ModelRoutingSettingsPage,
  type PromptChange,
  PromptsSettingsPage,
  ProvidersSettingsPage,
} from "./ProvidersRoutingPromptsPages";
import { ConnectionsSettingsPage, SchedulesSettingsPage } from "./SchedulesConnectionsPages";
import { useAutosave } from "./useAutosave";

function applySettingsPatch(
  settings: SettingsResponse["settings"],
  patch: UpdateAppSettingsRequest = {},
) {
  return {
    ...settings,
    ...patch,
    notifications: { ...settings.notifications, ...patch.notifications },
    connections: {
      ...settings.connections,
      ...patch.connections,
      linq: { ...settings.connections.linq, ...patch.connections?.linq },
    },
  };
}

export type SettingsTabId =
  | "general"
  | "appearance"
  | "notifications"
  | "profile"
  | "discovery"
  | "providers"
  | "model_routing"
  | "prompts"
  | "schedules"
  | "connections";

interface NavItem {
  id: SettingsTabId;
  label: string;
  group?: string;
  icon: LucideIcon;
  keywords: string;
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    id: "general",
    label: "General",
    icon: SlidersHorizontal,
    keywords: "pause resume daemon auto prepare auto submit timezone language",
  },
  {
    id: "appearance",
    label: "Appearance",
    icon: Palette,
    keywords: "theme dark light system font typography",
  },
  {
    id: "notifications",
    label: "Notifications",
    icon: Bell,
    keywords:
      "alerts linq imessage raven gmail interview assessment rejection offer needs review input blockers",
  },
  {
    id: "profile",
    label: "Profile",
    group: "Candidate",
    icon: User,
    keywords:
      "contact address city province postal zip conflict experience education skills work authorization sponsorship stories resume docs",
  },
  {
    id: "discovery",
    label: "Job Discovery",
    group: "Candidate",
    icon: Compass,
    keywords: "roles seniority remote hybrid locations salary polling cap filter",
  },
  {
    id: "providers",
    label: "Providers",
    group: "Agents",
    icon: Cpu,
    keywords: "codex claude agy antigravity cli login auth usage tokens",
  },
  {
    id: "model_routing",
    label: "Model Routing",
    group: "Agents",
    icon: GitFork,
    keywords:
      "raven assistant models thinking effort stage extract keywords tailor draft answers autofill",
  },
  {
    id: "prompts",
    label: "Prompts",
    group: "Agents",
    icon: FileCode2,
    keywords: "raven assistant system prompt editor customize reset default",
  },
  {
    id: "schedules",
    label: "Schedules & Night Mode",
    group: "Automation",
    icon: Moon,
    keywords: "night mode windows recurring schedule polling",
  },
  {
    id: "connections",
    label: "Connections",
    group: "Automation",
    icon: Plug,
    keywords:
      "gmail imap linq imessage raven assistant pairing job boards portfolio github linkedin",
  },
];

export const OpenSettingsContext = createContext<(tab: SettingsTabId) => void>(() => {});

export function SettingsModal({
  open,
  initialTab = "general",
  onClose,
}: {
  open: boolean;
  initialTab?: SettingsTabId;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [search, setSearch] = useState("");
  const [busyProvider, setBusyProvider] = useState<CliProvider | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const jumpToLinq = useRef(false);
  useEffect(() => {
    if (activeTab !== "connections" || !jumpToLinq.current) return;
    jumpToLinq.current = false;
    const content = contentRef.current;
    if (!content) return;
    const section = content.querySelector<HTMLElement>("#linq-connection");
    if (!section) return;
    content.scrollTop = section.offsetTop;
    section.focus({ preventScroll: true });
  }, [activeTab]);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const statusTimerRef = useRef<number | null>(null);

  const settingsQuery = useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => fetchSettings(),
    staleTime: 30_000,
    enabled: open,
  });

  const providersQuery = useQuery({
    queryKey: queryKeys.providers,
    queryFn: () => fetchProvidersHealth(),
    staleTime: 60_000,
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setSearch("");
      setStatusMessage(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!settingsQuery.data) {
      return;
    }
    applyThemePreference(settingsQuery.data.settings.theme);
    applyGlassOpacity(settingsQuery.data.settings.glassOpacity);
  }, [settingsQuery.data]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
        onClose();
      } else if (
        event.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const flashSaved = (label = "Saved") => {
    setStatusMessage(label);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage((prev) => (prev === label ? null : prev));
      statusTimerRef.current = null;
    }, 1800);
  };

  const appSettingsMutation = useMutation({
    scope: { id: "settings" },
    mutationFn: (patch: UpdateAppSettingsRequest) => updateAppSettings(patch),
    onMutate: (patch) => {
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) => {
        if (!prev) {
          return prev;
        }
        return {
          ...prev,
          settings: applySettingsPatch(prev.settings, patch),
        };
      });
    },
    onError: () => queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
    onSuccess: (updated, patch) => {
      if (patch.timezone) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      }
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
        prev ? { ...prev, settings: updated } : prev,
      );
      flashSaved();
    },
  });

  const daemonMutation = useMutation({
    mutationFn: (daemonState: DaemonState) => updateDaemonState({ daemonState }),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.missionControl, updated);
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
        prev ? { ...prev, daemonState: updated.daemonState } : prev,
      );
      flashSaved();
    },
  });

  const profileMutation = useMutation({
    scope: { id: "profile" },
    mutationFn: (input: UpdateProfileSettingsInput) => updateProfileSettings(input),
    onSuccess: (result) => {
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
        prev ? { ...prev, profile: result.profile } : prev,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      if (
        result.refiltered &&
        (result.refiltered.newlyPassedCount > 0 || result.refiltered.newlySkippedCount > 0)
      ) {
        flashSaved(
          `Rules saved (+${result.refiltered.newlyPassedCount} / -${result.refiltered.newlySkippedCount} matches)`,
        );
      } else {
        flashSaved("Profile saved");
      }
    },
  });

  const profileSave = useAutosave(profileMutation.mutateAsync, open);
  const appSave = useAutosave(appSettingsMutation.mutateAsync, open);
  const editSettings = (patch: UpdateAppSettingsRequest) =>
    appSave.edit({ ...appSave.draft, ...patch });

  const modelRouteMutation = useMutation({
    scope: { id: "model-routes" },
    mutationFn: (input: {
      stage: RoutableStage;
      provider: CliProvider;
      model: string;
      thinkingLevel: ThinkingLevel;
    }) =>
      updateStageModelRoute(input.stage, {
        provider: input.provider,
        model: input.model,
        thinkingLevel: input.thinkingLevel,
      }),
    onMutate: (input) => {
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) => {
        if (!prev) {
          return prev;
        }
        return {
          ...prev,
          modelRoutes: prev.modelRoutes.map((route) =>
            route.stage === input.stage
              ? {
                  ...route,
                  provider: input.provider,
                  model: input.model,
                  thinkingLevel: input.thinkingLevel,
                }
              : route,
          ),
        };
      });
    },
    onSuccess: ({ route }) => {
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) => {
        if (!prev) {
          return prev;
        }
        return {
          ...prev,
          modelRoutes: prev.modelRoutes.map((item) => (item.stage === route.stage ? route : item)),
        };
      });
      flashSaved();
    },
  });

  const promptMutation = useMutation({
    scope: { id: "stage-prompts" },
    mutationFn: async ({ stage, prompt }: PromptChange) => {
      const result = await (prompt === null
        ? resetStagePrompt(stage)
        : updateStagePrompt(stage, { prompt }));
      return result.entry;
    },
    onSuccess: (entry, { prompt }) => {
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
        prev
          ? {
              ...prev,
              prompts: prev.prompts.map((item) => (item.stage === entry.stage ? entry : item)),
            }
          : prev,
      );
      if (prompt === null) flashSaved("Reset to default");
    },
  });

  const uploadDocMutation = useMutation({
    mutationFn: (file: File) => uploadSupportingDoc(file),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
      flashSaved("Document added");
    },
  });

  const deleteDocMutation = useMutation({
    mutationFn: (id: string) => deleteSupportingDoc(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
      flashSaved("Document removed");
    },
  });

  const createStoryMutation = useMutation({
    mutationFn: (input: { title: string; content: string }) => createKnowledgeStory(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
      flashSaved("Story added");
    },
  });

  const deleteStoryMutation = useMutation({
    mutationFn: (id: string) => deleteKnowledgeStory(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
      flashSaved("Story removed");
    },
  });

  const handleToggleProviderEnabled = async (provider: CliProvider, enabled: boolean) => {
    setBusyProvider(provider);
    setProviderError(null);
    queryClient.setQueryData<ProvidersHealthResponse>(queryKeys.providers, (prev) =>
      prev
        ? {
            providers: prev.providers.map((item) =>
              item.provider === provider ? { ...item, enabled } : item,
            ),
          }
        : prev,
    );
    try {
      const updated = await updateProviderPreference(provider, { enabled });
      queryClient.setQueryData<ProvidersHealthResponse>(queryKeys.providers, (prev) =>
        prev
          ? {
              providers: prev.providers.map((item) =>
                item.provider === provider ? updated.provider : item,
              ),
            }
          : prev,
      );
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleToggleFavoriteModel = async (provider: CliProvider, modelId: string) => {
    const current = providersQuery.data?.providers.find((p) => p.provider === provider);
    if (!current) {
      return;
    }
    const existing = current.models.filter((m) => m.favorite).map((m) => m.id);
    const next = existing.includes(modelId)
      ? existing.filter((id) => id !== modelId)
      : [...existing, modelId];
    const nextSet = new Set(next);

    queryClient.setQueryData<ProvidersHealthResponse>(queryKeys.providers, (prev) =>
      prev
        ? {
            providers: prev.providers.map((item) =>
              item.provider === provider
                ? {
                    ...item,
                    models: item.models.map((m) => ({
                      ...m,
                      favorite: nextSet.has(m.id),
                    })),
                  }
                : item,
            ),
          }
        : prev,
    );

    setProviderError(null);
    try {
      const updated = await updateProviderPreference(provider, { favoriteModels: next });
      queryClient.setQueryData<ProvidersHealthResponse>(queryKeys.providers, (prev) =>
        prev
          ? {
              providers: prev.providers.map((item) =>
                item.provider === provider ? updated.provider : item,
              ),
            }
          : prev,
      );
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers });
    }
  };

  const handleLogoutProvider = async (provider: CliProvider) => {
    setBusyProvider(provider);
    setProviderError(null);
    try {
      const updated = await logoutProvider(provider);
      queryClient.setQueryData<ProvidersHealthResponse>(queryKeys.providers, (prev) =>
        prev
          ? {
              providers: prev.providers.map((item) =>
                item.provider === provider ? updated.provider : item,
              ),
            }
          : prev,
      );
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProvider(null);
    }
  };

  const handleRefreshProviders = async () => {
    const refreshed = await fetchProvidersHealth({ refresh: true });
    queryClient.setQueryData(queryKeys.providers, refreshed);
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length === 0) {
      return NAV_ITEMS;
    }
    return NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        (item.group?.toLowerCase().includes(q) ?? false),
    );
  }, [search]);

  if (!open) {
    return null;
  }

  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];
  const data = settingsQuery.data;
  const profileDraft = profileSave.draft ?? createProfileDraft(data?.profile ?? null);
  const failedSave = profileSave.failed ? profileSave : appSave.failed ? appSave : null;
  const saving = profileSave.draft || appSave.draft || appSettingsMutation.isPending;

  // Group nav items preserving order
  const groupedSections: Array<{ group: string | null; items: NavItem[] }> = [];
  for (const item of filteredItems) {
    const groupKey = item.group ?? null;
    const last = groupedSections[groupedSections.length - 1];
    if (last && last.group === groupKey) {
      last.items.push(item);
    } else {
      groupedSections.push({ group: groupKey, items: [item] });
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <dialog
        open
        aria-modal="true"
        aria-label="Settings"
        className="dialog-glass static m-0 flex h-[min(760px,86vh)] w-[min(980px,94vw)] max-w-none overflow-hidden rounded-2xl border border-border p-0 text-foreground"
      >
        {/* Left Settings Sidebar */}
        <aside className="flex w-[228px] shrink-0 flex-col border-r border-border bg-card/65">
          <div className="p-3">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search"
                aria-label="Search settings"
                className="h-8 w-full rounded-lg border border-transparent bg-muted/60 pr-7 pl-8 text-xs text-foreground placeholder:text-placeholder focus:border-border focus:bg-background focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              <kbd className="pointer-events-none absolute right-2 rounded border border-border bg-background/80 px-1 py-0.5 font-mono text-3xs text-muted-foreground">
                /
              </kbd>
            </div>
          </div>

          <nav
            aria-label="Settings sections"
            className="flex-1 space-y-4 overflow-y-auto px-2 pb-4"
          >
            {groupedSections.map((section) => (
              <div key={section.group ?? "top"} className="space-y-0.5">
                {section.group ? (
                  <div className="px-2.5 pt-1 pb-1 text-2xs font-medium text-muted-foreground">
                    {section.group}
                  </div>
                ) : null}
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const selected = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={selected ? "page" : undefined}
                      onClick={() => setActiveTab(item.id)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors",
                        selected
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                      )}
                    >
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0",
                          selected ? "text-foreground" : "text-icon-muted",
                        )}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        {/* Right Content Pane */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-6">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="text-muted-foreground">Settings</span>
              <span className="text-muted-foreground/50" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-foreground">{activeNav?.label ?? "General"}</span>
            </div>

            <div className="flex items-center gap-3">
              {failedSave ? (
                <div role="alert" className="text-xs text-error-foreground">
                  {profileSave.failed ? "Profile" : "Settings"} not saved. Check your entries.
                  <Button size="sm" variant="ghost" onClick={() => failedSave.retry()}>
                    Retry
                  </Button>
                </div>
              ) : saving ? (
                <output className="text-xs text-muted-foreground">Saving…</output>
              ) : appSettingsMutation.isError ? (
                <span role="alert" className="text-xs text-error-foreground">
                  Settings not saved.
                </span>
              ) : statusMessage ? (
                <span className="text-xs text-success-foreground">{statusMessage}</span>
              ) : null}
              <Button variant="ghost" size="icon-sm" aria-label="Close settings" onClick={onClose}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </header>

          <div ref={contentRef} key={activeTab} className="flex-1 overflow-y-auto px-6 py-6">
            {settingsQuery.isPending || !data ? (
              <div className="space-y-4">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-28 w-full rounded-xl" />
                <Skeleton className="h-28 w-full rounded-xl" />
              </div>
            ) : settingsQuery.isError ? (
              <div className="rounded-xl border border-error/30 bg-error-surface p-4 text-xs text-error-foreground">
                Failed to load settings: {settingsQuery.error.message}
              </div>
            ) : (
              <div className="relative mx-auto max-w-2xl">
                {activeTab === "general" ? (
                  <GeneralSettingsPage
                    settings={data.settings}
                    daemonState={data.daemonState}
                    isSaving={appSettingsMutation.isPending || daemonMutation.isPending}
                    onUpdateSettings={(patch) => appSettingsMutation.mutate(patch)}
                    onUpdateDaemonState={(daemonState) => daemonMutation.mutate(daemonState)}
                  />
                ) : null}

                {activeTab === "appearance" ? (
                  <AppearanceSettingsPage
                    settings={data.settings}
                    onUpdateSettings={(patch) => appSettingsMutation.mutate(patch)}
                  />
                ) : null}

                {activeTab === "notifications" ? (
                  <NotificationsSettingsPage
                    onOpenLinq={() => {
                      jumpToLinq.current = true;
                      setSearch("");
                      setActiveTab("connections");
                    }}
                    settings={data.settings}
                    isSaving={appSettingsMutation.isPending}
                    onUpdateSettings={(patch) => appSettingsMutation.mutate(patch)}
                  />
                ) : null}

                {activeTab === "profile" ? (
                  <ProfileSettingsPage
                    draft={profileDraft}
                    baseResume={data.baseResume}
                    supportingDocs={data.supportingDocs}
                    stories={data.stories}
                    onSaveProfile={profileSave.edit}
                    onUploadSupportingDoc={(file) => uploadDocMutation.mutate(file)}
                    onDeleteSupportingDoc={(id) => deleteDocMutation.mutate(id)}
                    onCreateStory={(input) => createStoryMutation.mutate(input)}
                    onDeleteStory={(id) => deleteStoryMutation.mutate(id)}
                  />
                ) : null}

                {activeTab === "discovery" ? (
                  <JobDiscoverySettingsPage
                    draft={profileDraft}
                    settings={applySettingsPatch(data.settings, appSave.draft)}
                    onSaveProfile={profileSave.edit}
                    onUpdateSettings={editSettings}
                  />
                ) : null}

                {activeTab === "providers" ? (
                  <ProvidersSettingsPage
                    providers={providersQuery.data?.providers ?? []}
                    usage={data.providerUsage}
                    isRefreshing={providersQuery.isFetching}
                    busyProvider={busyProvider}
                    actionError={providerError}
                    onRefresh={() => void handleRefreshProviders()}
                    onToggleEnabled={(provider, enabled) =>
                      void handleToggleProviderEnabled(provider, enabled)
                    }
                    onToggleFavoriteModel={(provider, modelId) =>
                      void handleToggleFavoriteModel(provider, modelId)
                    }
                    onLogout={(provider) => void handleLogoutProvider(provider)}
                  />
                ) : null}

                {activeTab === "model_routing" ? (
                  <ModelRoutingSettingsPage
                    routes={data.modelRoutes}
                    providers={providersQuery.data?.providers ?? []}
                    onUpdateRoute={(stage, next) => modelRouteMutation.mutate({ stage, ...next })}
                    onToggleFavoriteModel={(provider, modelId) =>
                      void handleToggleFavoriteModel(provider, modelId)
                    }
                  />
                ) : null}

                {activeTab === "prompts" ? (
                  <PromptsSettingsPage
                    prompts={data.prompts}
                    inFlight={promptMutation.isPending ? promptMutation.variables : undefined}
                    onSavePrompt={promptMutation.mutateAsync}
                  />
                ) : null}

                {activeTab === "schedules" ? (
                  <SchedulesSettingsPage
                    settings={applySettingsPatch(data.settings, appSave.draft)}
                    isSaving={appSettingsMutation.isPending}
                    onUpdateSettings={editSettings}
                  />
                ) : null}

                {activeTab === "connections" ? (
                  <ConnectionsSettingsPage
                    settings={applySettingsPatch(data.settings, appSave.draft)}
                    connectionSecrets={data.connectionSecrets}
                    profile={data.profile}
                    isSaving={appSettingsMutation.isPending}
                    onUpdateLinq={appSettingsMutation.mutate}
                    persistGmailDraft={appSave.flush}
                    onUpdateSettings={editSettings}
                  />
                ) : null}
              </div>
            )}
          </div>
        </div>
      </dialog>
    </div>
  );
}
