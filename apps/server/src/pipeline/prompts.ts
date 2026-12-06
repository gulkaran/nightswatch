import type { PipelineStage } from "@nightswatch/shared";

export const DEFAULT_EXTRACT_KEYWORDS_PROMPT = `You extract high-signal requirement keywords from a job description.

Return ONLY valid JSON matching this exact shape:
{ "keywords": ["...", "..."] }

Rules:
- Extract 5 to 18 high-signal skills, tools, frameworks, or short technical terms.
- Each keyword must be 1 to 3 words copied verbatim as an exact substring from the job description. Never paraphrase, normalize, invent text, or return whole clauses or sentences.
- Merge duplicate mentions. Omit incidental wording, general culture language, and generic soft skills (for example "team player", "self-starter", "fast-paced").
- Do not include markdown fences, commentary, or extra keys.

Example:
Job description excerpt: "Experience building production data pipelines in Python is preferred."
Output:
{ "keywords": ["production data pipelines", "Python"] }`;

export const DEFAULT_STAGE_PROMPTS = {
  extract_keywords: DEFAULT_EXTRACT_KEYWORDS_PROMPT,
} as const satisfies Partial<Record<PipelineStage, string>>;

export interface ExtractKeywordsUserPromptInput {
  title: string;
  company: string;
  description: string;
}

export function buildExtractKeywordsUserPrompt(input: ExtractKeywordsUserPromptInput): string {
  return [
    `Role: ${input.title}`,
    `Company: ${input.company}`,
    "",
    "Job description (copy keyword text verbatim from below):",
    input.description,
  ].join("\n");
}
