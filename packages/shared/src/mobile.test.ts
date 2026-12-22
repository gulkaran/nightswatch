import { describe, expect, it } from "vitest";
import {
  MOBILE_API_VERSION,
  MOBILE_PAIRING_SCHEME,
  MobilePairingCodeSchema,
  MobilePlatformSchema,
  MobileStatusResponseSchema,
  PairMobileRequestSchema,
  PairMobileResponseSchema,
  PairedMobileDeviceSchema,
  PairedMobileDevicesResponseSchema,
  buildMobilePairingUrl,
  normalizeMobileServerOrigin,
  parseMobilePairingUrl,
} from "./mobile.js";

const NOW = "2026-12-22T02:40:00.000Z";

describe("mobile schemas", () => {
  it("exports mobile constants and platform enum", () => {
    expect(MOBILE_API_VERSION).toBe(1);
    expect(MOBILE_PAIRING_SCHEME).toBe("nightswatch");
    expect(MobilePlatformSchema.parse("ios")).toBe("ios");
    expect(MobilePlatformSchema.parse("android")).toBe("android");
    expect(MobilePlatformSchema.safeParse("macos").success).toBe(false);
  });

  it("trims PairMobileRequest fields and defaults platform to ios", () => {
    expect(
      PairMobileRequestSchema.parse({
        code: "  ABCD-EFGH  ",
        deviceName: "  Alex's iPhone  ",
      }),
    ).toEqual({
      code: "ABCD-EFGH",
      deviceName: "Alex's iPhone",
      platform: "ios",
    });

    expect(
      PairMobileRequestSchema.parse({
        code: "ABCD-EFGH",
        deviceName: "Pixel 9",
        platform: "android",
      }).platform,
    ).toBe("android");

    expect(PairMobileRequestSchema.safeParse({ code: "   ", deviceName: "iPhone" }).success).toBe(
      false,
    );
    expect(
      PairMobileRequestSchema.safeParse({ code: "ABCD-EFGH", deviceName: " ".repeat(5) }).success,
    ).toBe(false);
    expect(
      PairMobileRequestSchema.safeParse({ code: "A".repeat(33), deviceName: "iPhone" }).success,
    ).toBe(false);
    expect(
      PairMobileRequestSchema.safeParse({ code: "ABCD-EFGH", deviceName: "x".repeat(81) }).success,
    ).toBe(false);
  });

  it("validates pairing code, paired device, pair response, list, and status schemas", () => {
    const pairingCode = MobilePairingCodeSchema.parse({
      engineUrl: "https://mac.tailnet.ts.net",
      code: "ABCD-EFGH",
      expiresAt: NOW,
    });
    expect(pairingCode.engineUrl).toBe("https://mac.tailnet.ts.net");
    expect(MobilePairingCodeSchema.parse({ code: "ABCD-EFGH", expiresAt: NOW }).engineUrl).toBe(
      undefined,
    );

    const device = PairedMobileDeviceSchema.parse({
      id: "mob-123456789abc",
      deviceName: "Alex's iPhone",
      platform: "ios",
      pairedAt: NOW,
      lastUsedAt: null,
    });

    expect(
      PairMobileResponseSchema.parse({
        engineUrl: "http://127.0.0.1:3000",
        token: "nwm_secret",
        device,
      }),
    ).toMatchObject({ token: "nwm_secret", device });

    expect(PairedMobileDevicesResponseSchema.parse({ devices: [device] }).devices).toHaveLength(1);
    expect(MobileStatusResponseSchema.parse({ device }).device).toEqual(device);
  });
});

describe("mobile server URL helpers", () => {
  it("normalizes valid http and https origins and strips trailing paths, queries, and hashes", () => {
    expect(normalizeMobileServerOrigin("https://Mac.Tailnet.ts.net:443/path?x=1#top")).toBe(
      "https://mac.tailnet.ts.net",
    );
    expect(normalizeMobileServerOrigin("  http://127.0.0.1:3000/  ")).toBe("http://127.0.0.1:3000");
    expect(normalizeMobileServerOrigin("http://example.com:80/api")).toBe("http://example.com");
    expect(normalizeMobileServerOrigin("http://[::1]:3000/foo")).toBe("http://[::1]:3000");
  });

  it("rejects non-http(s) protocols, invalid URLs, and embedded credentials", () => {
    for (const bad of [
      "",
      "   ",
      "mac.tailnet.ts.net",
      "ftp://example.com",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "nightswatch://pair?url=https://example.com&code=ABCD-EFGH",
      "https://user:pass@example.com",
      "https://user@example.com",
      "https://@example.com",
      "https://:@example.com",
      "http://",
      "http://127.0.0.1:99999",
    ]) {
      expect(normalizeMobileServerOrigin(bad)).toBeNull();
    }
  });

  it("builds and parses canonical pairing URLs", () => {
    const built = buildMobilePairingUrl("https://Mac.Tailnet.ts.net:443/settings/", "  ABCD-EFGH ");
    expect(built).toBe("nightswatch://pair?url=https%3A%2F%2Fmac.tailnet.ts.net&code=ABCD-EFGH");
    expect(parseMobilePairingUrl(built)).toEqual({
      engineUrl: "https://mac.tailnet.ts.net",
      code: "ABCD-EFGH",
    });

    const withSpace = buildMobilePairingUrl("http://127.0.0.1:3000/", "ABCD EFGH");
    expect(withSpace).toBe("nightswatch://pair?url=http%3A%2F%2F127.0.0.1%3A3000&code=ABCD%20EFGH");
    expect(parseMobilePairingUrl(withSpace)).toEqual({
      engineUrl: "http://127.0.0.1:3000",
      code: "ABCD EFGH",
    });
  });

  it("throws when building a pairing URL with an invalid origin or blank code", () => {
    expect(() => buildMobilePairingUrl("ftp://example.com", "ABCD-EFGH")).toThrow();
    expect(() => buildMobilePairingUrl("https://user:pass@example.com", "ABCD-EFGH")).toThrow();
    expect(() => buildMobilePairingUrl("https://example.com", "   ")).toThrow();
  });

  it("rejects malformed, wrong-scheme, credentialed, or incomplete pairing URLs", () => {
    for (const bad of [
      "",
      "not a url",
      "https://pair?url=https%3A%2F%2Fexample.com&code=ABCD-EFGH",
      "nightswatch://other?url=https%3A%2F%2Fexample.com&code=ABCD-EFGH",
      "nightswatch://pair:8080?url=https%3A%2F%2Fexample.com&code=ABCD-EFGH",
      "nightswatch://user@pair?url=https%3A%2F%2Fexample.com&code=ABCD-EFGH",
      "nightswatch://pair/extra?url=https%3A%2F%2Fexample.com&code=ABCD-EFGH",
      "nightswatch://pair?url=https%3A%2F%2Fexample.com",
      "nightswatch://pair?code=ABCD-EFGH",
      "nightswatch://pair?url=https%3A%2F%2Fexample.com&code=%20%20",
      "nightswatch://pair?url=javascript%3Aalert(1)&code=ABCD-EFGH",
      "nightswatch://pair?url=https%3A%2F%2Fuser%3Apass%40example.com&code=ABCD-EFGH",
    ]) {
      expect(parseMobilePairingUrl(bad)).toBeNull();
    }

    expect(
      parseMobilePairingUrl(
        "nightswatch://pair/?url=https%3A%2F%2Fexample.com%2Ffoo&code=%20ABCD-EFGH%20",
      ),
    ).toEqual({
      engineUrl: "https://example.com",
      code: "ABCD-EFGH",
    });
  });
});
