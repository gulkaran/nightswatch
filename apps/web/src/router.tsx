import { AppShell } from "@/components/AppShell";
import { ApplicationLayout } from "@/routes/ApplicationLayout";
import { MissionControlPage } from "@/routes/MissionControlPage";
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

const usageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/usage",
  component: UsagePage,
});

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
