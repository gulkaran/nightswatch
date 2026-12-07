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
        stdout: '```json\n{"summary": "Claude result", "keywords": ["React"]}\n```',
        durationMs: 120,
      });
    });

    const runner = createCliProviderRunner({ executor });
    const result = await runner.runStructured({
      provider: "claude",
      systemPrompt: "Return only JSON.",
      userPrompt: "Extract keywords from this job.",
      schema: SampleSchema,
    });

    expect(captured).toEqual([
      {
        command: "claude",
        args: ["-p", "--output-format", "text", "--append-system-prompt", "Return only JSON."],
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

  it("invokes codex with exec --model <model> - and combined system + user prompt on stdin", async () => {
    const captured: CliCommandSpec[] = [];
    const executor: CliExecutor = vi.fn(async (spec) => {
      captured.push(spec);
      return makeExecResult({
        stdout: '{"summary": "Codex result", "keywords": ["TypeScript"]}',
        durationMs: 85,
      });
    });

    const runner = createCliProviderRunner({ executor });
    const result = await runner.runStructured({
      provider: "codex",
      model: "gpt-5.4-codex",
      systemPrompt: "Strict JSON mode.",
      userPrompt: "Analyze posting.",
      schema: SampleSchema,
    });

    expect(captured).toHaveLength(1);
    expect(captured[0]?.command).toBe("codex");
    expect(captured[0]?.args).toEqual(["exec", "--model", "gpt-5.4-codex", "-"]);
    expect(captured[0]?.stdin).toContain("Strict JSON mode.");
    expect(captured[0]?.stdin).toContain("Analyze posting.");
    expect(result.model).toBe("gpt-5.4-codex");
    expect(result.data).toEqual({ summary: "Codex result", keywords: ["TypeScript"] });
    expect(result.retries).toBe(0);
  });

  it("invokes agy with --output-format text (omitting --model when unspecified) and combined system + user prompt via -p=<prompt>", async () => {
    const captured: CliCommandSpec[] = [];
    const executor: CliExecutor = vi.fn(async (spec) => {
      captured.push(spec);
      return makeExecResult({
        stdout: 'Here you go: {"summary": "Agy result", "keywords": ["Playwright"]}',
        durationMs: 65,
      });
    });

    const runner = createCliProviderRunner({ executor });
    const result = await runner.runStructured({
      provider: "agy",
      systemPrompt: "Output JSON.",
      userPrompt: "Extract skills.",
      schema: SampleSchema,
    });

    expect(captured).toHaveLength(1);
    expect(captured[0]?.command).toBe("agy");
    expect(captured[0]?.args.slice(0, -1)).toEqual(["--output-format", "text"]);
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
          stdout: "not valid json",
          durationMs: 50,
        }),
      )
      .mockResolvedValueOnce(
        makeExecResult({
          stdout: '{"summary": "Recovered", "keywords": ["SQLite"]}',
          durationMs: 75,
        }),
      );

    const runner = createCliProviderRunner({ executor });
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
  });

  it("retries transient non-zero exits and succeeds on second attempt", async () => {
    const executor: CliExecutor = vi
      .fn<CliExecutor>()
      .mockResolvedValueOnce(
        makeExecResult({
          exitCode: 1,
          stdout: "",
          stderr: "temporary upstream error",
          durationMs: 30,
        }),
      )
      .mockResolvedValueOnce(
        makeExecResult({
          exitCode: 0,
          stdout: '{"summary": "Succeeded on retry", "keywords": ["Node"]}',
          durationMs: 60,
        }),
      );

    const runner = createCliProviderRunner({ executor });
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
        loginCommand: "agy auth login",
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
