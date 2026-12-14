import type { ResumeDocument } from "@nightswatch/shared";
import { RESUME_LATEX_TEMPLATE } from "./template.js";

const tex = String.raw;

const SPECIAL_TEX_CHARS: Record<string, string> = {
  "\\": tex`\textbackslash{}`,
  "~": tex`\textasciitilde{}`,
  "^": tex`\textasciicircum{}`,
  "<": tex`\textless{}`,
  ">": tex`\textgreater{}`,
  "|": tex`\textbar{}`,
};

export function escapeLatex(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\{}%#&_$~^<>|]/g, (char) => SPECIAL_TEX_CHARS[char] ?? `\\${char}`);
}

export function renderInlineMarkdownLatex(value: string): string {
  return escapeLatex(value).replace(/\*\*(.+?)\*\*/g, tex`\textbf{$1}`);
}

function renderHref(url: string, label: string): string {
  return tex`\href{${escapeLatex(url)}}{\underline{${escapeLatex(label)}}}`;
}

function renderBulletList(bullets: Array<{ text: string }>): string {
  if (bullets.length === 0) {
    return "";
  }
  return [
    tex`\resumeItemListStart`,
    ...bullets.map((bullet) => tex`\resumeItem{${renderInlineMarkdownLatex(bullet.text)}}`),
    tex`\resumeItemListEnd`,
  ].join("\n");
}

// Replace template's negative skips with explicit list and section spacing
// so subheadings and bullet lists can never collide or overlap.
const CANONICAL_PREAMBLE = (RESUME_LATEX_TEMPLATE.split("%----------HEADING")[0] ?? "")
  .replace(/\\vspace\{-\d+pt\}/g, "")
  .replaceAll("{0.97\\textwidth}{l", "{0.97\\textwidth}[t]{l")
  .replace(
    "\\begin{document}",
    tex`\titlespacing*{\section}{0pt}{11pt}{7pt}
\setlist[itemize,1]{topsep=0pt,parsep=0pt,itemsep=3pt,partopsep=0pt}
\setlist[itemize,2]{topsep=3pt,parsep=0pt,itemsep=3pt,partopsep=0pt}
\begin{document}`,
  );

/**
 * Deterministically renders a validated `ResumeDocument` into the canonical
 * Jake Gutierrez LaTeX template with guaranteed escaping, bold rendering,
 * multi-role employer support, and zero negative-\vspace overlaps.
 */
export function renderResumeTex(doc: ResumeDocument): string {
  const { header } = doc;
  const optionalLinks = [header.linkedin, header.github, header.website]
    .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    .map((entry) => {
      const trimmed = entry.trim();
      const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const label = trimmed.replace(/^https?:\/\//i, "");
      return renderHref(url, label);
    });

  const contact = [
    escapeLatex(header.phone),
    renderHref(`mailto:${header.email}`, header.email),
    ...optionalLinks,
  ].join(" $|$ ");

  const lines: string[] = [
    CANONICAL_PREAMBLE,
    tex`{\centering\textbf{\Huge\scshape ${escapeLatex(header.name)}}\\[1pt]
\small ${contact}\par}`,
  ];

  const pushSection = (name: string, rows: string[]): void => {
    const nonEmpty = rows.filter((row) => row.length > 0);
    if (nonEmpty.length === 0) {
      return;
    }
    lines.push(
      tex`\section{${name}}`,
      tex`\resumeSubHeadingListStart`,
      ...nonEmpty,
      tex`\resumeSubHeadingListEnd`,
    );
  };

  pushSection(
    "Experience",
    doc.experience.flatMap((company) =>
      company.roles.flatMap((role, roleIndex) => [
        roleIndex > 0
          ? tex`\resumeSubSubheading{${escapeLatex(role.title)}}{${escapeLatex(role.dates)}}`
          : tex`\resumeSubheading{${escapeLatex(company.company)}}{${escapeLatex(role.dates)}}{${escapeLatex(role.title)}}{${escapeLatex(company.location)}}`,
        renderBulletList(role.bullets),
      ]),
    ),
  );

  pushSection(
    "Projects",
    doc.projects.flatMap((project) => [
      tex`\resumeProjectHeading{\textbf{${project.link ? renderHref(project.link, project.name) : escapeLatex(project.name)}} $|$ \emph{${escapeLatex(project.stack)}}}{}`,
      renderBulletList(project.bullets),
    ]),
  );

  pushSection(
    "Education",
    doc.education.map((edu) => {
      const rightMeta = [edu.location, edu.gpa ? `GPA: ${edu.gpa}` : null]
        .filter((part): part is string => Boolean(part && part.trim().length > 0))
        .join(", ");
      const heading = tex`\resumeSubheading{${escapeLatex(edu.school)}}{${escapeLatex(edu.dates)}}{${escapeLatex(edu.degree)}}{${escapeLatex(rightMeta)}}`;
      return edu.details ? `${heading}\n${renderBulletList([{ text: edu.details }])}` : heading;
    }),
  );

  if (doc.skills.length > 0) {
    pushSection("Technical Skills", [
      tex`\item\small ` +
        doc.skills
          .map(
            (skill) =>
              tex`\textbf{${escapeLatex(skill.category)}}: ${escapeLatex(skill.items.join(", "))}`,
          )
          .join("\\\\\n"),
    ]);
  }

  return `${lines.filter(Boolean).join("\n")}\n\\end{document}\n`;
}
