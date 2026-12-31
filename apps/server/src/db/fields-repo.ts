import {
  type AnswerValue,
  type ApplicationField,
  ApplicationFieldSchema,
  type ApplicationStatus,
  ApplicationStatusSchema,
  type FieldAnswer,
  type FormField,
  UNRESOLVED_ANSWER,
  describeAnswerMismatch,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { and, asc, eq, max } from "drizzle-orm";
import type { AppDatabase } from "./client.js";
import { applicationFields, applications } from "./schema.js";

type FieldRow = typeof applicationFields.$inferSelect;

function parseJsonOrNull(raw: string | null): unknown {
  return raw === null ? null : JSON.parse(raw);
}

function toApplicationField(row: FieldRow): ApplicationField {
  return ApplicationFieldSchema.parse({
    applicationId: row.applicationId,
    field: {
      key: row.fieldKey,
      label: row.label,
      helpText: row.helpText ?? undefined,
      kind: row.kind,
      required: row.required,
      source: row.schemaSource,
      options: parseJsonOrNull(row.optionsJson),
    },
    answer: { status: row.status, value: parseJsonOrNull(row.valueJson), origin: row.origin },
    submittedValue: parseJsonOrNull(row.submittedValueJson),
    updatedAt: row.updatedAt,
  });
}

function answerColumns(answer: FieldAnswer) {
  return {
    status: answer.status,
    valueJson: answer.value === null ? null : JSON.stringify(answer.value),
    origin: answer.origin,
  };
}

/** Whether an existing answer still fits a field whose schema may have changed. */
function answerStillFits(field: FormField, answer: FieldAnswer): boolean {
  if (answer.value === null) {
    return answer.status === "unresolved" || !field.required;
  }
  return describeAnswerMismatch(field, answer.value) === null;
}

function mergePageField(existing: FormField, incoming: FormField): FormField {
  const helpText = incoming.helpText ?? existing.helpText;
  const base = {
    label: existing.source === "api" ? existing.label : incoming.label,
    source: existing.source === "api" ? ("api" as const) : incoming.source,
    required: existing.required || incoming.required,
    ...(helpText === undefined ? {} : { helpText }),
  };
  if (
    (incoming.kind === "single_choice" || incoming.kind === "multi_choice") &&
    existing.kind === incoming.kind
  ) {
    const keepExistingStatic =
      existing.options.mode === "static" &&
      (existing.source === "api" || incoming.options.mode === "search");
    const options = keepExistingStatic ? existing.options : incoming.options;
    return { ...incoming, ...base, options };
  }
  return { ...incoming, ...base };
}

export function listApplicationFields(db: AppDatabase, applicationId: string): ApplicationField[] {
  return db
    .select()
    .from(applicationFields)
    .where(eq(applicationFields.applicationId, applicationId))
    .orderBy(asc(applicationFields.position))
    .all()
    .map(toApplicationField);
}

/**
 * Writes the form schema for an application. A field that already exists keeps its answer
 * when the answer still fits the new schema. With `replace`, fields from the same schema
 * source that the new schema no longer lists are deleted.
 */
export function upsertFormFields(
  db: AppDatabase,
  applicationId: string,
  fields: readonly FormField[],
  options: { replace: boolean; now: string },
): void {
  db.transaction((tx) => {
    const existing = new Map(
      tx
        .select()
        .from(applicationFields)
        .where(eq(applicationFields.applicationId, applicationId))
        .all()
        .map((row) => [row.fieldKey, toApplicationField(row)]),
    );
    const keys = new Set(fields.map((field) => field.key));

    if (options.replace) {
      const sources = new Set(fields.map((field) => field.source));
      for (const [key, row] of existing) {
        if (sources.has(row.field.source) && !keys.has(key)) {
          tx.delete(applicationFields)
            .where(
              and(
                eq(applicationFields.applicationId, applicationId),
                eq(applicationFields.fieldKey, key),
              ),
            )
            .run();
          existing.delete(key);
        }
      }
    }

    const maxPosition =
      tx
        .select({ value: max(applicationFields.position) })
        .from(applicationFields)
        .where(eq(applicationFields.applicationId, applicationId))
        .get()?.value ?? -1;
    let nextAppended = maxPosition + 1;

    fields.forEach((field, index) => {
      const current = existing.get(field.key);
      const merged =
        !options.replace && current && field.source === "page" && current.field.kind === field.kind
          ? mergePageField(current.field, field)
          : field;
      const schemaColumns = {
        label: merged.label,
        helpText: merged.helpText ?? null,
        kind: merged.kind,
        required: merged.required,
        optionsJson: merged.options === null ? null : JSON.stringify(merged.options),
        schemaSource: merged.source,
        updatedAt: options.now,
      };
      if (current) {
        tx.update(applicationFields)
          .set({
            ...schemaColumns,
            ...(options.replace ? { position: index } : {}),
            ...(answerStillFits(merged, current.answer) ? {} : answerColumns(UNRESOLVED_ANSWER)),
          })
          .where(
            and(
              eq(applicationFields.applicationId, applicationId),
              eq(applicationFields.fieldKey, field.key),
            ),
          )
          .run();
        return;
      }
      tx.insert(applicationFields)
        .values({
          applicationId,
          fieldKey: field.key,
          position: options.replace ? index : nextAppended++,
          ...schemaColumns,
          ...answerColumns(UNRESOLVED_ANSWER),
          submittedValueJson: null,
        })
        .run();
    });
  });
}

/**
 * Replaces the standard profile fields Prepare stores for a form the server can't read with the
 * fields the live page shows, in page order. A field both share by key keeps its answer.
 */
export function adoptPageSchema(
  db: AppDatabase,
  applicationId: string,
  pageFields: readonly FormField[],
  now: string,
): void {
  // A nested transaction becomes a savepoint, so the upsert commits with the deletes.
  db.transaction(() => {
    const keys = new Set(pageFields.map((field) => field.key));
    for (const row of db
      .select({
        fieldKey: applicationFields.fieldKey,
        schemaSource: applicationFields.schemaSource,
      })
      .from(applicationFields)
      .where(eq(applicationFields.applicationId, applicationId))
      .all()) {
      if (row.schemaSource === "profile" && !keys.has(row.fieldKey)) {
        db.delete(applicationFields)
          .where(
            and(
              eq(applicationFields.applicationId, applicationId),
              eq(applicationFields.fieldKey, row.fieldKey),
            ),
          )
          .run();
      }
    }
    upsertFormFields(db, applicationId, pageFields, { replace: true, now });
  });
}

export interface WriteFieldAnswerTelemetry {
  draftProvider: string;
  draftModel: string | null;
  draftThinkingLevel: string | null;
  draftPromptHash: string | null;
}

/** Saves answers by field key. Keys the application doesn't have are ignored. */
export function writeFieldAnswers(
  db: AppDatabase,
  applicationId: string,
  answers: ReadonlyMap<string, FieldAnswer>,
  now: string,
  telemetry?: WriteFieldAnswerTelemetry,
): void {
  db.transaction((tx) => {
    for (const [fieldKey, answer] of answers) {
      const aiTelemetry =
        telemetry && answer.origin === "ai"
          ? {
              draftProvider: telemetry.draftProvider,
              draftModel: telemetry.draftModel,
              draftThinkingLevel: telemetry.draftThinkingLevel,
              draftPromptHash: telemetry.draftPromptHash,
              initialAiValueJson: answer.value === null ? null : JSON.stringify(answer.value),
            }
          : {};
      tx.update(applicationFields)
        .set({ ...answerColumns(answer), ...aiTelemetry, updatedAt: now })
        .where(
          and(
            eq(applicationFields.applicationId, applicationId),
            eq(applicationFields.fieldKey, fieldKey),
          ),
        )
        .run();
    }
  });
}

/**
 * Records what the page held at submit time, by field key. A field the application doesn't store
 * yet (one the page showed that nobody drafted) is added from the page with no answer.
 */
export function recordSubmittedValues(
  db: AppDatabase,
  applicationId: string,
  submitted: ReadonlyMap<string, { field: FormField; observed: AnswerValue | null }>,
  now: string,
): void {
  db.transaction((tx) => {
    const stored = tx
      .select({ fieldKey: applicationFields.fieldKey, position: applicationFields.position })
      .from(applicationFields)
      .where(eq(applicationFields.applicationId, applicationId))
      .all();
    const storedKeys = new Set(stored.map((row) => row.fieldKey));
    let nextPosition = Math.max(-1, ...stored.map((row) => row.position)) + 1;
    for (const [fieldKey, { field, observed }] of submitted) {
      const submittedValueJson = observed === null ? null : JSON.stringify(observed);
      if (storedKeys.has(fieldKey)) {
        tx.update(applicationFields)
          .set({ submittedValueJson, updatedAt: now })
          .where(
            and(
              eq(applicationFields.applicationId, applicationId),
              eq(applicationFields.fieldKey, fieldKey),
            ),
          )
          .run();
        continue;
      }
      tx.insert(applicationFields)
        .values({
          applicationId,
          fieldKey,
          position: nextPosition++,
          label: field.label,
          helpText: field.helpText ?? null,
          kind: field.kind,
          required: field.required,
          optionsJson: field.options === null ? null : JSON.stringify(field.options),
          schemaSource: "page",
          ...answerColumns(UNRESOLVED_ANSWER),
          submittedValueJson,
          updatedAt: now,
        })
        .run();
    }
  });
}

export type UpdateFieldAnswerResult =
  | { kind: "not_found" }
  | { kind: "read_only"; status: ApplicationStatus }
  | { kind: "invalid"; message: string }
  | { kind: "updated"; field: ApplicationField };

/**
 * A user's edit. A value becomes a ready answer. Clearing a required field leaves it
 * unresolved; clearing an optional one leaves it blank on purpose.
 */
export function updateFieldAnswerByUser(
  db: AppDatabase,
  input: { applicationId: string; fieldKey: string; value: AnswerValue | null },
): UpdateFieldAnswerResult {
  const app = db
    .select({ status: applications.status })
    .from(applications)
    .where(eq(applications.id, input.applicationId))
    .get();
  if (!app) {
    return { kind: "not_found" };
  }
  const status = ApplicationStatusSchema.parse(app.status);
  if (isApplicationReadOnly(status)) {
    return { kind: "read_only", status };
  }
  const row = db
    .select()
    .from(applicationFields)
    .where(
      and(
        eq(applicationFields.applicationId, input.applicationId),
        eq(applicationFields.fieldKey, input.fieldKey),
      ),
    )
    .get();
  if (!row) {
    return { kind: "not_found" };
  }
  const { field } = toApplicationField(row);
  if (input.value !== null) {
    const problem = describeAnswerMismatch(field, input.value);
    if (problem) {
      return { kind: "invalid", message: problem };
    }
  }
  const answer: FieldAnswer =
    input.value !== null
      ? { status: "ready", value: input.value, origin: "user" }
      : field.required
        ? UNRESOLVED_ANSWER
        : { status: "ready", value: null, origin: "user" };
  const now = new Date().toISOString();
  writeFieldAnswers(db, input.applicationId, new Map([[input.fieldKey, answer]]), now);
  db.update(applications)
    .set({ updatedAt: now })
    .where(eq(applications.id, input.applicationId))
    .run();
  return { kind: "updated", field: { ...toApplicationField(row), answer, updatedAt: now } };
}
