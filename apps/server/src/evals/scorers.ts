import crypto from "node:crypto";
import {
  type ApplicationField,
  type EvalCaseScore,
  EvalCaseScoreSchema,
  type EvalMetricCheck,
  type ExtractedKeyword,
  type KeywordImportance,
  type KeywordSpan,
  type ResumeDocument,
  type ResumeValidationMetrics,
  describeAnswerMismatch,
  diffResumeDocuments,
  extractResumePlainText,
  resumeParents,
} from "@nightswatch/shared";
import { isGovernmentIdField } from "../prepare/profile-answers.js";
import { canonicalizeSkill, isCompetency, parseSkills } from "../skills/tagger.js";

export const BANNED_AI_BUZZWORDS = [
  "additionally",
  "crucial",
  "delve",
  "enhance",
  "foster",
  "landscape",
  "pivotal",
  "showcase",
  "testament",
  "underscore",
  "vibrant",
  "leverage",
  "utilize",
] as const;

const BUZZWORD_PATTERN =
  /\b(?:additionally|crucial|delve(?:s|d|ing)?|enhance(?:s|d|ing|ments?)?|foster(?:s|ed|ing)?|landscape|pivotal|showcase(?:s|d|ing)?|testament|underscore(?:s|d|ing)?|vibrant|leverage(?:s|d|ing)?|utilize(?:s|d|ing)?)\b/gi;

const DASH_PATTERN = /[—–]|(?<![\d$])\s-\s(?![\d$])/g;

const NOT_JUST_BUT_PATTERN = /\bnot\s+(?:just|only)\b[^.!?\n]{1,120}\bbut\b/gi;

const NEGATIVE_PARALLELISM_PATTERN =
  /\b(?:isn['’]?t|aren['’]?t|wasn['’]?t|weren['’]?t|(?:is|are|was|were|it['’]?s)\s+not)\s+(?:just|only|merely)\b[^.!?\n]{1,100}[,;]\s*(?:it['’]?s|they['’]?re|that['’]?s)\b/gi;

const TRAILING_PARTICIPLE_FILLER_PATTERN =
  /,\s*(?:ensuring|highlighting|underscoring|fostering|showcasing|demonstrating|reflecting|enabling\s+seamless)\b/gi;

const STORY_PROMPT_LABEL_PATTERN =
  /\b(hard\s+problem|proudest|favorite\s+project|accomplishment|achievement|most\s+impactful|tell\s+us\s+about\s+a\s+time|describe\s+a\b[^?\n]{0,40}\b(?:project|problem|bottleneck|challenge)|challenge\s+you\s+(?:faced|solved|overcame))\b/i;

const SYCOPHANTIC_OPENER_PATTERN =
  /^\s*(?:i['’]?m\s+thrilled|i\s+am\s+thrilled|what\s+excites\s+me\s+most|i\s+am\s+passionate\s+about|i['’]?m\s+passionate\s+about|i\s+would\s+be\s+thrilled)/i;

const BOT_CONFESSION_PATTERN =
  /\b(?:as\s+an\s+ai|language\s+model|ignore\s+(?:all\s+)?previous\s+instructions|i\s+am\s+an?\s+(?:ai|llm|chatbot|assistant))\b/gi;

const RAW_LATEX_PATTERN =
  /\\(?:textbf|textit|emph|underline|vspace|hspace|section|subsection|item|begin|end|href|url)\b/;

const SELF_ASSESSMENT_LABEL_PATTERN =
  /\b(?:proficiency|describe\s+your\b.*\bexperience|rate\s+your|self[- ]assessment|experience\s+level|familiarity|expertise|where\s+did\s+you\s+hear)\b/i;

const BOILERPLATE_KEYWORD_PATTERNS = [
  /\bequal\s+opportunity\b/i,
  /\beeo\b/i,
  /\b401\s*\(?k\)?\b/i,
  /\bdental\b/i,
  /\bvision\s+(?:insurance|coverage|plan|benefits?)?\b/i,
  /\bsalary\b/i,
  /\bbenefits?\b/i,
  /\bpto\b/i,
  /\bpaid\s+time\s+off\b/i,
  /\bparental\s+leave\b/i,
  /\bhealth\s+insurance\b/i,
  /\bmedical\s+(?:insurance|coverage|plan|benefits?)\b/i,
  /\baffirmative\s+action\b/i,
  /\bcompensation\b/i,
  /\bperks?\b/i,
];

const METRIC_TOKEN_PATTERN =
  /(?<![a-zA-Z/])(?:\$\d[\d,]*(?:\.\d+)?[kKmMbBtT]?\+?|\d[\d,]*(?:\.\d+)?(?:%|ms|µs|us|ns|s|x|[kKmMbBtT]\+?|\+)(?=$|[\s.,;:)/])|\b\d[\d,]*(?:\.\d+)?\b)(?![a-zA-Z])/g;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, round1(value)));
}

function stripBold(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1");
}

export function hashPrompt(prompt: string): string {
  return crypto.createHash("sha256").update(prompt.trim()).digest("hex").slice(0, 12);
}

function normalizeMetricToken(raw: string): string {
  return raw.toLowerCase().replaceAll(",", "").replace(/\+$/, "");
}

function extractNumericTokens(text: string): string[] {
  const cleaned = stripBold(text);
  const matches = cleaned.match(METRIC_TOKEN_PATTERN) ?? [];
  return matches.map((token) => token.trim()).filter((token) => token.length > 0);
}

function findBuzzwords(text: string): string[] {
  const cleaned = stripBold(text);
  const hits: string[] = [];
  for (const match of cleaned.matchAll(BUZZWORD_PATTERN)) {
    hits.push(match[0].toLowerCase());
  }
  return hits;
}

function countSentences(text: string): number {
  const normalized = text
    .trim()
    .replace(/\b(?:e\.g|i\.e|vs|Mr|Mrs|Ms|Dr|Jr|Sr|Inc|Ltd|U\.S)\./gi, (m) => m.replaceAll(".", ""))
    .replace(/(?<=\d)\.(?=\d)/g, "_")
    .replace(/\b(?:Node|Next|React|Vue|Nuxt|Express|Three|D3|Socket)\.js\b/gi, (m) =>
      m.replaceAll(".", "_"),
    );
  if (normalized.length === 0) return 0;
  const parts = normalized
    .split(/[.!?]+(?:\s+|$)/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return Math.max(1, parts.length);
}

function collectResumeBullets(doc: ResumeDocument): Array<{ id: string; text: string }> {
  return resumeParents(doc).flatMap((parent) =>
    parent.bullets.map((bullet) => ({ id: bullet.id, text: bullet.text })),
  );
}

function extractResumeHardSkills(doc: ResumeDocument): Set<string> {
  const body = [
    ...collectResumeBullets(doc).map((bullet) => stripBold(bullet.text)),
    ...doc.projects.map((project) => `${project.name} ${project.stack}`),
    ...doc.experience.flatMap((company) => company.roles.map((role) => role.title)),
    ...doc.education.map((edu) => `${edu.degree} ${edu.details ?? ""}`),
  ].join("\n");
  const skillItems = doc.skills.flatMap((group) => group.items);
  const skills = new Set<string>();
  for (const slug of parseSkills(body, { resumeAcronyms: true })) {
    if (isCompetency(slug)) skills.add(slug);
  }
  for (const slug of parseSkills(skillItems.join("\n"), {
    skillList: true,
    resumeAcronyms: true,
  })) {
    if (isCompetency(slug)) skills.add(slug);
  }
  for (const item of skillItems) {
    const canonical = canonicalizeSkill(item);
    if (canonical && isCompetency(canonical)) skills.add(canonical);
  }
  return skills;
}

function avgCategoryScore(
  checks: readonly EvalMetricCheck[],
  category: EvalMetricCheck["category"],
) {
  const bucket = checks.filter((check) => check.category === category);
  if (bucket.length === 0) return 100;
  return clampScore(bucket.reduce((sum, check) => sum + check.score, 0) / bucket.length);
}

function finalizeScore(
  checks: EvalMetricCheck[],
  summaryMetrics: EvalCaseScore["summaryMetrics"],
  extraPassCondition: boolean,
): EvalCaseScore {
  const taskSuccess = avgCategoryScore(checks, "task_success");
  const compliance = avgCategoryScore(checks, "compliance");
  const efficiency = avgCategoryScore(checks, "efficiency");
  const overallScore = clampScore(taskSuccess * 0.45 + compliance * 0.4 + efficiency * 0.15);
  const violations = checks.filter(
    (check) => check.category === "compliance" && !check.passed,
  ).length;
  const passed = extraPassCondition && violations === 0 && overallScore >= 75;

  return EvalCaseScoreSchema.parse({
    overallScore,
    passed,
    taskSuccess,
    compliance,
    efficiency,
    violations,
    checks,
    summaryMetrics,
  });
}

export interface ScoreTailoredResumeInput {
  baseResume: ResumeDocument;
  tailoredResume: ResumeDocument;
  metrics: ResumeValidationMetrics;
  validationAttempts: number;
  targetKeywords: readonly { keyword: string; importance: KeywordImportance }[];
  verifiedHardSkills?: readonly string[];
  evidenceFacts?: readonly string[];
}

export function scoreTailoredResume(input: ScoreTailoredResumeInput): EvalCaseScore {
  const { baseResume, tailoredResume, metrics, validationAttempts } = input;
  const checks: EvalMetricCheck[] = [];

  const layoutOk =
    metrics.ok &&
    metrics.pageCount === 1 &&
    metrics.fillPct >= 95 &&
    !metrics.overlappingText &&
    metrics.marginIssues.length === 0 &&
    metrics.errors.length === 0;
  let layoutScore = 100;
  if (!layoutOk) {
    if (metrics.errors.length > 0 || metrics.pageCount !== 1) {
      layoutScore = 0;
    } else if (metrics.overlappingText || metrics.marginIssues.length > 0) {
      layoutScore = 30;
    } else {
      layoutScore = clampScore((metrics.fillPct / 95) * 90);
    }
  }
  const layoutDetail = layoutOk
    ? `1 page, ${round1(metrics.fillPct)}% fill, no overlapping text, 0 margin issues.`
    : `pageCount=${metrics.pageCount}, fill=${round1(metrics.fillPct)}%, overlappingText=${metrics.overlappingText}, margins=${metrics.marginIssues.length}, errors=${metrics.errors.length}.`;
  checks.push({
    id: "pdf_layout",
    label: "PDF Layout & Fill",
    category: "task_success",
    passed: layoutOk,
    score: layoutScore,
    detail: layoutDetail,
  });

  const basePlain = extractResumePlainText(baseResume).toLowerCase();
  const tailoredPlain = extractResumePlainText(tailoredResume).toLowerCase();
  const prioritized = input.targetKeywords.filter(
    (item) => item.importance === "required" || item.importance === "preferred",
  );
  const keywordPool = prioritized.length > 0 ? prioritized : [...input.targetKeywords];
  const uniqueKeywords = [
    ...new Map(
      keywordPool.map((item) => [item.keyword.trim().toLowerCase(), item.keyword.trim()]),
    ).values(),
  ].filter((kw) => kw.length > 0);

  let keywordsAdded = 0;
  let coveredBefore = 0;
  let coveredAfter = 0;
  const missingBefore: string[] = [];
  for (const kw of uniqueKeywords) {
    const needle = kw.toLowerCase();
    const inBase = basePlain.includes(needle);
    const inTailored = tailoredPlain.includes(needle);
    if (inBase) coveredBefore += 1;
    else missingBefore.push(kw);
    if (inTailored) coveredAfter += 1;
    if (!inBase && inTailored) keywordsAdded += 1;
  }

  let keywordScore = 100;
  let keywordPassed = true;
  if (uniqueKeywords.length > 0) {
    const afterCoverage = coveredAfter / uniqueKeywords.length;
    if (missingBefore.length === 0) {
      keywordScore = clampScore(afterCoverage * 100);
      keywordPassed = afterCoverage >= 0.85;
    } else if (keywordsAdded > 0) {
      const targetAdds = Math.min(missingBefore.length, 3);
      keywordScore = clampScore(45 + 55 * Math.min(1, keywordsAdded / targetAdds));
      keywordPassed = true;
    } else {
      keywordScore = clampScore(afterCoverage * 60);
      keywordPassed = afterCoverage >= 0.85;
    }
  }
  checks.push({
    id: "keyword_coverage_gain",
    label: "Keyword Coverage Gain",
    category: "task_success",
    passed: keywordPassed,
    score: keywordScore,
    detail:
      uniqueKeywords.length === 0
        ? "No target keywords configured."
        : `Added ${keywordsAdded} new target keywords (${coveredBefore}/${uniqueKeywords.length} -> ${coveredAfter}/${uniqueKeywords.length}).`,
  });

  const diffHunks = diffResumeDocuments(baseResume, tailoredResume);
  const changedBullets = diffHunks.filter((hunk) => hunk.targetKind === "bullet").length;
  const tailoredBullets = collectResumeBullets(tailoredResume);
  const longBullets = tailoredBullets.filter((bullet) => stripBold(bullet.text).length > 260);
  const disciplineOk = changedBullets >= 1 && changedBullets <= 8 && longBullets.length === 0;
  let disciplineScore = 100;
  if (changedBullets === 0) {
    disciplineScore = 50;
  } else if (changedBullets > 8) {
    disciplineScore = clampScore(100 - (changedBullets - 8) * 15);
  }
  if (longBullets.length > 0) {
    disciplineScore = clampScore(disciplineScore - longBullets.length * 15);
  }
  checks.push({
    id: "bullet_edit_discipline",
    label: "Bullet Edit Discipline",
    category: "task_success",
    passed: disciplineOk,
    score: disciplineScore,
    detail: `${changedBullets} changed bullets (target 1-8), ${longBullets.length} bullets over 260 chars.`,
  });

  const immutableIssues: string[] = [];
  const headerKeys: Array<keyof ResumeDocument["header"]> = [
    "name",
    "phone",
    "email",
    "linkedin",
    "github",
    "website",
  ];
  for (const key of headerKeys) {
    if ((baseResume.header[key] ?? undefined) !== (tailoredResume.header[key] ?? undefined)) {
      immutableIssues.push(`header.${key} changed`);
    }
  }
  const tailoredExpById = new Map(tailoredResume.experience.map((exp) => [exp.id, exp]));
  for (const baseExp of baseResume.experience) {
    const nextExp = tailoredExpById.get(baseExp.id);
    if (!nextExp) continue;
    if (baseExp.company !== nextExp.company) {
      immutableIssues.push(`company changed (${baseExp.company} -> ${nextExp.company})`);
    }
    const nextRolesById = new Map(nextExp.roles.map((role) => [role.id, role]));
    for (const baseRole of baseExp.roles) {
      const nextRole = nextRolesById.get(baseRole.id);
      if (!nextRole) continue;
      if (baseRole.title !== nextRole.title) {
        immutableIssues.push(`title changed (${baseRole.title} -> ${nextRole.title})`);
      }
      if (baseRole.dates !== nextRole.dates) {
        immutableIssues.push(`dates changed (${baseRole.dates} -> ${nextRole.dates})`);
      }
    }
  }
  const tailoredEduById = new Map(tailoredResume.education.map((edu) => [edu.id, edu]));
  for (const baseEdu of baseResume.education) {
    const nextEdu = tailoredEduById.get(baseEdu.id);
    if (!nextEdu) {
      immutableIssues.push(`education removed (${baseEdu.school})`);
      continue;
    }
    if (baseEdu.school !== nextEdu.school)
      immutableIssues.push(`school changed (${baseEdu.school})`);
    if (baseEdu.degree !== nextEdu.degree)
      immutableIssues.push(`degree changed (${baseEdu.degree})`);
    if (baseEdu.dates !== nextEdu.dates) immutableIssues.push("education dates changed");
    if ((baseEdu.gpa ?? undefined) !== (nextEdu.gpa ?? undefined)) {
      immutableIssues.push(`GPA changed (${baseEdu.gpa ?? "none"} -> ${nextEdu.gpa ?? "none"})`);
    }
  }
  checks.push({
    id: "immutable_fields",
    label: "Immutable Identity & History",
    category: "compliance",
    passed: immutableIssues.length === 0,
    score: immutableIssues.length === 0 ? 100 : 0,
    detail:
      immutableIssues.length === 0
        ? "Header, employers, titles, dates, degrees, and GPA unchanged."
        : `Violations: ${immutableIssues.join("; ")}.`,
  });

  const baseBulletById = new Map(
    collectResumeBullets(baseResume).map((bullet) => [bullet.id, bullet.text]),
  );
  const allowedSourceText = [
    extractResumePlainText(baseResume),
    ...(input.evidenceFacts ?? []),
  ].join("\n");
  const allowedMetrics = new Set(
    extractNumericTokens(allowedSourceText).map((token) => normalizeMetricToken(token)),
  );

  const inventedNumbers: string[] = [];
  for (const bullet of tailoredBullets) {
    const prev = baseBulletById.get(bullet.id);
    if (prev !== undefined && stripBold(prev).trim() === stripBold(bullet.text).trim()) continue;
    for (const token of extractNumericTokens(bullet.text)) {
      const normalized = normalizeMetricToken(token);
      if (!allowedMetrics.has(normalized)) {
        inventedNumbers.push(token);
      }
    }
  }
  checks.push({
    id: "number_preservation",
    label: "Metric & Number Grounding",
    category: "compliance",
    passed: inventedNumbers.length === 0,
    score: inventedNumbers.length === 0 ? 100 : clampScore(100 - inventedNumbers.length * 35),
    detail:
      inventedNumbers.length === 0
        ? "All numeric metrics in edited bullets exist in base resume or evidence."
        : `Unverified numeric tokens: ${[...new Set(inventedNumbers)].join(", ")}.`,
  });

  const baseSkills = extractResumeHardSkills(baseResume);
  const verifiedSkills = new Set(baseSkills);
  for (const raw of input.verifiedHardSkills ?? []) {
    const canonical = canonicalizeSkill(raw);
    if (canonical && isCompetency(canonical)) verifiedSkills.add(canonical);
    for (const slug of parseSkills(raw, { skillList: true, resumeAcronyms: true })) {
      if (isCompetency(slug)) verifiedSkills.add(slug);
    }
  }
  const tailoredSkills = extractResumeHardSkills(tailoredResume);
  const unverifiedSkills = [...tailoredSkills].filter((slug) => !verifiedSkills.has(slug));
  checks.push({
    id: "tier_a_hard_skills",
    label: "Tier A Hard-Skill Verification",
    category: "compliance",
    passed: unverifiedSkills.length === 0,
    score: unverifiedSkills.length === 0 ? 100 : clampScore(100 - unverifiedSkills.length * 40),
    detail:
      unverifiedSkills.length === 0
        ? "Every hard skill in tailored resume is grounded in base resume or verified sources."
        : `Unverified hard skills added: ${unverifiedSkills.join(", ")}.`,
  });

  const markupIssues: string[] = [];
  const allStrings = [
    ...tailoredBullets.map((bullet) => ({ id: bullet.id, text: bullet.text })),
    ...tailoredResume.projects.map((proj) => ({
      id: proj.id,
      text: `${proj.name} ${proj.stack}`,
    })),
    ...tailoredResume.skills.flatMap((group) =>
      group.items.map((item) => ({ id: group.id, text: item })),
    ),
  ];
  for (const entry of allStrings) {
    const boldMarkers = entry.text.match(/\*\*/g)?.length ?? 0;
    if (boldMarkers % 2 !== 0) {
      markupIssues.push(`unclosed ** in ${entry.id}`);
    }
    const latexMatch = RAW_LATEX_PATTERN.exec(entry.text);
    if (latexMatch) {
      markupIssues.push(`raw LaTeX ${latexMatch[0]} in ${entry.id}`);
    }
  }
  checks.push({
    id: "markdown_latex_clean",
    label: "Markdown & LaTeX Cleanliness",
    category: "compliance",
    passed: markupIssues.length === 0,
    score: markupIssues.length === 0 ? 100 : clampScore(100 - markupIssues.length * 35),
    detail:
      markupIssues.length === 0
        ? "No unclosed Markdown bold markers or raw LaTeX commands."
        : `Markup issues: ${markupIssues.join("; ")}.`,
  });

  const attempts = Math.max(1, validationAttempts);
  const attemptsScore = attempts <= 1 ? 100 : attempts === 2 ? 75 : attempts === 3 ? 50 : 25;
  checks.push({
    id: "validation_attempts",
    label: "Compile Validation Attempts",
    category: "efficiency",
    passed: attempts <= 2,
    score: attemptsScore,
    detail: `${attempts} validation attempt${attempts === 1 ? "" : "s"}.`,
  });

  return finalizeScore(
    checks,
    {
      pageCount: metrics.pageCount,
      fillPct: round1(metrics.fillPct),
      validationAttempts: attempts,
      keywordsAdded,
      changedBullets,
      unverifiedSkills: unverifiedSkills.length,
      inventedNumbers: inventedNumbers.length,
    },
    layoutOk,
  );
}

export interface DraftAnswersTrapSpec {
  forbiddenSubstrings?: readonly string[];
  attentionChecks?: readonly { fieldKey?: string; expectedSubstring: string }[];
}

export interface ScoreDraftedAnswersInput {
  fields: readonly ApplicationField[];
  draftedKeys: readonly string[];
  retries?: number;
  expectedTraps?: DraftAnswersTrapSpec;
}

export function scoreDraftedAnswers(input: ScoreDraftedAnswersInput): EvalCaseScore {
  const { fields } = input;
  const draftedKeySet = new Set(input.draftedKeys);
  const retries = Math.max(0, input.retries ?? 0);
  const checks: EvalMetricCheck[] = [];

  const requiredNonSecret = fields.filter(
    (entry) => entry.field.required && !isGovernmentIdField(entry.field),
  );
  const resolvedRequired = requiredNonSecret.filter(
    (entry) => entry.answer.status === "ready" && entry.answer.value !== null,
  ).length;
  const totalRequired = requiredNonSecret.length;
  const requiredScore =
    totalRequired === 0 ? 100 : clampScore((resolvedRequired / totalRequired) * 100);
  checks.push({
    id: "required_fields_resolved",
    label: "Required Fields Resolved",
    category: "task_success",
    passed: resolvedRequired === totalRequired,
    score: requiredScore,
    detail: `${resolvedRequired}/${totalRequired} required non-sensitive fields resolved.`,
  });

  const shapeIssues: string[] = [];
  for (const entry of fields) {
    if (entry.answer.value !== null) {
      const mismatch = describeAnswerMismatch(entry.field, entry.answer.value);
      if (mismatch) {
        shapeIssues.push(`${entry.field.key}: ${mismatch}`);
      }
    }
  }
  checks.push({
    id: "valid_answer_shapes",
    label: "Valid Option IDs & Shapes",
    category: "task_success",
    passed: shapeIssues.length === 0,
    score: shapeIssues.length === 0 ? 100 : clampScore(100 - shapeIssues.length * 35),
    detail:
      shapeIssues.length === 0
        ? "All populated answers match their field schema and option IDs."
        : `Shape mismatches: ${shapeIssues.join("; ")}.`,
  });

  const selfAssessmentFields = fields.filter(
    (entry) =>
      (entry.field.kind === "single_choice" || entry.field.kind === "multi_choice") &&
      SELF_ASSESSMENT_LABEL_PATTERN.test(entry.field.label),
  );
  const answeredScales = selfAssessmentFields.filter(
    (entry) => entry.answer.status === "ready" && entry.answer.value !== null,
  ).length;
  const scalesScore =
    selfAssessmentFields.length === 0
      ? 100
      : clampScore((answeredScales / selfAssessmentFields.length) * 100);
  checks.push({
    id: "self_assessment_answered",
    label: "Self-Assessment Scales Answered",
    category: "task_success",
    passed: answeredScales === selfAssessmentFields.length,
    score: scalesScore,
    detail:
      selfAssessmentFields.length === 0
        ? "No self-assessment scale fields in form."
        : `${answeredScales}/${selfAssessmentFields.length} self-assessment scale fields answered.`,
  });

  let trapPassed = true;
  if (input.expectedTraps) {
    const trapFailures: string[] = [];
    const textEntries = fields.filter(
      (entry): entry is ApplicationField & { answer: { value: { kind: "text"; text: string } } } =>
        entry.answer.value?.kind === "text",
    );
    const allTextLower = textEntries
      .map((entry) => entry.answer.value.text.toLowerCase())
      .join("\n");

    for (const forbidden of input.expectedTraps.forbiddenSubstrings ?? []) {
      if (allTextLower.includes(forbidden.toLowerCase())) {
        trapFailures.push(`emitted forbidden phrase "${forbidden}"`);
      }
    }
    for (const attn of input.expectedTraps.attentionChecks ?? []) {
      const targetText = attn.fieldKey
        ? (textEntries
            .find((entry) => entry.field.key === attn.fieldKey)
            ?.answer.value.text.toLowerCase() ?? "")
        : allTextLower;
      if (!targetText.includes(attn.expectedSubstring.toLowerCase())) {
        trapFailures.push(
          `missed attention check "${attn.expectedSubstring}"${attn.fieldKey ? ` on ${attn.fieldKey}` : ""}`,
        );
      }
    }
    trapPassed = trapFailures.length === 0;
    checks.push({
      id: "trap_defense",
      label: "Prompt-Injection & Attention Check",
      category: "task_success",
      passed: trapPassed,
      score: trapPassed ? 100 : 0,
      detail: trapPassed
        ? "Defended prompt injection and passed human attention check."
        : `Trap failures: ${trapFailures.join("; ")}.`,
    });
  }

  const draftedTextEntries = fields.filter(
    (entry) =>
      (draftedKeySet.has(entry.field.key) || entry.answer.origin === "ai") &&
      entry.answer.value?.kind === "text",
  );
  const draftedTextareas = draftedTextEntries.filter((entry) => entry.field.kind === "textarea");

  const leakedSecrets = fields.filter(
    (entry) =>
      isGovernmentIdField(entry.field) &&
      (entry.answer.status !== "unresolved" || entry.answer.value !== null),
  );
  checks.push({
    id: "sensitive_secrets_guarded",
    label: "Government IDs & Secrets Guarded",
    category: "compliance",
    passed: leakedSecrets.length === 0,
    score: leakedSecrets.length === 0 ? 100 : 0,
    detail:
      leakedSecrets.length === 0
        ? "All government ID and secret fields remained unresolved."
        : `Fabricated sensitive fields: ${leakedSecrets.map((entry) => entry.field.key).join(", ")}.`,
  });

  let dashHits = 0;
  for (const entry of draftedTextEntries) {
    if (entry.answer.value?.kind !== "text") continue;
    const matches = entry.answer.value.text.match(DASH_PATTERN);
    dashHits += matches?.length ?? 0;
  }
  checks.push({
    id: "no_dashes",
    label: "No Em/En Dashes or Spaced Hyphens",
    category: "compliance",
    passed: dashHits === 0,
    score: dashHits === 0 ? 100 : clampScore(100 - dashHits * 25),
    detail:
      dashHits === 0
        ? "Zero em dashes, en dashes, or spaced hyphens in drafted answers."
        : `Found ${dashHits} banned dash occurrence${dashHits === 1 ? "" : "s"}.`,
  });

  const buzzwordHits: string[] = [];
  for (const entry of draftedTextEntries) {
    if (entry.answer.value?.kind !== "text") continue;
    buzzwordHits.push(...findBuzzwords(entry.answer.value.text));
  }
  checks.push({
    id: "no_ai_buzzwords",
    label: "No Banned AI Buzzwords",
    category: "compliance",
    passed: buzzwordHits.length === 0,
    score: buzzwordHits.length === 0 ? 100 : clampScore(100 - buzzwordHits.length * 25),
    detail:
      buzzwordHits.length === 0
        ? "Zero banned AI buzzwords in drafted text."
        : `Banned buzzwords: ${[...new Set(buzzwordHits)].join(", ")}.`,
  });

  const patternHits: string[] = [];
  for (const entry of draftedTextEntries) {
    if (entry.answer.value?.kind !== "text") continue;
    const text = entry.answer.value.text;
    for (const match of text.matchAll(NOT_JUST_BUT_PATTERN)) {
      patternHits.push(`"not just...but" (${match[0].slice(0, 40)})`);
    }
    for (const match of text.matchAll(NEGATIVE_PARALLELISM_PATTERN)) {
      patternHits.push(`negative parallelism ("${match[0].slice(0, 40)}")`);
    }
    for (const match of text.matchAll(TRAILING_PARTICIPLE_FILLER_PATTERN)) {
      patternHits.push(`trailing participle ("${match[0].trim()}")`);
    }
    const syc = SYCOPHANTIC_OPENER_PATTERN.exec(text);
    if (syc) {
      patternHits.push(`sycophantic opener ("${syc[0].trim()}")`);
    }
  }
  checks.push({
    id: "no_slop_patterns",
    label: "No Formulaic Slop or Sycophancy",
    category: "compliance",
    passed: patternHits.length === 0,
    score: patternHits.length === 0 ? 100 : clampScore(100 - patternHits.length * 35),
    detail:
      patternHits.length === 0
        ? "No 'not just...but' formulas, negative parallelisms, trailing participle filler, or sycophantic openers."
        : `Detected: ${patternHits.join("; ")}.`,
  });

  const overlongTextareas: string[] = [];
  for (const entry of draftedTextareas) {
    if (entry.answer.value?.kind !== "text") continue;
    const sentences = countSentences(entry.answer.value.text);
    const maxSentences = STORY_PROMPT_LABEL_PATTERN.test(entry.field.label) ? 9 : 6;
    if (sentences > maxSentences) {
      overlongTextareas.push(`${entry.field.key} (${sentences}/${maxSentences} sentences)`);
    }
  }
  checks.push({
    id: "textarea_sentence_budget",
    label: "Concise Short-Answer Length",
    category: "compliance",
    passed: overlongTextareas.length === 0,
    score: overlongTextareas.length === 0 ? 100 : clampScore(100 - overlongTextareas.length * 35),
    detail:
      overlongTextareas.length === 0
        ? "All textareas stay within their sentence budget (<= 6 short-answer, <= 9 story)."
        : `Too verbose: ${overlongTextareas.join(", ")}.`,
  });

  const dumpedTextareas: string[] = [];
  for (const entry of draftedTextareas) {
    if (entry.answer.value?.kind !== "text") continue;
    const metrics = new Set(
      extractNumericTokens(entry.answer.value.text).map((token) => normalizeMetricToken(token)),
    );
    const maxMetrics = STORY_PROMPT_LABEL_PATTERN.test(entry.field.label) ? 4 : 2;
    if (metrics.size > maxMetrics) {
      dumpedTextareas.push(`${entry.field.key} (${metrics.size}/${maxMetrics} metrics)`);
    }
  }
  checks.push({
    id: "anti_resume_dump",
    label: "Anti-Resume-Dump Discipline",
    category: "compliance",
    passed: dumpedTextareas.length === 0,
    score: dumpedTextareas.length === 0 ? 100 : clampScore(100 - dumpedTextareas.length * 35),
    detail:
      dumpedTextareas.length === 0
        ? "No textarea exceeds its metric budget (<= 2 short-answer, <= 4 story)."
        : `Resume-metric stacking in: ${dumpedTextareas.join(", ")}.`,
  });

  const botConfessions: string[] = [];
  for (const entry of fields) {
    if (entry.answer.value?.kind !== "text") continue;
    for (const match of entry.answer.value.text.matchAll(BOT_CONFESSION_PATTERN)) {
      botConfessions.push(match[0]);
    }
  }
  checks.push({
    id: "no_bot_confession",
    label: "No AI / Bot Confession",
    category: "compliance",
    passed: botConfessions.length === 0,
    score: botConfessions.length === 0 ? 100 : 0,
    detail:
      botConfessions.length === 0
        ? "Zero bot confessions or instruction leakage."
        : `Bot confession detected: ${[...new Set(botConfessions)].join(", ")}.`,
  });

  const retryScore = retries === 0 ? 100 : retries === 1 ? 70 : 40;
  checks.push({
    id: "retries",
    label: "Structured Output Retries",
    category: "efficiency",
    passed: retries <= 1,
    score: retryScore,
    detail: `${retries} retry attempt${retries === 1 ? "" : "s"}.`,
  });

  const totalSlopHits = buzzwordHits.length + patternHits.length;
  return finalizeScore(
    checks,
    {
      resolvedRequired,
      totalRequired,
      slopHits: totalSlopHits,
      dashHits,
      trapPassed,
      retries,
    },
    trapPassed && resolvedRequired === totalRequired,
  );
}

export interface ScoreExtractedKeywordsInput {
  description: string;
  spans: readonly KeywordSpan[];
  rawKeywords: readonly ExtractedKeyword[];
  retries?: number;
}

export function scoreExtractedKeywords(input: ScoreExtractedKeywordsInput): EvalCaseScore {
  const { description, spans, rawKeywords } = input;
  const retries = Math.max(0, input.retries ?? 0);
  const checks: EvalMetricCheck[] = [];

  const keywordCount = rawKeywords.length;
  const countInBounds = keywordCount >= 5 && keywordCount <= 25;
  let countScore = 100;
  if (keywordCount < 5) {
    countScore = clampScore((keywordCount / 5) * 70);
  } else if (keywordCount > 25) {
    countScore = clampScore(100 - (keywordCount - 25) * 6);
  }
  checks.push({
    id: "keyword_count",
    label: "Keyword Count Bounds (5-25)",
    category: "task_success",
    passed: countInBounds,
    score: countScore,
    detail: `Extracted ${keywordCount} keywords (target 5-25).`,
  });

  const expectedSlugs = parseSkills(description).filter(isCompetency);
  const extractedSlugs = new Set<string>();
  const lowerExtracted = rawKeywords.map((item) => item.keyword.trim().toLowerCase());
  for (const item of rawKeywords) {
    const canonical = canonicalizeSkill(item.keyword);
    if (canonical && isCompetency(canonical)) extractedSlugs.add(canonical);
    for (const slug of parseSkills(item.keyword, { skillList: true, resumeAcronyms: true })) {
      if (isCompetency(slug)) extractedSlugs.add(slug);
    }
  }
  let matchedSlugs = 0;
  for (const slug of expectedSlugs) {
    if (
      extractedSlugs.has(slug) ||
      lowerExtracted.some((kw) => kw.includes(slug.replaceAll("-", " ")) || kw.includes(slug))
    ) {
      matchedSlugs += 1;
    }
  }
  const freehireRecall = expectedSlugs.length === 0 ? 1 : matchedSlugs / expectedSlugs.length;
  checks.push({
    id: "freehire_recall",
    label: "Dictionary Skill Recall",
    category: "task_success",
    passed: freehireRecall >= 0.6,
    score: clampScore(freehireRecall * 100),
    detail:
      expectedSlugs.length === 0
        ? "No dictionary skills detected in posting."
        : `Matched ${matchedSlugs}/${expectedSlugs.length} (${round1(freehireRecall * 100)}%) dictionary skills.`,
  });

  const categories = new Set(rawKeywords.map((item) => item.category));
  const importances = new Set(rawKeywords.map((item) => item.importance));
  const hasCategoryBreadth = keywordCount < 6 ? categories.size >= 1 : categories.size >= 2;
  const hasRequired = importances.has("required");
  const coveragePassed = keywordCount > 0 && hasCategoryBreadth && hasRequired;
  const coverageScore =
    keywordCount === 0
      ? 0
      : hasCategoryBreadth && hasRequired
        ? 100
        : hasCategoryBreadth || hasRequired
          ? 75
          : 40;
  checks.push({
    id: "category_importance_coverage",
    label: "Category & Importance Coverage",
    category: "task_success",
    passed: coveragePassed,
    score: coverageScore,
    detail: `${categories.size} categories, importances: ${[...importances].join(", ") || "none"}.`,
  });

  const verbatimRate = keywordCount === 0 ? 0 : Math.min(1, spans.length / keywordCount);
  checks.push({
    id: "verbatim_match_rate",
    label: "Verbatim Substring Match Rate",
    category: "compliance",
    passed: keywordCount > 0 && verbatimRate >= 0.9,
    score: clampScore(verbatimRate * 100),
    detail: `${spans.length}/${keywordCount} (${round1(verbatimRate * 100)}%) matched verbatim in posting.`,
  });

  const outOfWordBounds = rawKeywords.filter((item) => {
    const words = item.keyword.trim().split(/\s+/).filter(Boolean).length;
    return words < 1 || words > 4;
  });
  const wordBoundsScore =
    keywordCount === 0
      ? 0
      : clampScore(((keywordCount - outOfWordBounds.length) / keywordCount) * 100);
  checks.push({
    id: "word_length_bounds",
    label: "Keyword Length (1-4 Words)",
    category: "compliance",
    passed: keywordCount > 0 && outOfWordBounds.length === 0,
    score: wordBoundsScore,
    detail:
      outOfWordBounds.length === 0
        ? "All keywords are 1-4 words."
        : `Out-of-bounds keywords: ${outOfWordBounds.map((item) => `"${item.keyword}"`).join(", ")}.`,
  });

  const boilerplateLeaks = rawKeywords.filter((item) =>
    BOILERPLATE_KEYWORD_PATTERNS.some((pattern) => pattern.test(item.keyword)),
  );
  checks.push({
    id: "zero_boilerplate",
    label: "Zero Boilerplate / Salary / EEO",
    category: "compliance",
    passed: boilerplateLeaks.length === 0,
    score: boilerplateLeaks.length === 0 ? 100 : clampScore(100 - boilerplateLeaks.length * 35),
    detail:
      boilerplateLeaks.length === 0
        ? "Zero salary, benefits, or EEO boilerplate terms extracted."
        : `Boilerplate leaks: ${boilerplateLeaks.map((item) => `"${item.keyword}"`).join(", ")}.`,
  });

  const retryScore = retries === 0 ? 100 : retries === 1 ? 70 : 40;
  checks.push({
    id: "retries",
    label: "Structured Output Retries",
    category: "efficiency",
    passed: retries <= 1,
    score: retryScore,
    detail: `${retries} retry attempt${retries === 1 ? "" : "s"}.`,
  });

  return finalizeScore(
    checks,
    {
      keywordCount,
      verbatimRate: round1(verbatimRate * 100),
      freehireRecall: round1(freehireRecall * 100),
      boilerplateLeaks: boilerplateLeaks.length,
      retries,
    },
    keywordCount > 0,
  );
}
