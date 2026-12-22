import crypto from "node:crypto";
import {
  type MobilePairingCode,
  type MobilePlatform,
  type PairMobileResponse,
  type PairedMobileDevice,
  PairedMobileDeviceSchema,
} from "@nightswatch/shared";
import { asc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { mobilePairingCodes, mobileTokens } from "../db/schema.js";
import { generatePairingCode } from "../pairing-code.js";

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function toPairedMobileDevice(row: typeof mobileTokens.$inferSelect): PairedMobileDevice {
  return PairedMobileDeviceSchema.parse({
    id: row.id,
    deviceName: row.deviceName,
    platform: row.platform,
    pairedAt: row.pairedAt,
    lastUsedAt: row.lastUsedAt,
  });
}

export function createMobilePairingCode(
  db: AppDatabase,
  now: Date = new Date(),
): MobilePairingCode {
  const { code, expiresAt } = generatePairingCode(now);
  const row = {
    id: 1,
    codeHash: sha256(normalizeCode(code)),
    expiresAt,
    createdAt: now.toISOString(),
  };
  db.insert(mobilePairingCodes)
    .values(row)
    .onConflictDoUpdate({ target: mobilePairingCodes.id, set: row })
    .run();
  return { code, expiresAt };
}

export function pairMobileDevice(
  db: AppDatabase,
  input: { code: string; deviceName: string; platform?: MobilePlatform },
  now: Date = new Date(),
): PairMobileResponse | null {
  return db.transaction((tx) => {
    const pending = tx.select().from(mobilePairingCodes).get();
    const supplied = Buffer.from(sha256(normalizeCode(input.code)), "hex");
    const stored = pending ? Buffer.from(pending.codeHash, "hex") : null;
    if (
      !pending ||
      !stored ||
      Date.parse(pending.expiresAt) <= now.getTime() ||
      supplied.length !== stored.length ||
      !crypto.timingSafeEqual(supplied, stored)
    ) {
      return null;
    }
    tx.delete(mobilePairingCodes).run();
    const token = `nwm_${crypto.randomBytes(32).toString("base64url")}`;
    const row = {
      id: `mob-${crypto.randomUUID().slice(0, 12)}`,
      tokenHash: sha256(token),
      deviceName: input.deviceName,
      platform: input.platform ?? "ios",
      pairedAt: now.toISOString(),
      lastUsedAt: null,
    };
    tx.insert(mobileTokens).values(row).run();
    return { token, device: toPairedMobileDevice(row) };
  });
}

export function pairedMobileDeviceForToken(
  db: AppDatabase,
  token: string,
): PairedMobileDevice | null {
  if (!token) {
    return null;
  }
  const row = db
    .select()
    .from(mobileTokens)
    .where(eq(mobileTokens.tokenHash, sha256(token)))
    .get();
  return row ? toPairedMobileDevice(row) : null;
}

export function authenticateMobileDevice(
  db: AppDatabase,
  token: string,
  now: Date = new Date(),
): PairedMobileDevice | null {
  const paired = pairedMobileDeviceForToken(db, token);
  if (!paired) {
    return null;
  }
  const lastUsedAt = now.toISOString();
  db.update(mobileTokens).set({ lastUsedAt }).where(eq(mobileTokens.id, paired.id)).run();
  return { ...paired, lastUsedAt };
}

export function listPairedMobileDevices(db: AppDatabase): PairedMobileDevice[] {
  return db
    .select()
    .from(mobileTokens)
    .orderBy(asc(mobileTokens.pairedAt))
    .all()
    .map(toPairedMobileDevice);
}

export function revokeMobileDevice(db: AppDatabase, id: string): boolean {
  return db.delete(mobileTokens).where(eq(mobileTokens.id, id)).run().changes > 0;
}
