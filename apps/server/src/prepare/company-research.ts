import {
  type CliProvider,
  type FormField,
  type ThinkingLevel,
  normalizeLabel,
} from "@nightswatch/shared";
import { z } from "zod";
import type { StructuredProviderRunner } from "../providers/index.js";

const DEFAULT_BRIEF_TIMEOUT_MS = 60_000;
const MAX_POSTING_OVERVIEW_CHARS = 2_500;
const MAX_CANDIDATE_SKILLS = 20;

const EXTERNAL_RESEARCH_TEXT_PATTERN =
  /^why\b|\b(hear about|heard about|find out about|learn about|learned about|how did you (hear|find|learn|discover)|where did you (hear|find|learn|discover)|why (do you|are you|did you|join|work|apply)|what (interests|excites|attracts|draws|motivates) you|motivation|interest(?:ed)? in|mission|values|purpose|about (us|our company|this company|the company|this role)|product|feature|feedback|conference|conferences|meetup|summit|event|events|attending|open ?source|oss|community)\b/;

const CompanyBriefResponseSchema = z.object({
  brief: z.string().trim().min(1),
});

const COMPANY_BRIEF_SYSTEM_PROMPT = `You research a company and role for a job candidate preparing application answers. Run headless with no human operator. Use web search to verify current facts.

Return ONLY valid JSON of this shape and no other text:
{"brief":"- bullet 1\\n- bullet 2\\n..."}

Anchor your research to the specific role, team, and candidate stack provided in the prompt. Write 5-7 concise, factual bullet points covering:
- The specific product surfaces, teams, or problem areas tied to this role, and what makes them distinct in practice.
- Recent product launches, engineering blog posts, open-source projects, or public talks relevant to this role or the candidate's technical stack.
- Publicly documented architectural themes, technical tradeoffs, or engineering principles relevant to the role, stated in plain language rather than copied from the job posting.
- Company stage or mission context only when it adds concrete signal for this role.

Stick to verified facts. No hype, no marketing slogans, and no copy-pasted job-posting bullets.`;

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

export interface ResearchCompanyInput {
  company: string;
  roleTitle: string;
  postingOverview?: string;
  candidateSkills?: readonly string[];
  runner: StructuredProviderRunner;
  target: { provider: CliProvider; model?: string; thinkingLevel?: ThinkingLevel };
  timeoutMs?: number;
}

function buildResearchUserPrompt(input: {
  company: string;
  roleTitle: string;
  postingOverview?: string;
  candidateSkills?: readonly string[];
}): string {
  const parts = [`Company: ${input.company}`, `Role: ${input.roleTitle || "Not specified"}`];
  const skills = (input.candidateSkills ?? [])
    .map((skill) => skill.trim())
    .filter((skill) => skill.length > 0)
    .slice(0, MAX_CANDIDATE_SKILLS);
  if (skills.length > 0) {
    parts.push(`Candidate skills: ${skills.join(", ")}`);
  }
  const overview = input.postingOverview?.trim().slice(0, MAX_POSTING_OVERVIEW_CHARS);
  if (overview) {
    parts.push(`Role overview excerpt (for context only, do not copy phrasing):\n${overview}`);
  }
  parts.push(
    "Research the specific product surfaces, teams, engineering blog posts, recent launches, and architectural themes at this company that are most relevant to this role and candidate stack. Return a 5-7 bullet factual brief as JSON.",
  );
  return parts.join("\n\n");
}

/**
 * Runs fresh role-anchored company research via web search. Degrades gracefully to null on failure.
 */
export async function researchCompanyBrief(input: ResearchCompanyInput): Promise<string | null> {
  const company = input.company.trim();
  if (company.length === 0) {
    return null;
  }

  try {
    const result = await input.runner.runStructured({
      provider: input.target.provider,
      ...(input.target.model !== undefined ? { model: input.target.model } : {}),
      ...(input.target.thinkingLevel !== undefined
        ? { thinkingLevel: input.target.thinkingLevel }
        : {}),
      systemPrompt: COMPANY_BRIEF_SYSTEM_PROMPT,
      userPrompt: buildResearchUserPrompt({
        company,
        roleTitle: input.roleTitle.trim(),
        postingOverview: input.postingOverview,
        candidateSkills: input.candidateSkills,
      }),
      schema: CompanyBriefResponseSchema,
      timeoutMs: input.timeoutMs ?? DEFAULT_BRIEF_TIMEOUT_MS,
      maxRetries: 0,
      webSearch: true,
    });
    return result.data.brief.trim();
  } catch {
    return null;
  }
}
