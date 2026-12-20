import {
  JobDiscoverySettingsPage,
  ProfileSettingsPage,
} from "@/components/settings/ProfileDiscoveryPages";
import {
  ModelRoutingSettingsPage,
  PromptsSettingsPage,
  ProvidersSettingsPage,
} from "@/components/settings/ProvidersRoutingPromptsPages";
import {
  ConnectionsSettingsPage,
  SchedulesSettingsPage,
} from "@/components/settings/SchedulesConnectionsPages";
import { SettingsSaveStatus } from "@/components/settings/SettingsSaveStatus";
import {
  LINQ_CONNECTION_HASH,
  type SettingsPageId,
  findSettingsPage,
} from "@/components/settings/settingsPages";
import {
  type SettingsController,
  useSettingsController,
} from "@/components/settings/useSettingsController";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";

function SettingsSectionBody({
  pageId,
  controller,
}: {
  pageId: SettingsPageId;
  controller: SettingsController;
}) {
  const { data, draftSettings, profileDraft, providersQuery, providers } = controller;
  if (!data || !draftSettings) return null;

  switch (pageId) {
    case "profile":
      return (
        <ProfileSettingsPage
          draft={profileDraft}
          baseResume={data.baseResume}
          supportingDocs={data.supportingDocs}
          stories={data.stories}
          onSaveProfile={controller.profileSave.edit}
          onUploadSupportingDoc={(file) => controller.uploadDocMutation.mutate(file)}
          onDeleteSupportingDoc={(id) => controller.deleteDocMutation.mutate(id)}
          onCreateStory={(input) => controller.createStoryMutation.mutate(input)}
          onDeleteStory={(id) => controller.deleteStoryMutation.mutate(id)}
        />
      );
    case "discovery":
      return (
        <JobDiscoverySettingsPage
          draft={profileDraft}
          settings={draftSettings}
          onSaveProfile={controller.profileSave.edit}
          onUpdateSettings={controller.editSettings}
        />
      );
    case "providers":
      return (
        <ProvidersSettingsPage
          providers={providersQuery.data?.providers ?? []}
          usage={data.providerUsage}
          isRefreshing={providersQuery.isFetching}
          busyProvider={providers.busy}
          actionError={providers.error}
          onRefresh={() => void providers.refresh()}
          onToggleEnabled={(provider, enabled) => void providers.toggleEnabled(provider, enabled)}
          onToggleFavoriteModel={(provider, modelId) =>
            void providers.toggleFavoriteModel(provider, modelId)
          }
          onLogout={(provider) => void providers.logout(provider)}
        />
      );
    case "model_routing":
      return (
        <ModelRoutingSettingsPage
          routes={data.modelRoutes}
          providers={providersQuery.data?.providers ?? []}
          onUpdateRoute={(stage, next) => controller.modelRouteMutation.mutate({ stage, ...next })}
          onToggleFavoriteModel={(provider, modelId) =>
            void providers.toggleFavoriteModel(provider, modelId)
          }
        />
      );
    case "prompts":
      return (
        <PromptsSettingsPage
          prompts={data.prompts}
          inFlight={
            controller.promptMutation.isPending ? controller.promptMutation.variables : undefined
          }
          onSavePrompt={controller.promptMutation.mutateAsync}
        />
      );
    case "schedules":
      return (
        <SchedulesSettingsPage
          settings={draftSettings}
          isSaving={controller.appSettingsMutation.isPending}
          onUpdateSettings={controller.editSettings}
        />
      );
    case "connections":
      return (
        <ConnectionsSettingsPage
          settings={draftSettings}
          connectionSecrets={data.connectionSecrets}
          profile={data.profile}
          isSaving={controller.appSettingsMutation.isPending}
          onUpdateLinq={controller.appSettingsMutation.mutate}
          persistGmailDraft={controller.appSave.flush}
          onUpdateSettings={controller.editSettings}
        />
      );
  }
}

/** A sidebar settings page: Candidate, Agents, or Automation settings on their own canvas. */
export function SettingsSectionPage({ pageId }: { pageId: SettingsPageId }) {
  const controller = useSettingsController(true);
  const { settingsQuery } = controller;
  const { group, page } = findSettingsPage(pageId);
  const hash = useRouterState({ select: (state) => state.location.hash });
  const loaded = Boolean(controller.data);

  useEffect(() => {
    if (!loaded || hash !== LINQ_CONNECTION_HASH) return;
    const section = document.getElementById(LINQ_CONNECTION_HASH);
    if (!section) return;
    section.scrollIntoView({ block: "start" });
    section.focus({ preventScroll: true });
  }, [loaded, hash]);

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{group.label}</p>
          <h1 className="text-[22px] font-semibold tracking-tight">{page.label}</h1>
        </div>
        <SettingsSaveStatus status={controller.status} />
      </header>

      {settingsQuery.isError ? (
        <div className="rounded-xl border border-error/30 bg-error-surface p-4 text-xs text-error-foreground">
          Failed to load settings: {settingsQuery.error.message}
          <Button
            variant="outline"
            size="sm"
            className="ml-3"
            onClick={() => void settingsQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : !controller.data ? (
        <div className="space-y-4">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
      ) : (
        <div className="relative">
          <SettingsSectionBody pageId={pageId} controller={controller} />
        </div>
      )}
    </div>
  );
}
