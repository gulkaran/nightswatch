import {
  JobDiscoverySettingsPage,
  ProfileSettingsPage,
} from "@/components/settings/ProfileDiscoveryPages";
import { ProvidersSettingsPage } from "@/components/settings/ProvidersSettingsPage";
import {
  ConnectionsSettingsPage,
  SchedulesSettingsPage,
} from "@/components/settings/SchedulesConnectionsPages";
import { SettingsSectionCards } from "@/components/settings/SettingsPrimitives";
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
import { cn } from "@/lib/cn";
import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";

/** Pages whose two-pane or wide content needs more room than a settings form. */
const WIDE_PAGES: ReadonlySet<SettingsPageId> = new Set(["providers"]);

function SettingsSectionBody({
  pageId,
  controller,
}: {
  pageId: SettingsPageId;
  controller: SettingsController;
}) {
  const {
    data,
    draftSettings,
    profileDraft,
    providersQuery,
    providers,
    replaceBaseResumeMutation,
    retryResumeConversionMutation,
  } = controller;
  if (!data || !draftSettings) return null;

  switch (pageId) {
    case "profile":
      return (
        <ProfileSettingsPage
          draft={profileDraft}
          baseResumeSection={{
            baseResume: data.baseResume,
            conversion: data.resumeConversion,
            conversionRoute:
              data.modelRoutes.find((route) => route.stage === "onboarding_conversion") ?? null,
            providers: providersQuery.data?.providers ?? [],
            isUploading: replaceBaseResumeMutation.isPending,
            isRetrying: retryResumeConversionMutation.isPending,
            error:
              (replaceBaseResumeMutation.error ?? retryResumeConversionMutation.error)?.message ??
              null,
            onReplaceBaseResume: (file) => {
              retryResumeConversionMutation.reset();
              replaceBaseResumeMutation.mutate(file);
            },
            onRetryConversion: (target) => {
              replaceBaseResumeMutation.reset();
              retryResumeConversionMutation.mutate(target);
            },
          }}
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
          routes={data.modelRoutes}
          prompts={data.prompts}
          promptInFlight={
            controller.promptMutation.isPending ? controller.promptMutation.variables : undefined
          }
          isRefreshing={providersQuery.isFetching}
          busyProvider={providers.busy}
          actionError={providers.error}
          onRefresh={() => void providers.refresh()}
          onToggleEnabled={(provider, enabled) => void providers.toggleEnabled(provider, enabled)}
          onToggleFavoriteModel={(provider, modelId) =>
            void providers.toggleFavoriteModel(provider, modelId)
          }
          onLogout={(provider) => void providers.logout(provider)}
          onUpdateRoute={(stage, next) => controller.modelRouteMutation.mutate({ stage, ...next })}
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
  const { page } = findSettingsPage(pageId);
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
    <div
      className={cn(
        "mx-auto space-y-8 px-4 py-8 sm:px-6 sm:py-12",
        WIDE_PAGES.has(pageId) ? "max-w-4xl" : "max-w-2xl",
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2.5 text-[22px] font-semibold tracking-tight">
          <page.icon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
          {page.label}
        </h1>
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
          <SettingsSectionCards>
            <SettingsSectionBody pageId={pageId} controller={controller} />
          </SettingsSectionCards>
        </div>
      )}
    </div>
  );
}
