import {
  type CliProvider,
  type ExtractedKeyword,
  ExtractedKeywordSchema,
  type KeywordSpan,
  type ThinkingLevel,
} from "@nightswatch/shared";
import { z } from "zod";
import { locateKeywordSpans } from "./keyword-spans.js";
import { DEFAULT_EXTRACT_KEYWORDS_PROMPT, buildExtractKeywordsUserPrompt } from "./prompts.js";

export interface KeywordProviderClient {
  runStructured<T>(request: {
    provider: CliProvider;
    model?: string;
    thinkingLevel?: ThinkingLevel;
    systemPrompt: string;
    userPrompt: string;
    schema: z.ZodType<T, z.ZodTypeDef, unknown>;
    timeoutMs?: number;
    maxRetries?: number;
  }): Promise<{
    data: T;
    provider: CliProvider;
    model: string | null;
    durationMs: number;
    retries: number;
  }>;
}

export const KeywordExtractionOutputSchema = z.object({
  keywords: z.array(ExtractedKeywordSchema),
});
export type KeywordExtractionOutput = z.infer<typeof KeywordExtractionOutputSchema>;

export interface ExtractKeywordsForPostingInput {
  postingId: string;
  title: string;
  company: string;
  description: string;
  provider: CliProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  promptOverride?: string;
  runner: KeywordProviderClient;
  timeoutMs?: number;
  maxRetries?: number;
}

export interface KeywordExtractionResult {
  spans: KeywordSpan[];
  rawKeywords: ExtractedKeyword[];
  provider: CliProvider;
  model: string | null;
  durationMs: number;
  retries: number;
}

export async function extractKeywordsForPosting(
  input: ExtractKeywordsForPostingInput,
): Promise<KeywordExtractionResult> {
  const override = input.promptOverride?.trim();
  const systemPrompt = override && override.length > 0 ? override : DEFAULT_EXTRACT_KEYWORDS_PROMPT;
  const userPrompt = buildExtractKeywordsUserPrompt({
    title: input.title,
    company: input.company,
    description: input.description,
  });

  const result = await input.runner.runStructured({
    provider: input.provider,
    ...(input.model !== undefined ? { model: input.model } : {}),
    ...(input.thinkingLevel !== undefined ? { thinkingLevel: input.thinkingLevel } : {}),
    systemPrompt,
    userPrompt,
    schema: KeywordExtractionOutputSchema,
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
  });

  const spans = locateKeywordSpans(
    input.description,
    result.data.keywords,
    `kw-${input.postingId}`,
  );

  return {
    spans,
    rawKeywords: result.data.keywords,
    provider: result.provider,
    model: result.model,
    durationMs: result.durationMs,
    retries: result.retries,
  };
}
