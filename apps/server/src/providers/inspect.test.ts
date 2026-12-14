import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  inspectProvider,
  parseAgyModelsOutput,
  readClaudeCachedModels,
  resolveAgyModelId,
} from "./inspect.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-inspect-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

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

describe("readClaudeCachedModels", () => {
  it("reads main models from the newest cc catalog, skips badges and overflow, and normalizes labels and thinking levels", () => {
    const configDir = makeTempDir();
    const catalogDir = path.join(configDir, "cache", "model-catalog");
    fs.mkdirSync(catalogDir, { recursive: true });

    fs.writeFileSync(
      path.join(catalogDir, "acct-cc.badges.json"),
      JSON.stringify({
        fetchedAt: 9_999_999,
        catalog: {
          surface: "cc",
          config: {
            models: [{ id: "claude-should-ignore", section: "main" }],
          },
        },
      }),
    );

    fs.writeFileSync(
      path.join(catalogDir, "older-cc.json"),
      JSON.stringify({
        fetchedAt: 1_000,
        catalog: {
          surface: "cc",
          config: {
            models: [{ id: "claude-opus-4-6", name: "Opus 4.6", section: "main" }],
          },
        },
      }),
    );

    fs.writeFileSync(
      path.join(catalogDir, "newer-cc.json"),
      JSON.stringify({
        fetchedAt: 2_000,
        catalog: {
          surface: "cc",
          config: {
            models: [
              {
                id: "claude-opus-5-5",
                name: "Opus 5.5",
                section: "main",
                thinking: {
                  effort_options: [
                    { id: "low" },
                    { id: "medium" },
                    { id: "high" },
                    { id: "xhigh" },
                    { id: "max" },
                  ],
                },
              },
              {
                id: "claude-fable-5-2",
                name: "Claude Fable 5.2",
                section: "main",
                runtime: { effort_levels: ["medium", "high", "xhigh"] },
              },
              {
                id: "claude-opus-4-6",
                name: "Opus 4.6",
                section: "overflow",
              },
            ],
          },
        },
      }),
    );

    expect(readClaudeCachedModels(configDir)).toEqual([
      {
        id: "claude-opus-5-5",
        label: "Claude Opus 5.5",
        thinkingLevels: ["low", "medium", "high", "extra"],
      },
      {
        id: "claude-fable-5-2",
        label: "Claude Fable 5.2",
        thinkingLevels: ["medium", "high", "extra"],
      },
    ]);
  });

  it("returns empty array when model-catalog directory does not exist", () => {
    const configDir = makeTempDir();
    expect(readClaudeCachedModels(configDir)).toEqual([]);
  });
});

describe("inspectProvider claude", () => {
  it("uses updated Claude 5.x defaults when no cache exists", async () => {
    const prevConfigDir = process.env.CLAUDE_CONFIG_DIR;
    const emptyDir = makeTempDir();
    process.env.CLAUDE_CONFIG_DIR = emptyDir;
    try {
      const health = await inspectProvider("claude", {
        whichImpl: () => "/usr/local/bin/claude",
        executor: async (spec) => {
          if (spec.args[0] === "--version") {
            return {
              stdout: "2.1.346 (Claude Code)",
              stderr: "",
              exitCode: 0,
              timedOut: false,
              durationMs: 1,
            };
          }
          return {
            stdout: JSON.stringify({ loggedIn: true, subscriptionType: "max" }),
            stderr: "",
            exitCode: 0,
            timedOut: false,
            durationMs: 1,
          };
        },
      });

      expect(health.authenticated).toBe(true);
      expect(health.models.map((m) => m.id)).toEqual([
        "claude-opus-5-5",
        "claude-sonnet-5-5",
        "claude-fable-5-2",
        "claude-haiku-5-5",
      ]);
    } finally {
      if (prevConfigDir === undefined) {
        Reflect.deleteProperty(process.env, "CLAUDE_CONFIG_DIR");
      } else {
        process.env.CLAUDE_CONFIG_DIR = prevConfigDir;
      }
    }
  });
});
