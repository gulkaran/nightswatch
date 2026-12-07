import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  type AgenticMcpServerConfig,
  DEFAULT_AGENTIC_TIMEOUT_MS,
  buildAgenticCommand,
  createCliAgenticRunner,
  formatCodexMcpConfigOverride,
  parseAgenticStreamOutput,
} from "./agentic-runner.js";
import {
  type CliCommandSpec,
  type CliExecResult,
  type CliExecutor,
  ProviderExecutionError,
  ProviderNotInstalledError,
  ProviderTimeoutError,
} from "./types.js";

const SAMPLE_MCP: AgenticMcpServerConfig = {
  name: "nightswatch",
  command: "/usr/local/bin/node",
  args: ["/app/dist/resume/validate-mcp.js"],
  env: {
    NIGHTSWATCH_RUN_DIR: "/tmp/run-1",
    NIGHTSWATCH_DATA_DIR: "/data",
  },
};

function makeResult(overrides: Partial<CliExecResult> = {}): CliExecResult {
  return {
    exitCode: 0,
    stdout: "",
    stderr: "",
    timedOut: false,
    durationMs: 250,
    ...overrides,
  };
}

describe("buildAgenticCommand", () => {
  it("builds claude stream-json command with --add-dir, --mcp-config, --strict-mcp-config, and --append-system-prompt", () => {
    const spec = buildAgenticCommand({
      provider: "claude",
      model: "claude-sonnet-4-6",
      systemPrompt: "SYS",
      userPrompt: "USER",
      runDir: "/tmp/run-1",
      knowledgeDir: "/data/knowledge",
      mcpServer: SAMPLE_MCP,
      mcpConfigPath: "/tmp/cfg/mcp-config.json",
    });

    expect(spec.command).toBe("claude");
    expect(spec.args).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--dangerously-skip-permissions",
      "--model",
      "claude-sonnet-4-6",
      "--add-dir",
      "/data/knowledge",
      "--mcp-config",
      "/tmp/cfg/mcp-config.json",
      "--strict-mcp-config",
      "--append-system-prompt",
      "SYS",
    ]);
    expect(spec.stdin).toBe("USER");
  });

  it("builds codex exec --json command with -C, --add-dir, and inline TOML -c mcp_servers override", () => {
    const spec = buildAgenticCommand({
      provider: "codex",
      model: "gpt-5.4-codex",
      systemPrompt: "SYS",
      userPrompt: "USER",
      runDir: "/tmp/run-1",
      knowledgeDir: "/data/knowledge",
      mcpServer: SAMPLE_MCP,
    });

    expect(spec.command).toBe("codex");
    expect(spec.args).toContain("exec");
    expect(spec.args).toContain("--json");
    expect(spec.args).toContain("--skip-git-repo-check");
    expect(spec.args).toContain("--model");
    expect(spec.args).toContain("gpt-5.4-codex");
    expect(spec.args).toContain("-C");
    expect(spec.args).toContain("/tmp/run-1");
    expect(spec.args).toContain("--add-dir");
    expect(spec.args).toContain("/data/knowledge");
    expect(spec.args).toContain(formatCodexMcpConfigOverride(SAMPLE_MCP));
    expect(spec.args.at(-1)).toBe("-");
    expect(spec.stdin).toContain("SYS");
    expect(spec.stdin).toContain("USER");
  });

  it("builds agy -p --output-format stream-json command with --add-dir and --settings", () => {
    const spec = buildAgenticCommand({
      provider: "agy",
      systemPrompt: "SYS",
      userPrompt: "USER",
      runDir: "/tmp/run-1",
      knowledgeDir: "/data/knowledge",
      mcpServer: SAMPLE_MCP,
      agySettingsPath: "/tmp/cfg/agy-settings.json",
    });

    expect(spec.command).toBe("agy");
    expect(spec.args).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--dangerously-skip-permissions",
      "--add-dir",
      "/data/knowledge",
      "--settings",
      "/tmp/cfg/agy-settings.json",
    ]);
    expect(spec.stdin).toContain("SYS");
    expect(spec.stdin).toContain("USER");
  });
});

describe("parseAgenticStreamOutput", () => {
  it("parses Claude stream-json events into finalText, model, and toolTrace", () => {
    const stdout = [
      JSON.stringify({ type: "system", model: "claude-sonnet-4-6" }),
      JSON.stringify({
        type: "assistant",
        message: {
          model: "claude-sonnet-4-6",
          content: [
            { type: "text", text: "Editing resume.tex now." },
            { type: "tool_use", name: "mcp__nightswatch__resume_validate", input: {} },
          ],
        },
      }),
      JSON.stringify({
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              content: '{"ok":true,"pageCount":1,"fillPct":97.1}',
            },
          ],
        },
      }),
      JSON.stringify({
        type: "result",
        result:
          "- Final resume PDF: resume.pdf | 1 page | 97.1% fill\n- Changes:\n- Skipped hard skills:",
      }),
    ].join("\n");

    const parsed = parseAgenticStreamOutput("claude", stdout);
    expect(parsed.detectedModel).toBe("claude-sonnet-4-6");
    expect(parsed.finalText).toContain("97.1% fill");
    expect(parsed.toolTrace.some((e) => e.kind === "validate")).toBe(true);
    expect(parsed.toolTrace.some((e) => e.kind === "message")).toBe(true);
  });

  it("parses Codex exec --json events into finalText and toolTrace", () => {
    const stdout = [
      JSON.stringify({
        type: "item.started",
        item: { type: "mcp_tool_call", tool: "resume_validate", server: "nightswatch" },
      }),
      JSON.stringify({
        type: "item.completed",
        item: {
          type: "mcp_tool_call",
          tool: "resume_validate",
          result: { content: [{ type: "text", text: '{"ok":true,"pageCount":1,"fillPct":96.2}' }] },
        },
      }),
      JSON.stringify({
        type: "item.completed",
        item: {
          type: "agent_message",
          text: "- Final resume PDF: 1 page 96.2%\n- Skipped hard skills:\n  - Rust | Not in sources",
        },
      }),
    ].join("\n");

    const parsed = parseAgenticStreamOutput("codex", stdout);
    expect(parsed.finalText).toContain("Rust | Not in sources");
    expect(parsed.toolTrace.filter((e) => e.kind === "validate")).toHaveLength(2);
  });
});

describe("createCliAgenticRunner", () => {
  it("runs once with a 10-minute default timeout, writes temp MCP config, and cleans it up after completion", async () => {
    let capturedSpec: CliCommandSpec | null = null;
    let capturedTimeout: number | undefined;
    let configExistedDuringRun = false;
    let configPathUsed = "";

    const executor: CliExecutor = vi.fn(async (spec, opts) => {
      capturedSpec = spec;
      capturedTimeout = opts.timeoutMs;
      const idx = spec.args.indexOf("--mcp-config");
      configPathUsed = idx >= 0 ? (spec.args[idx + 1] ?? "") : "";
      configExistedDuringRun = configPathUsed.length > 0 && fs.existsSync(configPathUsed);
      return makeResult({
        stdout: JSON.stringify({ type: "result", result: "Done tailoring" }),
        durationMs: 310,
      });
    });

    const runner = createCliAgenticRunner({ executor });
    const result = await runner.runAgentic({
      provider: "claude",
      systemPrompt: "SYS",
      userPrompt: "USER",
      runDir: "/tmp",
      knowledgeDir: "/tmp",
      mcpServer: SAMPLE_MCP,
    });

    expect(executor).toHaveBeenCalledTimes(1);
    expect(capturedSpec).not.toBeNull();
    expect(capturedTimeout).toBe(DEFAULT_AGENTIC_TIMEOUT_MS);
    expect(configExistedDuringRun).toBe(true);
    expect(fs.existsSync(configPathUsed)).toBe(false);
    expect(result.finalText).toBe("Done tailoring");
    expect(result.durationMs).toBe(310);
  });

  it("throws ProviderTimeoutError, ProviderNotInstalledError, and ProviderExecutionError without retrying", async () => {
    const timeoutRunner = createCliAgenticRunner({
      executor: vi.fn(async () => makeResult({ timedOut: true, exitCode: null, durationMs: 500 })),
    });
    await expect(
      timeoutRunner.runAgentic({
        provider: "codex",
        systemPrompt: "SYS",
        userPrompt: "USER",
        runDir: "/tmp",
        knowledgeDir: "/tmp",
        mcpServer: SAMPLE_MCP,
        timeoutMs: 500,
      }),
    ).rejects.toBeInstanceOf(ProviderTimeoutError);

    const missingRunner = createCliAgenticRunner({
      executor: vi.fn(async () => {
        throw Object.assign(new Error("spawn agy ENOENT"), { code: "ENOENT" });
      }),
    });
    await expect(
      missingRunner.runAgentic({
        provider: "agy",
        systemPrompt: "SYS",
        userPrompt: "USER",
        runDir: "/tmp",
        knowledgeDir: "/tmp",
        mcpServer: SAMPLE_MCP,
      }),
    ).rejects.toBeInstanceOf(ProviderNotInstalledError);

    const failExecutor = vi.fn(async () => makeResult({ exitCode: 1, stderr: "boom" }));
    const failRunner = createCliAgenticRunner({ executor: failExecutor });
    await expect(
      failRunner.runAgentic({
        provider: "codex",
        systemPrompt: "SYS",
        userPrompt: "USER",
        runDir: "/tmp",
        knowledgeDir: "/tmp",
        mcpServer: SAMPLE_MCP,
      }),
    ).rejects.toBeInstanceOf(ProviderExecutionError);
    expect(failExecutor).toHaveBeenCalledTimes(1);
  });
});
