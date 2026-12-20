import { AppShell } from "@/components/AppShell";
import { SETTINGS_PAGE_PATHS, type SettingsPageId } from "@/components/settings/settingsPages";
import { ApplicationLayout } from "@/routes/ApplicationLayout";
import { GmailPage } from "@/routes/GmailPage";
import { MissionControlPage } from "@/routes/MissionControlPage";
import { SettingsSectionPage } from "@/routes/SettingsSectionPage";
import { SubmittedPage } from "@/routes/SubmittedPage";
import { UsagePage } from "@/routes/UsagePage";
import { createRootRoute, createRoute, createRouter } from "@tanstack/react-router";

function ApplicationSectionSlot() {
  return null;
}

const rootRoute = createRootRoute({
  component: AppShell,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: MissionControlPage,
});

const gmailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/gmail",
  validateSearch: (search: Record<string, unknown>): { applicationId?: string } =>
    typeof search.applicationId === "string" ? { applicationId: search.applicationId } : {},
  component: GmailPage,
});

const usageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/usage",
  component: UsagePage,
});

const submittedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/submitted",
  component: SubmittedPage,
});

function settingsRoute<Id extends SettingsPageId>(pageId: Id) {
  return createRoute({
    getParentRoute: () => rootRoute,
    path: SETTINGS_PAGE_PATHS[pageId],
    component: function SettingsRouteComponent() {
      return <SettingsSectionPage pageId={pageId} />;
    },
  });
}

const settingsRoutes = [
  settingsRoute("profile"),
  settingsRoute("discovery"),
  settingsRoute("providers"),
  settingsRoute("model_routing"),
  settingsRoute("prompts"),
  settingsRoute("schedules"),
  settingsRoute("connections"),
] as const;

const applicationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/apps/$id",
  component: ApplicationLayout,
});

const applicationPostingRoute = createRoute({
  getParentRoute: () => applicationRoute,
  path: "/",
  component: ApplicationSectionSlot,
});

const applicationResumeRoute = createRoute({
  getParentRoute: () => applicationRoute,
  path: "/resume",
  component: ApplicationSectionSlot,
});

const applicationAnswersRoute = createRoute({
  getParentRoute: () => applicationRoute,
  path: "/answers",
  component: ApplicationSectionSlot,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  usageRoute,
  gmailRoute,
  submittedRoute,
  ...settingsRoutes,
  applicationRoute.addChildren([
    applicationPostingRoute,
    applicationResumeRoute,
    applicationAnswersRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
