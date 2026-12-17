import { and, desc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { assistantMessages as messages } from "../db/schema.js";
export type Conversation = Pick<typeof messages.$inferSelect, "channel" | "chatId">;
export function remember(
  db: AppDatabase,
  chat: Conversation,
  role: "assistant" | "user",
  content: string,
  metadata: Record<string, unknown> = {},
  externalId?: string,
) {
  return (
    db
      .insert(messages)
      .values({
        channel: chat.channel,
        chatId: chat.chatId,
        role,
        content,
        metadata,
        externalId,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing()
      .run().changes > 0
  );
}
export function history(db: AppDatabase, chat: Conversation) {
  return db
    .select({ role: messages.role, content: messages.content, metadata: messages.metadata })
    .from(messages)
    .where(and(eq(messages.channel, chat.channel), eq(messages.chatId, chat.chatId)))
    .orderBy(desc(messages.id))
    .limit(16)
    .all()
    .reverse();
}
