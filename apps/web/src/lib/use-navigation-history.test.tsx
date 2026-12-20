// @vitest-environment jsdom
import { useNavigationHistory } from "@/lib/use-navigation-history";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

function createTestApp() {
  let latest: ReturnType<typeof useNavigationHistory> | null = null;

  function NavProbe() {
    latest = useNavigationHistory();
    return (
      <div>
        <button
          type="button"
          data-testid="back"
          disabled={!latest.canGoBack}
          onClick={latest.goBack}
        >
          Back
        </button>
        <button
          type="button"
          data-testid="forward"
          disabled={!latest.canGoForward}
          onClick={latest.goForward}
        >
          Forward
        </button>
      </div>
    );
  }

  const rootRoute = createRootRoute({ component: NavProbe });
  const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/" });
  const submittedRoute = createRoute({ getParentRoute: () => rootRoute, path: "/submitted" });
  const gmailRoute = createRoute({ getParentRoute: () => rootRoute, path: "/gmail" });
  const routeTree = rootRoute.addChildren([homeRoute, submittedRoute, gmailRoute]);
  const history = createMemoryHistory({ initialEntries: ["/"] });
  const router = createRouter({ routeTree, history });

  return { router, getLatest: () => latest };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("useNavigationHistory", () => {
  it("tracks back and forward availability across pushes, back, forward, and new branches", async () => {
    const { router } = createTestApp();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      await router.load();
      root.render(<RouterProvider router={router} />);
    });

    const backBtn = () => container.querySelector<HTMLButtonElement>('[data-testid="back"]');
    const forwardBtn = () => container.querySelector<HTMLButtonElement>('[data-testid="forward"]');

    expect(backBtn()?.disabled).toBe(true);
    expect(forwardBtn()?.disabled).toBe(true);

    await act(async () => {
      await router.navigate({ to: "/submitted" });
    });
    expect(router.state.location.pathname).toBe("/submitted");
    expect(backBtn()?.disabled).toBe(false);
    expect(forwardBtn()?.disabled).toBe(true);

    await act(async () => {
      backBtn()?.click();
      await router.load();
    });
    expect(router.state.location.pathname).toBe("/");
    expect(backBtn()?.disabled).toBe(true);
    expect(forwardBtn()?.disabled).toBe(false);

    await act(async () => {
      forwardBtn()?.click();
      await router.load();
    });
    expect(router.state.location.pathname).toBe("/submitted");
    expect(backBtn()?.disabled).toBe(false);
    expect(forwardBtn()?.disabled).toBe(true);

    // Going back then pushing a new route clears forward history.
    await act(async () => {
      backBtn()?.click();
      await router.load();
    });
    expect(forwardBtn()?.disabled).toBe(false);
    await act(async () => {
      await router.navigate({ to: "/gmail" });
    });
    expect(router.state.location.pathname).toBe("/gmail");
    expect(backBtn()?.disabled).toBe(false);
    expect(forwardBtn()?.disabled).toBe(true);

    act(() => {
      root.unmount();
    });
  });
});
