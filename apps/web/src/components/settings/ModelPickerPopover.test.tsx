// @vitest-environment jsdom
import type { CliProvider, ProviderHealth, ThinkingLevel } from "@nightswatch/shared";
import { act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ModelPickerPopover,
  type ModelPickerValue,
  formatShortModelLabel,
  getProviderUnavailableReason,
  isProviderSelectable,
  pickerPosition,
  resolveInitialPickerTab,
  supportedThinkingLevel,
} from "./ModelPickerPopover";

function makeProvider(overrides: Partial<ProviderHealth> = {}): ProviderHealth {
  return {
    provider: "claude",
    binary: "claude",
    installed: true,
    version: "1.0.0",
    resolvedPath: "/usr/local/bin/claude",
    authenticated: true,
    authDetail: "Anthropic account",
    loginCommand: "claude auth login",
    logoutSupported: true,
    enabled: true,
    models: [],
    ...overrides,
  };
}

describe("ModelPickerPopover helpers", () => {
  it("strips Gemini prefix and thinking-level suffixes including XHigh", () => {
    expect(formatShortModelLabel("Gemini 4 Neon")).toBe("4 Neon");
    expect(formatShortModelLabel("Gemini 4 Neon (XHigh)")).toBe("4 Neon");
    expect(formatShortModelLabel("Gemini 4 Hydrogen (Medium)")).toBe("4 Hydrogen");
    expect(formatShortModelLabel("Orchestrator (Neon)")).toBe("Orchestrator (Neon)");
  });

  it("requires installed, authenticated, and enabled for a provider to be selectable", () => {
    expect(isProviderSelectable(makeProvider())).toBe(true);
    expect(isProviderSelectable(makeProvider({ enabled: false }))).toBe(false);
    expect(isProviderSelectable(makeProvider({ authenticated: false }))).toBe(false);
    expect(isProviderSelectable(makeProvider({ installed: false }))).toBe(false);
    expect(isProviderSelectable(undefined)).toBe(false);
  });

  it("explains why an unavailable provider cannot be selected", () => {
    expect(getProviderUnavailableReason("claude", makeProvider({ installed: false }))).toBe(
      "Claude is not installed",
    );
    expect(getProviderUnavailableReason("claude", makeProvider({ authenticated: false }))).toBe(
      "Claude is not connected",
    );
    expect(getProviderUnavailableReason("claude", makeProvider({ enabled: false }))).toBe(
      "Claude is disabled in Providers",
    );
  });

  it("starts on favorites when any model is starred, otherwise falls back to a selectable provider", () => {
    const codex = makeProvider({
      provider: "codex",
      binary: "codex",
      models: [{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol", favorite: false }],
    });
    const agyStarred = makeProvider({
      provider: "agy",
      binary: "agy",
      models: [{ id: "gemini-4-neon", label: "Gemini 4 Neon", favorite: true }],
    });
    const agyUnstarred = makeProvider({
      provider: "agy",
      binary: "agy",
      models: [{ id: "gemini-4-neon", label: "Gemini 4 Neon", favorite: false }],
    });

    expect(resolveInitialPickerTab([codex, agyStarred], "codex")).toBe("favorites");
    expect(resolveInitialPickerTab([codex, agyUnstarred], "agy")).toBe("agy");
    expect(
      resolveInitialPickerTab(
        [codex, makeProvider({ provider: "claude", authenticated: false })],
        "claude",
      ),
    ).toBe("codex");
  });

  it("keeps a supported thinking level, else medium, else the first the model has", () => {
    expect(supportedThinkingLevel(undefined, "extra")).toBe("extra");
    expect(supportedThinkingLevel(["low", "high"], "high")).toBe("high");
    expect(supportedThinkingLevel(["low", "medium", "high"], "extra")).toBe("medium");
    expect(supportedThinkingLevel(["low", "high"], "extra")).toBe("low");
  });
});

describe("pickerPosition", () => {
  const viewport = { width: 1280, height: 760 };

  it("opens on the preferred side when the picker fits there", () => {
    expect(pickerPosition({ top: 100, bottom: 132, right: 1000 }, viewport, "below")).toEqual({
      top: 138,
      right: 280,
      maxHeight: 420,
    });
    expect(pickerPosition({ top: 700, bottom: 732, right: 1000 }, viewport, "above")).toEqual({
      bottom: 66,
      right: 280,
      maxHeight: 420,
    });
  });

  it("flips to the roomier side near the window edge", () => {
    expect(pickerPosition({ top: 600, bottom: 632, right: 1000 }, viewport, "below")).toEqual({
      bottom: 166,
      right: 280,
      maxHeight: 420,
    });
  });

  it("shrinks to the room left and stays inside a narrow window", () => {
    const position = pickerPosition(
      { top: 180, bottom: 212, right: 120 },
      { width: 360, height: 420 },
      "below",
    );
    expect(position).toEqual({ top: 218, right: 42, maxHeight: 194 });
  });
});

describe("ModelPickerPopover", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const initialProviders: ProviderHealth[] = [
    makeProvider({
      models: [
        { id: "opus", label: "Opus", favorite: true, thinkingLevels: ["low", "medium", "high"] },
        { id: "haiku", label: "Haiku", favorite: false, thinkingLevels: ["low", "medium"] },
      ],
    }),
    makeProvider({ provider: "codex", binary: "codex", authenticated: false }),
    makeProvider({
      provider: "agy",
      binary: "agy",
      models: [{ id: "neon", label: "Gemini 4 Neon", favorite: false }],
    }),
  ];

  function Harness({
    onChange,
    onToggleFavorite,
  }: {
    onChange: (next: ModelPickerValue) => void;
    onToggleFavorite: (provider: CliProvider, modelId: string) => void;
  }) {
    const [providers, setProviders] = useState(initialProviders);
    const [value, setValue] = useState<ModelPickerValue>({
      provider: "claude",
      model: "opus",
      thinkingLevel: "high",
    });
    return (
      <ModelPickerPopover
        ariaLabel="Model"
        value={value}
        providers={providers}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
        onToggleFavorite={(provider, modelId) => {
          onToggleFavorite(provider, modelId);
          setProviders((prev) =>
            prev.map((entry) => ({
              ...entry,
              models: entry.models.map((model) =>
                entry.provider === provider && model.id === modelId
                  ? { ...model, favorite: !model.favorite }
                  : model,
              ),
            })),
          );
        }}
      />
    );
  }

  async function openPicker() {
    const onChange = vi.fn();
    const onToggleFavorite = vi.fn();
    await act(async () => {
      root.render(<Harness onChange={onChange} onToggleFavorite={onToggleFavorite} />);
    });
    await click(button("Model"));
    return { onChange, onToggleFavorite };
  }

  function button(name: string): HTMLButtonElement {
    const found = Array.from(container.querySelectorAll("button")).find(
      (item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
    );
    if (!found) throw new Error(`Missing button ${name}`);
    return found;
  }

  async function click(target: HTMLButtonElement) {
    await act(async () => target.click());
  }

  function modelNames(): (string | null)[] {
    return Array.from(container.querySelectorAll("li button[aria-pressed]")).map(
      (item) => item.textContent?.replace("Claude", "") ?? null,
    );
  }

  function levels(): { label: string | null; pressed: boolean }[] {
    return Array.from(
      container.querySelectorAll('fieldset[aria-label="Thinking level"] button'),
    ).map((item) => ({
      label: item.textContent,
      pressed: item.getAttribute("aria-pressed") === "true",
    }));
  }

  it("switches between starred and provider tabs, and explains a disabled one", async () => {
    await openPicker();
    expect(button("Starred").getAttribute("aria-pressed")).toBe("true");
    expect(modelNames()).toEqual(["Opus"]);

    await click(button("Antigravity models"));
    expect(modelNames()).toEqual(["4 Neon"]);

    expect(button("Codex models").disabled).toBe(true);
    expect(button("Codex models").title).toBe("Codex is not connected");
  });

  it("lists a model under Starred as soon as its star is clicked", async () => {
    const { onToggleFavorite, onChange } = await openPicker();
    await click(button("Claude models"));
    await click(button("Star Haiku"));

    expect(onToggleFavorite).toHaveBeenCalledWith("claude", "haiku");
    expect(onChange).not.toHaveBeenCalled();
    expect(button("Unstar Haiku").querySelector(".star-pop")).not.toBeNull();

    await click(button("Starred"));
    expect(modelNames()).toEqual(["Opus", "Haiku"]);
  });

  it("offers only the levels the selected model has and moves off one it lacks", async () => {
    const { onChange } = await openPicker();
    const at = (labels: string[], pressed: string) =>
      labels.map((label) => ({ label, pressed: label === pressed }));
    expect(levels()).toEqual(at(["Low", "Medium", "High"], "High"));

    await click(button("Low"));
    expect(onChange).toHaveBeenLastCalledWith({
      provider: "claude",
      model: "opus",
      thinkingLevel: "low" satisfies ThinkingLevel,
    });
    await click(button("High"));

    await click(button("Claude models"));
    const haiku = Array.from(container.querySelectorAll<HTMLButtonElement>("li button")).find(
      (item) => item.textContent?.endsWith("Haiku"),
    );
    if (!haiku) throw new Error("Missing Haiku row");
    await click(haiku);
    expect(onChange).toHaveBeenLastCalledWith({
      provider: "claude",
      model: "haiku",
      thinkingLevel: "medium",
    });
    expect(levels()).toEqual(at(["Low", "Medium"], "Medium"));
  });

  it("filters by search and closes on Escape", async () => {
    await openPicker();
    await click(button("Claude models"));
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search models"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(search, "hai");
      search?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(modelNames()).toEqual(["Haiku"]);

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
