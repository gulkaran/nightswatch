import {
  type CliProvider,
  type FormField,
  type ThinkingLevel,
  normalizeLabel,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { companyBriefs } from "../db/schema.js";
import type { StructuredProviderRunner } from "../providers/index.js";

export const COMPANY_BRIEF_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_BRIEF_TIMEOUT_MS = 60_000;

const EXTERNAL_RESEARCH_TEXT_PATTERN =
  /^why\b|\b(hear about|heard about|find out about|learn about|learned about|how did you (hear|find|learn|discover)|where did you (hear|find|learn|discover)|why (do you|are you|did you|join|work|apply)|what (interests|excites|attracts|draws|motivates) you|motivation|interest(?:ed)? in|mission|values|purpose|about (us|our company|this company|the company|this role)|product|feature|feedback|conference|conferences|meetup|summit|event|events|attending|open ?source|oss|community)\b/;

const CompanyBriefResponseSchema = z.object({
  brief: z.string().trim().min(1),
});

const COMPANY_BRIEF_SYSTEM_PROMPT = `You research a company for a job candidate preparing application answers. Run headless with no human operator. Use web search to verify current facts.

Return ONLY valid JSON of this shape and no other text:
{"brief":"- bullet 1\\n- bullet 2\\n..."}

Write 5-7 concise, factual bullet points covering:
- What the company builds, who uses it, and what makes the product distinct in practice.
- Company mission, stage, and notable product or engineering principles (only when publicly documented).
- Recent product launches, engineering blog posts, or open-source projects.
- High-level technical or product themes relevant to engineers, stated in plain language rather than copied from job postings.

Stick to verified facts. No hype, no marketing slogans, and no copy-pasted job-posting bullets.`;

export function normalizeCompanyKey(company: string): string {
  return company.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Returns true when at least one field to draft benefits from external company or web context:
 * any textarea, or a short text field asking about the company, how the candidate heard about
 * the role, motivation/interest, product/feature feedback, conferences/events, or open-source/community.
 */
export function needsExternalResearch(fields: readonly FormField[]): boolean {
  for (const field of fields) {
    if (field.kind === "textarea") {
      return true;
    }
    if (field.kind === "text" && EXTERNAL_RESEARCH_TEXT_PATTERN.test(normalizeLabel(field.label))) {
      return true;
    }
  }
  return false;
}

export interface GetOrFetchCompanyBriefInput {
  db: AppDatabase;
  company: string;
  runner: StructuredProviderRunner;
  target: { provider: CliProvider; model?: string; thinkingLevel?: ThinkingLevel };
  timeoutMs?: number;
  now?: Date;
}

export function getCachedCompanyBrief(
  db: AppDatabase,
  company: string,
  now = new Date(),
): string | null {
  const cached = db
    .select()
    .from(companyBriefs)
    .where(eq(companyBriefs.companyKey, normalizeCompanyKey(company)))
    .get();

  if (cached) {
    const fetchedMs = Date.parse(cached.fetchedAt);
    if (Number.isFinite(fetchedMs) && now.getTime() - fetchedMs < COMPANY_BRIEF_TTL_MS) {
      return cached.brief;
    }
  }
  return null;
}

/**
 * Returns a cached per-company research brief when fresh (< 30 days), otherwise fetches one
 * via web search and caches it in `company_briefs`. Degrades gracefully to null on failure.
 */
export async function getOrFetchCompanyBrief(
  input: GetOrFetchCompanyBriefInput,
): Promise<string | null> {
  const company = input.company.trim();
  if (company.length === 0) {
    return null;
  }

  const now = input.now ?? new Date();
  const cached = getCachedCompanyBrief(input.db, company, now);
  if (cached !== null) {
    return cached;
  }

  try {
    const result = await input.runner.runStructured({
      provider: input.target.provider,
      ...(input.target.model !== undefined ? { model: input.target.model } : {}),
      ...(input.target.thinkingLevel !== undefined
        ? { thinkingLevel: input.target.thinkingLevel }
        : {}),
      systemPrompt: COMPANY_BRIEF_SYSTEM_PROMPT,
      userPrompt: `Research ${company} and return a 4-6 bullet factual engineering brief as JSON.`,
      schema: CompanyBriefResponseSchema,
      timeoutMs: input.timeoutMs ?? DEFAULT_BRIEF_TIMEOUT_MS,
      maxRetries: 0,
      webSearch: true,
    });
    const brief = result.data.brief.trim();
    const fetchedAt = now.toISOString();
    input.db
      .insert(companyBriefs)
      .values({
        companyKey: normalizeCompanyKey(company),
        company,
        brief,
        fetchedAt,
      })
      .onConflictDoUpdate({
        target: companyBriefs.companyKey,
        set: { company, brief, fetchedAt },
      })
      .run();
    return brief;
  } catch {
    return null;
  }
}
