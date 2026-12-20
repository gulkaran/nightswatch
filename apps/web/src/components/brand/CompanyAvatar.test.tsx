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

    // A new logoVersion invalidates the cached miss.
    const refreshed = mount(
      <LogoVersionContext.Provider value="v2">
        <CompanyAvatar company="Clera" />
      </LogoVersionContext.Provider>,
    );
    expect(refreshed.container.querySelector("img")).not.toBeNull();
    refreshed.unmount();
  });
});
