import { randomBytes } from "node:crypto";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generatePairingCode(now = new Date()) {
  const symbols = Array.from(randomBytes(8), (byte) => alphabet[byte % alphabet.length]).join("");
  return {
    code: `${symbols.slice(0, 4)}-${symbols.slice(4)}`,
    expiresAt: new Date(now.getTime() + 10 * 60_000).toISOString(),
  };
}
