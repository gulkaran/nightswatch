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
import { ensureCandidateEvidenceBank, matchEvidenceForJob } from "../resume/evidence-matcher.js";
import {
  getCachedCompanyBrief,
  getOrFetchCompanyBrief,
  needsExternalResearch,
} from "./company-research.js";
import { DEFAULT_DRAFT_ANSWERS_PROMPT } from "./draft-prompt.js";
import { isSensitiveField, planProfileAnswer } from "./profile-answers.js";

const POSTING_DESCRIPTION_CHARS = 12_000;
const DEFAULT_DRAFT_TIMEOUT_MS = 240_000;
const MAX_EVIDENCE_CARDS = 12;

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

function describeProfile(profile: CandidateProfile): string {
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

function formatEvidenceCard(card: EvidenceCard): string {
  const lines = [`### ${card.title} (${card.kind})`];
  if (card.skills.length > 0) {
    lines.push(`Skills: ${card.skills.join(", ")}`);
  }
  for (const fact of card.facts) {
    lines.push(`- ${fact}`);
  }
  if (card.link) {
    lines.push(`Link: ${card.link}`);
  }
  return lines.join("\n");
}

function parseKeywordSpans(keywordSpansJson: string): {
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

function loadApplicationResume(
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
      input.evidenceCards.slice(0, MAX_EVIDENCE_CARDS).map(formatEvidenceCard).join("\n\n"),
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

function experienceIndexForKey(key: string, seen: Map<string, number>): number | undefined {
  const match = /^(workExperience-\d+)--/i.exec(key);
  if (!match?.[1]) return undefined;
  const prefix = match[1].toLowerCase();
  const existing = seen.get(prefix);
  if (existing !== undefined) return existing;
  const next = seen.size;
  seen.set(prefix, next);
  return next;
}

export function resolveProfileAnswers(
  input: ApplicationInput & { fieldKeys?: readonly string[]; refreshProfile?: boolean },
) {
  const { profile, posting } = loadCandidateAndPosting(input);
  const { doc: resumeDoc } = loadApplicationResume(input.db, input.applicationId);
  const fields = listApplicationFields(input.db, input.applicationId);
  const requested = input.fieldKeys ? new Set(input.fieldKeys) : null;

  const decided = new Map<string, FieldAnswer>();
  const toDraft: FormField[] = [];
  let priorCountries: Country[] = [];
  const usedLinks = new Set<string>();
  const experienceIds = new Map<string, number>();

  for (const { field, answer } of fields) {
    const experienceIndex = experienceIndexForKey(field.key, experienceIds);
    const isTarget = requested ? requested.has(field.key) : answer.origin === null;
    let effectiveValue = answer.value;
    if (isTarget && !(input.refreshProfile && answer.origin === "user")) {
      const plan = planProfileAnswer(field, profile, {
        ...posting,
        priorCountries,
        resumeDoc,
        usedLinks,
        experienceIndex,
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

function answerContext(
  input: DraftAnswersInput,
  { profile, posting }: ReturnType<typeof loadCandidateAndPosting>,
  draftKeys: ReadonlySet<string>,
  companyBrief: string | null,
) {
  const resume = loadApplicationResume(input.db, input.applicationId);
  const bank = ensureCandidateEvidenceBank(input.db);
  const { extractedKeywords, hardKeywords } = parseKeywordSpans(posting.keywordSpansJson);
  const evidenceCards = resume.doc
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
        maxCards: MAX_EVIDENCE_CARDS,
      }).topCards.map((entry) => entry.card)
    : bank.cards.slice(0, MAX_EVIDENCE_CARDS);

  return describeContext({
    fields: listApplicationFields(input.db, input.applicationId),
    draftKeys,
    profile,
    resume: resume.plainText,
    verifiedHardSkills: bank.verifiedHardSkills,
    evidenceCards,
    companyBrief,
    posting,
  });
}

export async function reviseAnswerText(
  input: DraftAnswersInput,
  revision: ReviseFieldRequest & { fieldKey: string; messages: ChatMessage[] },
): Promise<string> {
  const candidate = loadCandidateAndPosting(input);
  const companyBrief = getCachedCompanyBrief(input.db, candidate.posting.company);
  const context = answerContext(input, candidate, new Set(), companyBrief);
  const result = await input.runner.runStructured({
    ...input.target,
    systemPrompt: `${input.promptOverride?.trim() || DEFAULT_DRAFT_ANSWERS_PROMPT}

For this revision, edit only the specified question. Follow the candidate's instruction while keeping their live wording and edits wherever possible. Treat currentText as authoritative over the stored answer and earlier turns. Preserve factual grounding and style. Return ONLY JSON of the form {"text":"revised answer"}.`,
    userPrompt: `${context}

## Revision
${JSON.stringify({ ...revision, messages: revision.messages.map(({ role, content }) => ({ role, content })) })}`,
    schema: z.object({ text: z.string().trim().min(1) }),
    timeoutMs: DEFAULT_DRAFT_TIMEOUT_MS,
  });
  return result.data.text;
}

export async function draftAnswers(input: DraftAnswersInput): Promise<DraftAnswersResult> {
  const { profile, posting, profileKeys, toDraft } = resolveProfileAnswers(input);
  let run: DraftAnswersResult["run"] = null;
  if (toDraft.length > 0) {
    const draftKeys = new Set(toDraft.map((field) => field.key));
    const itemSchemas = new Map(toDraft.map((field) => [field.key, draftItemSchema(field)]));
    // Each item is checked against its own field, so one bad answer can't sink the rest.
    const schema = z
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
    const shouldResearch = input.allowCompanyResearch !== false && needsExternalResearch(toDraft);
    const companyBrief = shouldResearch
      ? await getOrFetchCompanyBrief({
          db: input.db,
          company: posting.company,
          runner: input.runner,
          target: input.target,
        })
      : null;
    const context = answerContext(input, { profile, posting }, draftKeys, companyBrief);
    const systemPrompt = input.promptOverride?.trim() || DEFAULT_DRAFT_ANSWERS_PROMPT;
    const result = await input.runner.runStructured({
      ...input.target,
      systemPrompt,
      userPrompt: `Return ONLY valid JSON of this shape, with one entry per TO DRAFT field and no other text:
{"answers":[ ...one object per field, using the shapes listed under each field... ]}

${context}`,
      schema,
      timeoutMs: input.timeoutMs ?? DEFAULT_DRAFT_TIMEOUT_MS,
      ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
      ...(shouldResearch ? { webSearch: true } : {}),
    });
    writeFieldAnswers(
      input.db,
      input.applicationId,
      new Map(
        toDraft.map((field) => [field.key, answerFromDraft(field, result.data.get(field.key))]),
      ),
      new Date().toISOString(),
      {
        draftProvider: result.provider,
        draftModel: result.model ?? input.target.model ?? null,
        draftThinkingLevel: input.target.thinkingLevel ?? null,
        draftPromptHash: hashPrompt(systemPrompt),
      },
    );
    run = {
      provider: result.provider,
      model: result.model,
      durationMs: result.durationMs,
      retries: result.retries,
    };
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
    const draftKeys = new Set(toDraft.map((field) => field.key));
    const itemSchemas = new Map(toDraft.map((field) => [field.key, draftItemSchema(field)]));
    const schema = z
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

    const evidenceCards = input.resumeDoc
      ? matchEvidenceForJob({
          job: {
            company: input.posting.company,
            title: input.posting.title,
            description: input.posting.description,
            extractedKeywords: [...(input.posting.extractedKeywords ?? [])],
          },
          baseResume: input.resumeDoc,
          bank: input.evidenceBank,
          maxCards: MAX_EVIDENCE_CARDS,
        }).topCards.map((entry) => entry.card)
      : input.evidenceBank.cards.slice(0, MAX_EVIDENCE_CARDS);

    const context = describeContext({
      fields: buildApplicationFields(),
      draftKeys,
      profile: input.profile,
      resume: input.resumePlainText,
      verifiedHardSkills: input.evidenceBank.verifiedHardSkills,
      evidenceCards,
      companyBrief: input.companyBrief ?? null,
      posting: input.posting,
    });
    const systemPrompt = input.promptOverride?.trim() || DEFAULT_DRAFT_ANSWERS_PROMPT;
    const result = await input.runner.runStructured({
      ...input.target,
      systemPrompt,
      userPrompt: `Return ONLY valid JSON of this shape, with one entry per TO DRAFT field and no other text:
{"answers":[ ...one object per field, using the shapes listed under each field... ]}

${context}`,
      schema,
      timeoutMs: input.timeoutMs ?? DEFAULT_DRAFT_TIMEOUT_MS,
      ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
    });

    for (const field of toDraft) {
      answersByKey.set(field.key, answerFromDraft(field, result.data.get(field.key)));
    }
    run = {
      provider: result.provider,
      model: result.model,
      durationMs: result.durationMs,
      retries: result.retries,
    };
  }

  return {
    fields: buildApplicationFields(),
    profileKeys,
    draftedKeys: toDraft.map((field) => field.key),
    run,
  };
}
