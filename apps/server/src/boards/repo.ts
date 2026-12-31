import {
  type Board,
  type BoardDiscoverySource,
  type BoardHealth,
  type BoardListQuery,
  type BoardPollRing,
  BoardSchema,
  type BoardSourceCounts,
  type BoardStatus,
  type BoardTarget,
  type SourceId,
  SourceIdSchema,
} from "@nightswatch/shared";
import { type SQL, and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { AppDatabase, SqliteDatabase } from "../db/client.js";
import { boards, jobPostings } from "../db/schema.js";
import {
  BOARD_GONE_MIN_FAILURES,
  CHRONIC_BOARD_WINDOW_MS,
  SIBLING_HEALTHY_WINDOW_MS,
  boardSafetyNetReason,
  closeBoardPostings,
} from "../postings/lifecycle.js";
import { type BoardPollResult, applyPollResult } from "./health.js";
import { isDefaultRing0Target } from "./rings.js";
import { getStarterBoards } from "./starter.js";

/** Stored postings with an empty body are re-fetched for this long after discovery. */
export const HYDRATION_RETRY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

type BoardRow = typeof boards.$inferSelect;

export class BoardConflictError extends Error {
  constructor(source: SourceId, boardToken: string) {
    super(`Board already exists: ${source}/${boardToken}`);
    this.name = "BoardConflictError";
  }
}

export function boardIdFor(source: SourceId, boardToken: string): string {
  return `board-${source}-${boardToken.trim().toLowerCase()}`;
}

function rowToBoard(row: BoardRow): Board {
  return BoardSchema.parse(row);
}

function rowToBoardUnchecked(row: BoardRow): Board {
  return row as Board;
}

/** Boards matching a token or company search, with the match count before `limit`. */
export function searchBoards(
  db: AppDatabase,
  query: BoardListQuery,
): { boards: Board[]; total: number } {
  const conditions: SQL[] = [];
  if (query.status) {
    conditions.push(eq(boards.status, query.status));
  }
  if (query.q) {
    const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    conditions.push(
      or(
        sql`${boards.boardToken} LIKE ${pattern} ESCAPE '\\'`,
        sql`${boards.company} LIKE ${pattern} ESCAPE '\\'`,
      ) as SQL,
    );
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const total =
    db.select({ count: sql<number>`count(*)` }).from(boards).where(where).get()?.count ?? 0;
  const ordered = db
    .select()
    .from(boards)
    .where(where)
    .orderBy(boards.source, boards.boardToken)
    .$dynamic();
  const rows = (query.limit === undefined ? ordered : ordered.limit(query.limit)).all();
  return { boards: rows.map(rowToBoard), total };
}

/** Per-source catalog counts. Every source appears, even with no boards. */
export function summarizeBoards(db: AppDatabase, now: Date): BoardSourceCounts[] {
  const nowIso = now.toISOString();
  const rows = db
    .select({
      source: boards.source,
      active: sql<number>`sum(${boards.status} = 'active' and (${boards.cooldownUntil} is null or ${boards.cooldownUntil} <= ${nowIso}))`,
      coolingDown: sql<number>`sum(${boards.status} = 'active' and ${boards.cooldownUntil} > ${nowIso})`,
      paused: sql<number>`sum(${boards.status} = 'paused')`,
      retired: sql<number>`sum(${boards.status} = 'retired')`,
    })
    .from(boards)
    .groupBy(boards.source)
    .all();
  return SourceIdSchema.options.map((source) => {
    const row = rows.find((candidate) => candidate.source === source);
    return {
      source,
      active: row?.active ?? 0,
      coolingDown: row?.coolingDown ?? 0,
      paused: row?.paused ?? 0,
      retired: row?.retired ?? 0,
    };
  });
}

/** Lowercased tokens of every board of a source in any status, retired included. */
export function knownBoardTokens(db: AppDatabase, source: SourceId): Set<string> {
  const rows = db
    .select({ boardToken: boards.boardToken })
    .from(boards)
    .where(eq(boards.source, source))
    .all();
  return new Set(rows.map((row) => row.boardToken.toLowerCase()));
}

export function getBoard(db: AppDatabase, id: string): Board | null {
  const row = db.select().from(boards).where(eq(boards.id, id)).get();
  return row ? rowToBoard(row) : null;
}

/** Case-insensitive through the `board_token` NOCASE collation. */
export function findBoard(db: AppDatabase, source: SourceId, boardToken: string): Board | null {
  const row = db
    .select()
    .from(boards)
    .where(and(eq(boards.source, source), eq(boards.boardToken, boardToken.trim())))
    .get();
  return row ? rowToBoard(row) : null;
}

/** Active boards whose cooldown is absent or expired, prioritized by ring and oldest poll first. */
export function listDueBoards(db: AppDatabase, now: Date, source?: SourceId): Board[] {
  const conditions: SQL[] = [
    eq(boards.status, "active"),
    or(isNull(boards.cooldownUntil), lte(boards.cooldownUntil, now.toISOString())) as SQL,
  ];
  if (source !== undefined) {
    conditions.push(eq(boards.source, source));
  }
  return db
    .select()
    .from(boards)
    .where(and(...conditions))
    .orderBy(
      asc(boards.pollRing),
      sql`${boards.lastPolledAt} ASC NULLS FIRST`,
      asc(boards.boardToken),
    )
    .all()
    .map(rowToBoardUnchecked);
}

/** Per-(source, ring, pinned) oldest poll-time projection for fast adaptive scheduler ticks. */
export function listActiveBoardPollMeta(
  db: AppDatabase,
  now: Date,
): Array<{
  source: SourceId;
  pollRing: BoardPollRing;
  pinned: boolean;
  lastPolledAt: string | null;
}> {
  const rows = db
    .select({
      source: boards.source,
      pollRing: boards.pollRing,
      pinned: boards.pinned,
      lastPolledAt: sql<
        string | null
      >`CASE WHEN SUM(${boards.lastPolledAt} IS NULL) > 0 THEN NULL ELSE MIN(${boards.lastPolledAt}) END`,
    })
    .from(boards)
    .where(
      and(
        eq(boards.status, "active"),
        or(isNull(boards.cooldownUntil), lte(boards.cooldownUntil, now.toISOString())),
      ),
    )
    .groupBy(boards.source, boards.pollRing, boards.pinned)
    .all();
  return rows.map((row) => ({
    source: row.source as SourceId,
    pollRing: row.pollRing as BoardPollRing,
    pinned: Boolean(row.pinned),
    lastPolledAt: row.lastPolledAt,
  }));
}

/** Per-source oldest poll-time projection for scheduler ticks (at most one row per source). */
export function listActiveBoardPollTimes(
  db: AppDatabase,
  now: Date,
): Array<{ source: SourceId; lastPolledAt: string | null }> {
  const rows = db
    .select({
      source: boards.source,
      lastPolledAt: sql<
        string | null
      >`CASE WHEN SUM(${boards.lastPolledAt} IS NULL) > 0 THEN NULL ELSE MIN(${boards.lastPolledAt}) END`,
    })
    .from(boards)
    .where(
      and(
        eq(boards.status, "active"),
        or(isNull(boards.cooldownUntil), lte(boards.cooldownUntil, now.toISOString())),
      ),
    )
    .groupBy(boards.source)
    .all();
  return rows.map((row) => ({
    source: row.source as SourceId,
    lastPolledAt: row.lastPolledAt,
  }));
}

export function countCoolingDownBoards(db: AppDatabase, now: Date): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(boards)
    .where(and(eq(boards.status, "active"), gt(boards.cooldownUntil, now.toISOString())))
    .get();
  return row?.count ?? 0;
}

function insertValues(
  target: BoardTarget,
  discoverySource: BoardDiscoverySource,
  nowIso: string,
): typeof boards.$inferInsert {
  return {
    id: boardIdFor(target.source, target.boardToken),
    source: target.source,
    boardToken: target.boardToken.trim(),
    company: target.company.trim(),
    companyLogoUrl: target.companyLogoUrl,
    status: "active",
    discoverySource,
    pollRing: isDefaultRing0Target(target) ? 0 : 1,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function addBoard(
  db: AppDatabase,
  target: BoardTarget,
  discoverySource: BoardDiscoverySource = "manual",
  now: Date = new Date(),
): Board {
  if (findBoard(db, target.source, target.boardToken)) {
    throw new BoardConflictError(target.source, target.boardToken);
  }
  const values = insertValues(target, discoverySource, now.toISOString());
  db.insert(boards).values(values).run();
  return getBoard(db, values.id as string) as Board;
}

/**
 * Inserts a harvested board unless any board with the same token exists, so a harvest
 * never reactivates a paused or retired board. Returns whether a row was written.
 */
export function insertHarvestedBoard(
  db: AppDatabase,
  target: BoardTarget,
  now: Date = new Date(),
): boolean {
  const result = db
    .insert(boards)
    .values(insertValues(target, "common_crawl", now.toISOString()))
    .onConflictDoNothing()
    .run();
  return result.changes > 0;
}

export const BOARD_INSERT_BATCH_SIZE = 200;

/** Idempotent: inserts missing starter boards in batches and leaves existing rows untouched. */
export function ensureStarterBoards(
  db: AppDatabase,
  now: Date = new Date(),
  starterBoards: readonly BoardTarget[] = getStarterBoards(),
): void {
  if (starterBoards.length === 0) {
    return;
  }
  const nowIso = now.toISOString();
  db.transaction((tx) => {
    for (let start = 0; start < starterBoards.length; start += BOARD_INSERT_BATCH_SIZE) {
      const chunk = starterBoards.slice(start, start + BOARD_INSERT_BATCH_SIZE);
      tx.insert(boards)
        .values(chunk.map((target) => insertValues(target, "seed", nowIso)))
        .onConflictDoNothing()
        .run();
    }
  });
}

/**
 * Retiring a board closes its open postings, since nothing will poll it again. Retiring a
 * retired board closes whatever an earlier retirement left open.
 */
export function setBoardStatus(
  db: AppDatabase,
  id: string,
  status: BoardStatus,
  now: Date = new Date(),
): Board | null {
  db.update(boards).set({ status, updatedAt: now.toISOString() }).where(eq(boards.id, id)).run();
  if (status === "retired") {
    closeBoardPostings(db, id, "board_retired", now);
  }
  return getBoard(db, id);
}

/**
 * Closes the open postings of active boards that a safety net condemns: gone, chronically
 * unreachable, or answering with an empty feed. A gone board is also retired. Returns how
 * many postings closed.
 */
export function applyBoardSafetyNets(db: AppDatabase, now: Date): number {
  const healthyCutoffIso = new Date(now.getTime() - SIBLING_HEALTHY_WINDOW_MS).toISOString();
  const chronicCutoffIso = new Date(now.getTime() - CHRONIC_BOARD_WINDOW_MS).toISOString();

  const healthyRows = db
    .select({
      source: boards.source,
      count: sql<number>`count(*)`,
      sampleId: sql<string>`min(${boards.id})`,
    })
    .from(boards)
    .where(and(eq(boards.status, "active"), sql`${boards.lastSuccessAt} >= ${healthyCutoffIso}`))
    .groupBy(boards.source)
    .all();
  const healthyBySource = new Map<SourceId, { count: number; sampleId: string }>();
  for (const row of healthyRows) {
    healthyBySource.set(row.source as SourceId, { count: row.count, sampleId: row.sampleId });
  }

  const candidates = db
    .select()
    .from(boards)
    .where(
      and(
        eq(boards.status, "active"),
        or(
          sql`${boards.goneFailures} >= ${BOARD_GONE_MIN_FAILURES}`,
          gt(boards.consecutiveFailures, 0),
          lte(boards.lastYieldAt, chronicCutoffIso),
        ),
      ),
    )
    .all()
    .map(rowToBoardUnchecked);

  let closed = 0;
  for (const board of candidates) {
    const healthy = healthyBySource.get(board.source);
    const siblingHealthy =
      healthy !== undefined && (healthy.count > 1 || healthy.sampleId !== board.id);
    const reason = boardSafetyNetReason(board, now, siblingHealthy);
    if (reason === null) {
      continue;
    }
    closed += closeBoardPostings(db, board.id, reason, now);
    if (reason === "board_gone") {
      setBoardStatus(db, board.id, "retired", now);
    }
  }
  return closed;
}

export interface BoardPollCacheMeta {
  readonly etag?: string | null;
  readonly lastModified?: string | null;
  readonly lastReconciledAt?: string | null;
}

export function recordBoardPoll(
  db: AppDatabase,
  board: Board,
  result: BoardPollResult,
  now: Date = new Date(),
  cacheMeta?: BoardPollCacheMeta,
): BoardHealth {
  const next = applyPollResult(board, result, now);
  const cachePatch: Partial<typeof boards.$inferInsert> = {};
  if (cacheMeta?.etag !== undefined) {
    cachePatch.etag = cacheMeta.etag;
  }
  if (cacheMeta?.lastModified !== undefined) {
    cachePatch.lastModified = cacheMeta.lastModified;
  }
  if (cacheMeta?.lastReconciledAt !== undefined) {
    cachePatch.lastReconciledAt = cacheMeta.lastReconciledAt;
  }
  db.update(boards)
    .set({ ...next, ...cachePatch, updatedAt: now.toISOString() })
    .where(eq(boards.id, board.id))
    .run();
  return next;
}

/**
 * External IDs of open postings with a readable body, skipped postings (whose descriptions may
 * be omitted on baseline), or empty-body rows past the retry window.
 */
export function loadSeenExternalIds(db: AppDatabase, source: SourceId, now: Date): Set<string> {
  const retryCutoff = new Date(now.getTime() - HYDRATION_RETRY_WINDOW_MS).toISOString();
  const sqlite = (db as unknown as { $client?: SqliteDatabase }).$client;
  if (sqlite) {
    const hydrated = sqlite
      .prepare<[string], string>(
        "SELECT external_id FROM job_postings WHERE source = ? AND closed_at IS NULL AND has_description = 1",
      )
      .pluck()
      .all(source);
    const seen = new Set<string>(hydrated);
    const skippedOrStale = sqlite
      .prepare<[string, string], string>(
        "SELECT external_id FROM job_postings WHERE source = ? AND closed_at IS NULL AND has_description = 0 AND (filter_verdict = 'skipped' OR discovered_at <= ?)",
      )
      .pluck()
      .all(source, retryCutoff);
    for (const id of skippedOrStale) {
      seen.add(id);
    }
    return seen;
  }

  const seen = new Set<string>();
  const rows = db
    .select({ externalId: jobPostings.externalId })
    .from(jobPostings)
    .where(
      and(
        eq(jobPostings.source, source),
        isNull(jobPostings.closedAt),
        or(
          eq(jobPostings.hasDescription, true),
          eq(jobPostings.filterVerdict, "skipped"),
          lte(jobPostings.discoveredAt, retryCutoff),
        ),
      ),
    )
    .all();
  for (const row of rows) {
    seen.add(row.externalId);
  }
  return seen;
}

/**
 * External IDs of open postings for one board that have a readable body, were skipped, or
 * passed the retry window. Index-only scan via `idx_job_postings_board_open`.
 */
export function loadSeenExternalIdsForBoard(
  db: AppDatabase,
  boardId: string,
  now: Date,
): Set<string> {
  const retryCutoff = new Date(now.getTime() - HYDRATION_RETRY_WINDOW_MS).toISOString();
  const sqlite = (db as unknown as { $client?: SqliteDatabase }).$client;
  if (sqlite) {
    const rows = sqlite
      .prepare<[string, string], string>(
        "SELECT external_id FROM job_postings WHERE board_id = ? AND closed_at IS NULL AND (has_description = 1 OR filter_verdict = 'skipped' OR discovered_at <= ?)",
      )
      .pluck()
      .all(boardId, retryCutoff);
    return new Set<string>(rows);
  }
  const rows = db
    .select({ externalId: jobPostings.externalId })
    .from(jobPostings)
    .where(
      and(
        eq(jobPostings.boardId, boardId),
        isNull(jobPostings.closedAt),
        or(
          eq(jobPostings.hasDescription, true),
          eq(jobPostings.filterVerdict, "skipped"),
          lte(jobPostings.discoveredAt, retryCutoff),
        ),
      ),
    )
    .all();
  return new Set(rows.map((row) => row.externalId));
}

/** Seen external IDs among open postings without a `boardId` (uses `idx_job_postings_unlinked`). */
export function loadUnlinkedSeenExternalIds(
  db: AppDatabase,
  source: SourceId,
  now: Date,
): Set<string> {
  const retryCutoff = new Date(now.getTime() - HYDRATION_RETRY_WINDOW_MS).toISOString();
  const sqlite = (db as unknown as { $client?: SqliteDatabase }).$client;
  if (sqlite) {
    const rows = sqlite
      .prepare<[string, string], string>(
        "SELECT external_id FROM job_postings WHERE source = ? AND board_id IS NULL AND closed_at IS NULL AND (has_description = 1 OR filter_verdict = 'skipped' OR discovered_at <= ?)",
      )
      .pluck()
      .all(source, retryCutoff);
    return new Set<string>(rows);
  }
  const rows = db
    .select({ externalId: jobPostings.externalId })
    .from(jobPostings)
    .where(
      and(
        eq(jobPostings.source, source),
        isNull(jobPostings.boardId),
        isNull(jobPostings.closedAt),
        or(
          eq(jobPostings.hasDescription, true),
          eq(jobPostings.filterVerdict, "skipped"),
          lte(jobPostings.discoveredAt, retryCutoff),
        ),
      ),
    )
    .all();
  return new Set(rows.map((row) => row.externalId));
}

/** External IDs of closed postings for one source (index-only via `idx_job_postings_source_closed`). */
export function loadClosedExternalIds(db: AppDatabase, source: SourceId): Set<string> {
  const rows = db
    .select({ externalId: jobPostings.externalId })
    .from(jobPostings)
    .where(and(eq(jobPostings.source, source), isNotNull(jobPostings.closedAt)))
    .all();
  return new Set(rows.map((row) => row.externalId));
}

/** `externalId -> id` for postings missing `publishedAt` (index-only via `idx_job_postings_missing_published`). */
export function loadMissingPublishedIds(db: AppDatabase, source: SourceId): Map<string, string> {
  const rows = db
    .select({ externalId: jobPostings.externalId, id: jobPostings.id })
    .from(jobPostings)
    .where(and(eq(jobPostings.source, source), isNull(jobPostings.publishedAt)))
    .all();
  const result = new Map<string, string>();
  for (const row of rows) {
    result.set(row.externalId, row.id);
  }
  return result;
}

/** External IDs of postings without a `boardId` (index-only via `idx_job_postings_unlinked`). */
export function loadUnlinkedExternalIds(db: AppDatabase, source: SourceId): Set<string> {
  const rows = db
    .select({ externalId: jobPostings.externalId })
    .from(jobPostings)
    .where(and(eq(jobPostings.source, source), isNull(jobPostings.boardId)))
    .all();
  return new Set(rows.map((row) => row.externalId));
}

const CLAIM_CHUNK_SIZE = 500;

/**
 * Links stored postings that a board listed to that board. Only unlinked rows change,
 * so rows stored before board tracking get their board on the next poll that lists them.
 */
export function claimPostingsForBoard(
  db: AppDatabase,
  board: Pick<Board, "id" | "source">,
  externalIds: readonly string[],
  unlinkedIds?: ReadonlySet<string>,
): void {
  const toClaim = unlinkedIds ? externalIds.filter((id) => unlinkedIds.has(id)) : externalIds;
  if (toClaim.length === 0) {
    return;
  }
  db.transaction((tx) => {
    for (let start = 0; start < toClaim.length; start += CLAIM_CHUNK_SIZE) {
      tx.update(jobPostings)
        .set({ boardId: board.id })
        .where(
          and(
            eq(jobPostings.source, board.source),
            inArray(jobPostings.externalId, toClaim.slice(start, start + CLAIM_CHUNK_SIZE)),
            isNull(jobPostings.boardId),
          ),
        )
        .run();
    }
  });
}
