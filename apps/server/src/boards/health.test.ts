import { type Board, type BoardHealth, BoardHealthSchema } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { AtsRequestError, parseRetryAfterMs } from "../ats/client.js";
import { type BoardFailure, applyPollResult, classifyPollError, cooldownMsFor } from "./health.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOW = new Date("2026-12-09T12:00:00.000Z");
const PRISTINE: BoardHealth = {
  consecutiveFailures: 0,
  cooldownUntil: null,
  lastPolledAt: null,
  lastSuccessAt: null,
  lastYieldAt: null,
  lastPostingCount: null,
  lastError: null,
  lastFailureKind: null,
  goneFailures: 0,
  goneSince: null,
};

const transient: BoardFailure = { kind: "transient", error: "HTTP 503" };
const gone: BoardFailure = { kind: "gone", error: "HTTP 404" };

function httpError(status: number | null, retryAfterMs: number | null = null): AtsRequestError {
  return new AtsRequestError("greenhouse", "https://example.test", status, "failed", retryAfterMs);
}

describe("board failure classification", () => {
  it("maps listing 404 and 410 to gone, 429 to rate_limited, and the rest to transient", () => {
    expect(classifyPollError(httpError(404)).kind).toBe("gone");
    expect(classifyPollError(httpError(410)).kind).toBe("gone");
    expect(classifyPollError(httpError(429, 90_000))).toMatchObject({
      kind: "rate_limited",
      retryAfterMs: 90_000,
    });
    expect(classifyPollError(httpError(503)).kind).toBe("transient");
    expect(classifyPollError(httpError(null)).kind).toBe("transient");
    expect(classifyPollError(httpError(200)).kind).toBe("transient");
    expect(classifyPollError(new Error("aborted due to timeout")).kind).toBe("transient");
  });

  it("parses Retry-After as seconds or an HTTP date", () => {
    expect(parseRetryAfterMs("120", NOW)).toBe(120_000);
    expect(parseRetryAfterMs("Wed, 09 Dec 2026 12:05:00 GMT", NOW)).toBe(5 * MINUTE);
    expect(parseRetryAfterMs(null, NOW)).toBeNull();
    expect(parseRetryAfterMs("soon", NOW)).toBeNull();
  });
});

describe("board cooldown backoff", () => {
  it("ignores 2 transient failures, then backs off 15m doubling to a 24h cap", () => {
    expect([1, 2, 3, 4, 5, 6, 9, 60].map((f) => cooldownMsFor(transient, f))).toEqual([
      null,
      null,
      15 * MINUTE,
      30 * MINUTE,
      HOUR,
      2 * HOUR,
      16 * HOUR,
      24 * HOUR,
    ]);
  });

  it("cools a rate-limited board at once, preferring Retry-After", () => {
    expect(cooldownMsFor({ kind: "rate_limited", error: "429", retryAfterMs: 90_000 }, 1)).toBe(
      90_000,
    );
    expect(cooldownMsFor({ kind: "rate_limited", error: "429", retryAfterMs: 48 * HOUR }, 1)).toBe(
      24 * HOUR,
    );
    expect(
      [1, 2, 3].map((f) =>
        cooldownMsFor({ kind: "rate_limited", error: "429", retryAfterMs: null }, f),
      ),
    ).toEqual([15 * MINUTE, 30 * MINUTE, HOUR]);
    // Zero Retry-After must not produce an immediate 0ms retry storm.
    expect(
      [1, 2].map((f) => cooldownMsFor({ kind: "rate_limited", error: "429", retryAfterMs: 0 }, f)),
    ).toEqual([15 * MINUTE, 30 * MINUTE]);
  });

  it("counts a gone streak from its first 404 and resets it on any other result", () => {
    const later = new Date(NOW.getTime() + 24 * HOUR);
    let health = applyPollResult(PRISTINE, { kind: "failed", failure: gone }, NOW);
    expect(health).toMatchObject({
      consecutiveFailures: 1,
      cooldownUntil: "2026-12-10T12:00:00.000Z",
      lastError: "HTTP 404",
      lastFailureKind: "gone",
    });

    health = applyPollResult(health, { kind: "failed", failure: gone }, later);
    expect(health).toMatchObject({ goneFailures: 2, goneSince: NOW.toISOString() });

    const blip = applyPollResult(health, { kind: "failed", failure: transient }, later);
    expect(blip).toMatchObject({ consecutiveFailures: 3, goneFailures: 0, goneSince: null });

    const back = applyPollResult(health, { kind: "succeeded", listedCount: 3 }, later);
    expect(back).toMatchObject({ goneFailures: 0, goneSince: null });
  });

  it("enters cooldown on the third consecutive transient failure", () => {
    let health = PRISTINE;
    for (let i = 0; i < 2; i += 1) {
      health = applyPollResult(health, { kind: "failed", failure: transient }, NOW);
    }
    expect(health.cooldownUntil).toBeNull();
    expect(health.lastFailureKind).toBe("transient");

    health = applyPollResult(health, { kind: "failed", failure: transient }, NOW);
    expect(health).toMatchObject({
      consecutiveFailures: 3,
      cooldownUntil: "2026-12-09T12:15:00.000Z",
      lastPolledAt: NOW.toISOString(),
      lastSuccessAt: null,
    });
  });

  it("resets failures, cooldown, and the failure kind on success", () => {
    const failing: BoardHealth = {
      ...PRISTINE,
      consecutiveFailures: 4,
      cooldownUntil: "2026-12-09T11:00:00.000Z",
      lastError: "timeout",
      lastFailureKind: "transient",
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
      lastFailureKind: null,
      goneFailures: 0,
      goneSince: null,
    });

    const yielding = applyPollResult(failing, { kind: "succeeded", listedCount: 7 }, NOW);
    expect(yielding.lastYieldAt).toBe(NOW.toISOString());
  });

  it("returns strictly BoardHealthSchema keys when given a full Board object", () => {
    const board: Board = {
      id: "board-greenhouse-acme",
      source: "greenhouse",
      boardToken: "acme",
      company: "Acme Corp",
      companyLogoUrl: "https://acme.example/logo.png",
      status: "active",
      discoverySource: "manual",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-08T00:00:00.000Z",
      consecutiveFailures: 1,
      cooldownUntil: null,
      lastPolledAt: "2026-12-08T12:00:00.000Z",
      lastSuccessAt: "2026-12-07T12:00:00.000Z",
      lastYieldAt: "2026-12-06T12:00:00.000Z",
      lastPostingCount: 42,
      lastError: "HTTP 503",
      lastFailureKind: "transient",
      goneFailures: 0,
      goneSince: null,
      etag: null,
      lastModified: null,
      lastReconciledAt: null,
      pollRing: 1,
      pinned: false,
    };
    const expectedKeys = Object.keys(BoardHealthSchema.shape).sort();

    const failed = applyPollResult(board, { kind: "failed", failure: transient }, NOW);
    expect(Object.keys(failed).sort()).toEqual(expectedKeys);
    expect(failed.lastSuccessAt).toBe(board.lastSuccessAt);
    expect(failed.lastYieldAt).toBe(board.lastYieldAt);
    expect(failed.lastPostingCount).toBe(board.lastPostingCount);

    const succeeded = applyPollResult(board, { kind: "succeeded", listedCount: 5 }, NOW);
    expect(Object.keys(succeeded).sort()).toEqual(expectedKeys);

    // Partial delta polls preserve the full reconciled count while refreshing timestamps.
    const partial = applyPollResult(
      board,
      { kind: "succeeded", listedCount: 20, partial: true },
      NOW,
    );
    expect(partial.lastPostingCount).toBe(42);
    expect(partial.lastYieldAt).toBe(NOW.toISOString());
  });
});
