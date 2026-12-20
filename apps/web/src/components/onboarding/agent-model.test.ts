import { type ProviderHealth, ProviderHealthSchema } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { defaultAgentModel, resolveAgentModel } from "./agent-model";

function provider(
  name: ProviderHealth["provider"],
  models: { id: string; favorite?: boolean }[],
  ready = true,
): ProviderHealth {
  return ProviderHealthSchema.parse({
    provider: name,
    binary: name,
    installed: ready,
    resolvedPath: ready ? `/usr/bin/${name}` : null,
    authenticated: ready,
    loginCommand: `${name} login`,
    models: models.map((model) => ({ id: model.id, label: model.id, favorite: !!model.favorite })),
  });
}

describe("defaultAgentModel", () => {
  it("prefers a starred model, then Claude, Codex and Antigravity in that order", () => {
    const codex = provider("codex", [{ id: "gpt-5" }, { id: "gpt-5-mini", favorite: true }]);
    const claude = provider("claude", [{ id: "opus" }]);
    expect(defaultAgentModel([claude, codex])).toEqual({ provider: "codex", model: "gpt-5-mini" });
    expect(defaultAgentModel([provider("codex", [{ id: "gpt-5" }]), claude])).toEqual({
      provider: "claude",
      model: "opus",
    });
  });

  it("skips providers that are not signed in", () => {
    expect(defaultAgentModel([provider("claude", [{ id: "opus" }], false)])).toBeNull();
  });
});

describe("resolveAgentModel", () => {
  it("keeps a pick only while its provider still offers it", () => {
    const claude = provider("claude", [{ id: "opus" }, { id: "sonnet" }]);
    expect(resolveAgentModel([claude], { provider: "claude", model: "sonnet" })).toEqual({
      provider: "claude",
      model: "sonnet",
    });
    expect(resolveAgentModel([claude], { provider: "codex", model: "gpt-5" })).toEqual({
      provider: "claude",
      model: "opus",
    });
  });
});
