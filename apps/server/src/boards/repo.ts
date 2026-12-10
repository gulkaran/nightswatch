import {
  type Board,
  type BoardDiscoverySource,
  type BoardHealth,
  BoardSchema,
  type BoardStatus,
  type BoardTarget,
  type SourceId,
} from "@nightswatch/shared";
import { and, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { boards, jobPostings } from "../db/schema.js";
import { type BoardPollResult, applyPollResult } from "./health.js";
import { STARTER_BOARDS } from "./starter.js";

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

export function listBoards(db: AppDatabase): Board[] {
  return db.select().from(boards).orderBy(boards.source, boards.boardToken).all().map(rowToBoard);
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

/** Active boards whose cooldown is absent or expired. */
export function listDueBoards(db: AppDatabase, now: Date): Board[] {
  return db
    .select()
    .from(boards)
    .where(
      and(
        eq(boards.status, "active"),
        or(isNull(boards.cooldownUntil), lte(boards.cooldownUntil, now.toISOString())),
      ),
    )
    .orderBy(boards.source, boards.boardToken)
    .all()
    .map(rowToBoard);
}

export function countCoolingDownBoards(db: AppDatabase, now: Date): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(boards)
    .where(and(eq(boards.status, "active"), gt(boards.cooldownUntil, now.toISOString())))
    .get();
  return row?.count ?? 0;
}

export function countActiveBoards(db: AppDatabase): number {
  const row = db
    .select({ count: sql<number>`count(*)` })
    .from(boards)
    .where(eq(boards.status, "active"))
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

/** Idempotent: inserts missing starter boards and leaves existing rows untouched. */
export function ensureStarterBoards(db: AppDatabase, now: Date = new Date()): void {
  const nowIso = now.toISOString();
  db.insert(boards)
    .values(STARTER_BOARDS.map((target) => insertValues(target, "seed", nowIso)))
    .onConflictDoNothing()
    .run();
}

export function setBoardStatus(
  db: AppDatabase,
  id: string,
  status: BoardStatus,
  now: Date = new Date(),
): Board | null {
  db.update(boards).set({ status, updatedAt: now.toISOString() }).where(eq(boards.id, id)).run();
  return getBoard(db, id);
}

export function recordBoardPoll(
  db: AppDatabase,
  board: Board,
  result: BoardPollResult,
  now: Date = new Date(),
): BoardHealth {
  const next = applyPollResult(board, result, now);
  db.update(boards)
    .set({ ...next, updatedAt: now.toISOString() })
    .where(eq(boards.id, board.id))
    .run();
  return next;
}

/**
 * External IDs already stored for a source with a readable body. Adapters skip detail
 * requests for these. Empty-body rows stay out of the set until the retry window passes.
 * External IDs are unique per source, so the set is loaded once per source per poll run.
 */
export function loadSeenExternalIds(db: AppDatabase, source: SourceId, now: Date): Set<string> {
  const retryCutoff = new Date(now.getTime() - HYDRATION_RETRY_WINDOW_MS).toISOString();
  const rows = db
    .select({ externalId: jobPostings.externalId })
    .from(jobPostings)
    .where(
      and(
        eq(jobPostings.source, source),
        or(ne(jobPostings.description, ""), lte(jobPostings.discoveredAt, retryCutoff)),
      ),
    )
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
): void {
  for (let start = 0; start < externalIds.length; start += CLAIM_CHUNK_SIZE) {
    db.update(jobPostings)
      .set({ boardId: board.id })
      .where(
        and(
          eq(jobPostings.source, board.source),
          inArray(jobPostings.externalId, externalIds.slice(start, start + CLAIM_CHUNK_SIZE)),
          isNull(jobPostings.boardId),
        ),
      )
      .run();
  }
}
