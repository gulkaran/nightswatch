import {
  ResumeChatAttachmentSchema,
  type ResumeChatTurn,
  ResumeChatTurnSchema,
  ResumeDiffHunkSchema,
  ResumeDocumentSchema,
} from "@nightswatch/shared";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "./client.js";
import { resumeChatTurns } from "./schema.js";

/** Committed Resume Composer turns of one application, oldest first. */
export function listResumeChatTurns(db: AppDatabase, applicationId: string): ResumeChatTurn[] {
  return db
    .select()
    .from(resumeChatTurns)
    .where(eq(resumeChatTurns.applicationId, applicationId))
    .orderBy(asc(resumeChatTurns.createdAt))
    .all()
    .map((row) =>
      ResumeChatTurnSchema.parse({
        id: row.id,
        applicationId: row.applicationId,
        instruction: row.instruction,
        attachments: z.array(ResumeChatAttachmentSchema).parse(JSON.parse(row.attachmentsJson)),
        reply: row.reply,
        changes: z.array(ResumeDiffHunkSchema).parse(JSON.parse(row.changesJson)),
        beforeResumeJson: ResumeDocumentSchema.parse(JSON.parse(row.beforeResumeJson)),
        provider: row.provider,
        model: row.model,
        createdAt: row.createdAt,
      }),
    );
}

export function insertResumeChatTurn(db: AppDatabase, turn: ResumeChatTurn): void {
  db.insert(resumeChatTurns)
    .values({
      id: turn.id,
      applicationId: turn.applicationId,
      instruction: turn.instruction,
      attachmentsJson: JSON.stringify(turn.attachments),
      reply: turn.reply,
      changesJson: JSON.stringify(turn.changes),
      beforeResumeJson: JSON.stringify(turn.beforeResumeJson),
      provider: turn.provider,
      model: turn.model,
      createdAt: turn.createdAt,
    })
    .run();
}

export function deleteResumeChatTurns(db: AppDatabase, applicationId: string): void {
  db.delete(resumeChatTurns).where(eq(resumeChatTurns.applicationId, applicationId)).run();
}
