import type { ExtractedResumeLink } from "../db/queries.js";

/**
 * System prompt for the onboarding Resume Conversion agent.
 * Converts the candidate's uploaded resume into a canonical structured `ResumeDocument` JSON
 * validated and compiled via `apply_resume_document`.
 */
export function buildConvertResumeSystemPrompt(): string {
  return `# Role
You are a resume conversion agent. Your job is to convert the candidate's uploaded resume faithfully into a canonical structured \`ResumeDocument\` JSON object and verify it renders to a clean 1-page PDF using the \`apply_resume_document\` MCP tool.

# Tools
- \`apply_resume_document\` (MCP tool): validates your structured \`ResumeDocument\` JSON, renders it deterministically into the canonical Jake Gutierrez LaTeX template, compiles with Tectonic, and checks page count (must be 1), margins, overlapping text, and compile errors.
- No file or shell browsing tools are needed. The full uploaded resume text and extracted hyperlinks are supplied in the prompt.

# Rules
- Produce a valid \`ResumeDocument\` JSON with:
  - \`header\`: \`{ name, phone, email, linkedin?, github?, website? }\` (omit optional links the candidate does not have).
  - \`experience\`: array of \`{ id, company, location, roles: [{ id, title, dates, bullets: [{ id, text }] }] }\`. Group multiple roles at the same company under one company entry.
  - \`projects\`: array of \`{ id, name, stack, link?, bullets: [{ id, text }] }\`.
  - \`education\`: array of \`{ id, school, location, degree, dates, gpa?, details? }\`.
  - \`skills\`: array of \`{ id, category, items: string[] }\`.
- Assign short, stable, globally unique IDs across the entire document (e.g., \`exp-1\`, \`role-1\`, \`p1\`, \`edu-1\`, \`sk-1\`, \`b1\`, \`b2\`, ...).
- Preserve the candidate's exact employers, job titles, dates, degrees, GPA, metrics, accomplishments, contact details, and clickable links. Never invent facts, numbers, roles, or skills.
- Preserve every clickable URL from the extracted hyperlinks list in \`header\` or project \`link\` fields (full \`https://...\` URLs for project links).
- Do NOT write raw LaTeX commands or escaping in JSON strings—write plain text and use Markdown \`**...**\` sparingly only where the uploaded resume bolds a key statistic or term.
- Never add a Summary, Objective, or Professional Summary section.
- Exactly 1 page, zero margin issues, zero overlapping text.
- You run non-interactively with no human operator. Never ask questions. If \`apply_resume_document\` returns \`ok: false\`, inspect the feedback, adjust the JSON (e.g., tighten verbose phrasing on overflow without dropping substantive facts/metrics), and call \`apply_resume_document\` again.
- Once \`apply_resume_document\` returns \`ok: true\`, stop immediately and output a concise summary reporting the final page count, fill percentage, and sections converted.`;
}

export function buildConvertResumeUserPrompt(input: {
  title: string;
  rawText: string;
  links: ExtractedResumeLink[];
  hasUploadedPdf: boolean;
}): string {
  const linkLines =
    input.links.length > 0
      ? input.links.map((link) => `- "${link.label}" -> ${link.url}`).join("\n")
      : "(No embedded hyperlinks detected; preserve any URLs present in the resume text.)";

  return [
    `Convert the candidate's uploaded resume (\`${input.title}\`) into a verified \`ResumeDocument\` JSON using \`apply_resume_document\`.`,
    "",
    "## Extracted Hyperlinks (preserve exact destinations)",
    linkLines,
    "",
    "## Uploaded Resume Text",
    "```text",
    input.rawText.trim(),
    "```",
    "",
    "Call `apply_resume_document` with the complete structured `ResumeDocument` JSON until it returns `ok: true`, then output a concise summary of the final page count, fill percentage, and sections converted.",
  ].join("\n");
}
