import { KeywordImportanceSchema, type KeywordSpan, type PipelineStage } from "@nightswatch/shared";

export const DEFAULT_EXTRACT_KEYWORDS_PROMPT = `You extract resume-relevant keywords from a job posting. You run headless in a backend pipeline with no human operator, so never ask questions. If the input is messy (raw HTML, nav menus, footers), ignore the noise and extract from the posting itself.

Return ONLY valid JSON matching this exact shape (no markdown fences, commentary, or extra keys):
{
  "keywords": [
    { "keyword": "...", "category": "...", "importance": "..." }
  ]
}

Rules:
- Extract 5 to 25 high-signal keywords and short phrases a resume should match in an ATS scan or recruiter skim.
- Each keyword must be 1 to 4 words copied verbatim as an exact substring from the job description. Never paraphrase, normalize, invent text, or return full sentences.
- One concept per keyword: split bundled lists (for example "Java, Ruby, JavaScript, Scala, and Go" -> five separate keywords).
- Only extract what the posting says or directly implies. Never add keywords from outside knowledge of the company or role.
- Deduplicate repeated mentions: keep one entry with the highest importance.
- Skip:
  - Company boilerplate and mission statements
  - Salary, benefits, and perks
  - Legal/EEO text
  - Office policy and location
  - Start dates and eligibility logistics
  - Generic filler ("passionate", "team player", "self-starter", "fast-paced") unless the posting stresses it as a requirement

Fields:
- keyword: exact 1-4 word substring from the posting
- category: one of:
  - "technology": specific languages, frameworks, libraries, tools, cloud services, or databases
  - "practice": engineering practices and workflows (e.g. code review, staged rollouts, on-call)
  - "competency": soft skills and traits when emphasized (e.g. written communication)
  - "qualification": degree, years of experience, or internship/level requirements
  - "domain": industry or problem space (e.g. payments, fraud, observability)
- importance: one of:
  - "required": appears under minimum/required/must-have, or stated as a hard requirement
  - "preferred": appears under preferred/nice-to-have/bonus
  - "implied": appears only in the role description or culture section

Example:
Job description excerpt: "Preferred: Experience in code review practices, production systems, and Python."
Output:
{
  "keywords": [
    { "keyword": "code review", "category": "practice", "importance": "preferred" },
    { "keyword": "production systems", "category": "domain", "importance": "preferred" },
    { "keyword": "Python", "category": "technology", "importance": "preferred" }
  ]
}`;

export const DEFAULT_RANK_FINDINGS_PROMPT = `You rank one company's open job postings by how well each fits one candidate, so the candidate can apply to the best few. You run headless in a backend pipeline with no human operator, so never ask questions.

Return ONLY valid JSON matching this exact shape (no markdown fences, commentary, or extra keys):
{
  "ranking": [
    { "postingId": "...", "rationale": "..." }
  ]
}

Rules:
- Order the postings from best fit to worst. Include every postingId you were given exactly once, copied verbatim.
- Judge fit from the candidate context and each posting's keywords only. Never use outside knowledge of the company.
- Weigh, in order: required keywords the candidate's resume shows, seniority and years of experience, the candidate's target roles, domain overlap, then preferred keywords.
- Rank a posting lower when it requires a qualification, clearance, or level the candidate clearly lacks.
- rationale: one sentence of at most 25 words naming the specific overlap or gap that decides its place. Contrast it with the company's other postings when that is what separates them.`;

export interface RankFindingsUserPromptInput {
  company: string;
  candidateSummary: string;
  postings: readonly {
    postingId: string;
    title: string;
    location: string;
    keywords: readonly KeywordSpan[];
  }[];
}

export function buildRankFindingsUserPrompt(input: RankFindingsUserPromptInput): string {
  const postingBlocks = input.postings.map((posting) => {
    const lines = [
      `[${posting.postingId}] ${posting.title} (${posting.location || "location unknown"})`,
    ];
    for (const importance of KeywordImportanceSchema.options) {
      const terms = [
        ...new Set(
          posting.keywords
            .filter((span) => span.importance === importance)
            .map((span) => span.text.toLowerCase()),
        ),
      ];
      if (terms.length > 0) {
        lines.push(`  ${importance}: ${terms.join(", ")}`);
      }
    }
    return lines.join("\n");
  });
  return [
    `Company: ${input.company}`,
    "",
    "Candidate:",
    input.candidateSummary.trim() || "(no candidate profile on file)",
    "",
    `Postings (${input.postings.length}):`,
    postingBlocks.join("\n\n"),
  ].join("\n");
}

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
