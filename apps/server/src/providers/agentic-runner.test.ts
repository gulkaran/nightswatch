import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  type AgenticMcpServerConfig,
  buildAgenticCommand,
  createAgenticStreamTracker,
  createCliAgenticRunner,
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
  name: "resume",
  command: "/usr/local/bin/node",
  args: ["/app/dist/resume/edit-mcp.js"],
  approvedTools: ["apply_resume_edits"],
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
    const mcpOverride = spec.args.find((arg) => arg.startsWith("mcp_servers.resume="));
    expect(mcpOverride).toBeDefined();
    expect(mcpOverride).toContain('command="/usr/local/bin/node"');
    expect(mcpOverride).toContain('args=["/app/dist/resume/edit-mcp.js"]');
    expect(mcpOverride).toContain('"NIGHTSWATCH_RUN_DIR"="/tmp/run-1"');
    expect(mcpOverride).toContain('"NIGHTSWATCH_DATA_DIR"="/data"');
    expect(spec.args.at(-1)).toBe("-");
    expect(spec.stdin).toContain("SYS");
    expect(spec.stdin).toContain("USER");
  });

  it("builds strippedHarness commands for claude and codex with minimal instructions and auto-approved MCP tools", () => {
    const claudeSpec = buildAgenticCommand({
      provider: "claude",
      model: "claude-opus-5-5",
      thinkingLevel: "medium",
      systemPrompt: "VERBATIM_SYS",
      userPrompt: "USER_DATA",
      runDir: "/tmp/run-1",
      knowledgeDir: "/tmp/run-1/empty",
      mcpServer: SAMPLE_MCP,
      mcpConfigPath: "/tmp/cfg/mcp-config.json",
      strippedHarness: true,
    });
    expect(claudeSpec.args).toContain("--effort");
    expect(claudeSpec.args[claudeSpec.args.indexOf("--effort") + 1]).toBe("medium");
    expect(claudeSpec.args).toContain("--system-prompt");
    expect(claudeSpec.args).toContain("--tools");
    expect(claudeSpec.args).toContain("");
    expect(claudeSpec.args).toContain("--no-session-persistence");
    expect(claudeSpec.args).not.toContain("--add-dir");
    expect(claudeSpec.stdin).toContain("VERBATIM_SYS");
    expect(claudeSpec.stdin).toContain("USER_DATA");

    const codexSpec = buildAgenticCommand({
      provider: "codex",
      model: "gpt-6.3-astra",
      thinkingLevel: "extra",
      systemPrompt: "VERBATIM_SYS",
      userPrompt: "USER_DATA",
      runDir: "/tmp/run-1",
      knowledgeDir: "/tmp/run-1/empty",
      mcpServer: SAMPLE_MCP,
      strippedHarness: true,
      minimalInstructionsPath: "/tmp/run-1/minimal-instructions.md",
    });
    expect(codexSpec.args).toContain('model_reasoning_effort="xhigh"');
    expect(codexSpec.args).toContain("--sandbox");
    expect(codexSpec.args).toContain("read-only");
    expect(codexSpec.args).toContain("--ignore-user-config");
    expect(codexSpec.args).toContain("shell_tool");
    expect(codexSpec.args).toContain("project_doc_max_bytes=0");
    expect(codexSpec.args).toContain(
      'model_instructions_file="/tmp/run-1/minimal-instructions.md"',
    );
    expect(codexSpec.args).toContain(
      'mcp_servers.resume.tools.apply_resume_edits.approval_mode="approve"',
    );
    expect(codexSpec.args).not.toContain("--add-dir");
  });

  it("builds agy --output-format stream-json command with --add-dir and -p=<prompt>", () => {
    const spec = buildAgenticCommand({
      provider: "agy",
      systemPrompt: "SYS",
      userPrompt: "USER",
      runDir: "/tmp/run-1",
      knowledgeDir: "/data/knowledge",
      mcpServer: SAMPLE_MCP,
    });

    expect(spec.command).toBe("agy");
    expect(spec.args.slice(0, -1)).toEqual([
      "--output-format",
      "stream-json",
      "--dangerously-skip-permissions",
      "--add-dir",
      "/data/knowledge",
    ]);
    const promptArg = spec.args.at(-1);
    expect(promptArg).toMatch(/^-p=/);
    expect(promptArg).toContain("SYS");
    expect(promptArg).toContain("USER");
    expect(spec.stdin).toBeUndefined();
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

  it("tracks live Claude waterfall spans, deduplicated token counts, and validate status incrementally", () => {
    const tracker = createAgenticStreamTracker({
      provider: "claude",
      model: null,
      runId: "run-1",
      applicationId: "app-1",
      startedAt: "2026-12-07T14:00:00.000Z",
      startedAtPerfMs: performance.now() - 1000,
    });

    tracker.pushLine(JSON.stringify({ type: "system", model: "claude-sonnet-4-6" }));
    tracker.pushLine(
      JSON.stringify({
        type: "assistant",
        message: {
          id: "msg_01",
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 1200,
            cache_read_input_tokens: 3000,
            output_tokens: 250,
          },
          content: [
            { type: "text", text: "Reading base resume." },
            {
              type: "tool_use",
              id: "tu_read",
              name: "Read",
              input: { file_path: "/tmp/run/resume.tex" },
            },
          ],
        },
      }),
    );
    tracker.pushLine(
      JSON.stringify({
        type: "assistant",
        message: {
          id: "msg_01",
          model: "claude-sonnet-4-6",
          usage: {
            input_tokens: 1200,
            cache_read_input_tokens: 3000,
            output_tokens: 250,
          },
          content: [],
        },
      }),
    );

    const midSnapshot = tracker.getSnapshot("running");
    expect(midSnapshot.model).toBe("claude-sonnet-4-6");
    expect(midSnapshot.totalTokens).toBe(4450);
    expect(midSnapshot.llmCalls).toBe(1);
    expect(midSnapshot.toolCalls).toBe(1);
    expect(midSnapshot.spans.find((s) => s.name === "Read")?.status).toBe("running");
    expect(midSnapshot.spans.find((s) => s.name === "Read")?.detail).toBe("resume.tex");

    tracker.pushLine(
      JSON.stringify({
        type: "user",
        message: {
          content: [{ type: "tool_result", tool_use_id: "tu_read", content: "\\documentclass..." }],
        },
      }),
    );
    tracker.pushLine(
      JSON.stringify({
        type: "assistant",
        message: {
          id: "msg_02",
          usage: { input_tokens: 1500, output_tokens: 400 },
          content: [
            {
              type: "tool_use",
              id: "tu_val",
              name: "mcp__nightswatch__resume_validate",
              input: {},
            },
          ],
        },
      }),
    );
    tracker.pushLine(
      JSON.stringify({
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: "tu_val",
              content: '{"ok":true,"pageCount":1,"fillPct":94.2}',
            },
          ],
        },
      }),
    );
    tracker.pushLine(JSON.stringify({ type: "result", result: "Done!" }));

    const doneSnapshot = tracker.getSnapshot("succeeded");
    expect(doneSnapshot.totalTokens).toBe(6350);
    expect(doneSnapshot.toolCalls).toBe(2);
    expect(doneSnapshot.errors).toBe(0);
    const valSpan = doneSnapshot.spans.find((s) => s.kind === "validate");
    expect(valSpan?.status).toBe("succeeded");
    expect(valSpan?.detail).toBe("1 page · 94% fill");
  });
});

describe("createCliAgenticRunner", () => {
  it("records streamed token totals once even if the process times out after its result", async () => {
    const onUsage = vi.fn();
    const runner = createCliAgenticRunner({
      onUsage,
      executor: async (_, options) => {
        const usage = { input_tokens: 12, output_tokens: 5, cache_read_input_tokens: 30 };
        const lines = [
          JSON.stringify({ type: "assistant", message: { id: "1", usage, content: [] } }),
          JSON.stringify({ type: "result", result: "Done", usage, total_cost_usd: 0.01 }),
        ];
        for (const line of lines) options.onStdoutLine?.(line);
        return makeResult({ stdout: lines.join("\n"), timedOut: true, exitCode: null });
      },
    });
    await expect(
      runner.runAgentic({
        provider: "claude",
        model: "claude-sonnet-4-6",
        systemPrompt: "SYS",
        userPrompt: "USER",
        runDir: "/tmp",
        knowledgeDir: "/tmp",
        mcpServer: SAMPLE_MCP,
        onTraceUpdate: vi.fn(),
      }),
    ).rejects.toBeInstanceOf(ProviderTimeoutError);
    expect(onUsage).toHaveBeenCalledTimes(1);
    expect(onUsage).toHaveBeenCalledWith({
      provider: "claude",
      model: "claude-sonnet-4-6",
      inputTokens: 42,
      cachedInputTokens: 30,
      outputTokens: 5,
      costUsd: 0.01,
    });
  });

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

    const onUsage = vi.fn();
    const runner = createCliAgenticRunner({ executor, onUsage });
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
    expect(capturedTimeout).toBe(600_000);
    expect(configExistedDuringRun).toBe(true);
    expect(fs.existsSync(configPathUsed)).toBe(false);
    expect(onUsage).toHaveBeenCalledTimes(1);
    expect(onUsage).toHaveBeenCalledWith({
      provider: "claude",
      model: null,
      inputTokens: null,
      cachedInputTokens: null,
      outputTokens: null,
      costUsd: null,
    });
    expect(result.finalText).toBe("Done tailoring");
    expect(result.durationMs).toBe(310);
  });

  it("parses agy stream-json init, step_update, and result events", () => {
    const stdout = [
      JSON.stringify({ event: "init", conversation_id: "conv-1", init: { cwd: "/tmp/run-1" } }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 1,
          state: "DONE",
          step_type: "agent_response",
          usage: { input_tokens: 1000, output_tokens: 120, cache_read_tokens: 200 },
        },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 2,
          state: "ACTIVE",
          step_type: "tool",
          tool_name: "resume_validate",
          tool_info: { name: "resume_validate", parameters: {} },
        },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 2,
          state: "DONE",
          step_type: "tool",
          tool_name: "resume_validate",
          duration_seconds: 0.5,
          tool_info: {
            name: "resume_validate",
            output: '{"ok":true,"pageCount":1,"fillPct":88.5,"warnings":[]}',
          },
        },
      }),
      JSON.stringify({
        event: "result",
        result: {
          status: "SUCCESS",
          response: '{"summary":"Tailored via agy","changes":[]}',
          duration_seconds: 3.2,
          usage: { input_tokens: 1500, output_tokens: 250, cache_read_tokens: 200 },
        },
      }),
    ].join("\n");

    const parsed = parseAgenticStreamOutput("agy", stdout);
    expect(parsed.finalText).toBe('{"summary":"Tailored via agy","changes":[]}');
    expect(parsed.toolTrace.some((e) => e.kind === "validate")).toBe(true);
  });

  it("drops speculative 1ms LLM spans across parallel tools, unwraps call_mcp_tool, and tracks cached tokens for agy", () => {
    const tracker = createAgenticStreamTracker({
      provider: "agy",
      model: "gemini-4-neon-medium",
      runId: "run-agy-1",
      applicationId: "app-1",
      startedAt: "2026-12-09T08:00:00.000Z",
      startedAtPerfMs: performance.now(),
    });

    const lines = [
      JSON.stringify({ event: "init", conversation_id: "conv-1", init: { cwd: "/tmp/run-1" } }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 1,
          state: "DONE",
          step_type: "agent_response",
          duration_seconds: 2.5,
          usage: { input_tokens: 2000, output_tokens: 300, cache_read_tokens: 0 },
        },
      }),
      // Two parallel read_file calls streamed back-to-back
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 2,
          state: "ACTIVE",
          step_type: "tool",
          tool_name: "read_file",
          tool_info: { name: "read_file", parameters: { Path: "/tmp/run-1/resume.tex" } },
        },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 2,
          state: "DONE",
          step_type: "tool",
          tool_name: "read_file",
          duration_seconds: 0.4,
          tool_info: {
            name: "read_file",
            parameters: { Path: "/tmp/run-1/resume.tex" },
            output: "189 lines, 8198 bytes",
          },
        },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 3,
          state: "ACTIVE",
          step_type: "tool",
          tool_name: "call_mcp_tool",
          tool_info: {
            name: "call_mcp_tool",
            parameters: {
              ServerName: "nightswatch_nightswatch",
              ToolName: "resume_validate",
              Arguments: {},
            },
          },
        },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 3,
          state: "DONE",
          step_type: "tool",
          tool_name: "call_mcp_tool",
          duration_seconds: 0.6,
          tool_info: {
            name: "call_mcp_tool",
            parameters: { ToolName: "resume_validate" },
            output: '{"ok":true,"pageCount":1,"fillPct":98.3}',
          },
        },
      }),
      // Second real LLM turn + edit_file with empty output
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 4,
          state: "DONE",
          step_type: "agent_response",
          duration_seconds: 3.1,
          usage: { input_tokens: 1200, output_tokens: 200, cache_read_tokens: 7800 },
        },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 5,
          state: "ACTIVE",
          step_type: "tool",
          tool_name: "edit_file",
          tool_info: { name: "edit_file", parameters: { Path: "/tmp/run-1/resume.tex" } },
        },
      }),
      JSON.stringify({
        event: "step_update",
        step_update: {
          step_index: 5,
          state: "DONE",
          step_type: "tool",
          tool_name: "edit_file",
          duration_seconds: 0.3,
          tool_info: { name: "edit_file", parameters: { Path: "/tmp/run-1/resume.tex" } },
        },
      }),
      JSON.stringify({
        event: "result",
        result: {
          status: "SUCCESS",
          response: "Tailored cleanly",
          duration_seconds: 6.9,
          usage: { input_tokens: 3200, output_tokens: 500, cache_read_tokens: 7800 },
        },
      }),
    ];

    for (const line of lines) {
      tracker.pushLine(line);
    }

    const snap = tracker.getSnapshot("succeeded");
    expect(snap.llmCalls).toBe(2);
    expect(snap.toolCalls).toBe(3);
    expect(snap.inputTokens).toBe(11000);
    expect(snap.cachedInputTokens).toBe(7800);
    expect(snap.outputTokens).toBe(500);
    expect(snap.totalTokens).toBe(11500);

    const readSpan = snap.spans.find((s) => s.name === "read_file");
    expect(readSpan?.detail).toBe("resume.tex");

    const validateSpan = snap.spans.find((s) => s.kind === "validate");
    expect(validateSpan?.name).toBe("resume_validate");
    expect(validateSpan?.detail).toBe("1 page · 98% fill");

    const editSpan = snap.spans.find((s) => s.name === "edit_file");
    expect(editSpan?.detail).toBe("resume.tex");
    expect(editSpan?.summary).toBe("edit_file (resume.tex)");
  });

  it("drops speculative 1ms LLM spans across parallel codex commands and does not double-count cached_input_tokens", () => {
    const tracker = createAgenticStreamTracker({
      provider: "codex",
      model: "gpt-5.4",
      runId: "run-codex-1",
      applicationId: "app-1",
      startedAt: "2026-12-09T08:00:00.000Z",
      startedAtPerfMs: performance.now(),
    });

    const lines = [
      JSON.stringify({ type: "thread.started", thread_id: "t-1" }),
      JSON.stringify({ type: "turn.started" }),
      JSON.stringify({
        type: "item.started",
        item: {
          id: "item_1",
          type: "command_execution",
          command: "cat a.txt",
          status: "in_progress",
        },
      }),
      JSON.stringify({
        type: "item.completed",
        item: {
          id: "item_1",
          type: "command_execution",
          command: "cat a.txt",
          exit_code: 0,
          status: "completed",
        },
      }),
      JSON.stringify({
        type: "item.started",
        item: {
          id: "item_2",
          type: "command_execution",
          command: "cat b.txt",
          status: "in_progress",
        },
      }),
      JSON.stringify({
        type: "item.completed",
        item: {
          id: "item_2",
          type: "command_execution",
          command: "cat b.txt",
          exit_code: 0,
          status: "completed",
        },
      }),
      JSON.stringify({
        type: "item.completed",
        item: { id: "item_3", type: "agent_message", text: "Done tailoring" },
      }),
      JSON.stringify({
        type: "turn.completed",
        usage: {
          input_tokens: 53645,
          cached_input_tokens: 43520,
          cache_write_input_tokens: 0,
          output_tokens: 167,
        },
      }),
    ];

    for (const line of lines) {
      tracker.pushLine(line);
    }

    const snap = tracker.getSnapshot("succeeded");
    // Only the initial turn + post-tool synthesis turn (no fake 1ms span between item_1 and item_2)
    expect(snap.llmCalls).toBe(2);
    expect(snap.toolCalls).toBe(2);
    // OpenAI input_tokens already includes cached_input_tokens — never double-count!
    expect(snap.inputTokens).toBe(53645);
    expect(snap.cachedInputTokens).toBe(43520);
    expect(snap.outputTokens).toBe(167);
    expect(snap.totalTokens).toBe(53812);
    // Usage attached to the final LLM span even though agent_message closed it before turn.completed
    const llmSpans = snap.spans.filter((s) => s.kind === "llm");
    expect(llmSpans.at(-1)?.inputTokens).toBe(53645);
    expect(llmSpans.at(-1)?.cachedInputTokens).toBe(43520);
  });

  it("stages workspace .agents/plugins/<name> MCP config for agy and cleans up after run", async () => {
    const tempRunDir = fs.mkdtempSync(path.join(os.tmpdir(), "nw-agy-test-"));
    try {
      let pluginJsonExisted = false;
      let mcpConfigContents = "";
      const executor: CliExecutor = vi.fn(async () => {
        const pluginDir = path.join(tempRunDir, ".agents", "plugins", SAMPLE_MCP.name);
        pluginJsonExisted = fs.existsSync(path.join(pluginDir, "plugin.json"));
        mcpConfigContents = fs.readFileSync(path.join(pluginDir, "mcp_config.json"), "utf8");
        return makeResult({
          stdout: JSON.stringify({
            event: "result",
            result: { status: "SUCCESS", response: "Done via agy" },
          }),
          durationMs: 210,
        });
      });

      const runner = createCliAgenticRunner({ executor });
      const result = await runner.runAgentic({
        provider: "agy",
        systemPrompt: "SYS",
        userPrompt: "USER",
        runDir: tempRunDir,
        knowledgeDir: tempRunDir,
        mcpServer: SAMPLE_MCP,
      });

      expect(pluginJsonExisted).toBe(true);
      expect(JSON.parse(mcpConfigContents)).toEqual({
        mcpServers: {
          resume: {
            command: SAMPLE_MCP.command,
            args: SAMPLE_MCP.args,
            env: SAMPLE_MCP.env,
          },
        },
      });
      expect(fs.existsSync(path.join(tempRunDir, ".agents"))).toBe(false);
      expect(result.finalText).toBe("Done via agy");
    } finally {
      fs.rmSync(tempRunDir, { recursive: true, force: true });
    }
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
