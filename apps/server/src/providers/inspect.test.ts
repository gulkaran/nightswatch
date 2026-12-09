import { describe, expect, it } from "vitest";
import { parseAgyModelsOutput, resolveAgyModelId } from "./inspect.js";

describe("parseAgyModelsOutput", () => {
  it("deduplicates thinking-level variants into base models with ordered thinkingLevels", () => {
    const raw = [
      "\r⠋ Fetching available models...\rgemini-4-neon-high             Gemini 4 Neon (High)",
      "gemini-4-neon-xhigh            Gemini 4 Neon (XHigh)",
      "gemini-4-neon-medium           Gemini 4 Neon (Medium)",
      "gemini-4-neon-low              Gemini 4 Neon (Low)",
      "gemini-4-carbon-medium         Gemini 4 Carbon (Medium)",
      "gemini-4-carbon-high           Gemini 4 Carbon (High)",
      "gemini-4-carbon-low            Gemini 4 Carbon (Low)",
      "gemini-pro-orchestrator-neon   Orchestrator (Neon)",
      "claude-opus-5-5-low\tClaude Opus 5.5 (Low)",
      "claude-opus-5-5-high\tClaude Opus 5.5 (High)",
    ].join("\n");

    expect(parseAgyModelsOutput(raw)).toEqual([
      {
        id: "gemini-4-neon",
        label: "Gemini 4 Neon",
        thinkingLevels: ["low", "medium", "high", "extra"],
      },
      {
        id: "gemini-4-carbon",
        label: "Gemini 4 Carbon",
        thinkingLevels: ["low", "medium", "high"],
      },
      {
        id: "gemini-pro-orchestrator-neon",
        label: "Orchestrator (Neon)",
      },
      {
        id: "claude-opus-5-5",
        label: "Claude Opus 5.5",
        thinkingLevels: ["low", "high"],
      },
    ]);
  });
});

describe("resolveAgyModelId", () => {
  it("appends thinking suffix for base models and maps extra to xhigh", () => {
    expect(resolveAgyModelId("gemini-4-neon", "medium")).toBe("gemini-4-neon-medium");
    expect(resolveAgyModelId("gemini-4-neon", "extra")).toBe("gemini-4-neon-xhigh");
    expect(resolveAgyModelId("gemini-4-neon-high", "low")).toBe("gemini-4-neon-high");
    expect(resolveAgyModelId("gemini-pro-orchestrator-neon", "high")).toBe(
      "gemini-pro-orchestrator-neon",
    );
  });
});
