import { AppShell } from "@/components/AppShell";
import { parseEvaluationsSearch } from "@/components/evals/eval-meta";
import { SETTINGS_PAGE_PATHS, type SettingsPageId } from "@/components/settings/settingsPages";
import { isDateKey } from "@/lib/date-key";
import { formatSubmittedStatusesSearch, parseSubmittedStatusesSearch } from "@/lib/findings-filter";
import { parsePrepFilters } from "@/lib/prep-filters";
import { MissionControlPage } from "@/routes/MissionControlPage";
import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { Suspense, lazy } from "react";

const LazyPrepTrackPage = lazy(() =>
  import("@/routes/PrepTrackPage").then((mod) => ({ default: mod.PrepTrackPage })),
);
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
  path: SETTINGS_PAGE_PATHS.usage,
  component: lazyRouteComponent(() => import("@/routes/UsagePage"), "UsagePage"),
});

const evaluationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: SETTINGS_PAGE_PATHS.evaluations,
  validateSearch: parseEvaluationsSearch,
  component: lazyRouteComponent(() => import("@/routes/EvaluationsPage"), "EvaluationsPage"),
});

const submittedRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/submitted",
  // The router merges this over the raw search, so rejected params must be overwritten, not omitted.
  validateSearch: (search: Record<string, unknown>): { date?: string; status?: string } => {
    const parsedStatuses = parseSubmittedStatusesSearch(search.status);
    return {
      date: isDateKey(search.date) ? search.date : undefined,
      status: parsedStatuses ? formatSubmittedStatusesSearch(parsedStatuses) : undefined,
    };
  },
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
  settingsRoute("schedules"),
  settingsRoute("connections"),
] as const;

const prepDsaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/prep/dsa",
  validateSearch: parsePrepFilters,
  component: () => (
    <Suspense fallback={null}>
      <LazyPrepTrackPage track="dsa" />
    </Suspense>
  ),
});

const prepSystemDesignRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/prep/system-design",
  validateSearch: parsePrepFilters,
  component: () => (
    <Suspense fallback={null}>
      <LazyPrepTrackPage track="system_design" />
    </Suspense>
  ),
});

const prepPageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/prep/$pageId",
  component: lazyRouteComponent(() => import("@/routes/PrepDetailPage"), "PrepDetailPage"),
});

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
  evaluationsRoute,
  gmailRoute,
  submittedRoute,
  prepDsaRoute,
  prepSystemDesignRoute,
  prepPageRoute,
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
