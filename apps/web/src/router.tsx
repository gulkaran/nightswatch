import { AppShell } from "@/components/AppShell";
import { AnswersSection } from "@/routes/AnswersSection";
import { ApplicationLayout } from "@/routes/ApplicationLayout";
import { JobPostingSection } from "@/routes/JobPostingSection";
import { MissionControlPage } from "@/routes/MissionControlPage";
import { ResumeSection } from "@/routes/ResumeSection";
import { createRootRoute, createRoute, createRouter } from "@tanstack/react-router";

const rootRoute = createRootRoute({
  component: AppShell,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: MissionControlPage,
});

const applicationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/apps/$id",
  component: ApplicationLayout,
});

const applicationPostingRoute = createRoute({
  getParentRoute: () => applicationRoute,
  path: "/",
  component: JobPostingSection,
});

const applicationResumeRoute = createRoute({
  getParentRoute: () => applicationRoute,
  path: "/resume",
  component: ResumeSection,
});

const applicationAnswersRoute = createRoute({
  getParentRoute: () => applicationRoute,
  path: "/answers",
  component: AnswersSection,
});

const routeTree = rootRoute.addChildren([
  indexRoute,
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
