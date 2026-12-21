import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  type CliCommandSpec,
  type CliExecResult,
  type CliExecutor,
  PROVIDER_REGISTRY,
  ProviderExecutionError,
  ProviderNotInstalledError,
  ProviderOutputParseError,
  ProviderTimeoutError,
  createCliProviderRunner,
  detectInstalledProviders,
  extractAndParseJson,
  spawnCliExecutor,
} from "./index.js";

const SampleSchema = z.object({
  summary: z.string().min(1),
  keywords: z.array(z.string().min(1)),
});

function makeExecResult(overrides: Partial<CliExecResult> = {}): CliExecResult {
  return {
    exitCode: 0,
    stdout: JSON.stringify({ summary: "ok", keywords: ["typescript"] }),
    stderr: "",
    timedOut: false,
    durationMs: 42,
    ...overrides,
  };
}

describe("extractAndParseJson", () => {
  it("parses raw JSON objects and arrays", () => {
    const obj = extractAndParseJson(
      '{"summary": "Backend role", "keywords": ["Node", "SQLite"]}',
      SampleSchema,
    );
    expect(obj).toEqual({ summary: "Backend role", keywords: ["Node", "SQLite"] });

    const arr = extractAndParseJson('["codex", "claude", "agy"]', z.array(z.string()));
    expect(arr).toEqual(["codex", "claude", "agy"]);
  });

  it("extracts JSON from markdown json-tagged and unlabeled fenced blocks", () => {
    const tagged = [
      "Here is the structured response:",
      "```json",
      '{"summary": "Tagged fence", "keywords": ["Hono"]}',
      "```",
    ].join("\n");
    expect(extractAndParseJson(tagged, SampleSchema)).toEqual({
      summary: "Tagged fence",
      keywords: ["Hono"],
    });

    const unlabeled = [
      "Output:",
      "```",
      '{"summary": "Plain fence", "keywords": ["Drizzle"]}',
      "```",
    ].join("\n");
    expect(extractAndParseJson(unlabeled, SampleSchema)).toEqual({
      summary: "Plain fence",
      keywords: ["Drizzle"],
    });
  });

  it("extracts JSON embedded in surrounding prose with braces inside strings and decoy braces", () => {
    const prose =
      'Note {ignore this prose note}. Result: {"summary": "Handles {braces} safely", "keywords": ["Vitest", "Zod"]} — done.';
    expect(extractAndParseJson(prose, SampleSchema)).toEqual({
      summary: "Handles {braces} safely",
      keywords: ["Vitest", "Zod"],
    });
  });

  it("throws ProviderOutputParseError on invalid or empty JSON output", () => {
    expect(() => extractAndParseJson("   ", SampleSchema)).toThrow(ProviderOutputParseError);

    let caught: unknown;
    try {
      extractAndParseJson("Sorry, I cannot return structured data right now.", SampleSchema);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ProviderOutputParseError);
    expect((caught as ProviderOutputParseError).rawOutput).toBe(
      "Sorry, I cannot return structured data right now.",
    );
  });

  it("throws ProviderOutputParseError when JSON fails Zod schema validation", () => {
    let caught: unknown;
    try {
      extractAndParseJson('{"summary": "", "keywords": [123]}', SampleSchema);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ProviderOutputParseError);
    const parseError = caught as ProviderOutputParseError;
    expect(parseError.cause).toBeInstanceOf(z.ZodError);
    expect(parseError.rawOutput).toBe('{"summary": "", "keywords": [123]}');
  });
});

describe("createCliProviderRunner", () => {
  it("invokes claude without --model when model is omitted, using the CLI's configured default", async () => {
    const captured: CliCommandSpec[] = [];
    const executor: CliExecutor = vi.fn(async (spec) => {
      captured.push(spec);
      return makeExecResult({
        stdout: JSON.stringify({
          type: "result",
          result: '```json\n{"summary": "Claude result", "keywords": ["React"]}\n```',
          usage: {
            input_tokens: 8,
            cache_read_input_tokens: 30,
            cache_creation_input_tokens: 2,
            output_tokens: 5,
          },
          total_cost_usd: 0.012,
        }),
        durationMs: 120,
      });
    });

    const onUsage = vi.fn();
    const runner = createCliProviderRunner({ executor, onUsage });
    const result = await runner.runStructured({
      provider: "claude",
      systemPrompt: "Return only JSON.",
      userPrompt: "Extract keywords from this job.",
      schema: SampleSchema,
    });

    expect(onUsage).toHaveBeenCalledTimes(1);
    expect(onUsage).toHaveBeenCalledWith({
      provider: "claude",
      model: null,
      inputTokens: 40,
      cachedInputTokens: 30,
      outputTokens: 5,
      costUsd: 0.012,
    });
    expect(captured).toEqual([
      {
        command: "claude",
        args: [
          "-p",
          "--output-format",
          "stream-json",
          "--verbose",
          "--no-session-persistence",
          "--strict-mcp-config",
          "--mcp-config",
          '{"mcpServers":{}}',
          "--tools",
          "",
          "--system-prompt",
          "Return only JSON.",
        ],
        stdin: "Extract keywords from this job.",
      },
    ]);
    expect(result).toEqual({
      data: { summary: "Claude result", keywords: ["React"] },
      provider: "claude",
      model: null,
      durationMs: 120,
      retries: 0,
      rawOutput: '```json\n{"summary": "Claude result", "keywords": ["React"]}\n```',
    });
  });

  it("invokes codex with exec --json --model <model> - and combined system + user prompt on stdin", async () => {
    const captured: CliCommandSpec[] = [];
    const executor: CliExecutor = vi.fn(async (spec) => {
      captured.push(spec);
      return makeExecResult({
        stdout: [
          JSON.stringify({
            type: "item.completed",
            item: { type: "agent_message", text: '{"summary":"Draft","keywords":["Incomplete"]}' },
          }),
          JSON.stringify({
            type: "item.completed",
            item: {
              type: "agent_message",
              text: '{"summary": "Codex result", "keywords": ["TypeScript"]}',
            },
          }),
          JSON.stringify({
            type: "turn.completed",
            usage: { input_tokens: 90, cached_input_tokens: 30, output_tokens: 7 },
          }),
        ].join("\n"),
        durationMs: 85,
      });
    });

    const onUsage = vi.fn();
    const runner = createCliProviderRunner({ executor, onUsage });
    const result = await runner.runStructured({
      provider: "codex",
      model: "gpt-5.4-codex",
      systemPrompt: "Strict JSON mode.",
      userPrompt: "Analyze posting.",
      schema: SampleSchema,
    });

    expect(captured).toHaveLength(1);
    expect(onUsage).toHaveBeenCalledTimes(1);
    expect(onUsage).toHaveBeenCalledWith({
      provider: "codex",
      model: "gpt-5.4-codex",
      inputTokens: 90,
      cachedInputTokens: 30,
      outputTokens: 7,
      costUsd: null,
    });
    expect(captured[0]?.command).toBe("codex");
    expect(captured[0]?.args).toEqual([
      "exec",
      "--json",
      "--ephemeral",
      "--ignore-user-config",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "-c",
      "project_doc_max_bytes=0",
      "--disable",
      "shell_tool",
      "--disable",
      "unified_exec",
      "--disable",
      "apps",
      "--disable",
      "plugins",
      "-c",
      'web_search="disabled"',
      "--model",
      "gpt-5.4-codex",
      "-",
    ]);
    expect(captured[0]?.stdin).toContain("Strict JSON mode.");
    expect(captured[0]?.stdin).toContain("Analyze posting.");
    expect(result.model).toBe("gpt-5.4-codex");
    expect(result.data).toEqual({ summary: "Codex result", keywords: ["TypeScript"] });
    expect(result.retries).toBe(0);
  });

  it("invokes agy with --output-format stream-json (omitting --model when unspecified) and combined system + user prompt via -p=<prompt>", async () => {
    const captured: CliCommandSpec[] = [];
    const executor: CliExecutor = vi.fn(async (spec) => {
      captured.push(spec);
      return makeExecResult({
        stdout: JSON.stringify({
          event: "result",
          result: {
            response: 'Here you go: {"summary": "Agy result", "keywords": ["Playwright"]}',
            usage: { input_tokens: 60, cache_read_tokens: 30, output_tokens: 7 },
          },
        }),
        durationMs: 65,
      });
    });

    const onUsage = vi.fn();
    const runner = createCliProviderRunner({ executor, onUsage });
    const result = await runner.runStructured({
      provider: "agy",
      systemPrompt: "Output JSON.",
      userPrompt: "Extract skills.",
      schema: SampleSchema,
    });

    expect(captured).toHaveLength(1);
    expect(onUsage).toHaveBeenCalledTimes(1);
    expect(onUsage).toHaveBeenCalledWith({
      provider: "agy",
      model: null,
      inputTokens: 90,
      cachedInputTokens: 30,
      outputTokens: 7,
      costUsd: null,
    });
    expect(captured[0]?.command).toBe("agy");
    expect(captured[0]?.args.slice(0, -1)).toEqual(["--output-format", "stream-json"]);
    const promptArg = captured[0]?.args.at(-1);
    expect(promptArg).toMatch(/^-p=/);
    expect(promptArg).toContain("Output JSON.");
    expect(promptArg).toContain("Extract skills.");
    expect(captured[0]?.stdin).toBeUndefined();
    expect(result.provider).toBe("agy");
    expect(result.model).toBeNull();
    expect(result.data).toEqual({ summary: "Agy result", keywords: ["Playwright"] });
  });

  it("retries once on parse failure and succeeds on second attempt with summed durationMs", async () => {
    const executor: CliExecutor = vi
      .fn<CliExecutor>()
      .mockResolvedValueOnce(
        makeExecResult({
          stdout: JSON.stringify({
            type: "result",
            result: "not valid json",
            usage: { input_tokens: 10, output_tokens: 3 },
          }),
          durationMs: 50,
        }),
      )
      .mockResolvedValueOnce(
        makeExecResult({
          stdout: JSON.stringify({
            type: "result",
            result: '{"summary": "Recovered", "keywords": ["SQLite"]}',
            usage: { input_tokens: 20, output_tokens: 5 },
          }),
          durationMs: 75,
        }),
      );

    const onUsage = vi.fn();
    const runner = createCliProviderRunner({ executor, onUsage });
    const result = await runner.runStructured({
      provider: "claude",
      systemPrompt: "JSON only.",
      userPrompt: "Parse this.",
      schema: SampleSchema,
      maxRetries: 1,
    });

    expect(executor).toHaveBeenCalledTimes(2);
    expect(result.data).toEqual({ summary: "Recovered", keywords: ["SQLite"] });
    expect(result.retries).toBe(1);
    expect(result.durationMs).toBe(125);
    expect(onUsage.mock.calls).toMatchObject([
      [{ inputTokens: 10, outputTokens: 3 }],
      [{ inputTokens: 20, outputTokens: 5 }],
    ]);
  });

  it("retries transient non-zero exits and succeeds on second attempt", async () => {
    const executor: CliExecutor = vi
      .fn<CliExecutor>()
      .mockResolvedValueOnce(
        makeExecResult({
          exitCode: 1,
          stdout: JSON.stringify({
            type: "turn.completed",
            usage: { input_tokens: 100, output_tokens: 4 },
          }),
          stderr: "temporary upstream error",
          durationMs: 30,
        }),
      )
      .mockResolvedValueOnce(
        makeExecResult({
          exitCode: 0,
          stdout: JSON.stringify({
            type: "item.completed",
            item: {
              type: "agent_message",
              text: '{"summary": "Succeeded on retry", "keywords": ["Node"]}',
            },
          }),
          durationMs: 60,
        }),
      );

    const onUsage = vi.fn();
    const runner = createCliProviderRunner({ executor, onUsage });
    const result = await runner.runStructured({
      provider: "codex",
      systemPrompt: "JSON only.",
      userPrompt: "Try again.",
      schema: SampleSchema,
      maxRetries: 1,
    });

    expect(executor).toHaveBeenCalledTimes(2);
    expect(result.retries).toBe(1);
    expect(result.durationMs).toBe(90);
    expect(onUsage.mock.calls).toMatchObject([
      [{ inputTokens: 100, outputTokens: 4 }],
      [{ inputTokens: null, outputTokens: null }],
    ]);
    expect(result.data.summary).toBe("Succeeded on retry");
  });

  it("throws ProviderTimeoutError when command times out", async () => {
    const executor: CliExecutor = vi.fn(async () =>
      makeExecResult({
        exitCode: null,
        stdout: "",
        stderr: "",
        timedOut: true,
        durationMs: 500,
      }),
    );

    const runner = createCliProviderRunner({ executor });

    await expect(
      runner.runStructured({
        provider: "agy",
        systemPrompt: "JSON only.",
        userPrompt: "Slow prompt.",
        schema: SampleSchema,
        timeoutMs: 500,
        maxRetries: 0,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ProviderTimeoutError);
      const timeoutError = error as ProviderTimeoutError;
      expect(timeoutError.provider).toBe("agy");
      expect(timeoutError.timeoutMs).toBe(500);
      expect(timeoutError.durationMs).toBe(500);
      return true;
    });
  });

  it("throws ProviderExecutionError on non-zero exit after exhausting retries", async () => {
    const executor: CliExecutor = vi.fn(async () =>
      makeExecResult({
        exitCode: 2,
        stdout: "partial output",
        stderr: "auth expired",
        durationMs: 40,
      }),
    );

    const runner = createCliProviderRunner({ executor });

    await expect(
      runner.runStructured({
        provider: "claude",
        systemPrompt: "JSON only.",
        userPrompt: "Run.",
        schema: SampleSchema,
        maxRetries: 1,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ProviderExecutionError);
      const execError = error as ProviderExecutionError;
      expect(execError.provider).toBe("claude");
      expect(execError.exitCode).toBe(2);
      expect(execError.stderr).toBe("auth expired");
      expect(execError.stdout).toBe("partial output");
      return true;
    });
    expect(executor).toHaveBeenCalledTimes(2);
  });

  it("throws ProviderNotInstalledError immediately without retrying when binary is missing (ENOENT)", async () => {
    const enoent = Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" });
    const executor: CliExecutor = vi.fn(async () => {
      throw enoent;
    });

    const runner = createCliProviderRunner({ executor });

    await expect(
      runner.runStructured({
        provider: "codex",
        systemPrompt: "JSON only.",
        userPrompt: "Run.",
        schema: SampleSchema,
        maxRetries: 2,
      }),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(ProviderNotInstalledError);
      const missingError = error as ProviderNotInstalledError;
      expect(missingError.provider).toBe("codex");
      expect(missingError.binary).toBe("codex");
      expect(missingError.loginCommand).toBe("codex login");
      return true;
    });
    expect(executor).toHaveBeenCalledTimes(1);
  });

  it("enables web search flags only when webSearch is true", async () => {
    const captured: CliCommandSpec[] = [];
    const executor: CliExecutor = vi.fn(async (spec) => {
      captured.push(spec);
      const stdout =
        spec.command === "codex"
          ? JSON.stringify({
              type: "item.completed",
              item: {
                type: "agent_message",
                text: '{"summary": "ok", "keywords": ["ts"]}',
              },
            })
          : spec.command === "claude"
            ? JSON.stringify({
                type: "result",
                result: '{"summary": "ok", "keywords": ["ts"]}',
              })
            : JSON.stringify({
                event: "result",
                result: { response: '{"summary": "ok", "keywords": ["ts"]}' },
              });
      return makeExecResult({ stdout });
    });

    const runner = createCliProviderRunner({ executor });

    await runner.runStructured({
      provider: "codex",
      model: "gpt-5.4-codex",
      systemPrompt: "sys",
      userPrompt: "usr",
      schema: SampleSchema,
      webSearch: true,
    });
    await runner.runStructured({
      provider: "codex",
      model: "gpt-5.4-codex",
      systemPrompt: "sys",
      userPrompt: "usr",
      schema: SampleSchema,
      webSearch: false,
    });
    await runner.runStructured({
      provider: "claude",
      model: "sonnet",
      systemPrompt: "sys",
      userPrompt: "usr",
      schema: SampleSchema,
      webSearch: true,
    });
    await runner.runStructured({
      provider: "claude",
      model: "sonnet",
      systemPrompt: "sys",
      userPrompt: "usr",
      schema: SampleSchema,
      webSearch: false,
    });
    await runner.runStructured({
      provider: "agy",
      systemPrompt: "sys",
      userPrompt: "usr",
      schema: SampleSchema,
      webSearch: true,
    });

    expect(captured[0]?.args).toEqual([
      "--search",
      "exec",
      "--json",
      "--ephemeral",
      "--ignore-user-config",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "-c",
      "project_doc_max_bytes=0",
      "--disable",
      "shell_tool",
      "--disable",
      "unified_exec",
      "--disable",
      "apps",
      "--disable",
      "plugins",
      "--model",
      "gpt-5.4-codex",
      "-",
    ]);
    expect(captured[1]?.args).toEqual([
      "exec",
      "--json",
      "--ephemeral",
      "--ignore-user-config",
      "--skip-git-repo-check",
      "--sandbox",
      "read-only",
      "-c",
      "project_doc_max_bytes=0",
      "--disable",
      "shell_tool",
      "--disable",
      "unified_exec",
      "--disable",
      "apps",
      "--disable",
      "plugins",
      "-c",
      'web_search="disabled"',
      "--model",
      "gpt-5.4-codex",
      "-",
    ]);
    expect(captured[2]?.args).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--strict-mcp-config",
      "--mcp-config",
      '{"mcpServers":{}}',
      "--tools",
      "WebSearch,WebFetch",
      "--allowedTools",
      "WebSearch,WebFetch",
      "--model",
      "sonnet",
      "--system-prompt",
      "sys",
    ]);
    expect(captured[3]?.args).toEqual([
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--strict-mcp-config",
      "--mcp-config",
      '{"mcpServers":{}}',
      "--tools",
      "",
      "--model",
      "sonnet",
      "--system-prompt",
      "sys",
    ]);
    expect(captured[4]?.args.slice(0, -1)).toEqual(["--output-format", "stream-json"]);
  });

  it("forwards thinkingLevel as --effort for claude and model_reasoning_effort for codex", async () => {
    const captured: CliCommandSpec[] = [];
    const executor: CliExecutor = vi.fn(async (spec) => {
      captured.push(spec);
      const stdout =
        spec.command === "claude"
          ? JSON.stringify({ type: "result", result: '{"summary": "ok", "keywords": ["ts"]}' })
          : JSON.stringify({
              type: "item.completed",
              item: { type: "agent_message", text: '{"summary": "ok", "keywords": ["ts"]}' },
            });
      return makeExecResult({ stdout });
    });

    const runner = createCliProviderRunner({ executor });
    await runner.runStructured({
      provider: "claude",
      model: "claude-sonnet-5-5",
      thinkingLevel: "low",
      systemPrompt: "sys",
      userPrompt: "usr",
      schema: SampleSchema,
    });
    await runner.runStructured({
      provider: "codex",
      model: "gpt-6.2-sol",
      thinkingLevel: "extra",
      systemPrompt: "sys",
      userPrompt: "usr",
      schema: SampleSchema,
    });

    expect(captured[0]?.args).toContain("--effort");
    expect(captured[0]?.args[captured[0].args.indexOf("--effort") + 1]).toBe("low");
    expect(captured[1]?.args).toContain('model_reasoning_effort="xhigh"');
  });
});

describe("detectInstalledProviders", () => {
  it("reports install status, resolved paths, and login commands for all 3 providers", async () => {
    const paths: Record<string, string | null> = {
      codex: "/usr/local/bin/codex",
      claude: null,
      agy: "/data/bin/agy",
    };

    const statuses = await detectInstalledProviders((binary) => paths[binary] ?? null);

    expect(statuses).toEqual([
      {
        provider: "codex",
        binary: "codex",
        installed: true,
        resolvedPath: "/usr/local/bin/codex",
        loginCommand: "codex login",
      },
      {
        provider: "claude",
        binary: "claude",
        installed: false,
        resolvedPath: null,
        loginCommand: "claude auth login",
      },
      {
        provider: "agy",
        binary: "agy",
        installed: true,
        resolvedPath: "/data/bin/agy",
        loginCommand: "agy login",
      },
    ]);
  });
});

describe("spawnCliExecutor", () => {
  it("pipes stdin, captures stdout and stderr, and reports durationMs", async () => {
    const result = await spawnCliExecutor(
      {
        command: process.execPath,
        args: [
          "-e",
          'let data = ""; process.stdin.on("data", c => data += c); process.stdin.on("end", () => { process.stdout.write(JSON.stringify({ echo: data })); process.stderr.write("diag"); });',
        ],
        stdin: "hello provider",
      },
      { timeoutMs: 5_000 },
    );

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toBe("diag");
    expect(JSON.parse(result.stdout)).toEqual({ echo: "hello provider" });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("kills a hung subprocess and marks timedOut true", async () => {
    const result = await spawnCliExecutor(
      {
        command: process.execPath,
        args: ["-e", "setInterval(() => {}, 1000);"],
      },
      { timeoutMs: 100, killGraceMs: 100 },
    );

    expect(result.timedOut).toBe(true);
    expect(result.durationMs).toBeGreaterThanOrEqual(50);
  });
});
