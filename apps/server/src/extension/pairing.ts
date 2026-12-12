import crypto from "node:crypto";
import {
  type ExtensionPairingCode,
  type PairExtensionResponse,
  type PairedExtension,
  PairedExtensionSchema,
} from "@nightswatch/shared";
import { asc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { extensionPairingCodes, extensionTokens } from "../db/schema.js";

export const PAIRING_CODE_TTL_MS = 10 * 60_000;

/** Unambiguous when read off a screen: no 0, O, 1, or I. 32 symbols, 5 bits each. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

/** Case and separators don't matter: `abcd efgh` and `ABCD-EFGH` are the same code. */
function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function toPairedExtension(row: typeof extensionTokens.$inferSelect): PairedExtension {
  return PairedExtensionSchema.parse({
    id: row.id,
    deviceName: row.deviceName,
    pairedAt: row.pairedAt,
    lastUsedAt: row.lastUsedAt,
  });
}

/** Issues a fresh pairing code, replacing any code shown before. */
export function createPairingCode(db: AppDatabase, now: Date = new Date()): ExtensionPairingCode {
  const symbols = Array.from(
    crypto.randomBytes(CODE_LENGTH),
    (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length],
  ).join("");
  const code = `${symbols.slice(0, 4)}-${symbols.slice(4)}`;
  const row = {
    id: 1,
    codeHash: sha256(symbols),
    expiresAt: new Date(now.getTime() + PAIRING_CODE_TTL_MS).toISOString(),
    createdAt: now.toISOString(),
  };
  db.insert(extensionPairingCodes)
    .values(row)
    .onConflictDoUpdate({ target: extensionPairingCodes.id, set: row })
    .run();
  return { code, expiresAt: row.expiresAt };
}

/**
 * Trades the current pairing code for a long-lived extension token. The code works once and
 * only before it expires. Null when the code is wrong, used, or expired.
 */
export function pairExtension(
  db: AppDatabase,
  input: { code: string; deviceName: string },
  now: Date = new Date(),
): PairExtensionResponse | null {
  return db.transaction((tx) => {
    const pending = tx.select().from(extensionPairingCodes).get();
    const supplied = Buffer.from(sha256(normalizeCode(input.code)), "hex");
    if (
      !pending ||
      Date.parse(pending.expiresAt) <= now.getTime() ||
      !crypto.timingSafeEqual(supplied, Buffer.from(pending.codeHash, "hex"))
    ) {
      return null;
    }
    tx.delete(extensionPairingCodes).run();
    const token = `nwx_${crypto.randomBytes(32).toString("base64url")}`;
    const row = {
      id: `ext-${crypto.randomUUID().slice(0, 12)}`,
      tokenHash: sha256(token),
      deviceName: input.deviceName,
      pairedAt: now.toISOString(),
      lastUsedAt: null,
    };
    tx.insert(extensionTokens).values(row).run();
    return { token, extension: toPairedExtension(row) };
  });
}

/** The paired browser a token belongs to. Null for an unknown or revoked token. */
export function pairedExtensionForToken(db: AppDatabase, token: string): PairedExtension | null {
  const row = db
    .select()
    .from(extensionTokens)
    .where(eq(extensionTokens.tokenHash, sha256(token)))
    .get();
  return row ? toPairedExtension(row) : null;
}

/** The paired browser a token belongs to, recording the use. Null for an unknown token. */
export function authenticateExtension(
  db: AppDatabase,
  token: string,
  now: Date = new Date(),
): PairedExtension | null {
  const paired = pairedExtensionForToken(db, token);
  if (!paired) {
    return null;
  }
  const lastUsedAt = now.toISOString();
  db.update(extensionTokens).set({ lastUsedAt }).where(eq(extensionTokens.id, paired.id)).run();
  return { ...paired, lastUsedAt };
}

export function listPairedExtensions(db: AppDatabase): PairedExtension[] {
  return db
    .select()
    .from(extensionTokens)
    .orderBy(asc(extensionTokens.pairedAt))
    .all()
    .map(toPairedExtension);
}

/** Deletes a paired browser's token, which stops working at once. False when there is none. */
export function revokeExtension(db: AppDatabase, id: string): boolean {
  return db.delete(extensionTokens).where(eq(extensionTokens.id, id)).run().changes > 0;
}
