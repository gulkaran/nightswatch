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

const LOADED_RING_CLASSES = [
  "after:pointer-events-none",
  "after:absolute",
  "after:inset-0",
  "after:rounded-[inherit]",
  "after:ring-1",
  "after:ring-inset",
  "after:ring-black/8",
  "dark:after:ring-white/12",
];

describe("CompanyAvatar theming and fallback", () => {
  it("keeps the theme fallback surface without hairline ring before load and after error", () => {
    const view = mount(
      <LogoVersionContext.Provider value="v1">
        <CompanyAvatar company="Anthropic" />
      </LogoVersionContext.Provider>,
    );

    const frame = view.container.firstElementChild as HTMLElement;
    const img = view.container.querySelector("img") as HTMLImageElement;
    expect(view.container.textContent).toBe("A");
    expect(frame.classList.contains("bg-sidebar-row-active")).toBe(true);
    for (const token of LOADED_RING_CLASSES) {
      expect(frame.classList.contains(token)).toBe(false);
    }
    expect(img).not.toBeNull();
    expect(img.classList.contains("opacity-0")).toBe(true);
    expect(img.classList.contains("bg-zinc-100")).toBe(false);

    act(() => {
      img.dispatchEvent(new Event("error"));
    });

    expect(view.container.querySelector("img")).toBeNull();
    expect(view.container.textContent).toBe("A");
    expect(frame.classList.contains("bg-sidebar-row-active")).toBe(true);
    for (const token of LOADED_RING_CLASSES) {
      expect(frame.classList.contains(token)).toBe(false);
    }

    view.unmount();
  });

  it("renders loaded images without forced bg-zinc-100 backing while preserving the inset hairline ring and caller ring classes", () => {
    const view = mount(
      <LogoVersionContext.Provider value="v1">
        <CompanyAvatar company="Anthropic" className="ring-1 ring-background" />
      </LogoVersionContext.Provider>,
    );

    const frame = view.container.firstElementChild as HTMLElement;
    const img = view.container.querySelector("img") as HTMLImageElement;

    act(() => {
      img.dispatchEvent(new Event("load"));
    });

    expect(view.container.textContent).toBe("");
    expect(img.classList.contains("bg-zinc-100")).toBe(false);
    expect(img.classList.contains("opacity-100")).toBe(true);
    expect(img.classList.contains("opacity-0")).toBe(false);
    for (const token of LOADED_RING_CLASSES) {
      expect(frame.classList.contains(token)).toBe(true);
    }
    expect(frame.classList.contains("ring-1")).toBe(true);
    expect(frame.classList.contains("ring-background")).toBe(true);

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

  it("requests the themed server route first and falls back to the direct board logoUrl on error", () => {
    const directUrl = "https://cdn.example.com/stripe-logo.png";
    const view = mount(
      <LogoVersionContext.Provider value="v1">
        <CompanyAvatar
          company="Stripe"
          logoUrl={directUrl}
          postingUrl="https://boards.greenhouse.io/stripe/jobs/123"
        />
      </LogoVersionContext.Provider>,
    );

    const frame = view.container.firstElementChild as HTMLElement;
    const primaryImg = view.container.querySelector("img") as HTMLImageElement;
    expect(primaryImg.getAttribute("src")).toBe("/api/logos/stripe.com?theme=light&v=v1");

    act(() => {
      primaryImg.dispatchEvent(new Event("error"));
    });

    const fallbackImg = view.container.querySelector("img") as HTMLImageElement;
    expect(fallbackImg).not.toBeNull();
    expect(fallbackImg.getAttribute("src")).toBe(directUrl);
    expect(fallbackImg.classList.contains("bg-zinc-100")).toBe(false);

    act(() => {
      fallbackImg.dispatchEvent(new Event("load"));
    });

    expect(fallbackImg.getAttribute("src")).toBe(directUrl);
    expect(fallbackImg.classList.contains("bg-zinc-100")).toBe(false);
    expect(fallbackImg.classList.contains("opacity-100")).toBe(true);
    for (const token of LOADED_RING_CLASSES) {
      expect(frame.classList.contains(token)).toBe(true);
    }

    view.unmount();
  });
});
