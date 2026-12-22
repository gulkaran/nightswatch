import { afterEach, describe, expect, it } from "vitest";
import { mobileTokens } from "../db/schema.js";
import { openTestDatabase } from "../db/test-db.js";
import {
  authenticateMobileDevice,
  createMobilePairingCode,
  listPairedMobileDevices,
  pairMobileDevice,
  pairedMobileDeviceForToken,
  revokeMobileDevice,
} from "./pairing.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    cleanup();
  }
});

function createDb() {
  const handle = openTestDatabase();
  cleanups.push(() => handle.close());
  return handle;
}

describe("mobile pairing store", () => {
  it("generates a 10-minute code, pairs once case-insensitively, and stores only the token hash", () => {
    const { db } = createDb();
    const issuedAt = new Date("2026-12-22T02:00:00.000Z");
    const issued = createMobilePairingCode(db, issuedAt);
    expect(issued.code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(issued.expiresAt).toBe("2026-12-22T02:10:00.000Z");

    expect(pairMobileDevice(db, { code: "AAAA-AAAA", deviceName: "Wrong" }, issuedAt)).toBeNull();

    const typed = issued.code.toLowerCase().replace("-", " ");
    const pairedAt = new Date("2026-12-22T02:02:00.000Z");
    const paired = pairMobileDevice(db, { code: typed, deviceName: "Alex's iPhone" }, pairedAt);
    expect(paired).not.toBeNull();
    if (!paired) {
      throw new Error("expected pairing to succeed");
    }

    expect(paired.token).toMatch(/^nwm_/);
    expect(paired.device).toEqual({
      id: expect.stringMatching(/^mob-[a-f0-9-]{12}$/),
      deviceName: "Alex's iPhone",
      platform: "ios",
      pairedAt: pairedAt.toISOString(),
      lastUsedAt: null,
    });

    const storedRows = db.select().from(mobileTokens).all();
    expect(storedRows).toHaveLength(1);
    expect(storedRows[0]?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(storedRows[0]?.tokenHash).not.toBe(paired.token);

    expect(pairMobileDevice(db, { code: issued.code, deviceName: "Replay" }, pairedAt)).toBeNull();
  });

  it("rejects expired codes and replaces any prior unused code", () => {
    const { db } = createDb();
    const start = new Date("2026-12-22T02:00:00.000Z");
    const first = createMobilePairingCode(db, start);
    const second = createMobilePairingCode(db, new Date("2026-12-22T02:01:00.000Z"));

    expect(
      pairMobileDevice(
        db,
        { code: first.code, deviceName: "iPhone" },
        new Date("2026-12-22T02:02:00.000Z"),
      ),
    ).toBeNull();

    expect(
      pairMobileDevice(
        db,
        { code: second.code, deviceName: "iPhone" },
        new Date("2026-12-22T02:11:00.000Z"),
      ),
    ).toBeNull();
  });

  it("authenticates tokens, stamps lastUsedAt, lists devices in paired order, and revokes", () => {
    const { db } = createDb();
    const t1 = new Date("2026-12-22T02:00:00.000Z");
    const t2 = new Date("2026-12-22T02:05:00.000Z");
    const t3 = new Date("2026-12-22T02:08:00.000Z");

    const code1 = createMobilePairingCode(db, t1);
    const first = pairMobileDevice(
      db,
      { code: code1.code, deviceName: "iPhone 16 Pro", platform: "ios" },
      t1,
    );
    const code2 = createMobilePairingCode(db, t2);
    const second = pairMobileDevice(
      db,
      { code: code2.code, deviceName: "Pixel 9", platform: "android" },
      t2,
    );
    if (!first || !second) {
      throw new Error("expected both pairings to succeed");
    }

    expect(pairedMobileDeviceForToken(db, "")).toBeNull();
    expect(pairedMobileDeviceForToken(db, "nwm_bogus")).toBeNull();
    expect(pairedMobileDeviceForToken(db, first.token)).toEqual(first.device);

    const authenticated = authenticateMobileDevice(db, first.token, t3);
    expect(authenticated).toEqual({
      ...first.device,
      lastUsedAt: t3.toISOString(),
    });
    expect(authenticateMobileDevice(db, "nwm_bogus", t3)).toBeNull();

    expect(listPairedMobileDevices(db)).toEqual([
      { ...first.device, lastUsedAt: t3.toISOString() },
      second.device,
    ]);

    expect(revokeMobileDevice(db, "mob-does-not-exist")).toBe(false);
    expect(revokeMobileDevice(db, first.device.id)).toBe(true);
    expect(pairedMobileDeviceForToken(db, first.token)).toBeNull();
    expect(authenticateMobileDevice(db, first.token, t3)).toBeNull();
    expect(listPairedMobileDevices(db)).toEqual([second.device]);
  });
});
