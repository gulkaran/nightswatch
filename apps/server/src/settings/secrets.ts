import type { ConnectionSecretId, ConnectionSecretsResponse } from "@nightswatch/shared";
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
  const previous = db
    .select({ updatedAt: connectionSecrets.updatedAt })
    .from(connectionSecrets)
    .where(eq(connectionSecrets.id, id))
    .get();
  const updatedAt = new Date(
    Math.max(Date.now(), previous ? Date.parse(previous.updatedAt) + 1 : 0),
  ).toISOString();
  db.insert(connectionSecrets)
    .values({ id, value, updatedAt })
    .onConflictDoUpdate({ target: connectionSecrets.id, set: { value, updatedAt } })
    .run();
}

export function getConnectionSecretsStatus(db: AppDatabase): ConnectionSecretsResponse {
  const saved = new Map(
    db
      .select({ id: connectionSecrets.id, updatedAt: connectionSecrets.updatedAt })
      .from(connectionSecrets)
      .all()
      .map((row) => [row.id, row.updatedAt]),
  );
  return {
    connectionSecrets: {
      linq_api_key: saved.has("linq_api_key"),
      logo_dev: saved.has("logo_dev"),
      gmail_app_password: saved.has("gmail_app_password"),
    },
    logoVersion: saved.get("logo_dev") ?? "hunter",
  };
}
