import {
  type Board,
  type BoardPollRing,
  type BoardTarget,
  CompanySourceIdSchema,
  type SourceId,
} from "@nightswatch/shared";
import { and, eq, exists, gte, inArray, isNull, sql } from "drizzle-orm";
import type { PollMode, SourceAdapter } from "../ats/client.js";
import { SOURCE_ADAPTERS } from "../ats/registry.js";
import type { AppDatabase } from "../db/client.js";
import { boards, jobPostings } from "../db/schema.js";
import { CURATED_STARTER_BOARDS } from "./starter.js";

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const RECONCILE_INTERVAL_PEAK_MS = 12 * HOUR_MS;
export const RECONCILE_INTERVAL_OFFPEAK_MS = 8 * HOUR_MS;

const RING0_MATCH_WINDOW_MS = 30 * DAY_MS;
const RING1_ACTIVITY_WINDOW_MS = 14 * DAY_MS;
const RING2_YIELD_WINDOW_MS = 90 * DAY_MS;

const COMPANY_SOURCE_SET = new Set<string>(CompanySourceIdSchema.options);
const CURATED_KEYS = new Set<string>(
  CURATED_STARTER_BOARDS.map((b) => `${b.source}:${b.boardToken.toLowerCase()}`),
);

const ET_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  hour: "2-digit",
  hour12: false,
});

/** True during North American recruiting peak: Mon–Fri 09:00–17:59 America/New_York. */
export function isPeakBusinessHours(now: Date): boolean {
  const parts = ET_FORMATTER.formatToParts(now);
  const weekday = parts.find((p) => p.type === "weekday")?.value ?? "";
  const hourStr = parts.find((p) => p.type === "hour")?.value ?? "0";
  const hour = Number.parseInt(hourStr, 10) % 24;
  if (weekday === "Sat" || weekday === "Sun") {
    return false;
  }
  return hour >= 9 && hour < 18;
}

/** True for company career sites and curated starter boards that start in Ring 0. */
export function isDefaultRing0Target(target: Pick<BoardTarget, "source" | "boardToken">): boolean {
  return (
    COMPANY_SOURCE_SET.has(target.source) ||
    CURATED_KEYS.has(`${target.source}:${target.boardToken.toLowerCase()}`)
  );
}

/**
 * Target poll interval for a board based on its ring, source protocol cost, time of day,
 * and the user's base polling interval setting (default 15 minutes).
 */
export function boardPollIntervalMs(
  board: Pick<Board, "source" | "pollRing" | "pinned">,
  now: Date,
  baseIntervalMinutes = 15,
): number {
  const scale = Math.max(0.25, Math.min(4, baseIntervalMinutes / 15));
  const peak = isPeakBusinessHours(now);
  const effectiveRing: BoardPollRing = board.pinned ? 0 : board.pollRing;
  const adapterFloor = SOURCE_ADAPTERS[board.source].pollIntervalMs;

  let peakMs: number;
  if (effectiveRing === 0) {
    if (board.source === "ashby") {
      peakMs = 90 * SECOND_MS;
    } else if (board.source === "tesla") {
      peakMs = 30 * MINUTE_MS;
    } else if (
      board.source === "meta" ||
      board.source === "bloomberg" ||
      board.source === "ea" ||
      board.source === "intuit"
    ) {
      peakMs = 5 * MINUTE_MS;
    } else {
      peakMs = 2 * MINUTE_MS;
    }
    const interval = peak
      ? Math.round(peakMs * Math.min(2, Math.max(0.5, scale)))
      : Math.max(peakMs, Math.min(Math.max(peakMs, 5 * MINUTE_MS), Math.round(peakMs * 2)));
    return Math.max(adapterFloor, interval);
  }

  if (effectiveRing === 1) {
    peakMs = 10 * MINUTE_MS * scale;
  } else if (effectiveRing === 2) {
    peakMs = 45 * MINUTE_MS * scale;
  } else {
    peakMs = 6 * HOUR_MS * scale;
  }

  const adjusted = peak ? Math.round(peakMs) : Math.min(24 * HOUR_MS, Math.round(peakMs * 2.5));
  return Math.max(adapterFloor, adjusted);
}

/** Whether a board is due to be polled at `now`. */
export function isBoardDue(
  board: Pick<Board, "source" | "pollRing" | "pinned" | "lastPolledAt">,
  now: Date,
  options: { baseIntervalMinutes?: number; force?: boolean } = {},
): boolean {
  if (board.lastPolledAt === null) {
    return true;
  }
  const elapsedMs = now.getTime() - Date.parse(board.lastPolledAt);
  if (options.force) {
    return elapsedMs >= SOURCE_ADAPTERS[board.source].pollIntervalMs;
  }
  return elapsedMs >= boardPollIntervalMs(board, now, options.baseIntervalMinutes ?? 15);
}

/**
 * Decides whether a board poll should run lightweight newest-first `delta` discovery or a
 * full-catalog `reconcile` sweep (for closure proof and deep-page coverage).
 */
export function choosePollMode(
  board: Pick<Board, "source" | "lastReconciledAt" | "lastSuccessAt">,
  adapter: Pick<SourceAdapter, "supportsDeltaPoll">,
  now: Date,
): PollMode {
  if (!adapter.supportsDeltaPoll) {
    return "reconcile";
  }
  if (board.lastSuccessAt === null || board.lastReconciledAt === null) {
    return "reconcile";
  }
  const reconcileInterval = isPeakBusinessHours(now)
    ? RECONCILE_INTERVAL_PEAK_MS
    : RECONCILE_INTERVAL_OFFPEAK_MS;
  const elapsed = now.getTime() - Date.parse(board.lastReconciledAt);
  return elapsed >= reconcileInterval ? "reconcile" : "delta";
}

export interface RecomputeRingsSummary {
  ring0: number;
  ring1: number;
  ring2: number;
  ring3: number;
  updated: number;
}

/**
 * Assigns every active board to Ring 0..3 based on historical match signal and posting velocity:
 * - Ring 0: pinned, single-company sites, curated starters, or >=1 non-baselined passing match in 30d
 * - Ring 1: >=1 new posting in last 14d or never succeeded yet
 * - Ring 2: open postings / recent yield within 90d, 0 new in 14d
 * - Ring 3: 0 postings or dead >90d
 */
export function recomputeBoardRings(db: AppDatabase, now: Date): RecomputeRingsSummary {
  const matchCutoff = new Date(now.getTime() - RING0_MATCH_WINDOW_MS).toISOString();
  const activeCutoff = new Date(now.getTime() - RING1_ACTIVITY_WINDOW_MS).toISOString();
  const yieldCutoff = new Date(now.getTime() - RING2_YIELD_WINDOW_MS).toISOString();

  const matchedBoardIds = new Set(
    db
      .select({ boardId: jobPostings.boardId })
      .from(jobPostings)
      .where(
        and(
          eq(jobPostings.filterVerdict, "passed"),
          eq(jobPostings.baselined, false),
          sql`${jobPostings.discoveredAt} >= ${matchCutoff}`,
          sql`${jobPostings.boardId} IS NOT NULL`,
        ),
      )
      .groupBy(jobPostings.boardId)
      .all()
      .map((r) => r.boardId)
      .filter((id): id is string => id !== null),
  );

  const recentBoardIds = new Set(
    db
      .select({ id: boards.id })
      .from(boards)
      .where(
        and(
          eq(boards.status, "active"),
          exists(
            db
              .select({ one: sql`1` })
              .from(jobPostings)
              .where(
                and(
                  eq(jobPostings.boardId, boards.id),
                  isNull(jobPostings.closedAt),
                  gte(jobPostings.discoveredAt, activeCutoff),
                ),
              ),
          ),
        ),
      )
      .all()
      .map((r) => r.id),
  );

  const activeRows = db
    .select({
      id: boards.id,
      source: boards.source,
      boardToken: boards.boardToken,
      pinned: boards.pinned,
      pollRing: boards.pollRing,
      lastSuccessAt: boards.lastSuccessAt,
      lastYieldAt: boards.lastYieldAt,
      lastPostingCount: boards.lastPostingCount,
    })
    .from(boards)
    .where(eq(boards.status, "active"))
    .all();

  const updatesByRing: Record<BoardPollRing, string[]> = { 0: [], 1: [], 2: [], 3: [] };
  const counts: Record<BoardPollRing, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };

  for (const row of activeRows) {
    let nextRing: BoardPollRing;
    if (
      row.pinned ||
      isDefaultRing0Target({ source: row.source as SourceId, boardToken: row.boardToken }) ||
      matchedBoardIds.has(row.id)
    ) {
      nextRing = 0;
    } else if (row.lastSuccessAt === null || recentBoardIds.has(row.id)) {
      nextRing = 1;
    } else if (
      (row.lastPostingCount ?? 0) > 0 &&
      (row.lastYieldAt === null || row.lastYieldAt >= yieldCutoff)
    ) {
      nextRing = 2;
    } else {
      nextRing = 3;
    }
    counts[nextRing] += 1;
    if (row.pollRing !== nextRing) {
      updatesByRing[nextRing].push(row.id);
    }
  }

  let updated = 0;
  const nowIso = now.toISOString();
  db.transaction((tx) => {
    for (const ring of [0, 1, 2, 3] as const) {
      const ids = updatesByRing[ring];
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500);
        updated += tx
          .update(boards)
          .set({ pollRing: ring, updatedAt: nowIso })
          .where(inArray(boards.id, chunk))
          .run().changes;
      }
    }
  });

  return {
    ring0: counts[0],
    ring1: counts[1],
    ring2: counts[2],
    ring3: counts[3],
    updated,
  };
}

/**
 * Strips the tenant prefix (`host/site:reqId` -> `reqId`) used by `tenants/index.ts` so two
 * Oracle sites on the same host can be compared for requisition overlap.
 */
function oracleRequisitionId(externalId: string): string {
  const idx = externalId.lastIndexOf(":");
  return idx === -1 ? externalId : externalId.slice(idx + 1);
}

/**
 * Pauses redundant Oracle site aliases on the same host (`CX`, `CX_1`, `jobsearch`, ...) whose
 * open requisitions are a >=98% subset of a larger active site on the same host. Never pauses
 * pinned boards or boards with zero open postings.
 */
export function deduplicateOracleSubsetSites(db: AppDatabase, now: Date): number {
  const oracleBoards = db
    .select({
      id: boards.id,
      boardToken: boards.boardToken,
      pinned: boards.pinned,
      lastSuccessAt: boards.lastSuccessAt,
    })
    .from(boards)
    .where(and(eq(boards.source, "oracle"), eq(boards.status, "active")))
    .all();

  const byHost = new Map<string, typeof oracleBoards>();
  for (const board of oracleBoards) {
    const host = (board.boardToken.split("/")[0] ?? "").toLowerCase();
    if (!host) continue;
    const list = byHost.get(host) ?? [];
    list.push(board);
    byHost.set(host, list);
  }

  const toPause: string[] = [];
  for (const hostBoards of byHost.values()) {
    if (hostBoards.length < 2) continue;

    const boardIds = hostBoards.map((b) => b.id);
    const openRows = db
      .select({ boardId: jobPostings.boardId, externalId: jobPostings.externalId })
      .from(jobPostings)
      .where(and(inArray(jobPostings.boardId, boardIds), isNull(jobPostings.closedAt)))
      .all();

    const reqIdsByBoard = new Map<string, Set<string>>();
    for (const row of openRows) {
      if (!row.boardId) continue;
      let set = reqIdsByBoard.get(row.boardId);
      if (!set) {
        set = new Set();
        reqIdsByBoard.set(row.boardId, set);
      }
      set.add(oracleRequisitionId(row.externalId));
    }

    const ranked = hostBoards
      .map((b) => ({ board: b, reqIds: reqIdsByBoard.get(b.id) ?? new Set<string>() }))
      .filter((entry) => entry.reqIds.size > 0)
      .sort((a, b) => {
        if (b.reqIds.size !== a.reqIds.size) return b.reqIds.size - a.reqIds.size;
        if (a.board.pinned !== b.board.pinned) return a.board.pinned ? -1 : 1;
        return a.board.boardToken.length - b.board.boardToken.length;
      });

    const kept: Array<{ board: (typeof oracleBoards)[number]; reqIds: Set<string> }> = [];
    for (const candidate of ranked) {
      if (candidate.board.pinned) {
        kept.push(candidate);
        continue;
      }
      let isSubset = false;
      for (const superset of kept) {
        let overlap = 0;
        for (const id of candidate.reqIds) {
          if (superset.reqIds.has(id)) overlap += 1;
        }
        if (overlap / candidate.reqIds.size >= 0.98) {
          isSubset = true;
          break;
        }
      }
      if (isSubset) {
        toPause.push(candidate.board.id);
      } else {
        kept.push(candidate);
      }
    }
  }

  if (toPause.length === 0) return 0;
  const nowIso = now.toISOString();
  let paused = 0;
  db.transaction((tx) => {
    for (let i = 0; i < toPause.length; i += 500) {
      paused += tx
        .update(boards)
        .set({ status: "paused", updatedAt: nowIso })
        .where(inArray(boards.id, toPause.slice(i, i + 500)))
        .run().changes;
    }
  });
  return paused;
}
