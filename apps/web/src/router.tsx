import { AppShell } from "@/components/AppShell";
import { SETTINGS_PAGE_PATHS, type SettingsPageId } from "@/components/settings/settingsPages";
import { MissionControlPage } from "@/routes/MissionControlPage";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { Suspense, lazy } from "react";

const LazySettingsSectionPage = lazy(() =>
  import("@/routes/SettingsSectionPage").then((mod) => ({ default: mod.SettingsSectionPage })),
);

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
  component: lazyRouteComponent(() => import("@/routes/GmailPage"), "GmailPage"),
});

const usageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/usage",
  component: lazyRouteComponent(() => import("@/routes/UsagePage"), "UsagePage"),
});

const submittedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/submitted",
  component: lazyRouteComponent(() => import("@/routes/SubmittedPage"), "SubmittedPage"),
});

function settingsRoute<Id extends SettingsPageId>(pageId: Id) {
  return createRoute({
    getParentRoute: () => rootRoute,
    path: SETTINGS_PAGE_PATHS[pageId],
    component: function SettingsRouteComponent() {
      return (
        <Suspense fallback={null}>
          <LazySettingsSectionPage pageId={pageId} />
        </Suspense>
      );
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
  component: lazyRouteComponent(() => import("@/routes/ApplicationLayout"), "ApplicationLayout"),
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
