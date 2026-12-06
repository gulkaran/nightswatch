import type { CliProvider, ExtractedKeyword } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  KeywordExtractionOutputSchema,
  type KeywordProviderClient,
  extractKeywordsForPosting,
} from "./extract-keywords.js";
import { locateKeywordSpans } from "./keyword-spans.js";
import {
  DEFAULT_EXTRACT_KEYWORDS_PROMPT,
  DEFAULT_STAGE_PROMPTS,
  buildExtractKeywordsUserPrompt,
} from "./prompts.js";

interface RecordedRunRequest {
  provider: CliProvider;
  model?: string;
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodTypeAny;
  timeoutMs?: number;
  maxRetries?: number;
}

function createStubRunner(config: {
  payload: unknown;
  defaultModel: string;
  durationMs: number;
  retries: number;
}): { runner: KeywordProviderClient; calls: RecordedRunRequest[] } {
  const calls: RecordedRunRequest[] = [];
  const runner: KeywordProviderClient = {
    async runStructured<T>(request: {
      provider: CliProvider;
      model?: string;
      systemPrompt: string;
      userPrompt: string;
      schema: z.ZodType<T>;
      timeoutMs?: number;
      maxRetries?: number;
    }) {
      calls.push(request);
      return {
        data: request.schema.parse(config.payload),
        provider: request.provider,
        model: request.model ?? config.defaultModel,
        durationMs: config.durationMs,
        retries: config.retries,
      };
    },
  };
  return { runner, calls };
}

describe("locateKeywordSpans", () => {
  it("locates exact matches with verbatim offsets and sorts by startOffset", () => {
    const description =
      "Build distributed backends with TypeScript, PostgreSQL, and Kubernetes on AWS (EKS).";
    const extracted: ExtractedKeyword[] = [
      { text: "Kubernetes", kind: "missing" },
      { text: "  TypeScript  ", kind: "matched" },
      { text: "AWS (EKS)", kind: "stretch" },
      { text: "PostgreSQL", kind: "matched" },
    ];

    const spans = locateKeywordSpans(description, extracted, "kw-post-1");

    expect(spans).toEqual([
      {
        id: "kw-post-1-1",
        text: "TypeScript",
        kind: "matched",
        startOffset: description.indexOf("TypeScript"),
        endOffset: description.indexOf("TypeScript") + "TypeScript".length,
      },
      {
        id: "kw-post-1-2",
        text: "PostgreSQL",
        kind: "matched",
        startOffset: description.indexOf("PostgreSQL"),
        endOffset: description.indexOf("PostgreSQL") + "PostgreSQL".length,
      },
      {
        id: "kw-post-1-3",
        text: "Kubernetes",
        kind: "missing",
        startOffset: description.indexOf("Kubernetes"),
        endOffset: description.indexOf("Kubernetes") + "Kubernetes".length,
      },
      {
        id: "kw-post-1-4",
        text: "AWS (EKS)",
        kind: "stretch",
        startOffset: description.indexOf("AWS (EKS)"),
        endOffset: description.indexOf("AWS (EKS)") + "AWS (EKS)".length,
      },
    ]);

    for (const span of spans) {
      expect(description.slice(span.startOffset, span.endOffset)).toBe(span.text);
    }
  });

  it("falls back to case-insensitive matching and slices verbatim description text", () => {
    const description = "Experience with C++, Node.js, and GraphQL APIs is required.";
    const extracted: ExtractedKeyword[] = [
      { text: "c++", kind: "stretch" },
      { text: "NODE.JS", kind: "matched" },
      { text: "graphql", kind: "missing" },
    ];

    const spans = locateKeywordSpans(description, extracted);

    expect(spans).toEqual([
      {
        id: "kw-1",
        text: "C++",
        kind: "stretch",
        startOffset: description.indexOf("C++"),
        endOffset: description.indexOf("C++") + 3,
      },
      {
        id: "kw-2",
        text: "Node.js",
        kind: "matched",
        startOffset: description.indexOf("Node.js"),
        endOffset: description.indexOf("Node.js") + 7,
      },
      {
        id: "kw-3",
        text: "GraphQL",
        kind: "missing",
        startOffset: description.indexOf("GraphQL"),
        endOffset: description.indexOf("GraphQL") + 7,
      },
    ]);

    for (const span of spans) {
      expect(description.slice(span.startOffset, span.endOffset)).toBe(span.text);
    }
  });

  it("prefers exact match over an earlier case-insensitive occurrence", () => {
    const description = "We maintain graphql tooling and a typed GraphQL gateway.";
    const spans = locateKeywordSpans(description, [{ text: "GraphQL", kind: "matched" }]);

    expect(spans).toHaveLength(1);
    expect(spans[0]?.text).toBe("GraphQL");
    expect(spans[0]?.startOffset).toBe(description.indexOf("GraphQL"));
    expect(description.slice(spans[0]?.startOffset ?? 0, spans[0]?.endOffset ?? 0)).toBe("GraphQL");
  });

  it("discards hallucinated phrases and blank entries", () => {
    const description = "Design telemetry pipelines in Go and SQLite.";
    const extracted: ExtractedKeyword[] = [
      { text: "   ", kind: "missing" },
      { text: "Rust", kind: "missing" },
      { text: "SQLite", kind: "matched" },
      { text: "distributed consensus", kind: "stretch" },
    ];

    const spans = locateKeywordSpans(description, extracted, "kw-clean");

    expect(spans).toHaveLength(1);
    expect(spans[0]?.text).toBe("SQLite");
    expect(spans[0]?.id).toBe("kw-clean-1");
  });

  it("resolves overlaps by preferring longer span, then earlier startOffset, then kind priority", () => {
    const description = "Build React Native apps with alpha beta gamma and Terraform.";
    const extracted: ExtractedKeyword[] = [
      { text: "React", kind: "matched" },
      { text: "React Native", kind: "stretch" },
      { text: "beta gamma", kind: "matched" },
      { text: "alpha beta", kind: "missing" },
      { text: "Terraform", kind: "missing" },
      { text: "Terraform", kind: "stretch" },
      { text: "Terraform", kind: "matched" },
    ];

    const spans = locateKeywordSpans(description, extracted, "kw-dedup");

    expect(spans).toEqual([
      {
        id: "kw-dedup-1",
        text: "React Native",
        kind: "stretch",
        startOffset: description.indexOf("React Native"),
        endOffset: description.indexOf("React Native") + "React Native".length,
      },
      {
        id: "kw-dedup-2",
        text: "alpha beta",
        kind: "missing",
        startOffset: description.indexOf("alpha beta"),
        endOffset: description.indexOf("alpha beta") + "alpha beta".length,
      },
      {
        id: "kw-dedup-3",
        text: "Terraform",
        kind: "matched",
        startOffset: description.indexOf("Terraform"),
        endOffset: description.indexOf("Terraform") + "Terraform".length,
      },
    ]);
  });

  it("returns empty array when description or extracted list is empty", () => {
    expect(locateKeywordSpans("", [{ text: "TypeScript", kind: "matched" }])).toEqual([]);
    expect(locateKeywordSpans("TypeScript engineer", [])).toEqual([]);
  });
});

describe("extractKeywordsForPosting", () => {
  it("wires default prompt, validates schema, locates verbatim spans as extracted, and propagates trace metadata", async () => {
    const description = "Own TypeScript services, Drizzle ORM schemas, and Playwright automation.";
    const rawKeywords = ["playwright", "TypeScript", "Nonexistent Skill"];

    const { runner, calls } = createStubRunner({
      payload: { keywords: rawKeywords },
      defaultModel: "gpt-5-mini",
      durationMs: 412,
      retries: 1,
    });

    const result = await extractKeywordsForPosting({
      postingId: "posting-42",
      title: "Staff Software Engineer",
      company: "Acme Corp",
      description,
      provider: "codex",
      model: "gpt-5-mini",
      runner,
      timeoutMs: 15_000,
      maxRetries: 2,
    });

    expect(calls).toHaveLength(1);
    const call = calls[0];
    expect(call?.provider).toBe("codex");
    expect(call?.model).toBe("gpt-5-mini");
    expect(call?.systemPrompt).toBe(DEFAULT_EXTRACT_KEYWORDS_PROMPT);
    expect(call?.systemPrompt).toBe(DEFAULT_STAGE_PROMPTS.extract_keywords);
    expect(call?.userPrompt).toBe(
      buildExtractKeywordsUserPrompt({
        title: "Staff Software Engineer",
        company: "Acme Corp",
        description,
      }),
    );
    expect(call?.schema).toBe(KeywordExtractionOutputSchema);
    expect(call?.timeoutMs).toBe(15_000);
    expect(call?.maxRetries).toBe(2);

    expect(result.provider).toBe("codex");
    expect(result.model).toBe("gpt-5-mini");
    expect(result.durationMs).toBe(412);
    expect(result.retries).toBe(1);
    expect(result.rawKeywords).toEqual(rawKeywords);
    expect(result.spans).toEqual([
      {
        id: "kw-posting-42-1",
        text: "TypeScript",
        kind: "extracted",
        startOffset: description.indexOf("TypeScript"),
        endOffset: description.indexOf("TypeScript") + "TypeScript".length,
      },
      {
        id: "kw-posting-42-2",
        text: "Playwright",
        kind: "extracted",
        startOffset: description.indexOf("Playwright"),
        endOffset: description.indexOf("Playwright") + "Playwright".length,
      },
    ]);

    for (const span of result.spans) {
      expect(description.slice(span.startOffset, span.endOffset)).toBe(span.text);
    }
  });

  it("uses promptOverride when provided and falls back to default when blank", async () => {
    const { runner, calls } = createStubRunner({
      payload: { keywords: ["SQLite"] },
      defaultModel: "claude-haiku-4-5",
      durationMs: 205,
      retries: 0,
    });

    await extractKeywordsForPosting({
      postingId: "posting-99",
      title: "Backend Engineer",
      company: "Beta",
      description: "Build local-first SQLite engines.",
      provider: "claude",
      promptOverride: "  Custom keyword extraction instructions.  ",
      runner,
    });

    expect(calls[0]?.systemPrompt).toBe("Custom keyword extraction instructions.");

    await extractKeywordsForPosting({
      postingId: "posting-100",
      title: "Backend Engineer",
      company: "Beta",
      description: "Build local-first SQLite engines.",
      provider: "claude",
      promptOverride: "   ",
      runner,
    });

    expect(calls[1]?.systemPrompt).toBe(DEFAULT_EXTRACT_KEYWORDS_PROMPT);
  });
});
