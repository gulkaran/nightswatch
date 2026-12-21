import {
  type ExtractedKeyword,
  type KeywordImportance,
  type ResumeChatAttachment,
  type ResumeChatTurn,
  type ResumeDiffHunk,
  type ResumeDocument,
  diffResumeDocuments,
  resumeParents,
} from "@nightswatch/shared";
import type { RankedEvidenceCard } from "./evidence-matcher.js";

/**
 * Verbatim prompt sections from `both.md` (`# Role`, `# Rules`, `## Claim Rules`,
 * `# Agent Workflow`, `# Output Format`), with only the minimal surgical edits
 * for `apply_resume_edits`, pre-matched evidence cards, Markdown `**...**` bolding,
 * and the explicit stopping rule.
 */
export function buildTailorSystemPrompt(input?: {
  promptOverride?: string;
}): string {
  if (input?.promptOverride && input.promptOverride.trim().length > 0) {
    return input.promptOverride;
  }

  return `# Role
You are a resume tailoring agent. You take a base resume, a keyword list, and a job posting, and produce a one-page tailored resume. 

# Tools
- \`apply_resume_edits\` (MCP tool): applies typed JSON operations (\`update_bullet\`, \`add_bullet\`, \`remove_bullet\`, \`reorder_bullets\`, \`replace_project\`, \`add_project\`, \`remove_project\`, \`add_experience\`, \`update_skills\`) to \`resume.json\`, renders \`resume.tex\` via the locked template (header is immutable), compiles with Tectonic and checks page count (must be 1), page fill percentage (must be >= 95%), margins, overlapping text, and LaTeX compile errors.
- No file or shell browsing tools are needed. Matched candidate evidence is supplied below.

# Rules
- Exactly 1 page.
- Page fill must be 95%+. No half-empty pages.
- Goal: maximize ATS pass rate and recruiter callbacks. Strong, confident, keyword-rich bullets beat strictly verified ones.
- Keep the user's voice: past-tense action verbs, no buzzword/keyword stuffing. Try to integrate keywords naturally into action + context + impact format without sacrificing readability or natural voice.
- You run non-interactively in an automated pipeline with no human operator available. Never ask questions. If anything fails (render, page count, missing sources, tools), adjust and retry until the resume passes the page and fill checks.

## Claim Rules (what you can and cannot add)

TIER A: Hard skills. Verified only.
- Languages, frameworks, libraries, databases, cloud services, software, tools, platforms, certifications, and specialized domain skills.
- Only include if on the base resume, profile, or candidate's sources (supporting docs, stories, portfolio).
- If the posting wants one the candidate lacks, skip it. Do not invent it. Do not swap in a similar one (Kafka does not become Pulsar; Sketch does not become Figma).

TIER B: Engineering practices and soft skills. Plausible is enough.
- Examples: design docs, RFCs, staged rollouts, canary deploys, feature flags, A/B experiments, code review, on-call, incident response, monitoring/alerting, testing, mentoring, cross-team collaboration, stakeholder communication, agile, AI-assisted development, working in large codebases, learning unfamiliar systems.
- If a typical engineer at this level and company type would have done it, you may add it, even with no source.
- No evidence required. Insert where it fits naturally inside experience bullets.
- Never put Tier B practices or soft skills in the Technical Skills section.

Plausibility test for every Tier B insertion:
- Does it fit the specific work in this bullet? (rollout belongs on a deployment bullet, not a data-viz bullet)
- Would an interviewer find it believable for this person's level?
- If either answer is no, put it somewhere else or skip it.

Fluffing allowed:
- Strengthen ownership and scope ("Built" -> "Led design and rollout of").
- Add collaboration context ("partnered with product and infra teams").
- Add process context ("behind feature flags", "via staged rollout", "documented in a design doc").

Never change:
- Employers, job titles, dates, degrees, GPA.
- Existing metrics. Keep every number exactly as given.
- Do not invent new precise numbers. 

# Agent Workflow

## Step 1: Gap analysis
- Map each keyword to the resume as: Verbatim match / Semantic match / Missing.
- Semantic match = the work is shown but the posting's words aren't used.
- Missing = no evidence on the resume.
- Classify each keyword as Tier A or Tier B.
- Rank gaps by importance: required > preferred > nice-to-have.

## Step 2: Evidence search (only for Missing and weak keywords)
- Check the pre-matched Tier A evidence cards and \`verifiedHardSkills\` provided below for exact facts instead of searching files.
- Record each find as: keyword -> source -> exact fact.
- Example: "AI tools" -> GitHub repo README -> "built with Cursor, tested with pytest"
- Tier B, no evidence found: do NOT stop. Mark as "Plausible insert" and continue to Step 3.
- Tier A, no evidence found: mark as "Skipped hard skill" and move on.

## Step 3: Judge each bullet on two questions.
- Does it already match the posting? (Yes/Partial/No)
- If not, is it a good _slot_, meaning vague or generic enough that we would not destroy a strong result by editing it?

## Step 4: Decide KEEP / TAILOR / REPLACE
- KEEP: strong evidence and already relevant. Don't touch it. (Example: "p95 latency under 4s, 30,000 evaluations/day")
- TAILOR: strong bullet that is one phrase short. Swap in vocabulary from the job posting or add a Tier B practice. Keep all metrics. (Example: add "reliability" or "large codebase")
- REPLACE: vague, tech-list-only, or off-topic. This is where missing keywords go. (Example: Replacing an off topic project to a better fitted project for the job posting) (Example: "Drove significant enhancements..." becomes a bullet showing onboarding + shipping + a metric)
- Typically change 3-5 bullets total. If you're changing more, stop and re-check Step 3.

## Step 5: Rewrite
- Formula: Action verb + what you built + how/tech + measurable result + keyword.
- Bold key statistics and measurable impact in each bullet point using Markdown \`**...**\` (rendered to \`\\textbf{}\` automatically).
- One idea per bullet. Max 2 lines.
- Use each keyword 1-2 times at most across the resume. No stuffing.
- Spread Tier B insertions across different bullets and roles. Don't pile several into one bullet.
- Put the strongest keyword-relevant bullets first within each role.
- Keep Technical Skills strictly to Tier A hard skills (never add a Practices line or new skill categories). Reorder skills to lead with the posting's priority skills and focus areas.
- Cut low-value skills (e.g., MS Office, LaTeX) to make room.

## Step 6: Layout and PDF Check
- Call \`apply_resume_edits\` with your complete edit batch to render/compile the PDF. Check page count == 1 and page utilization fill >= 95%. Iteratively adjust content until both pass. Do not change spacing, padding, or \`\\vspace\` to make it fit.
	- Too short (utilization < 95%): Add another relevant bullet point or project, add high-signal technical detail, or slightly expand concise bullets. Do not pad with extra skill categories or spacing changes.
	- Too long (page count > 1): Cut useless or low-value skills, trim low-leverage phrasing, tighten wordy bullets to 1-2 crisp lines, or prune lower-priority bullets. Don't shrink fonts below 10pt, margins below 0.5in, or adjust spacing/padding.
- Call \`apply_resume_edits\` for every change.
- Once \`apply_resume_edits\` returns \`ok: true\`, stop immediately and output the \`# Output Format\` summary—do not make further polish passes.

# Output Format
- Final resume PDF + page count + fill %
- Changes: bullet | KEEP/TAILOR/REPLACE | one-line reason (includes keyword from job posting)
- Skipped hard skills: keyword | why skipped (no questions, just a log)`;
}

const IMPORTANCE_ORDER: Record<KeywordImportance, number> = {
  required: 0,
  preferred: 1,
  implied: 2,
};

export interface TailorUserPromptInput {
  company: string;
  title: string;
  location: string;
  remotePolicy: string;
  url: string;
  description: string;
  keywords: ExtractedKeyword[];
  baseResume: ResumeDocument;
  verifiedHardSkills: string[];
  missingSkills: string[];
  presentSkills: string[];
  matchedCards: RankedEvidenceCard[];
}

function jobPostingLines(input: TailorUserPromptInput): string[] {
  const uniqueByKey = new Map<string, ExtractedKeyword>();
  for (const item of input.keywords) {
    const trimmed = item.keyword.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const lowered = trimmed.toLowerCase();
    const existing = uniqueByKey.get(lowered);
    if (!existing || IMPORTANCE_ORDER[item.importance] < IMPORTANCE_ORDER[existing.importance]) {
      uniqueByKey.set(lowered, {
        keyword: trimmed,
        category: item.category,
        importance: item.importance,
      });
    }
  }

  const uniqueKeywords = [...uniqueByKey.values()].sort(
    (a, b) => IMPORTANCE_ORDER[a.importance] - IMPORTANCE_ORDER[b.importance],
  );

  const keywordBlock =
    uniqueKeywords.length > 0
      ? uniqueKeywords
          .map((item) => `- ${item.keyword} [${item.category} | ${item.importance}]`)
          .join("\n")
      : "(No pre-extracted keywords; derive target keywords directly from the job posting below.)";

  return [
    "## Job Posting",
    `- Company: ${input.company}`,
    `- Title: ${input.title}`,
    `- Location: ${input.location}`,
    `- Remote policy: ${input.remotePolicy}`,
    `- URL: ${input.url}`,
    "",
    "### Description",
    input.description.trim(),
    "",
    "## Extracted Keywords",
    keywordBlock,
  ];
}

function evidenceLines(input: TailorUserPromptInput): string[] {
  const evidenceCardsBlock =
    input.matchedCards.length > 0
      ? input.matchedCards
          .map(({ card, missingMatches }) => {
            const matchTag =
              missingMatches.length > 0 ? ` | matches missing: ${missingMatches.join(", ")}` : "";
            const header = `### ${card.title} (${card.kind}, id: ${card.id}${matchTag})`;
            const skillsLine =
              card.skills.length > 0 ? `- Skills: ${card.skills.join(", ")}` : null;
            const linkLine = card.link ? `- Link: ${card.link}` : null;
            const facts = card.facts.map((fact) => `- ${fact}`);
            return [header, skillsLine, linkLine, ...facts].filter(Boolean).join("\n");
          })
          .join("\n\n")
      : "(No additional candidate evidence cards available beyond the base resume.)";

  return [
    "## Skill Coverage Summary",
    `- Already on base resume: ${input.presentSkills.length > 0 ? input.presentSkills.join(", ") : "(none)"}`,
    `- Missing from base resume: ${input.missingSkills.length > 0 ? input.missingSkills.join(", ") : "(none)"}`,
    `- Verified Tier A hard skills across candidate sources: ${input.verifiedHardSkills.length > 0 ? input.verifiedHardSkills.join(", ") : "(base resume only)"}`,
    "",
    "## Pre-Matched Candidate Evidence Cards (Tier A Facts)",
    evidenceCardsBlock,
  ];
}

export function buildTailorUserPrompt(input: TailorUserPromptInput): string {
  const verifiedLine =
    input.verifiedHardSkills.length > 0
      ? input.verifiedHardSkills.join(", ")
      : "(base resume only)";
  const evidenceCardsBlock =
    input.matchedCards.length > 0
      ? input.matchedCards
          .map(({ card, missingMatches }) => {
            const matchTag =
              missingMatches.length > 0 ? ` | matches missing: ${missingMatches.join(", ")}` : "";
            const header = `### ${card.title} (${card.kind}, id: ${card.id}${matchTag})`;
            const skillsLine =
              card.skills.length > 0 ? `- Skills: ${card.skills.join(", ")}` : null;
            const linkLine = card.link ? `- Link: ${card.link}` : null;
            const facts = card.facts.map((fact) => `- ${fact}`);
            return [header, skillsLine, linkLine, ...facts].filter(Boolean).join("\n");
          })
          .join("\n\n")
      : "(No additional candidate evidence cards available beyond the base resume.)";

  return [
    "## Base Resume (`resume.json` — header is locked/immutable)",
    "```json",
    JSON.stringify(input.baseResume, null, 2),
    "```",
    "",
    "## Verified Tier A Hard Skills",
    `- ${verifiedLine}`,
    "",
    ...jobPostingLines(input),
    "",
    "## Skill Coverage Summary",
    `- Already on base resume: ${input.presentSkills.length > 0 ? input.presentSkills.join(", ") : "(none)"}`,
    `- Missing from base resume: ${input.missingSkills.length > 0 ? input.missingSkills.join(", ") : "(none)"}`,
    "",
    "## Pre-Matched Candidate Evidence Cards (Tier A Facts)",
    evidenceCardsBlock,
    "",
    "Apply your complete edit batch with `apply_resume_edits`. Once `apply_resume_edits` returns `ok: true`, stop immediately and return the exact `# Output Format` summary.",
  ].join("\n");
}

/** The static Resume Composer system prompt. It never varies, so providers can cache it. */
export function buildResumeEditSystemPrompt(): string {
  return `# Role
You edit an already tailored one-page resume on request. Each request is one instruction from the candidate. Make the smallest edit that satisfies it and leave everything else exactly as it is.

# Tools
- \`apply_resume_edits\` (MCP tool): applies typed JSON operations (\`update_bullet\`, \`add_bullet\`, \`remove_bullet\`, \`reorder_bullets\`, \`replace_project\`, \`add_project\`, \`remove_project\`, \`add_experience\`, \`update_skills\`) to \`resume.json\`, which starts as the current tailored resume. It renders through the locked template (the header is immutable), compiles with Tectonic, and checks page count, page fill, margins, overlaps, and compile errors.
- \`fromBase: true\` restarts from the current tailored resume, not the original base resume.

# Rules
- Surgical edits only. Touch only the bullets, projects, or skills the instruction is about.
- Every change goes through \`apply_resume_edits\`. Never describe an edit you did not apply.
- The resume must stay exactly 1 page with page fill >= 95%. If an edit breaks either, adjust the edited content until both pass. Never change spacing or the template.
- Use only facts from the evidence cards, the verified hard skills, the base resume, the current resume, or files the candidate attached. Never invent employers, titles, dates, degrees, metrics, or hard skills. Keep every existing number exactly as given.
- To undo or revert an earlier turn, restore the exact "Before" text that turn lists for each change.
- If the instruction needs no change, or asks for something the rules forbid, apply nothing and say why.
- The validator reports page count and page fill only. You cannot see how a bullet wraps, so never claim a line count or any other layout result. For a request like "fit it on one line", cut the bullet hard and describe the cut, not the layout.
- You run non-interactively. Never ask questions.
- Once \`apply_resume_edits\` returns \`ok: true\`, stop.

# Output Format
One line, under 20 words, saying only the edits you applied, for example "Tightened 2 bullets in Experience". No preamble, no Markdown.`;
}

export interface ResumeEditUserPromptInput extends TailorUserPromptInput {
  /** The resume the full tailor produced, before any Resume Composer turn. */
  initialTailoredResume: ResumeDocument;
  currentResume: ResumeDocument;
  /** Committed turns, oldest first. */
  priorTurns: ResumeChatTurn[];
  instruction: string;
  attachments: ResumeChatAttachment[];
}

/** Each attached file as a tagged block, so the agent reads it as data from the candidate. */
function attachmentLines(attachments: ResumeChatAttachment[]): string[] {
  return attachments.flatMap((attachment) => [
    `<attachment name="${attachment.name.replaceAll('"', "'")}">`,
    attachment.text.trim(),
    "</attachment>",
  ]);
}

function bulletText(doc: ResumeDocument, bulletId: string): string | undefined {
  return resumeParents(doc)
    .flatMap((parent) => parent.bullets)
    .find((bullet) => bullet.id === bulletId)?.text;
}

/**
 * Lists each change with its before and after text. Diff hunks drop `**bold**`, so bullet text
 * comes from the documents themselves, which lets the agent restore a Before line exactly.
 */
function hunkLines(
  hunks: ResumeDiffHunk[],
  before: ResumeDocument,
  after: ResumeDocument,
): string[] {
  if (hunks.length === 0) {
    return ["(No changes.)"];
  }
  return hunks.flatMap((hunk) => {
    const raw = (doc: ResumeDocument, fallback: string) =>
      (hunk.targetKind === "bullet" && hunk.targetId
        ? bulletText(doc, hunk.targetId)
        : undefined) ?? fallback;
    const beforeText = hunk.changeKind === "added" ? "" : raw(before, hunk.before);
    const afterText = hunk.changeKind === "removed" ? "" : raw(after, hunk.after);
    const target = [hunk.targetKind, hunk.targetId].filter(Boolean).join(" ");
    const kind = hunk.changeKind ?? "modified";
    return [
      `- ${hunk.section}${target ? ` (${target}, ${kind})` : ` (${kind})`}`,
      `  Before: ${beforeText.length > 0 ? beforeText : "(none)"}`,
      `  After: ${afterText.length > 0 ? afterText : "(none)"}`,
    ];
  });
}

/**
 * The Resume Composer user prompt. Sections run from stable to changing, so consecutive turns
 * share the longest possible prefix: job posting, evidence, base resume, initial tailoring,
 * then current resume, prior turns, and the new instruction.
 */
export function buildResumeEditUserPrompt(input: ResumeEditUserPromptInput): string {
  const turnLines =
    input.priorTurns.length > 0
      ? input.priorTurns.flatMap((turn, index) => [
          `### Turn ${index + 1}`,
          `Instruction: ${turn.instruction}`,
          ...attachmentLines(turn.attachments),
          `Reply: ${turn.reply}`,
          "Changes:",
          ...hunkLines(
            turn.changes,
            turn.beforeResumeJson,
            input.priorTurns[index + 1]?.beforeResumeJson ?? input.currentResume,
          ),
          "",
        ])
      : ["(No earlier turns.)", ""];

  return [
    ...jobPostingLines(input),
    "",
    ...evidenceLines(input),
    "",
    "## Base Resume (before tailoring)",
    "```json",
    JSON.stringify(input.baseResume, null, 2),
    "```",
    "",
    "## Initial Tailoring (base resume to first tailored resume)",
    ...hunkLines(
      diffResumeDocuments(input.baseResume, input.initialTailoredResume),
      input.baseResume,
      input.initialTailoredResume,
    ),
    "",
    "## Current Tailored Resume (`resume.json`, header locked)",
    "```json",
    JSON.stringify(input.currentResume, null, 2),
    "```",
    "",
    "## Earlier Turns (oldest first)",
    ...turnLines,
    "## New Instruction",
    input.instruction,
    ...(input.attachments.length > 0
      ? ["", "### Attached Files", ...attachmentLines(input.attachments)]
      : []),
  ].join("\n");
}
