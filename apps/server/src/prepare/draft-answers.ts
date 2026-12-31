import {
  type AnswerValue,
  AnswerValueSchema,
  type ApplicationField,
  ApplicationFieldSchema,
  type CandidateEvidenceBank,
  type CandidateProfile,
  type ChatMessage,
  type CliProvider,
  type Country,
  type EvidenceCard,
  type FieldAnswer,
  type FormField,
  KeywordSpanSchema,
  type ResumeDocument,
  type ReviseFieldRequest,
  type ThinkingLevel,
  UNRESOLVED_ANSWER,
  answerKindForField,
  countriesInLocation,
  describeAnswerMismatch,
  extractResumePlainText,
  formatAnswerValue,
  normalizeLabel,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields, writeFieldAnswers } from "../db/fields-repo.js";
import { getBaseResumeDoc, getCandidateProfile } from "../db/knowledge-repo.js";
import { getPostingDescription } from "../db/posting-storage.js";
import { applications, jobPostings, tailoredResumes } from "../db/schema.js";
import { hashPrompt } from "../evals/scorers.js";
import type { StructuredProviderRunner } from "../providers/index.js";
import {
  type RankedEvidenceCard,
  ensureCandidateEvidenceBank,
  matchEvidenceForJob,
} from "../resume/evidence-matcher.js";
import { needsExternalResearch, researchCompanyBrief } from "./company-research.js";
import {
  DEFAULT_DRAFT_ANSWERS_PROMPT,
  HUMANIZER_EDITOR_SYSTEM_PROMPT,
  PROSE_WRITER_SYSTEM_PROMPT,
} from "./draft-prompt.js";
import { isSensitiveField, planProfileAnswer } from "./profile-answers.js";

const POSTING_DESCRIPTION_CHARS = 12_000;
export const PROSE_POSTING_OVERVIEW_CHARS = 12_000;
export const DEFAULT_DRAFT_TIMEOUT_MS = 240_000;
export const MAX_DRAFT_EVIDENCE_CARDS = 6;
const RESERVED_PERSONAL_EVIDENCE_CARDS = 2;
const MAX_EVIDENCE_FACTS_PER_CARD = 3;

const TRIVIAL_TEXT_FIELD_PATTERN =
  /^(?:if\s+other\b|please\s+specify\b|other\b|(?:role|position)\s+description$|street\s+address|address\b|city$|zip\b|postal\b|how\s+did\s+you\s+hear|where\s+did\s+you\s+hear|when\s+can\s+you\s+start|start\s+date|notice\s+period|salary|compensation|linkedin|github|website|portfolio|twitter|preferred\s+name|legal\s+(?:first|last|full)\s+name|attention\s+check\b|passport\b)/i;

const OPEN_ENDED_TEXT_PROMPT_PATTERN =
  /\b(why\b|what\s+(?:interests|excites|attracts|draws|motivates)\s+you|interest(?:ed)?\s+in|mission|values|purpose|proudest|favorite\s+project|hard\s+problem|accomplishment|achievement|most\s+impactful|exceptional\s+ability|tell\s+us\s+about|describe\s+(?:a|an|your|what)|explain\s+why|additional\s+information|anything\s+else)\b/i;

/**
 * Identifies substantive open-ended prose questions (e.g. "Why us?", "Proudest project",
 * "What does [value] mean to you?") that benefit from a dedicated prose pass separated from
 * dropdown/compliance JSON mechanics.
 */
export function isSubstantiveProseField(field: FormField): boolean {
  if (answerKindForField(field) !== "text") {
    return false;
  }
  const label = normalizeLabel(field.label);
  if (TRIVIAL_TEXT_FIELD_PATTERN.test(label)) {
    return false;
  }
  if (field.kind === "textarea") {
    return true;
  }
  return field.kind === "text" && OPEN_ENDED_TEXT_PROMPT_PATTERN.test(label);
}

const LOW_SIGNAL_HEADING_PATTERN =
  /^(?:installation|install|setup|getting started|files|contributing|license|table of contents|tech stack(?:\s*(?:&|and)\s*infrastructure)?|how to apply|rules for submissions|socials?(?:\s*\/\s*contact us)?|sponsors?(?:\s*(?:&|and)\s*partners)?)$/i;

function normalizeCardHeading(title: string): string {
  return title
    .replace(/[*_`~]/g, "")
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[^\p{L}\p{N}]+$/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isLowSignalEvidenceCard(card: EvidenceCard): boolean {
  if (card.facts.length === 0 || card.kind === "skill_group") {
    return true;
  }
  return LOW_SIGNAL_HEADING_PATTERN.test(normalizeCardHeading(card.title));
}

function isPersonalOrStoryCard(card: EvidenceCard): boolean {
  if (card.kind === "story") {
    return true;
  }
  return (
    card.kind !== "skill_group" && Boolean(card.link && /^https?:\/\//i.test(card.link.trim()))
  );
}

function evidenceSourceKey(card: EvidenceCard): string {
  const link = card.link?.trim();
  if (link) {
    return link.toLowerCase().replace(/\/+$/, "");
  }
  return card.id;
}

/**
 * Selects a compact, balanced set of evidence cards for open-ended answer drafting:
 * - At most one card per source document/URL so a single large doc cannot crowd out other work.
 * - Filters out empty and structural boilerplate headings (e.g. Installation, Files, Tech Stack).
 * - Reserves slots for stories and external personal/portfolio projects alongside JD-matched work.
 */
export function selectDraftEvidenceCards(input: {
  rankedCards?: readonly RankedEvidenceCard[];
  allCards: readonly EvidenceCard[];
  maxCards?: number;
  reservedPersonalSlots?: number;
}): EvidenceCard[] {
  const maxCards = Math.max(1, input.maxCards ?? MAX_DRAFT_EVIDENCE_CARDS);
  const reservedPersonalSlots = Math.min(
    maxCards,
    Math.max(0, input.reservedPersonalSlots ?? RESERVED_PERSONAL_EVIDENCE_CARDS),
  );
  const ordered =
    input.rankedCards && input.rankedCards.length > 0
      ? input.rankedCards.map((entry) => entry.card)
      : [...input.allCards];

  const substantive = ordered.filter((card) => !isLowSignalEvidenceCard(card));
  const fallback = ordered.filter((card) => card.facts.length > 0 && isLowSignalEvidenceCard(card));

  const selected: EvidenceCard[] = [];
  const selectedIds = new Set<string>();
  const usedSources = new Set<string>();

  const tryAdd = (card: EvidenceCard, enforceUniqueSource: boolean): boolean => {
    if (selected.length >= maxCards || selectedIds.has(card.id)) {
      return false;
    }
    const sourceKey = evidenceSourceKey(card);
    if (enforceUniqueSource && usedSources.has(sourceKey)) {
      return false;
    }
    selected.push(card);
    selectedIds.add(card.id);
    usedSources.add(sourceKey);
    return true;
  };

  // 1. Primary JD-relevant work cards (unique source per doc).
  const workBudget = Math.max(0, maxCards - reservedPersonalSlots);
  for (const card of substantive) {
    if (selected.length >= workBudget) break;
    if (!isPersonalOrStoryCard(card)) {
      tryAdd(card, true);
    }
  }

  // 2. Reserved personal/story/public-project cards so non-work context is always available.
  let personalAdded = 0;
  for (const card of substantive) {
    if (personalAdded >= reservedPersonalSlots || selected.length >= maxCards) break;
    if (isPersonalOrStoryCard(card) && tryAdd(card, true)) {
      personalAdded += 1;
    }
  }

  // 3. Fill any remaining slots from unique-source substantive cards (any pool).
  for (const card of substantive) {
    if (selected.length >= maxCards) break;
    tryAdd(card, true);
  }

  // 4. Fallback for very small banks: allow additional cards from the same source, then low-signal non-empty cards.
  for (const card of substantive) {
    if (selected.length >= maxCards) break;
    tryAdd(card, false);
  }
  for (const card of fallback) {
    if (selected.length >= maxCards) break;
    tryAdd(card, true);
  }

  return selected;
}

export class DraftProfileMissingError extends Error {
  constructor() {
    super("Answers can't be drafted before onboarding saves a candidate profile");
    this.name = "DraftProfileMissingError";
  }
}

export interface DraftAnswersInput {
  db: AppDatabase;
  applicationId: string;
  /**
   * Fields to draft. Defaults to every field nobody has answered yet (no origin), so a user's
   * answer is never overwritten.
   */
  fieldKeys?: readonly string[];
  allowCompanyResearch?: boolean;
  runner: StructuredProviderRunner;
  target: { provider: CliProvider; model?: string; thinkingLevel?: ThinkingLevel };
  promptOverride?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

export interface DraftAnswersResult {
  fields: ApplicationField[];
  /** Keys decided by the profile, including sensitive fields it left unresolved. */
  profileKeys: string[];
  /** Keys sent to the AI draft. */
  draftedKeys: string[];
  /** The AI call, or null when the profile answered everything. */
  run: { provider: CliProvider; model: string | null; durationMs: number; retries: number } | null;
}

const DraftValueSchema = z.object({
  answer: z.literal("value"),
});

/**
 * What the model may return for one field. Choices are limited to the field's option ids,
 * every field may come back unresolved, and only an optional one may come back blank.
 */
function draftItemSchema(field: FormField): z.ZodType<DraftItem, z.ZodTypeDef, unknown> {
  const variants: z.ZodTypeAny[] = [
    z.object({ answer: z.literal("unresolved"), reason: z.string().optional() }),
  ];
  if (!field.required) {
    variants.push(z.object({ answer: z.literal("blank") }));
  }
  const kind = answerKindForField(field);
  if (
    kind === "choice" &&
    (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "static"
  ) {
    const ids = field.options.options.map((option) => option.id) as [string, ...string[]];
    const optionIds = z.array(z.enum(ids)).min(1);
    variants.push(
      DraftValueSchema.and(
        z.object({
          kind: z.literal("choice"),
          optionIds: field.kind === "single_choice" ? optionIds.max(1) : optionIds,
        }),
      ),
    );
  } else if (kind === "text" || kind === "date" || kind === "boolean" || kind === "search_choice") {
    variants.push(DraftValueSchema.and(AnswerValueSchema).refine((value) => value.kind === kind));
  }
  return z.union(variants as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);
}

type DraftItem =
  | { answer: "unresolved"; reason?: string }
  | { answer: "blank" }
  | (AnswerValue & { answer: "value" });

function describeExpectedShape(field: FormField): string {
  const lines: string[] = [];
  switch (answerKindForField(field)) {
    case "text":
      lines.push(`{"key":"${field.key}","answer":"value","kind":"text","text":"..."}`);
      break;
    case "date":
      lines.push(`{"key":"${field.key}","answer":"value","kind":"date","iso":"YYYY-MM-DD"}`);
      break;
    case "boolean":
      lines.push(`{"key":"${field.key}","answer":"value","kind":"boolean","value":true}`);
      break;
    case "search_choice":
      lines.push(
        `{"key":"${field.key}","answer":"value","kind":"search_choice","query":"text to type","accept":["option label to pick"]}`,
      );
      break;
    case "choice":
      lines.push(
        `{"key":"${field.key}","answer":"value","kind":"choice","optionIds":[${field.kind === "single_choice" ? "one id" : "one or more ids"}]}`,
      );
      break;
    default:
      break;
  }
  if (!field.required) {
    lines.push(`{"key":"${field.key}","answer":"blank"}`);
  }
  return lines.join(" or ");
}

function describeFieldForPrompt(entry: ApplicationField, toDraft: boolean): string {
  const { field, answer } = entry;
  const header = `- key ${JSON.stringify(field.key)}: ${JSON.stringify(field.label)} (${field.kind}${field.required ? ", required" : ", optional"})`;
  const lines = [field.helpText ? `${header} Help: ${JSON.stringify(field.helpText)}` : header];
  if (
    (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "static"
  ) {
    lines.push(
      `  options: ${field.options.options.map((option) => `${JSON.stringify(option.id)} = ${JSON.stringify(option.label)}`).join("; ")}`,
    );
  }
  if (toDraft) {
    lines.push("  TO DRAFT. Answer with one of:");
    lines.push(`  ${describeExpectedShape(field)}`);
  } else if (isSensitiveField(field)) {
    lines.push("  private");
  } else if (answer.value !== null) {
    lines.push(`  answered: ${JSON.stringify(formatAnswerValue(field, answer.value))}`);
  } else {
    lines.push(answer.status === "unresolved" ? "  not answered yet" : "  left blank");
  }
  return lines.join("\n");
}

export function describeProfile(profile: CandidateProfile): string {
  const education = profile.education
    .map((entry) =>
      [
        entry.degree,
        entry.field,
        entry.school,
        [entry.startDate, entry.endDate].filter(Boolean).join(" to "),
      ]
        .filter((part) => part.length > 0)
        .join(", "),
    )
    .join("; ");
  return [
    `Name: ${profile.fullName}`,
    `Email: ${profile.email}`,
    `Location: ${profile.location}`,
    `Summary: ${profile.summary}`,
    `Years of experience: ${profile.yearsExperience}`,
    `Citizenship: ${profile.citizenship || "not recorded"}`,
    `Work authorization: ${profile.workAuthorization === "unknown" ? "not recorded" : profile.workAuthorization}`,
    `Authorized to work in: ${profile.authorizedCountries.join(", ") || "not recorded"}`,
    `Needs sponsorship now: ${profile.sponsorshipNow}; later: ${profile.sponsorshipLater}`,
    `Willing to relocate: ${profile.willingToRelocate}`,
    `Notice period: ${profile.noticePeriod || "not recorded"}`,
    `Education: ${education || "not recorded"}`,
    `Skills: ${profile.skills.join(", ") || "not recorded"}`,
  ].join("\n");
}

export function formatEvidenceCard(card: EvidenceCard): string {
  const lines = [`### ${card.title} (${card.kind})`];
  if (card.skills.length > 0) {
    lines.push(`Skills: ${card.skills.join(", ")}`);
  }
  for (const fact of card.facts.slice(0, MAX_EVIDENCE_FACTS_PER_CARD)) {
    lines.push(`- ${fact}`);
  }
  if (card.link) {
    lines.push(`Link: ${card.link}`);
  }
  return lines.join("\n");
}

export function parseKeywordSpans(keywordSpansJson: string): {
  extractedKeywords: string[];
  hardKeywords: string[];
} {
  try {
    const parsed = z.array(KeywordSpanSchema).safeParse(JSON.parse(keywordSpansJson));
    if (!parsed.success) {
      return { extractedKeywords: [], hardKeywords: [] };
    }
    return {
      extractedKeywords: parsed.data.map((span) => span.text),
      hardKeywords: parsed.data
        .filter((span) => span.category === "technology")
        .map((span) => span.text),
    };
  } catch {
    return { extractedKeywords: [], hardKeywords: [] };
  }
}

export function loadApplicationResume(
  db: AppDatabase,
  applicationId: string,
): { doc: ResumeDocument | null; plainText: string } {
  const tailored = db
    .select({ resumeJson: tailoredResumes.resumeJson })
    .from(tailoredResumes)
    .where(eq(tailoredResumes.applicationId, applicationId))
    .get();
  if (tailored?.resumeJson) {
    const parsed = tryParseResumeDocumentJson(tailored.resumeJson);
    if (parsed) {
      return { doc: parsed, plainText: extractResumePlainText(parsed) };
    }
  }

  const raw = getBaseResumeDoc(db)?.content ?? "";
  const parsed = tryParseResumeDocumentJson(raw);
  return {
    doc: parsed ?? null,
    plainText: parsed ? extractResumePlainText(parsed) : raw,
  };
}

function describeContext(input: {
  fields: readonly ApplicationField[];
  draftKeys: ReadonlySet<string>;
  profile: CandidateProfile;
  resume: string;
  verifiedHardSkills: readonly string[];
  evidenceCards: readonly EvidenceCard[];
  companyBrief?: string | null;
  posting: {
    title: string;
    company: string;
    location: string;
    salaryRange: string | null;
    description: string;
  };
}): string {
  const evidenceParts: string[] = [];
  if (input.verifiedHardSkills.length > 0) {
    evidenceParts.push(`Verified hard skills: ${input.verifiedHardSkills.join(", ")}`);
  }
  if (input.evidenceCards.length > 0) {
    evidenceParts.push(
      input.evidenceCards.slice(0, MAX_DRAFT_EVIDENCE_CARDS).map(formatEvidenceCard).join("\n\n"),
    );
  }
  const evidenceSection = evidenceParts.length > 0 ? evidenceParts.join("\n\n") : "None recorded.";
  const companyBrief = input.companyBrief?.trim()
    ? `\n\n## Company brief\n${input.companyBrief.trim()}`
    : "";

  return `## Candidate profile
${describeProfile(input.profile)}

## Resume
${input.resume.trim() || "Not recorded."}

## Candidate evidence
${evidenceSection}

## Posting
${input.posting.title} at ${input.posting.company} (${input.posting.location})
Salary range: ${input.posting.salaryRange ?? "Not listed"}
${input.posting.description.slice(0, POSTING_DESCRIPTION_CHARS)}${companyBrief}

## Application form, in page order
${input.fields.map((entry) => describeFieldForPrompt(entry, input.draftKeys.has(entry.field.key))).join("\n")}`;
}

/** Turns the model's reply for one field into a stored answer. */
function answerFromDraft(field: FormField, item: DraftItem | undefined): FieldAnswer {
  if (!item || item.answer === "unresolved") {
    return UNRESOLVED_ANSWER;
  }
  if (item.answer === "blank") {
    return { status: "ready", value: null, origin: "ai" };
  }
  const { answer: _answer, ...rest } = item;
  const value = AnswerValueSchema.parse(rest);
  if (describeAnswerMismatch(field, value) !== null) {
    return UNRESOLVED_ANSWER;
  }
  return { status: "ready", value, origin: "ai" };
}

type ApplicationInput = Pick<DraftAnswersInput, "db" | "applicationId">;

function loadCandidateAndPosting(input: ApplicationInput) {
  const row = input.db
    .select({ posting: jobPostings })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .where(eq(applications.id, input.applicationId))
    .get();
  if (!row) {
    throw new Error(`Application not found: ${input.applicationId}`);
  }
  const profile = getCandidateProfile(input.db);
  if (!profile) {
    throw new DraftProfileMissingError();
  }

  return {
    profile,
    posting: { ...row.posting, description: getPostingDescription(input.db, row.posting.id) },
  };
}

function isLocationCountryField(field: FormField): boolean {
  const label = normalizeLabel(field.label);
  return /\b(location|country|office|city|region|reside|based)\b/.test(label);
}

function countriesFromAnsweredField(field: FormField, value: AnswerValue | null): Country[] {
  if (!value) return [];
  if (value.kind === "text") {
    return countriesInLocation(value.text);
  }
  if (value.kind === "search_choice") {
    return countriesInLocation(value.query);
  }
  if (value.kind === "choice" && field.options?.mode === "static") {
    const selectedLabels = field.options.options
      .filter((option) => value.optionIds.includes(option.id))
      .map((option) => option.label);
    const seen = new Set<string>();
    const countries: Country[] = [];
    for (const optionLabel of selectedLabels) {
      for (const country of countriesInLocation(optionLabel)) {
        if (!seen.has(country.region)) {
          seen.add(country.region);
          countries.push(country);
        }
      }
    }
    return countries;
  }
  return [];
}

const GREENHOUSE_EMPLOYMENT_KEY =
  /^(?:company-name|title|start-date-month|start-date-year|end-date-month|end-date-year|current-role)-(\d+)$/;
const GREENHOUSE_EDUCATION_KEY =
  /^(?:school|degree|discipline|start-date-month|start-date-year|end-date-month|end-date-year)--(\d+)$/;

function experienceIndexForKey(key: string, seen: Map<string, number>): number | undefined {
  const explicit = /^timelineExperience-(\d+)--/i.exec(key);
  if (explicit?.[1]) return Number(explicit[1]);
  const greenhouse = GREENHOUSE_EMPLOYMENT_KEY.exec(key);
  if (greenhouse?.[1]) return Number(greenhouse[1]);
  const workday = /^(workExperience-\d+)--/i.exec(key);
  if (!workday?.[1]) return undefined;
  const prefix = workday[1].toLowerCase();
  const existing = seen.get(prefix);
  if (existing !== undefined) return existing;
  const next = seen.size;
  seen.set(prefix, next);
  return next;
}

function educationIndexForKey(key: string, workdaySeen: Map<string, number>): number | undefined {
  const explicit = /^timelineEducation-(\d+)--/i.exec(key);
  if (explicit?.[1]) return Number(explicit[1]);
  const greenhouse = GREENHOUSE_EDUCATION_KEY.exec(key);
  if (greenhouse?.[1]) return Number(greenhouse[1]);
  const workday = /^(education-\d+)--/i.exec(key);
  if (!workday?.[1]) return undefined;
  const prefix = workday[1].toLowerCase();
  const existing = workdaySeen.get(prefix);
  if (existing !== undefined) return existing;
  const next = workdaySeen.size;
  workdaySeen.set(prefix, next);
  return next;
}

function inferBatchSectionKind(
  activeFields: readonly FormField[],
): "experience" | "education" | undefined {
  const unprefixed = activeFields.filter(
    (field) =>
      !/^(?:workExperience|timelineExperience|education|timelineEducation)-\d+--/i.test(field.key),
  );
  if (unprefixed.length === 0) return undefined;
  const hasPersonalInfo = unprefixed.some((field) => {
    const label = normalizeLabel(field.label);
    return (
      /^(?:(?:legal )?(?:first|last) name|e ?mail(?: address)?|(?:street )?address(?: line)? ?1|postal code|zip(?: code)?)$/.test(
        label,
      ) || /\b(?:firstName|lastName|email|addressLine1|postalCode)\b/i.test(field.key)
    );
  });
  if (hasPersonalInfo) return undefined;
  const hasEducation = unprefixed.some(
    (field) =>
      /\b(school|university|college|institution|degree|field of study|major|graduated)\b/.test(
        normalizeLabel(field.label),
      ) || /educationalEstablishment|graduatedFlag/i.test(field.key),
  );
  const hasExperience = unprefixed.some(
    (field) =>
      /\b(employer|company|job title|current job|current role|currently work here)\b/.test(
        normalizeLabel(field.label),
      ) || /employerName|jobTitle|currentJobFlag/i.test(field.key),
  );
  if (hasEducation && !hasExperience) return "education";
  if (hasExperience && !hasEducation) return "experience";
  return undefined;
}

function sectionKindForField(
  key: string,
  batchSectionKind: "experience" | "education" | undefined,
): "experience" | "education" | undefined {
  if (
    /^(?:workExperience|timelineExperience)-\d+--/i.test(key) ||
    GREENHOUSE_EMPLOYMENT_KEY.test(key)
  ) {
    return "experience";
  }
  if (/^(?:education|timelineEducation)-\d+--/i.test(key) || GREENHOUSE_EDUCATION_KEY.test(key)) {
    return "education";
  }
  return batchSectionKind;
}

export function resolveProfileAnswers(
  input: ApplicationInput & { fieldKeys?: readonly string[]; refreshProfile?: boolean },
) {
  const { profile, posting } = loadCandidateAndPosting(input);
  const { doc: resumeDoc } = loadApplicationResume(input.db, input.applicationId);
  const fields = listApplicationFields(input.db, input.applicationId);
  const requested = input.fieldKeys ? new Set(input.fieldKeys) : null;
  const activeFields = requested
    ? fields.filter(({ field }) => requested.has(field.key)).map(({ field }) => field)
    : fields.map(({ field }) => field);
  const batchSectionKind = inferBatchSectionKind(activeFields);

  const decided = new Map<string, FieldAnswer>();
  const toDraft: FormField[] = [];
  let priorCountries: Country[] = [];
  const usedLinks = new Set<string>();
  const experienceIds = new Map<string, number>();
  const workdayEducationIds = new Map<string, number>();

  for (const { field, answer } of fields) {
    const experienceIndex = experienceIndexForKey(field.key, experienceIds);
    const educationIndex = educationIndexForKey(field.key, workdayEducationIds);
    const sectionKind = sectionKindForField(field.key, batchSectionKind);
    const isTarget = requested ? requested.has(field.key) : answer.origin === null;
    let effectiveValue = answer.value;
    if (isTarget && !(input.refreshProfile && answer.origin === "user")) {
      const plan = planProfileAnswer(field, profile, {
        ...posting,
        priorCountries,
        resumeDoc,
        usedLinks,
        experienceIndex,
        educationIndex,
        sectionKind,
      });
      if (plan.kind === "decided") {
        decided.set(field.key, plan.answer);
        effectiveValue = plan.answer.value;
      } else if (!input.refreshProfile || answer.origin === null) {
        toDraft.push(field);
      }
    }
    if (effectiveValue?.kind === "text" && /^https?:\/\//i.test(effectiveValue.text.trim())) {
      usedLinks.add(effectiveValue.text.trim());
    }
    if (isLocationCountryField(field)) {
      priorCountries = countriesFromAnsweredField(field, effectiveValue);
    }
  }
  const now = new Date().toISOString();
  writeFieldAnswers(input.db, input.applicationId, decided, now);

  return { profile, posting, profileKeys: [...decided.keys()], toDraft };
}

const REVISION_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "about",
  "your",
  "have",
  "make",
  "more",
  "talk",
  "switch",
  "instead",
  "change",
  "project",
  "answer",
  "please",
  "could",
  "would",
  "should",
  "want",
  "like",
  "just",
  "very",
  "really",
  "use",
  "using",
  "write",
  "rewrite",
  "edit",
  "less",
  "much",
]);

function revisionQueryTokens(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9][a-z0-9+#.-]*/g) ?? [];
  return [
    ...new Set(matches.filter((token) => token.length >= 3 && !REVISION_STOPWORDS.has(token))),
  ];
}

/**
 * Selects evidence cards for a single-field revision: pins up to 4 unique-source cards matching
 * the candidate's revision instruction (so switching projects brings in that project's facts),
 * then fills remaining slots from the JD-balanced card selection.
 */
export function selectRevisionEvidenceCards(input: {
  query: string;
  rankedCards?: readonly RankedEvidenceCard[];
  allCards: readonly EvidenceCard[];
  maxCards?: number;
}): EvidenceCard[] {
  const maxCards = Math.max(1, input.maxCards ?? MAX_DRAFT_EVIDENCE_CARDS);
  const tokens = revisionQueryTokens(input.query);
  const baseCards = selectDraftEvidenceCards({
    rankedCards: input.rankedCards,
    allCards: input.allCards,
    maxCards,
  });

  if (tokens.length === 0) {
    return baseCards;
  }

  const scored = input.allCards
    .filter((card) => !isLowSignalEvidenceCard(card))
    .map((card) => {
      const title = card.title.toLowerCase();
      const link = (card.link ?? "").toLowerCase();
      const skills = card.skills.join(" ").toLowerCase();
      const facts = card.facts.join(" ").toLowerCase();
      let score = 0;
      for (const token of tokens) {
        if (title.includes(token)) score += 4;
        if (link.includes(token)) score += 3;
        if (skills.includes(token)) score += 3;
        if (facts.includes(token)) score += 1;
      }
      return { card, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  const selected: EvidenceCard[] = [];
  const usedSources = new Set<string>();
  const pinnedBudget = Math.min(4, maxCards);

  for (const { card } of scored) {
    if (selected.length >= pinnedBudget) break;
    const sourceKey = evidenceSourceKey(card);
    if (usedSources.has(sourceKey)) continue;
    selected.push(card);
    usedSources.add(sourceKey);
  }

  for (const card of baseCards) {
    if (selected.length >= maxCards) break;
    const sourceKey = evidenceSourceKey(card);
    if (usedSources.has(sourceKey)) continue;
    selected.push(card);
    usedSources.add(sourceKey);
  }

  return selected;
}

function describeRevisionContext(input: {
  fieldKey: string;
  allFields: readonly ApplicationField[];
  profile: CandidateProfile;
  resume: string;
  verifiedHardSkills: readonly string[];
  evidenceCards: readonly EvidenceCard[];
  posting: {
    title: string;
    company: string;
    location: string;
    salaryRange: string | null;
    description: string;
  };
}): string {
  const evidenceParts: string[] = [];
  if (input.verifiedHardSkills.length > 0) {
    evidenceParts.push(`Verified hard skills: ${input.verifiedHardSkills.join(", ")}`);
  }
  if (input.evidenceCards.length > 0) {
    evidenceParts.push(
      input.evidenceCards.slice(0, MAX_DRAFT_EVIDENCE_CARDS).map(formatEvidenceCard).join("\n\n"),
    );
  }

  return `## Candidate profile
${describeProfile(input.profile)}

## Resume
${input.resume.trim() || "Not recorded."}

## Candidate evidence
${evidenceParts.length > 0 ? evidenceParts.join("\n\n") : "None recorded."}

## Role overview (do NOT copy or echo phrases from this)
${input.posting.title} at ${input.posting.company} (${input.posting.location})
${input.posting.description.slice(0, PROSE_POSTING_OVERVIEW_CHARS)}

## Already answered on this form (stay consistent)
${formatAnsweredFormContext(input.allFields, new Set([input.fieldKey]))}`;
}

export async function reviseAnswerText(
  input: DraftAnswersInput,
  revision: ReviseFieldRequest & { fieldKey: string; messages: ChatMessage[] },
): Promise<string> {
  const candidate = loadCandidateAndPosting(input);
  const resume = loadApplicationResume(input.db, input.applicationId);
  const bank = ensureCandidateEvidenceBank(input.db);
  const { extractedKeywords, hardKeywords } = parseKeywordSpans(candidate.posting.keywordSpansJson);
  const rankedCards = resume.doc
    ? matchEvidenceForJob({
        job: {
          company: candidate.posting.company,
          title: candidate.posting.title,
          description: candidate.posting.description,
          extractedKeywords,
          hardKeywords,
        },
        baseResume: resume.doc,
        bank,
        maxCards: bank.cards.length,
      }).rankedCards
    : undefined;
  const revisionQuery = [
    revision.instruction,
    revision.fieldLabel,
    ...revision.messages.filter((m) => m.role === "user").map((m) => m.content),
  ].join("\n");
  const evidenceCards = selectRevisionEvidenceCards({
    query: revisionQuery,
    rankedCards,
    allCards: bank.cards,
    maxCards: MAX_DRAFT_EVIDENCE_CARDS,
  });
  const context = describeRevisionContext({
    fieldKey: revision.fieldKey,
    allFields: listApplicationFields(input.db, input.applicationId),
    profile: candidate.profile,
    resume: resume.plainText,
    verifiedHardSkills: bank.verifiedHardSkills,
    evidenceCards,
    posting: candidate.posting,
  });
  const basePrompt = input.promptOverride?.trim()
    ? input.promptOverride.trim()
    : PROSE_WRITER_SYSTEM_PROMPT;
  const result = await input.runner.runStructured({
    ...input.target,
    systemPrompt: `${basePrompt}

For this revision, edit only the specified question. Follow the candidate's instruction while keeping their live wording and edits wherever possible. Treat currentText as authoritative over the stored answer and earlier turns. Preserve factual grounding, any explicit length limit, and natural human style. Return ONLY JSON of the form {"text":"revised answer"}.`,
    userPrompt: `${context}

## Revision
${JSON.stringify({ ...revision, messages: revision.messages.map(({ role, content }) => ({ role, content })) })}`,
    schema: z.object({ text: z.string().trim().min(1) }),
    timeoutMs: DEFAULT_DRAFT_TIMEOUT_MS,
  });
  return result.data.text;
}

function buildDraftResponseSchema(toDraft: readonly FormField[]) {
  const itemSchemas = new Map(toDraft.map((field) => [field.key, draftItemSchema(field)]));
  // Each item is checked against its own field, so one bad answer can't sink the rest.
  return z
    .object({ answers: z.array(z.object({ key: z.string() }).passthrough()) })
    .transform(({ answers }) => {
      const items = new Map<string, DraftItem>();
      for (const { key, ...item } of answers) {
        const parsed = itemSchemas.get(key)?.safeParse(item);
        if (parsed?.success && !items.has(key)) {
          items.set(key, parsed.data);
        }
      }
      return items;
    });
}

function buildProseResponseSchema(proseFields: readonly FormField[]) {
  const byKey = new Map(proseFields.map((field) => [field.key, field]));
  const entrySchema = z.object({
    key: z.string(),
    text: z.string().optional(),
    blank: z.boolean().optional(),
  });
  return z.object({ answers: z.array(entrySchema) }).transform(({ answers }) => {
    const items = new Map<string, DraftItem>();
    for (const entry of answers) {
      const field = byKey.get(entry.key);
      if (!field || items.has(entry.key)) continue;
      if (entry.blank && !field.required) {
        items.set(entry.key, { answer: "blank" });
        continue;
      }
      const text = entry.text?.trim() ?? "";
      if (text.length > 0) {
        items.set(entry.key, { answer: "value", kind: "text", text });
      }
    }
    return items;
  });
}

function resolveProseWriterSystemPrompt(promptOverride?: string): string {
  const trimmed = promptOverride?.trim();
  if (!trimmed || trimmed === DEFAULT_DRAFT_ANSWERS_PROMPT.trim()) {
    return PROSE_WRITER_SYSTEM_PROMPT;
  }
  return `${trimmed}

For this prose pass, write natural, human answers ONLY for the open-ended questions listed under "Questions to write". Ignore dropdown/choice schema rules and return ONLY JSON of the form {"answers":[{"key":"...","text":"..."}]}.`;
}

function formatAnsweredFormContext(
  fields: readonly ApplicationField[],
  excludeKeys: ReadonlySet<string>,
): string {
  const lines: string[] = [];
  for (const { field, answer } of fields) {
    if (excludeKeys.has(field.key) || isSensitiveField(field) || answer.value === null) {
      continue;
    }
    if (field.kind === "file") {
      continue;
    }
    lines.push(
      `- ${JSON.stringify(field.label)}: ${JSON.stringify(formatAnswerValue(field, answer.value))}`,
    );
  }
  return lines.length > 0 ? lines.join("\n") : "None yet.";
}

function describeProseContext(input: {
  proseFields: readonly FormField[];
  allFields: readonly ApplicationField[];
  profile: CandidateProfile;
  resume: string;
  verifiedHardSkills: readonly string[];
  evidenceCards: readonly EvidenceCard[];
  companyBrief: string | null;
  posting: {
    title: string;
    company: string;
    location: string;
    salaryRange: string | null;
    description: string;
  };
}): string {
  const proseKeys = new Set(input.proseFields.map((field) => field.key));
  const evidenceParts: string[] = [];
  if (input.verifiedHardSkills.length > 0) {
    evidenceParts.push(`Verified hard skills: ${input.verifiedHardSkills.join(", ")}`);
  }
  if (input.evidenceCards.length > 0) {
    evidenceParts.push(
      input.evidenceCards.slice(0, MAX_DRAFT_EVIDENCE_CARDS).map(formatEvidenceCard).join("\n\n"),
    );
  }
  const companyBrief = input.companyBrief?.trim()
    ? `\n\n## Company brief (primary grounding for company/product questions)\n${input.companyBrief.trim()}`
    : "";
  const questions = input.proseFields
    .map((field) => {
      const header = `- key ${JSON.stringify(field.key)}: ${JSON.stringify(field.label)} (${field.required ? "required" : "optional"})`;
      return field.helpText ? `${header}\n  Help: ${JSON.stringify(field.helpText)}` : header;
    })
    .join("\n");

  return `## Candidate profile
${describeProfile(input.profile)}

## Resume
${input.resume.trim() || "Not recorded."}

## Candidate evidence
${evidenceParts.length > 0 ? evidenceParts.join("\n\n") : "None recorded."}

## Role overview (do NOT copy or echo phrases from this)
${input.posting.title} at ${input.posting.company} (${input.posting.location})
${input.posting.description.slice(0, PROSE_POSTING_OVERVIEW_CHARS)}${companyBrief}

## Already answered on this form (stay consistent)
${formatAnsweredFormContext(input.allFields, proseKeys)}

## Questions to write
${questions}`;
}

function describeHumanizerContext(input: {
  drafts: ReadonlyArray<{ key: string; question: string; helpText?: string; draft: string }>;
  allFields: readonly ApplicationField[];
  profile: CandidateProfile;
  resume: string;
  verifiedHardSkills: readonly string[];
  evidenceCards: readonly EvidenceCard[];
  companyBrief: string | null;
  company: string;
  roleTitle: string;
}): string {
  const draftKeys = new Set(input.drafts.map((item) => item.key));
  const evidenceSection =
    input.evidenceCards.length > 0
      ? `\n\n## Candidate evidence\n${input.evidenceCards
          .slice(0, MAX_DRAFT_EVIDENCE_CARDS)
          .map(formatEvidenceCard)
          .join("\n\n")}`
      : "";
  const companyBrief = input.companyBrief?.trim()
    ? `\n\n## Company facts (for accurate product naming only)\n${input.companyBrief.trim()}`
    : "";
  const items = input.drafts
    .map((item) => {
      const help = item.helpText ? `\nHelp: ${item.helpText}` : "";
      return `### key ${JSON.stringify(item.key)}\nQuestion: ${item.question}${help}\nDraft:\n${item.draft}`;
    })
    .join("\n\n");

  return `## Target
${input.roleTitle} at ${input.company}

## Candidate factual grounding (never invent facts outside this)
Name: ${input.profile.fullName}
Location: ${input.profile.location}
Verified hard skills: ${input.verifiedHardSkills.join(", ") || "not recorded"}
Resume:
${input.resume.trim() || "Not recorded."}${evidenceSection}${companyBrief}

## Already answered on this form (stay consistent)
${formatAnsweredFormContext(input.allFields, draftKeys)}

## Draft answers to humanize
${items}`;
}

async function executeDraftPipeline(input: {
  toDraft: readonly FormField[];
  getFields: () => ApplicationField[];
  applyIntermediate: (fields: readonly FormField[], items: ReadonlyMap<string, DraftItem>) => void;
  profile: CandidateProfile;
  resume: string;
  verifiedHardSkills: readonly string[];
  evidenceCards: readonly EvidenceCard[];
  companyBrief: string | null;
  posting: {
    title: string;
    company: string;
    location: string;
    salaryRange: string | null;
    description: string;
  };
  runner: StructuredProviderRunner;
  target: { provider: CliProvider; model?: string; thinkingLevel?: ThinkingLevel };
  promptOverride?: string;
  timeoutMs?: number;
  maxRetries?: number;
  webSearch?: boolean;
}): Promise<{
  items: Map<string, DraftItem>;
  run: NonNullable<DraftAnswersResult["run"]>;
}> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_DRAFT_TIMEOUT_MS;
  const maxRetriesOpt = input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {};
  const webSearchOpt = input.webSearch ? { webSearch: true } : {};
  const systemPrompt = input.promptOverride?.trim() || DEFAULT_DRAFT_ANSWERS_PROMPT;

  const runStructuredFields = async (targetFields: readonly FormField[]) => {
    const draftKeys = new Set(targetFields.map((field) => field.key));
    const context = describeContext({
      fields: input.getFields(),
      draftKeys,
      profile: input.profile,
      resume: input.resume,
      verifiedHardSkills: input.verifiedHardSkills,
      evidenceCards: input.evidenceCards,
      companyBrief: input.companyBrief,
      posting: input.posting,
    });
    return input.runner.runStructured({
      ...input.target,
      systemPrompt,
      userPrompt: `Return ONLY valid JSON of this shape, with one entry per TO DRAFT field and no other text:
{"answers":[ ...one object per field, using the shapes listed under each field... ]}

${context}`,
      schema: buildDraftResponseSchema(targetFields),
      timeoutMs,
      ...maxRetriesOpt,
      ...webSearchOpt,
    });
  };

  const proseFields = input.toDraft.filter(isSubstantiveProseField);
  const structuredFields = input.toDraft.filter((field) => !isSubstantiveProseField(field));

  if (proseFields.length === 0) {
    const result = await runStructuredFields(input.toDraft);
    return {
      items: result.data,
      run: {
        provider: result.provider,
        model: result.model,
        durationMs: result.durationMs,
        retries: result.retries,
      },
    };
  }

  const combined = new Map<string, DraftItem>();
  let totalDurationMs = 0;
  let totalRetries = 0;
  let lastProvider: CliProvider = input.target.provider;
  let lastModel: string | null = input.target.model ?? null;

  // Pass 1: Structured choices, dates, booleans, and short factual fields.
  if (structuredFields.length > 0) {
    const structuredResult = await runStructuredFields(structuredFields);
    for (const [key, item] of structuredResult.data) {
      combined.set(key, item);
    }
    input.applyIntermediate(structuredFields, structuredResult.data);
    totalDurationMs += structuredResult.durationMs;
    totalRetries += structuredResult.retries;
    lastProvider = structuredResult.provider;
    lastModel = structuredResult.model;
  }

  // Pass 2: Dedicated prose writer for open-ended questions without form-schema clutter.
  const proseContext = describeProseContext({
    proseFields,
    allFields: input.getFields(),
    profile: input.profile,
    resume: input.resume,
    verifiedHardSkills: input.verifiedHardSkills,
    evidenceCards: input.evidenceCards,
    companyBrief: input.companyBrief,
    posting: input.posting,
  });
  const proseResult = await input.runner.runStructured({
    ...input.target,
    systemPrompt: resolveProseWriterSystemPrompt(input.promptOverride),
    userPrompt: `Return ONLY valid JSON of this shape, with one entry per question listed under "Questions to write" and no other text:
{"answers":[{"key":"field_key","text":"your answer"}]}
For an optional question that does not apply, you may return {"key":"field_key","blank":true}.

${proseContext}`,
    schema: buildProseResponseSchema(proseFields),
    timeoutMs,
    ...maxRetriesOpt,
    ...webSearchOpt,
  });
  for (const [key, item] of proseResult.data) {
    combined.set(key, item);
  }
  totalDurationMs += proseResult.durationMs;
  totalRetries += proseResult.retries;
  lastProvider = proseResult.provider;
  lastModel = proseResult.model;

  // Pass 3: JD-free editor rewrite pass over the open-ended prose drafts.
  const draftsToEdit: Array<{ key: string; question: string; helpText?: string; draft: string }> =
    [];
  for (const field of proseFields) {
    const item = combined.get(field.key);
    if (item && item.answer === "value" && item.kind === "text" && item.text.trim().length > 0) {
      draftsToEdit.push({
        key: field.key,
        question: field.label,
        ...(field.helpText ? { helpText: field.helpText } : {}),
        draft: item.text.trim(),
      });
    }
  }

  if (draftsToEdit.length > 0) {
    const humanizerFields = proseFields.filter((field) =>
      draftsToEdit.some((entry) => entry.key === field.key),
    );
    const humanizerResult = await input.runner.runStructured({
      ...input.target,
      systemPrompt: HUMANIZER_EDITOR_SYSTEM_PROMPT,
      userPrompt: `Rewrite each draft below to sound naturally written by the candidate, with zero AI tells or JD parroting. Return ONLY valid JSON of this shape and no other text:
{"answers":[{"key":"field_key","text":"edited answer"}]}

${describeHumanizerContext({
  drafts: draftsToEdit,
  allFields: input.getFields(),
  profile: input.profile,
  resume: input.resume,
  verifiedHardSkills: input.verifiedHardSkills,
  evidenceCards: input.evidenceCards,
  companyBrief: input.companyBrief,
  company: input.posting.company,
  roleTitle: input.posting.title,
})}`,
      schema: buildProseResponseSchema(humanizerFields),
      timeoutMs,
      ...maxRetriesOpt,
    });
    for (const [key, item] of humanizerResult.data) {
      if (item.answer === "value") {
        combined.set(key, item);
      }
    }
    totalDurationMs += humanizerResult.durationMs;
    totalRetries += humanizerResult.retries;
    lastProvider = humanizerResult.provider;
    lastModel = humanizerResult.model;
  }

  return {
    items: combined,
    run: {
      provider: lastProvider,
      model: lastModel,
      durationMs: totalDurationMs,
      retries: totalRetries,
    },
  };
}

export async function draftAnswers(input: DraftAnswersInput): Promise<DraftAnswersResult> {
  const { profile, posting, profileKeys, toDraft } = resolveProfileAnswers(input);
  let run: DraftAnswersResult["run"] = null;
  if (toDraft.length > 0) {
    const resume = loadApplicationResume(input.db, input.applicationId);
    const bank = ensureCandidateEvidenceBank(input.db);
    const shouldResearch = input.allowCompanyResearch !== false && needsExternalResearch(toDraft);
    const companyBrief = shouldResearch
      ? await researchCompanyBrief({
          company: posting.company,
          roleTitle: posting.title,
          postingOverview: posting.description.slice(0, PROSE_POSTING_OVERVIEW_CHARS),
          candidateSkills: bank.verifiedHardSkills.slice(0, 20),
          runner: input.runner,
          target: input.target,
        })
      : null;
    const { extractedKeywords, hardKeywords } = parseKeywordSpans(posting.keywordSpansJson);
    const rankedCards = resume.doc
      ? matchEvidenceForJob({
          job: {
            company: posting.company,
            title: posting.title,
            description: posting.description,
            extractedKeywords,
            hardKeywords,
          },
          baseResume: resume.doc,
          bank,
          maxCards: bank.cards.length,
        }).rankedCards
      : undefined;
    const evidenceCards = selectDraftEvidenceCards({
      rankedCards,
      allCards: bank.cards,
      maxCards: MAX_DRAFT_EVIDENCE_CARDS,
    });
    const systemPrompt = input.promptOverride?.trim() || DEFAULT_DRAFT_ANSWERS_PROMPT;
    const intermediateAnswers = new Map<string, FieldAnswer>();

    const executed = await executeDraftPipeline({
      toDraft,
      getFields: () =>
        listApplicationFields(input.db, input.applicationId).map((entry) => {
          const updated = intermediateAnswers.get(entry.field.key);
          return updated ? { ...entry, answer: updated } : entry;
        }),
      applyIntermediate: (fields, items) => {
        for (const field of fields) {
          intermediateAnswers.set(field.key, answerFromDraft(field, items.get(field.key)));
        }
      },
      profile,
      resume: resume.plainText,
      verifiedHardSkills: bank.verifiedHardSkills,
      evidenceCards,
      companyBrief,
      posting,
      runner: input.runner,
      target: input.target,
      promptOverride: input.promptOverride,
      timeoutMs: input.timeoutMs,
      maxRetries: input.maxRetries,
      webSearch: shouldResearch,
    });
    writeFieldAnswers(
      input.db,
      input.applicationId,
      new Map(
        toDraft.map((field) => [field.key, answerFromDraft(field, executed.items.get(field.key))]),
      ),
      new Date().toISOString(),
      {
        draftProvider: executed.run.provider,
        draftModel: executed.run.model ?? input.target.model ?? null,
        draftThinkingLevel: input.target.thinkingLevel ?? null,
        draftPromptHash: hashPrompt(systemPrompt),
      },
    );
    run = executed.run;
  }

  return {
    fields: listApplicationFields(input.db, input.applicationId),
    profileKeys,
    draftedKeys: toDraft.map((field) => field.key),
    run,
  };
}

export interface DraftAnswersSnapshotInput {
  applicationId: string;
  fields: readonly FormField[];
  profile: CandidateProfile;
  resumeDoc: ResumeDocument | null;
  resumePlainText: string;
  evidenceBank: CandidateEvidenceBank;
  companyBrief?: string | null;
  posting: {
    title: string;
    company: string;
    location: string;
    salaryRange: string | null;
    description: string;
    extractedKeywords?: readonly string[];
  };
  runner: StructuredProviderRunner;
  target: { provider: CliProvider; model?: string; thinkingLevel?: ThinkingLevel };
  promptOverride?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

export async function draftAnswersForSnapshot(
  input: DraftAnswersSnapshotInput,
): Promise<DraftAnswersResult> {
  const now = new Date().toISOString();
  const answersByKey = new Map<string, FieldAnswer>();
  const profileKeys: string[] = [];
  const toDraft: FormField[] = [];
  let priorCountries: Country[] = [];
  const usedLinks = new Set<string>();
  const experienceIds = new Map<string, number>();

  for (const field of input.fields) {
    const experienceIndex = experienceIndexForKey(field.key, experienceIds);
    const plan = planProfileAnswer(field, input.profile, {
      company: input.posting.company,
      location: input.posting.location,
      salaryRange: input.posting.salaryRange,
      description: input.posting.description,
      priorCountries,
      resumeDoc: input.resumeDoc,
      usedLinks,
      experienceIndex,
    });
    let effectiveValue: AnswerValue | null = null;
    if (plan.kind === "decided") {
      answersByKey.set(field.key, plan.answer);
      profileKeys.push(field.key);
      effectiveValue = plan.answer.value;
    } else {
      answersByKey.set(field.key, UNRESOLVED_ANSWER);
      toDraft.push(field);
    }
    if (effectiveValue?.kind === "text" && /^https?:\/\//i.test(effectiveValue.text.trim())) {
      usedLinks.add(effectiveValue.text.trim());
    }
    if (isLocationCountryField(field)) {
      priorCountries = countriesFromAnsweredField(field, effectiveValue);
    }
  }

  const buildApplicationFields = (): ApplicationField[] =>
    input.fields.map((field) =>
      ApplicationFieldSchema.parse({
        applicationId: input.applicationId,
        field,
        answer: answersByKey.get(field.key) ?? UNRESOLVED_ANSWER,
        submittedValue: null,
        updatedAt: now,
      }),
    );

  let run: DraftAnswersResult["run"] = null;
  if (toDraft.length > 0) {
    const rankedCards = input.resumeDoc
      ? matchEvidenceForJob({
          job: {
            company: input.posting.company,
            title: input.posting.title,
            description: input.posting.description,
            extractedKeywords: [...(input.posting.extractedKeywords ?? [])],
          },
          baseResume: input.resumeDoc,
          bank: input.evidenceBank,
          maxCards: input.evidenceBank.cards.length,
        }).rankedCards
      : undefined;
    const evidenceCards = selectDraftEvidenceCards({
      rankedCards,
      allCards: input.evidenceBank.cards,
      maxCards: MAX_DRAFT_EVIDENCE_CARDS,
    });

    const executed = await executeDraftPipeline({
      toDraft,
      getFields: buildApplicationFields,
      applyIntermediate: (fields, items) => {
        for (const field of fields) {
          answersByKey.set(field.key, answerFromDraft(field, items.get(field.key)));
        }
      },
      profile: input.profile,
      resume: input.resumePlainText,
      verifiedHardSkills: input.evidenceBank.verifiedHardSkills,
      evidenceCards,
      companyBrief: input.companyBrief ?? null,
      posting: input.posting,
      runner: input.runner,
      target: input.target,
      promptOverride: input.promptOverride,
      timeoutMs: input.timeoutMs,
      maxRetries: input.maxRetries,
    });

    for (const field of toDraft) {
      answersByKey.set(field.key, answerFromDraft(field, executed.items.get(field.key)));
    }
    run = executed.run;
  }

  return {
    fields: buildApplicationFields(),
    profileKeys,
    draftedKeys: toDraft.map((field) => field.key),
    run,
  };
}
