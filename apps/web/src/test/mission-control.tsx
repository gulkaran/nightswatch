import { queryKeys } from "@/lib/api";
import { addDays } from "@/lib/date-key";
import { router } from "@/router";
import type { ApplicationSummary, MissionControlResponse } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";

export const TODAY = "2026-12-24";

export function makeApplication(overrides: Partial<ApplicationSummary> = {}): ApplicationSummary {
  return {
    id: "app-1",
    jobPostingId: `job-${overrides.id ?? "app-1"}`,
    company: "Apple",
    companyLogoUrl: null,
    title: "Software Engineer",
    location: "Toronto, ON, Canada",
    remotePolicy: "hybrid",
    salaryRange: "$180,000 - $220,000",
    source: "greenhouse",
    postingUrl: "https://job-boards.greenhouse.io/apple/jobs/1",
    status: "submitted",
    needsInputReason: null,
    filterReason: null,
    updatedAt: "2026-12-24T15:00:00.000Z",
    submittedAt: "2026-12-24T15:00:00.000Z",
    dismissedAt: null,
    latestStep: null,
    prepareStatus: "succeeded",
    submitStatus: "finished",
    matchScore: 80,
    ...overrides,
  };
}

export function makeMissionControl(
  overrides: Partial<MissionControlResponse> = {},
): MissionControlResponse {
  return {
    onboarded: true,
    daemonState: "running",
    logoVersion: "hunter",
    lastVisitedAt: null,
    sinceLastVisited: { submitted: 0, needsInput: 0, matched: 0 },
    activity: {
      timezone: "America/Toronto",
      today: TODAY,
      nextDayAt: "2026-12-25T05:00:00.000Z",
      days: [
        { date: "2026-12-20", count: 1 },
        { date: "2026-12-23", count: 5 },
        { date: TODAY, count: 3 },
      ],
      totalSubmitted: 9,
      totalInterviews: 2,
    },
    usage: {
      totalTokens: 1_240_000,
      totalRuns: 42,
      totalCostUsd: 12.4,
      providers: [
        {
          provider: "claude",
          runs: 30,
          inputTokens: 900_000,
          outputTokens: 100_000,
          totalTokens: 1_000_000,
          costUsd: 11,
        },
        {
          provider: "codex",
          runs: 12,
          inputTokens: 200_000,
          outputTokens: 40_000,
          totalTokens: 240_000,
          costUsd: 1.4,
        },
      ],
      dailySeries: Array.from({ length: 30 }, (_, index) => {
        const providers =
          index % 3 === 2
            ? [
                { provider: "claude" as const, tokens: 100_000, runs: 3, costUsd: 1.1 },
                { provider: "codex" as const, tokens: 24_000, runs: 1, costUsd: 0.14 },
              ]
            : [];
        return {
          date: addDays(TODAY, index - 29),
          totalTokens: providers.reduce((sum, entry) => sum + entry.tokens, 0),
          runs: providers.reduce((sum, entry) => sum + entry.runs, 0),
          costUsd: providers.reduce((sum, entry) => sum + entry.costUsd, 0),
          providers,
        };
      }),
    },
    thisMonth: { submitted: 52, submittedDelta: 12 },
    funnel: {
      submitted: 52,
      awaiting: 38,
      screening: 2,
      interviewing: 2,
      offer: 1,
      rejected: 9,
      gmailConnected: true,
    },
    needsInput: [],
    working: [],
    submitted: [],
    findings: [],
    ...overrides,
  };
}

export async function mountApp(
  path: string,
  missionControl = makeMissionControl(),
  fetchImpl: typeof fetch = () => new Promise(() => {}),
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal("fetch", fetchImpl);

  const app = createRouter({
    routeTree: router.routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const client = new QueryClient();
  client.setQueryData(queryKeys.missionControl, missionControl);
  await app.load();

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <RouterProvider router={app} />
      </QueryClientProvider>,
    ),
  );

  return {
    main: () => container.querySelector("main") as HTMLElement,
    location: () => ({ path: app.state.location.pathname, search: app.state.location.search }),
    settle: () => act(async () => app.load()),
    unmount: () => {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    },
  };
}

export function byName(root: ParentNode, selector: string, name: string | RegExp): HTMLElement {
  const found = Array.from(root.querySelectorAll<HTMLElement>(selector)).find((element) => {
    const label = element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "";
    return typeof name === "string" ? label === name : name.test(label);
  });
  if (!found) throw new Error(`No ${selector} named ${name}`);
  return found;
}

export async function click(element: Element) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
}

/** React derives enter and leave from the bubbling `pointerover` and `pointerout`. */
export async function hover(element: Element, init: MouseEventInit = {}) {
  await act(async () => {
    element.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, ...init }));
    element.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, ...init }));
  });
}
