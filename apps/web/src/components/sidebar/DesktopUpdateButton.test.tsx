import { TooltipProvider } from "@/components/ui/tooltip";
import type { UpdateState } from "@nightswatch/shared";
// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { DesktopUpdateButton, UpdateAction } from "./DesktopUpdateButton";

it("leaves the browser dock empty", () => {
  expect(renderToStaticMarkup(<DesktopUpdateButton collapsed={false} />)).toBe("");
});
it.each([true, false])(
  "shows download progress then offers restart (collapsed %s)",
  (collapsed) => {
    const render = (state: UpdateState) =>
      renderToStaticMarkup(
        <TooltipProvider>
          <UpdateAction collapsed={collapsed} state={state} onUpdate={vi.fn()} />
        </TooltipProvider>,
      );
    const progress = render({ kind: "downloading", percent: 42 });
    expect(progress).toContain("Downloading update 42%");
    expect(progress).toContain('disabled=""');
    expect(progress.includes("42%</button>")).toBe(!collapsed);
    const ready = render({ kind: "ready", version: "1.2.3" });
    expect(ready).toContain("Restart to update to 1.2.3");
    expect(ready.includes("Update</button>")).toBe(!collapsed);
    expect(ready).not.toContain('disabled=""');
  },
);

it.each([true, false])("opens the unsigned download (collapsed %s)", async (collapsed) => {
  const installUpdate = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.nightswatchDesktop = {
    titleBar: "native",
    getUpdateState: async () => ({ kind: "available", version: "1.10.0" }),
    onUpdateState: () => () => {},
    installUpdate,
    setAttention: vi.fn(),
    onOpenApplication: vi.fn(),
  };
  try {
    await act(async () =>
      root.render(
        <TooltipProvider>
          <DesktopUpdateButton collapsed={collapsed} />
        </TooltipProvider>,
      ),
    );
    const button = container.querySelector("button");
    expect(button?.getAttribute("aria-label")).toBe("Download Nightswatch 1.10.0 from GitHub");
    expect(button?.textContent).toBe(collapsed ? "" : "Download");
    button?.click();
    expect(installUpdate).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    window.nightswatchDesktop = undefined;
    vi.unstubAllGlobals();
  }
});
