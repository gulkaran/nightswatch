import type { Board, PostingClosedReason, SourceId } from "@nightswatch/shared";
import { and, eq, inArray, isNotNull, isNull, lt, ne, notExists, sql } from "drizzle-orm";
import type { BoardPollOutcome } from "../ats/client.js";
import type { AppDatabase } from "../db/client.js";
import { applications, jobPostings } from "../db/schema.js";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** An open posting missing from proven listings for this long closes as `unseen`. */
export const UNSEEN_GRACE_MS = 48 * HOUR_MS;
/** A poll with more unreadable postings than this share of its listing proves nothing. */
export const MAX_UNREADABLE_SHARE = 0.05;
export const BOARD_GONE_MIN_FAILURES = 3;
export const BOARD_GONE_MIN_SPAN_MS = 7 * DAY_MS;
/** `board_gone` needs another board on the same source to have succeeded this recently. */
export const SIBLING_HEALTHY_WINDOW_MS = 48 * HOUR_MS;
/** Window for the `board_unreachable` and `feed_empty` safety nets. */
export const CHRONIC_BOARD_WINDOW_MS = 30 * DAY_MS;

export type BoardSafetyNetReason = Extract<
  PostingClosedReason,
  "board_gone" | "board_unreachable" | "feed_empty"
>;

/**
 * Whether absence from this poll's listing is evidence a posting closed. The listing must
 * have completed, listed something, and read at least 95% of what it listed. An empty
 * listing is left to the `feed_empty` safety net, since one empty answer proves little.
 */
export function pollProvesCoverage(outcome: BoardPollOutcome): boolean {
  const unreadable = outcome.unreadableExternalIds.length;
  const listed = outcome.postings.length + outcome.seenExternalIds.length + unreadable;
  return outcome.completedCleanly && listed > 0 && unreadable <= listed * MAX_UNREADABLE_SHARE;
}

/** Which board-level safety net, if any, closes an active board's open postings. */
export function boardSafetyNetReason(
  board: Board,
  now: Date,
  siblingHealthy: boolean,
): BoardSafetyNetReason | null {
  if (board.status !== "active") {
    return null;
  }
  const ageMs = (iso: string) => now.getTime() - Date.parse(iso);
  if (
    board.goneFailures >= BOARD_GONE_MIN_FAILURES &&
    board.goneSince !== null &&
    board.lastPolledAt !== null &&
    Date.parse(board.lastPolledAt) - Date.parse(board.goneSince) >= BOARD_GONE_MIN_SPAN_MS &&
    siblingHealthy
  ) {
    return "board_gone";
  }
  if (
    board.consecutiveFailures > 0 &&
    ageMs(board.lastSuccessAt ?? board.createdAt) >= CHRONIC_BOARD_WINDOW_MS
  ) {
    return "board_unreachable";
  }
  if (
    board.consecutiveFailures === 0 &&
    board.lastSuccessAt !== null &&
    ageMs(board.lastSuccessAt) < CHRONIC_BOARD_WINDOW_MS &&
    board.lastYieldAt !== null &&
    ageMs(board.lastYieldAt) >= CHRONIC_BOARD_WINDOW_MS
  ) {
    return "feed_empty";
  }
  return null;
}

const ID_CHUNK_SIZE = 500;

function forEachChunk(ids: readonly string[], apply: (chunk: string[]) => void): void {
  for (let start = 0; start < ids.length; start += ID_CHUNK_SIZE) {
    apply(ids.slice(start, start + ID_CHUNK_SIZE));
  }
}

/** Stamps listed postings as seen and reopens closed ones. Returns how many reopened. */
export function markPostingsListed(
  db: AppDatabase,
  source: SourceId,
  externalIds: readonly string[],
  now: Date,
): number {
  let reopened = 0;
  forEachChunk(externalIds, (chunk) => {
    const listed = and(eq(jobPostings.source, source), inArray(jobPostings.externalId, chunk));
    reopened += db
      .update(jobPostings)
      .set({ closedAt: null, closedReason: null })
      .where(and(listed, isNotNull(jobPostings.closedAt)))
      .run().changes;
    db.update(jobPostings).set({ lastSeenAt: now.toISOString() }).where(listed).run();
  });
  return reopened;
}

/**
 * Stores the publish date of each stored posting that has none, from a listing's dates.
 * Reads first, so a poll whose postings already carry dates writes nothing.
 */
export function fillPublishedAt(
  db: AppDatabase,
  source: SourceId,
  publishedAt: ReadonlyMap<string, string>,
): number {
  let filled = 0;
  forEachChunk([...publishedAt.keys()], (chunk) => {
    const missing = db
      .select({ id: jobPostings.id, externalId: jobPostings.externalId })
      .from(jobPostings)
      .where(
        and(
          eq(jobPostings.source, source),
          inArray(jobPostings.externalId, chunk),
          isNull(jobPostings.publishedAt),
        ),
      )
      .all();
    for (const row of missing) {
      db.update(jobPostings)
        .set({ publishedAt: publishedAt.get(row.externalId) })
        .where(eq(jobPostings.id, row.id))
        .run();
      filled += 1;
    }
  });
  return filled;
}

/**
 * Listed postings whose detail could not be read. A transient read failure must not age an
 * open posting out, but it is not enough to reopen a closed one.
 */
export function touchUnreadablePostings(
  db: AppDatabase,
  source: SourceId,
  externalIds: readonly string[],
  now: Date,
): void {
  forEachChunk(externalIds, (chunk) => {
    db.update(jobPostings)
      .set({ lastSeenAt: now.toISOString() })
      .where(
        and(
          eq(jobPostings.source, source),
          inArray(jobPostings.externalId, chunk),
          isNull(jobPostings.closedAt),
        ),
      )
      .run();
  });
}

/** Closes a board's open postings unseen for the grace window. Call only on a proven poll. */
export function closeUnseenPostings(db: AppDatabase, boardId: string, now: Date): number {
  const cutoff = new Date(now.getTime() - UNSEEN_GRACE_MS).toISOString();
  return db
    .update(jobPostings)
    .set({ closedAt: now.toISOString(), closedReason: "unseen" })
    .where(
      and(
        eq(jobPostings.boardId, boardId),
        isNull(jobPostings.closedAt),
        lt(jobPostings.lastSeenAt, cutoff),
      ),
    )
    .run().changes;
}

export function closeBoardPostings(
  db: AppDatabase,
  boardId: string,
  reason: Exclude<PostingClosedReason, "unseen">,
  now: Date,
): number {
  return db
    .update(jobPostings)
    .set({ closedAt: now.toISOString(), closedReason: reason })
    .where(and(eq(jobPostings.boardId, boardId), isNull(jobPostings.closedAt)))
    .run().changes;
}

/**
 * Hard deletes postings closed for longer than the retention window. Any application past
 * the filter stage protects its posting. A `filtered` application records only the filter
 * verdict, so it is deleted with its posting. The RESTRICT foreign key on
 * `applications.job_posting_id` backs this up: a posting with an application left cannot go.
 */
export function deleteExpiredPostings(db: AppDatabase, retentionDays: number, now: Date): number {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS).toISOString();
  return db.transaction((tx) => {
    const protectedByWork = tx
      .select({ one: sql`1` })
      .from(applications)
      .where(
        and(eq(applications.jobPostingId, jobPostings.id), ne(applications.status, "filtered")),
      );
    const expiredUnprotected = tx
      .select({ id: jobPostings.id })
      .from(jobPostings)
      .where(and(lt(jobPostings.closedAt, cutoff), notExists(protectedByWork)));
    tx.delete(applications)
      .where(
        and(
          eq(applications.status, "filtered"),
          inArray(applications.jobPostingId, expiredUnprotected),
        ),
      )
      .run();

    const anyApplication = tx
      .select({ one: sql`1` })
      .from(applications)
      .where(eq(applications.jobPostingId, jobPostings.id));
    return tx
      .delete(jobPostings)
      .where(and(lt(jobPostings.closedAt, cutoff), notExists(anyApplication)))
      .run().changes;
  });
}
