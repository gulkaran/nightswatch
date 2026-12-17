import type { UpdateState } from "@nightswatch/shared";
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
      renderToStaticMarkup(<UpdateAction collapsed={collapsed} state={state} install={vi.fn()} />);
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
