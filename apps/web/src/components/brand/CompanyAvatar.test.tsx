// @vitest-environment jsdom
import {
  CompanyAvatar,
  LogoVersionContext,
  clearLogoStatusCache,
} from "@/components/brand/CompanyAvatar";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

function mount(node: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  return {
    container,
    unmount() {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

afterEach(() => {
  clearLogoStatusCache();
  document.documentElement.classList.remove("dark");
  document.body.innerHTML = "";
});

describe("CompanyAvatar caching", () => {
  it("remembers failed logo URLs across remounts and renders the initial synchronously without an img", () => {
    const first = mount(
      <LogoVersionContext.Provider value="v1">
        <CompanyAvatar company="Clera" />
      </LogoVersionContext.Provider>,
    );
    const img = first.container.querySelector("img");
    expect(img).not.toBeNull();
    expect(first.container.textContent).toBe("C");

    act(() => {
      img?.dispatchEvent(new Event("error"));
    });
    expect(first.container.querySelector("img")).toBeNull();
    expect(first.container.textContent).toBe("C");
    first.unmount();

    const second = mount(
      <LogoVersionContext.Provider value="v1">
        <CompanyAvatar company="Clera" />
      </LogoVersionContext.Provider>,
    );
    expect(second.container.querySelector("img")).toBeNull();
    expect(second.container.textContent).toBe("C");
    second.unmount();

    const refreshed = mount(
      <LogoVersionContext.Provider value="v2">
        <CompanyAvatar company="Clera" />
      </LogoVersionContext.Provider>,
    );
    expect(refreshed.container.querySelector("img")).not.toBeNull();
    refreshed.unmount();
  });
});

describe("CompanyAvatar theming", () => {
  it("requests ?theme=dark when mounted in dark mode", () => {
    document.documentElement.classList.add("dark");
    const view = mount(
      <LogoVersionContext.Provider value="v1">
        <CompanyAvatar company="Anthropic" />
      </LogoVersionContext.Provider>,
    );

    expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/logos/anthropic.com?theme=dark&v=v1",
    );

    view.unmount();
  });

  it("switches logo URLs reactively between ?theme=light and ?theme=dark when .dark toggles on documentElement", async () => {
    const view = mount(
      <LogoVersionContext.Provider value="v1">
        <CompanyAvatar company="Anthropic" />
      </LogoVersionContext.Provider>,
    );

    expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/logos/anthropic.com?theme=light&v=v1",
    );

    await act(async () => {
      document.documentElement.classList.add("dark");
      await Promise.resolve();
    });

    expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/logos/anthropic.com?theme=dark&v=v1",
    );

    await act(async () => {
      document.documentElement.classList.remove("dark");
      await Promise.resolve();
    });

    expect(view.container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/logos/anthropic.com?theme=light&v=v1",
    );

    view.unmount();
  });
});
