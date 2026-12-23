import { z } from "zod";

const nonEmptyText = z.string().trim().min(1);
const optionalText = z.preprocess(
  (val) => (typeof val === "string" && val.trim().length === 0 ? undefined : val),
  nonEmptyText.optional(),
);
const optionalUrl = z.preprocess(
  (val) => (typeof val === "string" && val.trim().length === 0 ? null : val),
  z
    .string()
    .trim()
    .url()
    .refine((u) => /^https?:\/\//i.test(u), "URL must use http or https")
    .nullish(),
);

export const ResumeBulletSchema = z.strictObject({
  id: nonEmptyText,
  text: nonEmptyText,
});
export type ResumeBullet = z.infer<typeof ResumeBulletSchema>;

export const ResumeRoleSchema = z.strictObject({
  id: nonEmptyText,
  title: nonEmptyText,
  dates: nonEmptyText,
  bullets: z.array(ResumeBulletSchema),
});
export type ResumeRole = z.infer<typeof ResumeRoleSchema>;

export const ResumeExperienceSchema = z.strictObject({
  id: nonEmptyText,
  company: nonEmptyText,
  location: z.string(),
  roles: z.array(ResumeRoleSchema).min(1),
});
export type ResumeExperience = z.infer<typeof ResumeExperienceSchema>;

export const ResumeProjectSchema = z.strictObject({
  id: nonEmptyText,
  name: nonEmptyText,
  stack: nonEmptyText,
  link: optionalUrl,
  bullets: z.array(ResumeBulletSchema),
});
export type ResumeProject = z.infer<typeof ResumeProjectSchema>;

export const ResumeEducationSchema = z.strictObject({
  id: nonEmptyText,
  school: nonEmptyText,
  location: z.string(),
  degree: nonEmptyText,
  dates: nonEmptyText,
  gpa: optionalText,
  details: optionalText,
});
export type ResumeEducation = z.infer<typeof ResumeEducationSchema>;

export const ResumeSkillCategorySchema = z.strictObject({
  id: nonEmptyText,
  category: nonEmptyText,
  items: z.array(nonEmptyText).min(1),
});
export type ResumeSkillCategory = z.infer<typeof ResumeSkillCategorySchema>;

export const ResumeHeaderSchema = z.strictObject({
  name: nonEmptyText,
  phone: nonEmptyText,
  email: nonEmptyText,
  linkedin: optionalText,
  github: optionalText,
  website: optionalText,
});
export type ResumeHeader = z.infer<typeof ResumeHeaderSchema>;

const ResumeDocumentObjectSchema = z.strictObject({
  header: ResumeHeaderSchema,
  experience: z.array(ResumeExperienceSchema),
  projects: z.array(ResumeProjectSchema),
  education: z.array(ResumeEducationSchema),
  skills: z.array(ResumeSkillCategorySchema),
});

export type ResumeDocument = z.infer<typeof ResumeDocumentObjectSchema>;

export function resumeParents(doc: ResumeDocument): Array<ResumeRole | ResumeProject> {
  return [...doc.experience.flatMap((company) => company.roles), ...doc.projects];
}

export function collectResumeIds(doc: ResumeDocument): string[] {
  const parents = resumeParents(doc);
  return [
    ...doc.experience,
    ...parents,
    ...parents.flatMap((parent) => parent.bullets),
    ...doc.education,
    ...doc.skills,
  ].map((item) => item.id);
}

export const ResumeDocumentSchema = ResumeDocumentObjectSchema.refine(
  (doc) => {
    const allIds = collectResumeIds(doc);
    return new Set(allIds).size === allIds.length;
  },
  { message: "Duplicate resume ID" },
);

const optionalIndex = z.number().int().nonnegative().optional();
const nonEmptyStrings = z.array(nonEmptyText).min(1);

export const ResumeEditOpSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("update_bullet"),
    bulletId: nonEmptyText,
    text: nonEmptyText,
  }),
  z.strictObject({
    op: z.literal("add_bullet"),
    parentId: nonEmptyText,
    text: nonEmptyText,
    index: optionalIndex,
  }),
  z.strictObject({
    op: z.literal("remove_bullet"),
    bulletId: nonEmptyText,
  }),
  z.strictObject({
    op: z.literal("reorder_bullets"),
    parentId: nonEmptyText,
    bulletIds: z.array(nonEmptyText),
  }),
  z.strictObject({
    op: z.literal("replace_project"),
    projectId: nonEmptyText,
    name: nonEmptyText,
    stack: nonEmptyText,
    link: optionalUrl,
    bullets: nonEmptyStrings,
  }),
  z.strictObject({
    op: z.literal("add_project"),
    id: nonEmptyText.optional(),
    name: nonEmptyText,
    stack: nonEmptyText,
    link: optionalUrl,
    bullets: nonEmptyStrings,
    index: optionalIndex,
  }),
  z.strictObject({
    op: z.literal("remove_project"),
    projectId: nonEmptyText,
  }),
  z.strictObject({
    op: z.literal("add_experience"),
    company: nonEmptyText,
    location: z.string(),
    title: nonEmptyText,
    dates: nonEmptyText,
    bullets: nonEmptyStrings,
    index: optionalIndex,
  }),
  z.strictObject({
    op: z.literal("update_skills"),
    categoryId: nonEmptyText,
    items: nonEmptyStrings,
  }),
]);
export type ResumeEditOp = z.infer<typeof ResumeEditOpSchema>;

export const ApplyResumeEditsInputSchema = z.strictObject({
  ops: z.array(ResumeEditOpSchema),
  fromBase: z.boolean().optional(),
  summary: z.string().optional(),
});
export type ApplyResumeEditsInput = z.infer<typeof ApplyResumeEditsInputSchema>;

export const EvidenceCardKindSchema = z.enum(["project", "experience", "story", "skill_group"]);
export type EvidenceCardKind = z.infer<typeof EvidenceCardKindSchema>;

export const EvidenceCardSchema = z.strictObject({
  id: nonEmptyText,
  kind: EvidenceCardKindSchema,
  title: nonEmptyText,
  skills: z.array(nonEmptyText),
  facts: z.array(nonEmptyText),
  link: z.string().trim().min(1).nullish(),
});
export type EvidenceCard = z.infer<typeof EvidenceCardSchema>;

export const CandidateEvidenceBankSchema = z.strictObject({
  verifiedHardSkills: z.array(nonEmptyText),
  cards: z.array(EvidenceCardSchema),
});
export type CandidateEvidenceBank = z.infer<typeof CandidateEvidenceBankSchema>;

function findById<T extends { id: string }>(list: T[], id: string, label: string): T {
  const item = list.find((entry) => entry.id === id);
  if (!item) {
    throw new Error(`Unknown ${label} ID: ${id}`);
  }
  return item;
}

function insertAt<T>(list: T[], item: T, index: number = list.length): void {
  if (index < 0 || index > list.length) {
    throw new Error(`Index ${index} out of bounds for list of length ${list.length}`);
  }
  list.splice(index, 0, item);
}

/**
 * Pure, deterministic patch applier for structured `ResumeDocument` edits.
 * Never mutates the input document and never allows mutating `header`, existing
 * employers, job titles, dates, or education entries.
 */
export function applyResumeOps(doc: ResumeDocument, ops: ResumeEditOp[]): ResumeDocument {
  const working = ResumeDocumentSchema.parse(structuredClone(doc));
  const parsedOps = z.array(ResumeEditOpSchema).parse(ops);
  const usedIds = new Set(collectResumeIds(working));

  const freshId = (prefix: string): string => {
    let n = 1;
    while (usedIds.has(`${prefix}${n}`)) {
      n += 1;
    }
    const next = `${prefix}${n}`;
    usedIds.add(next);
    return next;
  };

  const makeBullet = (text: string): ResumeBullet => ({ id: freshId("b"), text });

  for (const op of parsedOps) {
    const parents = resumeParents(working);
    switch (op.op) {
      case "update_bullet": {
        const bullet = findById(
          parents.flatMap((parent) => parent.bullets),
          op.bulletId,
          "bullet",
        );
        bullet.text = op.text;
        break;
      }

      case "add_bullet": {
        const parent = findById(parents, op.parentId, "parent");
        insertAt(parent.bullets, makeBullet(op.text), op.index);
        break;
      }

      case "remove_bullet": {
        const parent = parents.find((entry) =>
          entry.bullets.some((bullet) => bullet.id === op.bulletId),
        );
        if (!parent) {
          throw new Error(`Unknown bullet ID: ${op.bulletId}`);
        }
        parent.bullets = parent.bullets.filter((bullet) => bullet.id !== op.bulletId);
        break;
      }

      case "reorder_bullets": {
        const parent = findById(parents, op.parentId, "parent");
        if (
          op.bulletIds.length !== parent.bullets.length ||
          new Set(op.bulletIds).size !== parent.bullets.length
        ) {
          throw new Error(
            `reorder_bullets for ${op.parentId} must list each bullet ID exactly once`,
          );
        }
        parent.bullets = op.bulletIds.map((bulletId) =>
          findById(parent.bullets, bulletId, "bullet"),
        );
        break;
      }

      case "replace_project": {
        const target = findById(working.projects, op.projectId, "project");
        target.name = op.name;
        target.stack = op.stack;
        target.link = op.link;
        target.bullets = op.bullets.map(makeBullet);
        break;
      }

      case "add_project": {
        if (op.id) {
          if (usedIds.has(op.id)) {
            throw new Error(`Duplicate ID: ${op.id}`);
          }
          usedIds.add(op.id);
        }
        const project: ResumeProject = {
          id: op.id ?? freshId("p"),
          name: op.name,
          stack: op.stack,
          link: op.link,
          bullets: op.bullets.map(makeBullet),
        };
        insertAt(working.projects, project, op.index);
        break;
      }

      case "remove_project": {
        const target = findById(working.projects, op.projectId, "project");
        const idx = working.projects.indexOf(target);
        working.projects.splice(idx, 1);
        break;
      }

      case "add_experience": {
        const experience: ResumeExperience = {
          id: freshId("company"),
          company: op.company,
          location: op.location,
          roles: [
            {
              id: freshId("role"),
              title: op.title,
              dates: op.dates,
              bullets: op.bullets.map(makeBullet),
            },
          ],
        };
        insertAt(working.experience, experience, op.index);
        break;
      }

      case "update_skills": {
        const category = findById(working.skills, op.categoryId, "skill category");
        category.items = [...op.items];
        break;
      }
    }
  }

  return ResumeDocumentSchema.parse(working);
}

export interface AgentTailorChangeNote {
  bullet: string;
  action: "KEEP" | "TAILOR" | "REPLACE";
  reason: string;
}

export const ResumeDiffTargetKindSchema = z.enum([
  "bullet",
  "project",
  "experience",
  "skill",
  "education",
]);
export type ResumeDiffTargetKind = z.infer<typeof ResumeDiffTargetKindSchema>;

export const ResumeDiffChangeKindSchema = z.enum(["modified", "added", "removed", "replaced"]);
export type ResumeDiffChangeKind = z.infer<typeof ResumeDiffChangeKindSchema>;

export const ResumeDiffHunkSchema = z.object({
  id: z.string().min(1),
  section: z.string().min(1),
  before: z.string(),
  after: z.string(),
  reason: z.string(),
  targetId: z.string().min(1).optional(),
  targetKind: ResumeDiffTargetKindSchema.optional(),
  changeKind: ResumeDiffChangeKindSchema.optional(),
});
export type ResumeDiffHunk = z.infer<typeof ResumeDiffHunkSchema>;

export function stripResumeFormatting(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1");
}

function tokenizeSimilarity(text: string): Set<string> {
  const cleaned = stripResumeFormatting(text)
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, " ")
    .trim();
  return new Set(cleaned.split(/\s+/).filter((token) => token.length >= 2));
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) {
      intersection += 1;
    }
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function matchAgentReason(
  candidate: {
    targetId: string;
    section: string;
    before: string;
    after: string;
    changeKind: ResumeDiffChangeKind;
  },
  agentChanges: AgentTailorChangeNote[],
  usedIndices: Set<number>,
): string {
  const actionable = agentChanges
    .map((change, index) => ({ change, index }))
    .filter((entry) => entry.change.action !== "KEEP" && !usedIndices.has(entry.index));

  // First try exact targetId mention in the bullet column (e.g., "b4" or "p2").
  const exactIdMatch = actionable.find((entry) =>
    new RegExp(`\\b${candidate.targetId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(
      entry.change.bullet,
    ),
  );
  if (exactIdMatch) {
    usedIndices.add(exactIdMatch.index);
    const { action, reason } = exactIdMatch.change;
    return reason.length > 0 ? `${action}: ${reason}` : `${action}: Updated for target role`;
  }

  if (actionable.length > 0) {
    const beforeTokens = tokenizeSimilarity(candidate.before);
    const afterTokens = tokenizeSimilarity(candidate.after);
    const combinedTokens = new Set([...beforeTokens, ...afterTokens]);

    let bestIndex = -1;
    let bestScore = 0;
    for (const { change, index } of actionable) {
      const bulletTokens = tokenizeSimilarity(change.bullet);
      const changeTokens = tokenizeSimilarity(`${change.bullet} ${change.reason}`);
      const score = Math.max(
        jaccardSimilarity(afterTokens, bulletTokens),
        jaccardSimilarity(beforeTokens, bulletTokens),
        jaccardSimilarity(combinedTokens, changeTokens) * 0.9,
      );
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }

    if (bestIndex !== -1 && bestScore >= 0.14) {
      const matched = agentChanges[bestIndex];
      if (matched) {
        usedIndices.add(bestIndex);
        return matched.reason.length > 0
          ? `${matched.action}: ${matched.reason}`
          : `${matched.action}: Updated for target role`;
      }
    }
  }

  if (candidate.changeKind === "added") {
    return `Added in ${candidate.section}.`;
  }
  if (candidate.changeKind === "removed") {
    return `Removed from ${candidate.section} to fit 1-page layout.`;
  }
  if (candidate.changeKind === "replaced") {
    return `Replaced in ${candidate.section} for target job alignment.`;
  }
  return `Updated ${candidate.section} for target job alignment.`;
}

function formatProjectSummary(project: ResumeProject): string {
  const bullets = project.bullets.map((b) => stripResumeFormatting(b.text)).join(" • ");
  return `${project.name} (${project.stack}): ${bullets}`;
}

/**
 * Rediffs keep the reasons of hunks that did not change: a hunk in `next` with the same target
 * and after text as one in `previous` takes its reason.
 */
export function carryResumeDiffReasons(
  previous: ResumeDiffHunk[],
  next: ResumeDiffHunk[],
): ResumeDiffHunk[] {
  const reasons = new Map(previous.map((hunk) => [`${hunk.targetId}\n${hunk.after}`, hunk.reason]));
  return next.map((hunk) => ({
    ...hunk,
    reason: reasons.get(`${hunk.targetId}\n${hunk.after}`) ?? hunk.reason,
  }));
}

/**
 * Deterministic semantic diff between two `ResumeDocument` instances.
 * Produces `ResumeDiffHunk[]` keyed by stable section/item/bullet/skill IDs
 * with zero phantom header diffs.
 */
export function diffResumeDocuments(
  base: ResumeDocument,
  tailored: ResumeDocument,
  agentChanges: AgentTailorChangeNote[] = [],
): ResumeDiffHunk[] {
  const raw: Array<{
    section: string;
    before: string;
    after: string;
    targetId: string;
    targetKind: ResumeDiffTargetKind;
    changeKind: ResumeDiffChangeKind;
  }> = [];

  // 1. Experience
  const baseExpById = new Map(base.experience.map((e) => [e.id, e]));
  const tailoredExpById = new Map(tailored.experience.map((e) => [e.id, e]));

  for (const exp of tailored.experience) {
    const baseExp = baseExpById.get(exp.id);
    if (!baseExp) {
      const summary = exp.roles
        .map(
          (role) =>
            `${role.title} (${role.dates}): ${role.bullets.map((b) => stripResumeFormatting(b.text)).join(" • ")}`,
        )
        .join(" | ");
      raw.push({
        section: `Experience · ${exp.company}`,
        before: "",
        after: `${exp.company} — ${summary}`,
        targetId: exp.id,
        targetKind: "experience",
        changeKind: "added",
      });
      continue;
    }

    const baseRoleById = new Map(baseExp.roles.map((r) => [r.id, r]));
    for (const role of exp.roles) {
      const baseRole = baseRoleById.get(role.id);
      if (!baseRole) {
        raw.push({
          section: `Experience · ${exp.company}`,
          before: "",
          after: `${role.title}: ${role.bullets.map((b) => stripResumeFormatting(b.text)).join(" • ")}`,
          targetId: role.id,
          targetKind: "experience",
          changeKind: "added",
        });
        continue;
      }

      const baseBulletById = new Map(baseRole.bullets.map((b) => [b.id, b]));
      const tailoredBulletById = new Map(role.bullets.map((b) => [b.id, b]));

      for (const bullet of role.bullets) {
        const baseBullet = baseBulletById.get(bullet.id);
        if (!baseBullet) {
          raw.push({
            section: `Experience · ${exp.company}`,
            before: "",
            after: stripResumeFormatting(bullet.text),
            targetId: bullet.id,
            targetKind: "bullet",
            changeKind: "added",
          });
        } else {
          const beforeText = stripResumeFormatting(baseBullet.text);
          const afterText = stripResumeFormatting(bullet.text);
          if (beforeText.trim() !== afterText.trim()) {
            raw.push({
              section: `Experience · ${exp.company}`,
              before: beforeText,
              after: afterText,
              targetId: bullet.id,
              targetKind: "bullet",
              changeKind: "modified",
            });
          }
        }
      }

      for (const baseBullet of baseRole.bullets) {
        if (!tailoredBulletById.has(baseBullet.id)) {
          raw.push({
            section: `Experience · ${exp.company}`,
            before: stripResumeFormatting(baseBullet.text),
            after: "",
            targetId: baseBullet.id,
            targetKind: "bullet",
            changeKind: "removed",
          });
        }
      }
    }
  }

  for (const baseExp of base.experience) {
    if (!tailoredExpById.has(baseExp.id)) {
      raw.push({
        section: `Experience · ${baseExp.company}`,
        before: baseExp.company,
        after: "",
        targetId: baseExp.id,
        targetKind: "experience",
        changeKind: "removed",
      });
    }
  }

  // 2. Projects
  const baseProjById = new Map(base.projects.map((p) => [p.id, p]));
  const tailoredProjById = new Map(tailored.projects.map((p) => [p.id, p]));

  for (const proj of tailored.projects) {
    const baseProj = baseProjById.get(proj.id);
    if (!baseProj) {
      raw.push({
        section: `Projects · ${proj.name}`,
        before: "",
        after: formatProjectSummary(proj),
        targetId: proj.id,
        targetKind: "project",
        changeKind: "added",
      });
      continue;
    }

    // If project name or stack changed, treat as a project replacement.
    if (baseProj.name !== proj.name || baseProj.stack !== proj.stack) {
      raw.push({
        section: `Projects · ${proj.name}`,
        before: formatProjectSummary(baseProj),
        after: formatProjectSummary(proj),
        targetId: proj.id,
        targetKind: "project",
        changeKind: "replaced",
      });
      continue;
    }

    const baseBulletById = new Map(baseProj.bullets.map((b) => [b.id, b]));
    const tailoredBulletById = new Map(proj.bullets.map((b) => [b.id, b]));

    for (const bullet of proj.bullets) {
      const baseBullet = baseBulletById.get(bullet.id);
      if (!baseBullet) {
        raw.push({
          section: `Projects · ${proj.name}`,
          before: "",
          after: stripResumeFormatting(bullet.text),
          targetId: bullet.id,
          targetKind: "bullet",
          changeKind: "added",
        });
      } else {
        const beforeText = stripResumeFormatting(baseBullet.text);
        const afterText = stripResumeFormatting(bullet.text);
        if (beforeText.trim() !== afterText.trim()) {
          raw.push({
            section: `Projects · ${proj.name}`,
            before: beforeText,
            after: afterText,
            targetId: bullet.id,
            targetKind: "bullet",
            changeKind: "modified",
          });
        }
      }
    }

    for (const baseBullet of baseProj.bullets) {
      if (!tailoredBulletById.has(baseBullet.id)) {
        raw.push({
          section: `Projects · ${proj.name}`,
          before: stripResumeFormatting(baseBullet.text),
          after: "",
          targetId: baseBullet.id,
          targetKind: "bullet",
          changeKind: "removed",
        });
      }
    }
  }

  for (const baseProj of base.projects) {
    if (!tailoredProjById.has(baseProj.id)) {
      raw.push({
        section: `Projects · ${baseProj.name}`,
        before: formatProjectSummary(baseProj),
        after: "",
        targetId: baseProj.id,
        targetKind: "project",
        changeKind: "removed",
      });
    }
  }

  // 3. Technical Skills
  const baseSkillById = new Map(base.skills.map((s) => [s.id, s]));
  const tailoredSkillById = new Map(tailored.skills.map((s) => [s.id, s]));

  for (const skill of tailored.skills) {
    const baseSkill = baseSkillById.get(skill.id);
    const afterText = `${skill.category}: ${skill.items.join(", ")}`;
    if (!baseSkill) {
      raw.push({
        section: `Technical Skills · ${skill.category}`,
        before: "",
        after: afterText,
        targetId: skill.id,
        targetKind: "skill",
        changeKind: "added",
      });
      continue;
    }
    const beforeText = `${baseSkill.category}: ${baseSkill.items.join(", ")}`;
    if (beforeText !== afterText) {
      raw.push({
        section: `Technical Skills · ${skill.category}`,
        before: beforeText,
        after: afterText,
        targetId: skill.id,
        targetKind: "skill",
        changeKind: "modified",
      });
    }
  }

  for (const baseSkill of base.skills) {
    if (!tailoredSkillById.has(baseSkill.id)) {
      raw.push({
        section: `Technical Skills · ${baseSkill.category}`,
        before: `${baseSkill.category}: ${baseSkill.items.join(", ")}`,
        after: "",
        targetId: baseSkill.id,
        targetKind: "skill",
        changeKind: "removed",
      });
    }
  }

  const usedAgentIndices = new Set<number>();
  return raw.map((entry, idx) =>
    ResumeDiffHunkSchema.parse({
      id: `diff-${entry.targetId}-${idx + 1}`,
      section: entry.section,
      before: entry.before,
      after: entry.after,
      reason: matchAgentReason(entry, agentChanges, usedAgentIndices),
      targetId: entry.targetId,
      targetKind: entry.targetKind,
      changeKind: entry.changeKind,
    }),
  );
}

/**
 * Extracts searchable plain text from a structured `ResumeDocument` for
 * skill tagging, FTS5 relevance queries, and answer drafting.
 */
export function extractResumePlainText(doc: ResumeDocument): string {
  const lines: string[] = [
    doc.header.name,
    [doc.header.phone, doc.header.email, doc.header.linkedin, doc.header.github, doc.header.website]
      .filter(Boolean)
      .join(" | "),
  ];

  if (doc.experience.length > 0) {
    lines.push("", "Experience");
    for (const exp of doc.experience) {
      lines.push(`${exp.company} (${exp.location})`);
      for (const role of exp.roles) {
        lines.push(`${role.title} — ${role.dates}`);
        for (const bullet of role.bullets) {
          lines.push(`- ${stripResumeFormatting(bullet.text)}`);
        }
      }
    }
  }

  if (doc.projects.length > 0) {
    lines.push("", "Projects");
    for (const proj of doc.projects) {
      lines.push(`${proj.name} | ${proj.stack}${proj.link ? ` (${proj.link})` : ""}`);
      for (const bullet of proj.bullets) {
        lines.push(`- ${stripResumeFormatting(bullet.text)}`);
      }
    }
  }

  if (doc.education.length > 0) {
    lines.push("", "Education");
    for (const edu of doc.education) {
      lines.push(
        `${edu.school} (${edu.location}) — ${edu.degree}, ${edu.dates}${edu.gpa ? `, GPA: ${edu.gpa}` : ""}`,
      );
      if (edu.details) {
        lines.push(stripResumeFormatting(edu.details));
      }
    }
  }

  if (doc.skills.length > 0) {
    lines.push("", "Technical Skills");
    for (const skill of doc.skills) {
      lines.push(`${skill.category}: ${skill.items.join(", ")}`);
    }
  }

  return lines.join("\n");
}

/**
 * Parses a JSON string as a `ResumeDocument`, returning null if not valid JSON or schema.
 */
export function tryParseResumeDocumentJson(raw: string): ResumeDocument | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = ResumeDocumentSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

const MONTH_MAP: Readonly<Record<string, string>> = Object.freeze({
  jan: "January",
  january: "January",
  feb: "February",
  february: "February",
  mar: "March",
  march: "March",
  apr: "April",
  april: "April",
  may: "May",
  jun: "June",
  june: "June",
  jul: "July",
  july: "July",
  aug: "August",
  august: "August",
  sep: "September",
  sept: "September",
  september: "September",
  oct: "October",
  october: "October",
  nov: "November",
  november: "November",
  dec: "December",
  december: "December",
  "01": "January",
  "1": "January",
  "02": "February",
  "2": "February",
  "03": "March",
  "3": "March",
  "04": "April",
  "4": "April",
  "05": "May",
  "5": "May",
  "06": "June",
  "6": "June",
  "07": "July",
  "7": "July",
  "08": "August",
  "8": "August",
  "09": "September",
  "9": "September",
  "10": "October",
  "11": "November",
  "12": "December",
});

export interface ParsedResumeDateRange {
  start: string;
  end: string | null;
  startMonth: string | null;
  startYear: string | null;
  endMonth: string | null;
  endYear: string | null;
  current: boolean;
}

function parseMonthYear(part: string): { month: string | null; year: string | null } {
  const cleaned = part.replace(/^expected\s+/i, "").trim();
  const slash = /^(\d{1,2})\/(\d{4})$/.exec(cleaned);
  if (slash?.[1] && slash[2]) {
    return { month: MONTH_MAP[slash[1]] ?? null, year: slash[2] };
  }
  const iso = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/.exec(cleaned);
  if (iso?.[1] && iso[2]) {
    return { month: MONTH_MAP[iso[2]] ?? null, year: iso[1] };
  }
  const year = /\b((?:19|20)\d{2})\b/.exec(cleaned)?.[1] ?? null;
  const monthToken = /\b([A-Za-z]+)\.?\b/.exec(cleaned)?.[1]?.toLowerCase() ?? "";
  return { month: MONTH_MAP[monthToken] ?? null, year };
}

/**
 * Splits a resume date range like `"Apr 2021 - Aug 2022"` or `"May 2024 – Present"` into
 * separate start and end strings plus normalized month names and four-digit years.
 */
export function parseResumeDateRange(dates: string): ParsedResumeDateRange {
  const trimmed = dates.trim();
  if (!trimmed) {
    return {
      start: "",
      end: null,
      startMonth: null,
      startYear: null,
      endMonth: null,
      endYear: null,
      current: false,
    };
  }
  const split = trimmed.split(/\s*(?:--+|–|—|\bto\b)\s*|\s+-\s+|(?<=\d{4})\s*-\s*/i);
  const startRaw = (split[0] ?? "").trim();
  const endRaw = split.length >= 2 ? split.slice(1).join(" - ").trim() : "";
  const current = /^(?:present|current|now|ongoing|today)$/i.test(endRaw);
  const startParts = parseMonthYear(startRaw);
  const endParts = endRaw && !current ? parseMonthYear(endRaw) : { month: null, year: null };
  return {
    start: startRaw,
    end: endRaw || null,
    startMonth: startParts.month,
    startYear: startParts.year,
    endMonth: endParts.month,
    endYear: endParts.year,
    current,
  };
}
