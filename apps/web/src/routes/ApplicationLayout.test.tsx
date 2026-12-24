// @vitest-environment jsdom
import { router } from "@/router";
import type { DesktopBrowserBridge } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  useNightswatchEvents: () => undefined,
  fetchMissionControl: async () => ({ onboarded: true }),
  fetchProvidersHealth: async () => ({}),
  fetchApplicationDetail: async (id: string) => ({
    application: { id, status: "needs_input", company: "Acme", title: "Engineer" },
    jobPosting: { id: "posting-1", url: "https://jobs.example.com", dismissedAt: null },
    readOnly: false,
  }),
}));
vi.mock("@/components/sidebar/AppSidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/FloatingContextCard", () => ({ FloatingContextCard: () => null }));
vi.mock("@/routes/JobPostingSection", () => ({ JobPostingSection: () => null }));
vi.mock("@/routes/AnswersSection", () => ({ AnswersSection: () => null }));
vi.mock("@/components/browser/EmbeddedBrowserPane", () => ({
  EmbeddedBrowserPane: (props: { applicationId: string; onClose: () => void }) => (
    <button type="button" data-pane={props.applicationId} onClick={props.onClose} />
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let unmount = () => {};
afterEach(() => {
  unmount();
  window.nightswatchDesktop = undefined;
  vi.unstubAllGlobals();
});

it("docks the browser on request, again after Close, and from ?browser=1", async () => {
  let dock: (id: string) => void = () => undefined;
  window.nightswatchDesktop = {
    titleBar: "inset",
    getUpdateState: async () => ({ kind: "disabled" }),
    onUpdateState: () => () => undefined,
    installUpdate: async () => undefined,
    setAttention: () => undefined,
    onOpenApplication: () => () => undefined,
    browser: {
      onDockRequest: (callback: (id: string) => void) => {
        dock = callback;
        return () => undefined;
      },
    } as DesktopBrowserBridge,
  };
  vi.stubGlobal("scrollTo", () => undefined);
  vi.stubGlobal("matchMedia", () => new EventTarget());

  const container = document.createElement("div");
  const root = createRoot(container);
  unmount = () => act(() => root.unmount());
  const paneFor = () => container.querySelector<HTMLElement>("[data-pane]")?.dataset.pane;
  const expectDocked = (id: string) =>
    act(() =>
      vi.waitFor(() => {
        expect(paneFor()).toBe(id);
        expect(router.state.location.href).toBe(`/apps/${id}/answers`);
      }),
    );

  window.history.replaceState(null, "", "/apps/app-1/answers?browser=1");
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  );
  await expectDocked("app-1");

  await act(async () => container.querySelector<HTMLElement>("[data-pane]")?.click());
  expect(paneFor()).toBeUndefined();
  await act(async () => dock("app-1"));
  await expectDocked("app-1");

  await act(async () => dock("app-2"));
  await expectDocked("app-2");
});
