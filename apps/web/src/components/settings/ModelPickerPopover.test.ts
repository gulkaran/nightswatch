import type { ProviderHealth } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  formatShortModelLabel,
  getProviderUnavailableReason,
  isProviderSelectable,
  resolveInitialPickerTab,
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
});
