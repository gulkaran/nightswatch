import {
  type AnswerValue,
  AnswerValueSchema,
  type ApplicationField,
  type CandidateProfile,
  type CliProvider,
  type FieldAnswer,
  type FormField,
  UNRESOLVED_ANSWER,
  answerKindForField,
  describeAnswerMismatch,
  extractResumePlainText,
  formatAnswerValue,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields, writeFieldAnswers } from "../db/fields-repo.js";
import { getBaseResumeDoc, getCandidateProfile, listKnowledgeDocs } from "../db/knowledge-repo.js";
import { getPostingDescription } from "../db/posting-storage.js";
import { applications, jobPostings } from "../db/schema.js";
import type { StructuredProviderRunner } from "../providers/index.js";
import { DEFAULT_DRAFT_ANSWERS_PROMPT } from "./draft-prompt.js";
import { planProfileAnswer } from "./profile-answers.js";

/** Free text longer than this gets a human look, like an essay. */
const LONG_ANSWER_CHARS = 400;
const POSTING_DESCRIPTION_CHARS = 12_000;
const DEFAULT_DRAFT_TIMEOUT_MS = 240_000;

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
  runner: StructuredProviderRunner;
  target: { provider: CliProvider; model?: string };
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
  needsReview: z.boolean().optional(),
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
  | (AnswerValue & { answer: "value"; needsReview?: boolean });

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
  lines.push(`{"key":"${field.key}","answer":"unresolved","reason":"..."}`);
  if (!field.required) {
    lines.push(`{"key":"${field.key}","answer":"blank"}`);
  }
  return lines.join(" or ");
}

function describeFieldForPrompt(entry: ApplicationField, toDraft: boolean): string {
  const { field, answer } = entry;
  const header = `- key ${JSON.stringify(field.key)}: ${JSON.stringify(field.label)} (${field.kind}${field.required ? ", required" : ", optional"})`;
  const lines = [header];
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
    `Work authorization: ${profile.workAuthorization}`,
    `Authorized to work in: ${profile.authorizedCountries.join(", ") || "not recorded"}`,
    `Needs sponsorship now: ${profile.sponsorshipNow}; later: ${profile.sponsorshipLater}`,
    `Willing to relocate: ${profile.willingToRelocate}`,
    `Notice period: ${profile.noticePeriod || "not recorded"}`,
    `Education: ${education || "not recorded"}`,
    `Skills: ${profile.skills.join(", ") || "not recorded"}`,
  ].join("\n");
}

export function buildDraftAnswersUserPrompt(input: {
  fields: readonly ApplicationField[];
  draftKeys: ReadonlySet<string>;
  profile: CandidateProfile;
  resume: string;
  stories: readonly { title: string; content: string }[];
  posting: { title: string; company: string; location: string; description: string };
}): string {
  const stories =
    input.stories.length > 0
      ? input.stories.map((story) => `### ${story.title}\n${story.content.trim()}`).join("\n\n")
      : "None recorded.";
  return `Return ONLY valid JSON of this shape, with one entry per TO DRAFT field and no other text:
{"answers":[ ...one object per field, using the shapes listed under each field... ]}
You may add "needsReview": true to any "value" answer.

## Application form, in page order
${input.fields.map((entry) => describeFieldForPrompt(entry, input.draftKeys.has(entry.field.key))).join("\n")}

## Posting
${input.posting.title} at ${input.posting.company} (${input.posting.location})
${input.posting.description.slice(0, POSTING_DESCRIPTION_CHARS)}

## Candidate profile
${describeProfile(input.profile)}

## Resume
${input.resume.trim() || "Not recorded."}

## Stories
${stories}`;
}

/** Turns the model's reply for one field into a stored answer. */
function answerFromDraft(field: FormField, item: DraftItem | undefined): FieldAnswer {
  if (!item || item.answer === "unresolved") {
    return UNRESOLVED_ANSWER;
  }
  if (item.answer === "blank") {
    return { status: "ready", value: null, origin: "ai" };
  }
  const { answer: _answer, needsReview, ...rest } = item;
  const value = AnswerValueSchema.parse(rest);
  if (describeAnswerMismatch(field, value) !== null) {
    return UNRESOLVED_ANSWER;
  }
  const essay =
    field.kind === "textarea" || (value.kind === "text" && value.text.length > LONG_ANSWER_CHARS);
  return { status: needsReview || essay ? "needs_review" : "ready", value, origin: "ai" };
}

/**
 * Drafts answers for an application's fields: the profile first, then the sensitive gate, then
 * one AI call for the rest. Persists every answer it decides and returns the fields.
 */
export async function draftAnswers(input: DraftAnswersInput): Promise<DraftAnswersResult> {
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

  const fields = listApplicationFields(input.db, input.applicationId);
  const requested = input.fieldKeys ? new Set(input.fieldKeys) : null;
  const targets = fields.filter((entry) =>
    requested ? requested.has(entry.field.key) : entry.answer.origin === null,
  );

  const decided = new Map<string, FieldAnswer>();
  const toDraft: FormField[] = [];
  for (const { field } of targets) {
    const plan = planProfileAnswer(field, profile);
    if (plan.kind === "decided") {
      decided.set(field.key, plan.answer);
    } else {
      toDraft.push(field);
    }
  }
  const now = new Date().toISOString();
  writeFieldAnswers(input.db, input.applicationId, decided, now);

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
    const override = input.promptOverride?.trim();
    const stories = listKnowledgeDocs(input.db, "story").map((doc) => ({
      title: doc.title,
      content: doc.content,
    }));
    const result = await input.runner.runStructured({
      provider: input.target.provider,
      ...(input.target.model !== undefined ? { model: input.target.model } : {}),
      systemPrompt: override && override.length > 0 ? override : DEFAULT_DRAFT_ANSWERS_PROMPT,
      userPrompt: buildDraftAnswersUserPrompt({
        fields: listApplicationFields(input.db, input.applicationId),
        draftKeys,
        profile,
        resume: (() => {
          const raw = getBaseResumeDoc(input.db)?.content ?? "";
          const parsed = tryParseResumeDocumentJson(raw);
          return parsed ? extractResumePlainText(parsed) : raw;
        })(),
        stories,
        posting: {
          title: row.posting.title,
          company: row.posting.company,
          location: row.posting.location,
          description: getPostingDescription(input.db, row.posting.id),
        },
      }),
      schema,
      timeoutMs: input.timeoutMs ?? DEFAULT_DRAFT_TIMEOUT_MS,
      ...(input.maxRetries !== undefined ? { maxRetries: input.maxRetries } : {}),
    });
    writeFieldAnswers(
      input.db,
      input.applicationId,
      new Map(
        toDraft.map((field) => [field.key, answerFromDraft(field, result.data.get(field.key))]),
      ),
      new Date().toISOString(),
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
    profileKeys: [...decided.keys()],
    draftedKeys: toDraft.map((field) => field.key),
    run,
  };
}
