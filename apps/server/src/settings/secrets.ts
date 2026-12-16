import type { ConnectionSecretId, ConnectionSecretsStatus } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { connectionSecrets } from "../db/schema.js";

export function getConnectionSecret(db: AppDatabase, id: ConnectionSecretId): string | null {
  const row = db
    .select({ value: connectionSecrets.value })
    .from(connectionSecrets)
    .where(eq(connectionSecrets.id, id))
    .get();
  return row?.value ?? null;
}

/** Saves the secret, or deletes it when `value` is null. */
export function setConnectionSecret(
  db: AppDatabase,
  id: ConnectionSecretId,
  value: string | null,
): void {
  if (value === null) {
    db.delete(connectionSecrets).where(eq(connectionSecrets.id, id)).run();
    return;
  }
  const updatedAt = new Date().toISOString();
  db.insert(connectionSecrets)
    .values({ id, value, updatedAt })
    .onConflictDoUpdate({ target: connectionSecrets.id, set: { value, updatedAt } })
    .run();
}

export function getConnectionSecretsStatus(db: AppDatabase): ConnectionSecretsStatus {
  const saved = new Set(
    db
      .select({ id: connectionSecrets.id })
      .from(connectionSecrets)
      .all()
      .map((row) => row.id),
  );
  return {
    logo_dev: saved.has("logo_dev"),
    gmail_app_password: saved.has("gmail_app_password"),
  };
}
