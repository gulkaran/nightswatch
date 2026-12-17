import { randomUUID } from "node:crypto";
import {
  ApplicationStatusSchema,
  type ChatMessage,
  ChatMessageSchema,
  type FieldAnswer,
  type ReviseFieldRequest,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { and, eq, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields, writeFieldAnswers } from "../db/fields-repo.js";
import { applications, chatMessages } from "../db/schema.js";
import { reviseAnswerText } from "../prepare/draft-answers.js";
import { isGovernmentIdField } from "../prepare/profile-answers.js";
import {
  type PrepareDependencies,
  draftConfiguration,
  publishApplicationState,
  refreshPreparedNeedsInput,
} from "../prepare/run.js";

export function fieldChat(db: AppDatabase, applicationId: string, fieldKey: string): ChatMessage[] {
  return db
    .select()
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.applicationId, applicationId),
        eq(chatMessages.section, "answers"),
        eq(chatMessages.fieldKey, fieldKey),
      ),
    )
    .orderBy(chatMessages.createdAt, sql`rowid`)
    .all()
    .map((row) => ChatMessageSchema.parse(row));
}

export async function reviseField(
  deps: PrepareDependencies,
  applicationId: string,
  fieldKey: string,
  request: ReviseFieldRequest,
) {
  const { db } = deps;
  const lookup = () =>
    listApplicationFields(db, applicationId).find((entry) => entry.field.key === fieldKey);
  const original = lookup();
  if (!original) return { error: "Field not found", status: 404 } as const;
  const { field } = original;
  if ((field.kind !== "text" && field.kind !== "textarea") || isGovernmentIdField(field)) {
    return { error: "Only non-private text answers can be revised", status: 400 } as const;
  }
  const messages = fieldChat(db, applicationId, fieldKey);
  const text = await reviseAnswerText(draftConfiguration(deps, applicationId), {
    ...request,
    fieldLabel: request.fieldLabel ?? field.label,
    fieldKey,
    messages,
  });
  const answer: FieldAnswer = { status: "ready", origin: "ai", value: { kind: "text", text } };
  const saved = db.transaction(() => {
    const app = db
      .select({ status: applications.status })
      .from(applications)
      .where(eq(applications.id, applicationId))
      .get();
    if (
      !app ||
      isApplicationReadOnly(ApplicationStatusSchema.parse(app.status)) ||
      lookup()?.updatedAt !== original.updatedAt
    )
      return false;
    const now = new Date().toISOString();
    const scope = { applicationId, section: "answers", fieldKey, createdAt: now };
    db.insert(chatMessages)
      .values([
        { ...scope, id: randomUUID(), role: "user", content: request.instruction },
        { ...scope, id: randomUUID(), role: "assistant", content: text },
      ])
      .run();
    writeFieldAnswers(db, applicationId, new Map([[fieldKey, answer]]), now);
    db.update(applications).set({ updatedAt: now }).where(eq(applications.id, applicationId)).run();
    refreshPreparedNeedsInput(db, applicationId);
    return true;
  });
  if (!saved)
    return { error: "Application or answer changed during revision", status: 409 } as const;
  publishApplicationState(deps, applicationId);
  return { text, answer, messages: fieldChat(db, applicationId, fieldKey) };
}
