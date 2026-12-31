import {
  AnswerChatChangeSchema,
  type AnswerChatTurn,
  AnswerChatTurnSchema,
  ResumeChatAttachmentSchema,
} from "@nightswatch/shared";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "./client.js";
import { answersChatTurns } from "./schema.js";

/** Committed Answers Composer turns of one application, oldest first. */
export function listAnswersChatTurns(db: AppDatabase, applicationId: string): AnswerChatTurn[] {
  return db
    .select()
    .from(answersChatTurns)
    .where(eq(answersChatTurns.applicationId, applicationId))
    .orderBy(asc(answersChatTurns.createdAt))
    .all()
    .map((row) =>
      AnswerChatTurnSchema.parse({
        id: row.id,
        applicationId: row.applicationId,
        instruction: row.instruction,
        targetFieldKey: row.targetFieldKey,
        attachments: z.array(ResumeChatAttachmentSchema).parse(JSON.parse(row.attachmentsJson)),
        reply: row.reply,
        changes: z.array(AnswerChatChangeSchema).parse(JSON.parse(row.changesJson)),
        provider: row.provider,
        model: row.model,
        createdAt: row.createdAt,
      }),
    );
}

export function insertAnswersChatTurn(db: AppDatabase, turn: AnswerChatTurn): void {
  db.insert(answersChatTurns)
    .values({
      id: turn.id,
      applicationId: turn.applicationId,
      instruction: turn.instruction,
      targetFieldKey: turn.targetFieldKey,
      attachmentsJson: JSON.stringify(turn.attachments),
      reply: turn.reply,
      changesJson: JSON.stringify(turn.changes),
      provider: turn.provider,
      model: turn.model,
      createdAt: turn.createdAt,
    })
    .run();
}
