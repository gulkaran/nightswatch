import type { BoardHealth } from "@nightswatch/shared";
import { AtsRequestError } from "../ats/client.js";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

/** Consecutive transient failures tolerated before any cooldown applies. */
export const TRANSIENT_THRESHOLD = 3;
const BACKOFF_BASE_MS = 15 * MINUTE_MS;
const COOLDOWN_MAX_MS = 24 * HOUR_MS;

export type BoardFailure =
  | { readonly kind: "transient"; readonly error: string }
  | { readonly kind: "rate_limited"; readonly error: string; readonly retryAfterMs: number | null }
  | { readonly kind: "gone"; readonly error: string };

export type BoardPollResult =
  | {
      readonly kind: "succeeded";
      readonly listedCount: number;
      readonly notModified?: boolean;
      readonly partial?: boolean;
    }
  | { readonly kind: "failed"; readonly failure: BoardFailure };

/**
 * 404 or 410 on a listing means the board is gone. 429 means slow down. Everything
 * else (timeouts, network errors, 5xx, unparseable payloads) is assumed transient.
 */
export function classifyPollError(error: Error): BoardFailure {
  if (error instanceof AtsRequestError) {
    if (error.statusCode === 404 || error.statusCode === 410) {
      return { kind: "gone", error: error.message };
    }
    if (error.statusCode === 429) {
      return { kind: "rate_limited", error: error.message, retryAfterMs: error.retryAfterMs };
    }
  }
  return { kind: "transient", error: error.message };
}

function doublingMs(step: number): number {
  return Math.min(COOLDOWN_MAX_MS, BACKOFF_BASE_MS * 2 ** step);
}

export function cooldownMsFor(failure: BoardFailure, consecutiveFailures: number): number | null {
  switch (failure.kind) {
    case "transient":
      // Two blips cost nothing; the next poll retries. Then 15m, 30m, 1h, and so on to 24h.
      return consecutiveFailures < TRANSIENT_THRESHOLD
        ? null
        : doublingMs(consecutiveFailures - TRANSIENT_THRESHOLD);
    case "rate_limited": {
      // Back off at once. A zero/non-positive Retry-After (as Workable's WAF emits) must fall
      // back to exponential backoff so the scheduler never spins in an immediate retry loop.
      const effectiveDelay =
        failure.retryAfterMs !== null && failure.retryAfterMs > 0
          ? failure.retryAfterMs
          : doublingMs(consecutiveFailures - 1);
      return Math.min(COOLDOWN_MAX_MS, effectiveDelay);
    }
    case "gone":
      // A missing board rarely comes back soon. Retry daily so a restored board self-heals.
      return COOLDOWN_MAX_MS;
  }
}

export function applyPollResult(
  health: BoardHealth,
  result: BoardPollResult,
  now: Date,
): BoardHealth {
  const nowIso = now.toISOString();

  if (result.kind === "succeeded") {
    const unchanged = result.notModified === true;
    const preserveCount =
      unchanged || (result.partial === true && health.lastPostingCount !== null);
    return {
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastPolledAt: nowIso,
      lastSuccessAt: nowIso,
      lastYieldAt: unchanged
        ? health.lastYieldAt
        : result.listedCount > 0
          ? nowIso
          : health.lastYieldAt,
      lastPostingCount: preserveCount ? health.lastPostingCount : result.listedCount,
      lastError: null,
      lastFailureKind: null,
      goneFailures: 0,
      goneSince: null,
    };
  }

  const { failure } = result;
  const consecutiveFailures = health.consecutiveFailures + 1;
  const cooldownMs = cooldownMsFor(failure, consecutiveFailures);
  const gone = failure.kind === "gone";
  return {
    consecutiveFailures,
    cooldownUntil: cooldownMs === null ? null : new Date(now.getTime() + cooldownMs).toISOString(),
    lastPolledAt: nowIso,
    lastSuccessAt: health.lastSuccessAt,
    lastYieldAt: health.lastYieldAt,
    lastPostingCount: health.lastPostingCount,
    lastError: failure.error,
    lastFailureKind: failure.kind,
    goneFailures: gone ? health.goneFailures + 1 : 0,
    goneSince: gone ? (health.goneSince ?? nowIso) : null,
  };
}
