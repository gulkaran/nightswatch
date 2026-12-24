import { type ProviderHealth, ProviderHealthSchema, type ThinkingLevel } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { defaultAgentModel, resolveAgentModel } from "./agent-model";

function provider(
  name: ProviderHealth["provider"],
  models: { id: string; favorite?: boolean; thinkingLevels?: ThinkingLevel[] }[],
  ready = true,
): ProviderHealth {
  return ProviderHealthSchema.parse({
    provider: name,
    binary: name,
    installed: ready,
    resolvedPath: ready ? `/usr/bin/${name}` : null,
    authenticated: ready,
    loginCommand: `${name} login`,
    models: models.map((model) => ({ label: model.id, favorite: false, ...model })),
  });
}

describe("defaultAgentModel", () => {
  it("prefers a starred model, then Claude, Codex and Antigravity in that order", () => {
    const codex = provider("codex", [{ id: "gpt-5" }, { id: "gpt-5-mini", favorite: true }]);
    const claude = provider("claude", [{ id: "opus" }]);
    expect(defaultAgentModel([claude, codex])).toEqual({
      provider: "codex",
      model: "gpt-5-mini",
      thinkingLevel: "medium",
    });
    expect(defaultAgentModel([provider("codex", [{ id: "gpt-5" }]), claude])).toEqual({
      provider: "claude",
      model: "opus",
      thinkingLevel: "medium",
    });
  });

  it("starts at a level the model offers when it has no medium", () => {
    const claude = provider("claude", [{ id: "opus", thinkingLevels: ["low", "high"] }]);
    expect(defaultAgentModel([claude])?.thinkingLevel).toBe("low");
  });

  it("skips providers that are not signed in", () => {
    expect(defaultAgentModel([provider("claude", [{ id: "opus" }], false)])).toBeNull();
  });
});

describe("resolveAgentModel", () => {
  it("keeps a pick and its thinking level only while its provider still offers the model", () => {
    const claude = provider("claude", [{ id: "opus" }, { id: "sonnet" }]);
    const picked = { provider: "claude", model: "sonnet", thinkingLevel: "high" } as const;
    expect(resolveAgentModel([claude], picked)).toEqual(picked);
    expect(
      resolveAgentModel([claude], { provider: "codex", model: "gpt-5", thinkingLevel: "high" }),
    ).toEqual({ provider: "claude", model: "opus", thinkingLevel: "medium" });
  });
});
