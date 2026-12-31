import {
  createKnowledgeStory,
  deleteKnowledgeStory,
  deleteSupportingDoc,
  fetchOnboardingAgents,
  fetchProvidersHealth,
  fetchSettings,
  logoutProvider,
  queryKeys,
  replaceBaseResume,
  resetStagePrompt,
  startOnboardingAgents,
  updateAppSettings,
  updateDaemonState,
  updateProfileSettings,
  updateProviderPreference,
  updateStageModelRoute,
  updateStagePrompt,
  uploadSupportingDoc,
} from "@/lib/api";
import { applyGlassOpacity, applyThemePreference } from "@/lib/appearance";
import type {
  CliProvider,
  DaemonState,
  OnboardingAgentRun,
  ProvidersHealthResponse,
  RoutableStage,
  SettingsResponse,
  StartOnboardingAgentsRequest,
  ThinkingLevel,
  UpdateAppSettingsRequest,
  UpdateProfileSettingsInput,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createProfileDraft } from "./ProfileDiscoveryPages";
import type { PromptChange } from "./ProvidersSettingsPage";
import { useAutosave } from "./useAutosave";

function newerConversionRun(
  current: OnboardingAgentRun | null | undefined,
  incoming: OnboardingAgentRun | null,
): OnboardingAgentRun | null {
  if (!incoming) {
    return current ?? null;
  }
  if (
    current &&
    current.id === incoming.id &&
    (current.updatedAt > incoming.updatedAt ||
      (incoming.status === "queued" && current.status !== "queued"))
  ) {
    return current;
  }
  return incoming;
}

export function applySettingsPatch(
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

/**
 * Settings queries, mutations, autosave drafts, and the save status line. Shared by the
 * Settings modal and the sidebar settings pages so both save the same way.
 */
export function useSettingsController(active: boolean) {
  const queryClient = useQueryClient();
  const [busyProvider, setBusyProvider] = useState<CliProvider | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const settingsQuery = useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => fetchSettings(),
    staleTime: 30_000,
    enabled: active,
  });

  const providersQuery = useQuery({
    queryKey: queryKeys.providers,
    queryFn: () => fetchProvidersHealth(),
    staleTime: 60_000,
    enabled: active,
  });

  useEffect(() => {
    if (active) setStatusMessage(null);
  }, [active]);

  useEffect(() => {
    if (!settingsQuery.data) {
      return;
    }
    applyThemePreference(settingsQuery.data.settings.theme);
    applyGlassOpacity(settingsQuery.data.settings.glassOpacity);
  }, [settingsQuery.data]);

  const conversionStatus = settingsQuery.data?.resumeConversion?.status;
  const isConverting = conversionStatus === "queued" || conversionStatus === "running";

  // Polls in case an SSE frame is missed during reconnection.
  useEffect(() => {
    if (!active || !isConverting) {
      return;
    }
    let cancelled = false;
    const interval = window.setInterval(() => {
      void fetchOnboardingAgents()
        .then(({ conversion }) => {
          if (cancelled) {
            return;
          }
          queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
            prev ? { ...prev, resumeConversion: conversion } : prev,
          );
          if (conversion?.status !== "queued" && conversion?.status !== "running") {
            void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
            void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
          }
        })
        .catch(() => {
          // Ignore transient poll errors; SSE remains primary transport.
        });
    }, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [active, isConverting, queryClient]);

  useEffect(
    () => () => {
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    },
    [],
  );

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

  const profileSave = useAutosave(profileMutation.mutateAsync, active);
  const appSave = useAutosave(appSettingsMutation.mutateAsync, active);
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

  const replaceBaseResumeMutation = useMutation({
    mutationFn: (file: File) => replaceBaseResume(file),
    onSuccess: (response) => {
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) => {
        if (!prev) {
          return prev;
        }
        const conversion = newerConversionRun(prev.resumeConversion, response.conversion);
        return {
          ...prev,
          baseResume: response.doc,
          baseResumePdfAvailable:
            conversion?.status === "succeeded" ? conversion.pdfAvailable : false,
          resumeConversion: conversion,
        };
      });
      flashSaved("Converting resume...");
    },
    // A refusal can mean a conversion this page has not heard about is already running.
    onError: () => queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
  });

  const retryResumeConversionMutation = useMutation({
    mutationFn: (
      target:
        | Pick<StartOnboardingAgentsRequest, "provider" | "model" | "thinkingLevel">
        | undefined,
    ) => startOnboardingAgents({ kinds: ["resume_conversion"], force: true, ...target }),
    onSuccess: (latest) => {
      queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
        prev
          ? {
              ...prev,
              resumeConversion: newerConversionRun(prev.resumeConversion, latest.conversion),
            }
          : prev,
      );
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

  const replaceProvider = (updated: ProvidersHealthResponse["providers"][number]) =>
    queryClient.setQueryData<ProvidersHealthResponse>(queryKeys.providers, (prev) =>
      prev
        ? {
            providers: prev.providers.map((item) =>
              item.provider === updated.provider ? updated : item,
            ),
          }
        : prev,
    );

  const toggleProviderEnabled = async (provider: CliProvider, enabled: boolean) => {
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
      replaceProvider(updated.provider);
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers });
    } finally {
      setBusyProvider(null);
    }
  };

  const toggleFavoriteModel = async (provider: CliProvider, modelId: string) => {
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
      replaceProvider(updated.provider);
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
      void queryClient.invalidateQueries({ queryKey: queryKeys.providers });
    }
  };

  const logout = async (provider: CliProvider) => {
    setBusyProvider(provider);
    setProviderError(null);
    try {
      const updated = await logoutProvider(provider);
      replaceProvider(updated.provider);
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProvider(null);
    }
  };

  const refreshProviders = async () => {
    const refreshed = await fetchProvidersHealth({ refresh: true });
    queryClient.setQueryData(queryKeys.providers, refreshed);
  };

  const data = settingsQuery.data;
  const profileDraft = profileSave.draft ?? createProfileDraft(data?.profile ?? null);
  const draftSettings = data ? applySettingsPatch(data.settings, appSave.draft) : undefined;
  const failedSave = profileSave.failed ? profileSave : appSave.failed ? appSave : null;

  return {
    settingsQuery,
    providersQuery,
    data,
    draftSettings,
    profileDraft,
    status: {
      failed: failedSave
        ? { label: profileSave.failed ? "Profile" : "Settings", retry: failedSave.retry }
        : null,
      saving: Boolean(profileSave.draft || appSave.draft || appSettingsMutation.isPending),
      error: appSettingsMutation.isError,
      message: statusMessage,
    },
    appSettingsMutation,
    daemonMutation,
    profileSave,
    appSave,
    editSettings,
    modelRouteMutation,
    promptMutation,
    replaceBaseResumeMutation,
    retryResumeConversionMutation,
    uploadDocMutation,
    deleteDocMutation,
    createStoryMutation,
    deleteStoryMutation,
    providers: {
      busy: busyProvider,
      error: providerError,
      toggleEnabled: toggleProviderEnabled,
      toggleFavoriteModel,
      logout,
      refresh: refreshProviders,
    },
  };
}

export type SettingsController = ReturnType<typeof useSettingsController>;
