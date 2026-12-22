import { z } from "zod";

const TimestampSchema = z.string().datetime({ offset: true });

export const MOBILE_API_VERSION = 1 as const;
export const MOBILE_PAIRING_SCHEME = "nightswatch" as const;

export const MobilePlatformSchema = z.enum(["ios", "android"]);
export type MobilePlatform = z.infer<typeof MobilePlatformSchema>;

export const MobilePairingCodeSchema = z.object({
  engineUrl: z.string().url().optional(),
  code: z.string().min(1),
  expiresAt: TimestampSchema,
});
export type MobilePairingCode = z.infer<typeof MobilePairingCodeSchema>;

export const PairMobileRequestSchema = z.object({
  code: z.string().trim().min(1).max(32),
  deviceName: z.string().trim().min(1).max(80),
  platform: MobilePlatformSchema.default("ios"),
});
export type PairMobileRequest = z.infer<typeof PairMobileRequestSchema>;

export const PairedMobileDeviceSchema = z.object({
  id: z.string().min(1),
  deviceName: z.string().min(1),
  platform: MobilePlatformSchema,
  pairedAt: TimestampSchema,
  lastUsedAt: TimestampSchema.nullable(),
});
export type PairedMobileDevice = z.infer<typeof PairedMobileDeviceSchema>;

export const PairMobileResponseSchema = z.object({
  engineUrl: z.string().url().optional(),
  token: z.string().min(1),
  device: PairedMobileDeviceSchema,
});
export type PairMobileResponse = z.infer<typeof PairMobileResponseSchema>;

export const PairedMobileDevicesResponseSchema = z.object({
  devices: z.array(PairedMobileDeviceSchema),
});
export type PairedMobileDevicesResponse = z.infer<typeof PairedMobileDevicesResponseSchema>;

export const MobileStatusResponseSchema = z.object({
  engineUrl: z.string().url().optional(),
  device: PairedMobileDeviceSchema,
});
export type MobileStatusResponse = z.infer<typeof MobileStatusResponseSchema>;

export function normalizeMobileServerOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const authority = trimmed.slice(parsed.protocol.length + 2).split(/[/?#]/, 1)[0] ?? "";
  if (parsed.username !== "" || parsed.password !== "" || authority.includes("@")) {
    return null;
  }

  if (!parsed.hostname || parsed.origin === "null") {
    return null;
  }

  return parsed.origin;
}

export function buildMobilePairingUrl(engineUrl: string, code: string): string {
  const origin = normalizeMobileServerOrigin(engineUrl);
  if (!origin) {
    throw new Error("Invalid mobile server URL");
  }
  const trimmedCode = code.trim();
  if (!trimmedCode) {
    throw new Error("Pairing code is required");
  }
  return `${MOBILE_PAIRING_SCHEME}://pair?url=${encodeURIComponent(origin)}&code=${encodeURIComponent(trimmedCode)}`;
}

export function parseMobilePairingUrl(raw: string): { engineUrl: string; code: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== `${MOBILE_PAIRING_SCHEME}:` ||
    parsed.host !== "pair" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.pathname !== "" && parsed.pathname !== "/")
  ) {
    return null;
  }

  const rawUrl = parsed.searchParams.get("url");
  const rawCode = parsed.searchParams.get("code");
  if (!rawUrl || !rawCode) {
    return null;
  }

  const engineUrl = normalizeMobileServerOrigin(rawUrl);
  const code = rawCode.trim();
  if (!engineUrl || !code) {
    return null;
  }

  return { engineUrl, code };
}
