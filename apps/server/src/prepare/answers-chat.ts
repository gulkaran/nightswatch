import crypto from "node:crypto";
import {
  type AnswerChatChange,
  type AnswerChatTurn,
  type AnswerValue,
  AnswerValueSchema,
  type AnswersChatConflictCode,
  type AnswersChatResponse,
  AnswersChatResponseSchema,
  type ApplicationField,
  ApplicationStatusSchema,
  type CliProvider,
  type FieldAnswer,
  type FormField,
  type ResumeChatAttachment,
  type ThinkingLevel,
  UNRESOLVED_ANSWER,
  answerKindForField,
  describeAnswerMismatch,
  formatAnswerValue,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { insertAnswersChatTurn, listAnswersChatTurns } from "../db/answers-chat-repo.js";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields, writeFieldAnswers } from "../db/fields-repo.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import { getPostingDescription } from "../db/posting-storage.js";
import { applications, jobPostings } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { type StructuredProviderRunner, createCliProviderRunner } from "../providers/index.js";
import { ensureCandidateEvidenceBank, matchEvidenceForJob } from "../resume/evidence-matcher.js";
import { ApplicationNotFoundError } from "../resume/tailor-resume.js";
import { getCustomStagePrompt } from "../settings/index.js";
import { usageRecorder } from "../usage/record.js";
import {
  DEFAULT_DRAFT_TIMEOUT_MS,
  MAX_DRAFT_EVIDENCE_CARDS,
  PROSE_POSTING_OVERVIEW_CHARS,
  describeProfile,
  formatEvidenceCard,
  loadApplicationResume,
  parseKeywordSpans,
  selectRevisionEvidenceCards,
} from "./draft-answers.js";
import { PROSE_WRITER_SYSTEM_PROMPT } from "./draft-prompt.js";
import { isGovernmentIdField } from "./profile-answers.js";
import { refreshPreparedNeedsInput } from "./run.js";

/** A turn that cannot run or commit against the answers the client is looking at. */
export class AnswersChatConflictError extends Error {
  readonly code: AnswersChatConflictCode;

  constructor(code: AnswersChatConflictCode, message: string) {
    super(message);
    this.name = "AnswersChatConflictError";
    this.code = code;
  }
}

export class AnswersChatFieldError extends Error {
  readonly status: 400 | 404;

  constructor(status: 400 | 404, message: string) {
    super(message);
    this.name = "AnswersChatFieldError";
    this.status = status;
  }
}

export interface RunAnswersChatTurnInput {
  db: AppDatabase;
  eventBus?: EventBus;
  applicationId: string;
  instruction: string;
  targetFieldKey?: string;
  attachments: ResumeChatAttachment[];
  expectedUpdatedAt: string;
  provider: CliProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  timeoutMs?: number;
  structuredRunner?: StructuredProviderRunner;
}

const RawEditSchema = z
  .object({
    key: z.string().min(1),
    value: z.unknown().optional(),
    text: z.string().optional(),
  })
  .passthrough();

const AnswersChatModelOutputSchema = z.object({
  reply: z.string().trim().min(1),
  edits: z.array(RawEditSchema).default([]),
});

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function staleError(): AnswersChatConflictError {
  return new AnswersChatConflictError(
    "stale",
    "The application answers changed since they were loaded. Reload and try again.",
  );
}

function isEditableField(field: FormField): boolean {
  return field.kind !== "file" && !isGovernmentIdField(field);
}

function describeEditableField(entry: ApplicationField, focused: boolean): string {
  const { field, answer } = entry;
  const tag = focused ? " [TARGET FIELD]" : "";
  const header = `- key ${JSON.stringify(field.key)}: ${JSON.stringify(field.label)} (${field.kind}${field.required ? ", required" : ", optional"})${tag}`;
  const lines = [field.helpText ? `${header} Help: ${JSON.stringify(field.helpText)}` : header];
  if (
    (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "static"
  ) {
    lines.push(
      `  options: ${field.options.options.map((opt) => `${JSON.stringify(opt.id)} = ${JSON.stringify(opt.label)}`).join("; ")}`,
    );
  }
  lines.push(
    `  currentValue: ${answer.value === null ? "null" : JSON.stringify(answer.value)} (${answer.value === null ? answer.status : formatAnswerValue(field, answer.value)})`,
  );
  return lines.join("\n");
}

function normalizeProposedValue(
  field: FormField,
  raw: z.infer<typeof RawEditSchema>,
): AnswerValue | null | undefined {
  if (raw.value === null) {
    return null;
  }
  if (raw.value !== undefined) {
    const parsed = AnswerValueSchema.safeParse(raw.value);
    if (parsed.success) {
      return parsed.data;
    }
    if (typeof raw.value === "string" && answerKindForField(field) === "text") {
      return { kind: "text", text: raw.value };
    }
    return undefined;
  }
  if (typeof raw.text === "string" && answerKindForField(field) === "text") {
    return { kind: "text", text: raw.text };
  }
  return undefined;
}

function sameAnswerValue(a: AnswerValue | null, b: AnswerValue | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Runs one Answers Composer turn: a single structured revision call grounded in candidate
 * evidence, resume, and prior composer turns, validating every edited field before committing.
 */
export async function runAnswersChatTurn(
  input: RunAnswersChatTurnInput,
): Promise<AnswersChatResponse> {
  const { db, applicationId } = input;
  const row = db
    .select({ application: applications, posting: jobPostings })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .where(eq(applications.id, applicationId))
    .get();
  if (!row) {
    throw new ApplicationNotFoundError(applicationId);
  }

  const fields = listApplicationFields(db, applicationId);
  if (fields.length === 0) {
    throw new AnswersChatConflictError(
      "no_fields",
      "No application fields are captured yet for this role.",
    );
  }

  const targetEntry = input.targetFieldKey
    ? fields.find((entry) => entry.field.key === input.targetFieldKey)
    : undefined;
  if (input.targetFieldKey && !targetEntry) {
    throw new AnswersChatFieldError(404, "Field not found");
  }
  if (targetEntry && !isEditableField(targetEntry.field)) {
    throw new AnswersChatFieldError(400, "Only non-private answer fields can be edited here.");
  }

  if (row.application.updatedAt !== input.expectedUpdatedAt) {
    throw staleError();
  }

  const publishProgress = (
    phase: "selecting_evidence" | "editing" | "saving",
    model: string | null = input.model ?? null,
  ) => {
    input.eventBus?.publish({
      type: "answers_chat.progress",
      applicationId,
      phase,
      provider: input.provider,
      model,
    });
  };

  publishProgress("selecting_evidence");

  const profile = getCandidateProfile(db);
  const description = getPostingDescription(db, row.posting.id);
  const resume = loadApplicationResume(db, applicationId);
  const bank = ensureCandidateEvidenceBank(db);
  const { extractedKeywords, hardKeywords } = parseKeywordSpans(row.posting.keywordSpansJson);
  const rankedCards = resume.doc
    ? matchEvidenceForJob({
        job: {
          company: row.posting.company,
          title: row.posting.title,
          description,
          extractedKeywords,
          hardKeywords,
        },
        baseResume: resume.doc,
        bank,
        maxCards: bank.cards.length,
      }).rankedCards
    : undefined;
  const priorTurns = listAnswersChatTurns(db, applicationId);
  const revisionQuery = [
    input.instruction,
    targetEntry?.field.label ?? "",
    ...priorTurns.slice(-4).map((turn) => turn.instruction),
    ...input.attachments.map((att) => `${att.name}\n${att.text.slice(0, 1000)}`),
  ].join("\n");
  const evidenceCards = selectRevisionEvidenceCards({
    query: revisionQuery,
    rankedCards,
    allCards: bank.cards,
    maxCards: MAX_DRAFT_EVIDENCE_CARDS,
  });

  const editableFields = fields.filter((entry) => isEditableField(entry.field));
  const allowedKeys = new Set(
    targetEntry ? [targetEntry.field.key] : editableFields.map((entry) => entry.field.key),
  );
  const fieldByKey = new Map(fields.map((entry) => [entry.field.key, entry]));

  const evidenceParts: string[] = [];
  if (bank.verifiedHardSkills.length > 0) {
    evidenceParts.push(`Verified hard skills: ${bank.verifiedHardSkills.join(", ")}`);
  }
  if (evidenceCards.length > 0) {
    evidenceParts.push(
      evidenceCards.slice(0, MAX_DRAFT_EVIDENCE_CARDS).map(formatEvidenceCard).join("\n\n"),
    );
  }

  const attachmentsBlock =
    input.attachments.length > 0
      ? `\n\n## Attached notes\n${input.attachments
          .map((att) => `### ${att.name}\n${att.text}`)
          .join("\n\n")}`
      : "";

  const historyBlock =
    priorTurns.length > 0
      ? `\n\n## Earlier composer turns\n${priorTurns
          .slice(-6)
          .map(
            (turn) =>
              `- User: ${JSON.stringify(turn.instruction)}\n  Reply: ${JSON.stringify(turn.reply)}\n  Changes: ${JSON.stringify(
                turn.changes.map((ch) => ({
                  key: ch.fieldKey,
                  before: ch.before,
                  after: ch.after,
                })),
              )}`,
          )
          .join("\n")}`
      : "";

  const stagePrompt = getCustomStagePrompt(db, "draft_answers");
  const basePrompt = stagePrompt?.trim() ? stagePrompt.trim() : PROSE_WRITER_SYSTEM_PROMPT;
  const scopeRule = targetEntry
    ? `Edit ONLY field key ${JSON.stringify(targetEntry.field.key)} (${JSON.stringify(targetEntry.field.label)}). Do not return edits for any other field.`
    : "Edit only the field(s) requested by the user's instruction. Leave every other field untouched.";

  const systemPrompt = `${basePrompt}

You are the Nightswatch Answers Composer editing an applicant's form answers.
${scopeRule}
Preserve factual grounding from the candidate's profile, resume, evidence bank, and attached notes. Never invent experience, employers, metrics, or eligibility facts.
Return ONLY valid JSON of the form:
{"reply":"One concise sentence summarizing what changed or why no changes were made","edits":[{"key":"<fieldKey>","value":<AnswerValue or null>}]}

Valid AnswerValue shapes:
- text/textarea field: {"kind":"text","text":"..."}
- single_choice/multi_choice with static options: {"kind":"choice","optionIds":["<id>"]}
- single_choice with search options: {"kind":"search_choice","query":"...","accept":["..."]}
- boolean field: {"kind":"boolean","value":true}
- phone field: {"kind":"phone","e164":"+1...","region":"US"}
- date field: {"kind":"date","iso":"YYYY-MM-DD"}
- clearing an optional field: null
Only include fields you actually changed in "edits". If nothing should change, return "edits": [].`;

  const userPrompt = `## Candidate profile
${profile ? describeProfile(profile) : "Not recorded."}

## Resume
${resume.plainText.trim() || "Not recorded."}

## Candidate evidence
${evidenceParts.length > 0 ? evidenceParts.join("\n\n") : "None recorded."}

## Role overview (do NOT copy or echo phrases from this)
${row.posting.title} at ${row.posting.company} (${row.posting.location})
${description.slice(0, PROSE_POSTING_OVERVIEW_CHARS)}

## Application answers
${editableFields
  .map((entry) => describeEditableField(entry, entry.field.key === targetEntry?.field.key))
  .join("\n")}${historyBlock}${attachmentsBlock}

## User instruction
${input.instruction}`;

  publishProgress("editing");

  const runner =
    input.structuredRunner ??
    createCliProviderRunner({ onUsage: usageRecorder(db, "draft_answers") });
  const result = await runner.runStructured({
    provider: input.provider,
    model: input.model,
    thinkingLevel: input.thinkingLevel,
    systemPrompt,
    userPrompt,
    schema: AnswersChatModelOutputSchema,
    timeoutMs: input.timeoutMs ?? DEFAULT_DRAFT_TIMEOUT_MS,
  });

  const updates = new Map<string, FieldAnswer>();
  const changes: AnswerChatChange[] = [];
  for (const rawEdit of result.data.edits) {
    if (!allowedKeys.has(rawEdit.key) || updates.has(rawEdit.key)) {
      continue;
    }
    const existing = fieldByKey.get(rawEdit.key);
    if (!existing || !isEditableField(existing.field)) {
      continue;
    }
    const nextValue = normalizeProposedValue(existing.field, rawEdit);
    if (nextValue === undefined) {
      continue;
    }
    if (nextValue !== null && describeAnswerMismatch(existing.field, nextValue) !== null) {
      continue;
    }
    if (sameAnswerValue(existing.answer.value, nextValue)) {
      continue;
    }
    const nextAnswer: FieldAnswer =
      nextValue !== null
        ? { status: "ready", value: nextValue, origin: "ai" }
        : existing.field.required
          ? UNRESOLVED_ANSWER
          : { status: "ready", value: null, origin: "ai" };
    updates.set(rawEdit.key, nextAnswer);
    changes.push({
      fieldKey: existing.field.key,
      fieldLabel: existing.field.label,
      before: existing.answer.value,
      after: nextValue,
    });
  }

  publishProgress("saving", result.model ?? input.model ?? null);

  const committedAt = new Date().toISOString();
  const turn: AnswerChatTurn = {
    id: makeId("aturn"),
    applicationId,
    instruction: input.instruction,
    targetFieldKey: targetEntry?.field.key ?? null,
    attachments: input.attachments,
    reply: result.data.reply,
    changes,
    provider: result.provider,
    model: result.model,
    createdAt: committedAt,
  };

  const committedStatus = db.transaction(() => {
    const latest = db
      .select({ status: applications.status, updatedAt: applications.updatedAt })
      .from(applications)
      .where(eq(applications.id, applicationId))
      .get();
    if (!latest) {
      throw new ApplicationNotFoundError(applicationId);
    }
    const latestStatus = ApplicationStatusSchema.parse(latest.status);
    if (isApplicationReadOnly(latestStatus) || latest.updatedAt !== input.expectedUpdatedAt) {
      throw staleError();
    }
    if (updates.size > 0) {
      writeFieldAnswers(db, applicationId, updates, committedAt);
    }
    insertAnswersChatTurn(db, turn);
    db.update(applications)
      .set({ updatedAt: committedAt })
      .where(eq(applications.id, applicationId))
      .run();
    refreshPreparedNeedsInput(db, applicationId);
    return ApplicationStatusSchema.parse(
      db
        .select({ status: applications.status })
        .from(applications)
        .where(eq(applications.id, applicationId))
        .get()?.status ?? latestStatus,
    );
  });

  input.eventBus?.publish({
    type: "application.updated",
    applicationId,
    status: committedStatus,
    updatedAt: committedAt,
  });

  return AnswersChatResponseSchema.parse({
    turn,
    fields: listApplicationFields(db, applicationId),
    updatedAt: committedAt,
  });
}
