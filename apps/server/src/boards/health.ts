import type { BoardHealth } from "@nightswatch/shared";

const HOUR_MS = 60 * 60 * 1000;

/** Consecutive failures tolerated before any cooldown applies. */
export const COOLDOWN_THRESHOLD = 3;
const COOLDOWN_BASE_MS = 6 * HOUR_MS;
const COOLDOWN_MAX_MS = 24 * HOUR_MS;

/**
 * Below the threshold the next scheduled poll is the retry. From the threshold on,
 * back off 6h * 2^(failures - 3), capped at 24h so a dead board still retries daily.
 */
export function cooldownMsFor(consecutiveFailures: number): number | null {
  if (consecutiveFailures < COOLDOWN_THRESHOLD) {
    return null;
  }
  return Math.min(
    COOLDOWN_MAX_MS,
    COOLDOWN_BASE_MS * 2 ** (consecutiveFailures - COOLDOWN_THRESHOLD),
  );
}

export type BoardPollResult =
  | { readonly kind: "succeeded"; readonly listedCount: number }
  | { readonly kind: "failed"; readonly error: string };

export function applyPollResult(
  health: BoardHealth,
  result: BoardPollResult,
  now: Date,
): BoardHealth {
  const nowIso = now.toISOString();

  if (result.kind === "succeeded") {
    return {
      consecutiveFailures: 0,
      cooldownUntil: null,
      lastPolledAt: nowIso,
      lastSuccessAt: nowIso,
      lastYieldAt: result.listedCount > 0 ? nowIso : health.lastYieldAt,
      lastPostingCount: result.listedCount,
      lastError: null,
    };
  }

  const consecutiveFailures = health.consecutiveFailures + 1;
  const cooldownMs = cooldownMsFor(consecutiveFailures);
  return {
    ...health,
    consecutiveFailures,
    cooldownUntil: cooldownMs === null ? null : new Date(now.getTime() + cooldownMs).toISOString(),
    lastPolledAt: nowIso,
    lastError: result.error,
  };
}
