import type { BoardHealth } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { applyPollResult, cooldownMsFor } from "./health.js";

const HOUR = 60 * 60 * 1000;
const NOW = new Date("2026-12-09T12:00:00.000Z");
const PRISTINE: BoardHealth = {
  consecutiveFailures: 0,
  cooldownUntil: null,
  lastPolledAt: null,
  lastSuccessAt: null,
  lastYieldAt: null,
  lastPostingCount: null,
  lastError: null,
};

describe("board cooldown backoff", () => {
  it("applies no cooldown below 3 failures, then 6h doubling capped at 24h", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 60].map(cooldownMsFor)).toEqual([
      null,
      null,
      null,
      6 * HOUR,
      12 * HOUR,
      24 * HOUR,
      24 * HOUR,
      24 * HOUR,
    ]);
  });

  it("enters cooldown on the third consecutive failure", () => {
    let health = PRISTINE;
    for (let i = 0; i < 2; i += 1) {
      health = applyPollResult(health, { kind: "failed", error: "HTTP 503" }, NOW);
    }
    expect(health.consecutiveFailures).toBe(2);
    expect(health.cooldownUntil).toBeNull();

    health = applyPollResult(health, { kind: "failed", error: "HTTP 503" }, NOW);
    expect(health).toMatchObject({
      consecutiveFailures: 3,
      cooldownUntil: "2026-12-09T18:00:00.000Z",
      lastPolledAt: NOW.toISOString(),
      lastError: "HTTP 503",
      lastSuccessAt: null,
    });
  });

  it("resets failures and cooldown on success and stamps yield only when postings were listed", () => {
    const failing: BoardHealth = {
      ...PRISTINE,
      consecutiveFailures: 4,
      cooldownUntil: "2026-12-09T11:00:00.000Z",
      lastError: "timeout",
      lastYieldAt: "2026-12-01T00:00:00.000Z",
    };

    const empty = applyPollResult(failing, { kind: "succeeded", listedCount: 0 }, NOW);
    expect(empty).toEqual({
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastPolledAt: NOW.toISOString(),
      lastSuccessAt: NOW.toISOString(),
      lastYieldAt: "2026-12-01T00:00:00.000Z",
      lastPostingCount: 0,
      lastError: null,
    });

    const yielding = applyPollResult(failing, { kind: "succeeded", listedCount: 7 }, NOW);
    expect(yielding.lastYieldAt).toBe(NOW.toISOString());
    expect(yielding.lastPostingCount).toBe(7);
  });
});
