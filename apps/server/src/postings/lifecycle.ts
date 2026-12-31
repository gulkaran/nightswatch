import type { Board, PostingClosedReason, SourceId } from "@nightswatch/shared";
import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { BoardPollOutcome } from "../ats/client.js";
import type { AppDatabase } from "../db/client.js";
import {
  getPostingDescription,
  getPostingDescriptions,
  syncPostingFts,
} from "../db/posting-storage.js";
import { applications, jobPostings, tailoredResumes } from "../db/schema.js";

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
  if (outcome.notModified || outcome.provesCoverage === false) {
    return false;
  }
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

/**
 * Marks a single directly fetched posting as live. Writes nothing when it is already open
 * with `missingSince === null`. Returns `1` if a closed posting was reopened, else `0`.
 */
export function markPostingSeen(db: AppDatabase, source: SourceId, externalId: string): number {
  const row = db
    .select({
      id: jobPostings.id,
      title: jobPostings.title,
      filterVerdict: jobPostings.filterVerdict,
      baselined: jobPostings.baselined,
      closedAt: jobPostings.closedAt,
      missingSince: jobPostings.missingSince,
    })
    .from(jobPostings)
    .where(and(eq(jobPostings.source, source), eq(jobPostings.externalId, externalId)))
    .get();
  if (!row || (row.closedAt === null && row.missingSince === null)) {
    return 0;
  }

  const wasClosed = row.closedAt !== null;
  db.update(jobPostings)
    .set({ closedAt: null, closedReason: null, missingSince: null })
    .where(eq(jobPostings.id, row.id))
    .run();

  if (wasClosed && row.filterVerdict === "passed") {
    const hasApplication = row.baselined
      ? db
          .select({ id: applications.id })
          .from(applications)
          .where(eq(applications.jobPostingId, row.id))
          .get() !== undefined
      : false;
    syncPostingFts(db, {
      postingId: row.id,
      title: row.title,
      description: getPostingDescription(db, row.id),
      filterVerdict: row.filterVerdict,
      baselined: row.baselined,
      hasApplication,
    });
  }

  return wasClosed ? 1 : 0;
}

export interface ReconcileBoardListingInput {
  boardId: string;
  source: SourceId;
  listedExternalIds: readonly string[];
  unreadableExternalIds: readonly string[];
  provesCoverage: boolean;
  closedExternalIds?: ReadonlySet<string>;
  now: Date;
}

export interface ReconcileBoardListingResult {
  reopenedCount: number;
  closedCount: number;
  visibleReopenedCount: number;
  visibleClosedCount: number;
  reopenedExternalIds: string[];
  closedExternalIds: string[];
}

/**
 * Reconciles one board's listing against its open and closed postings with zero writes
 * on unchanged open rows. Unreadable postings keep open rows alive (clearing `missingSince`)
 * without reopening closed rows.
 */
export function reconcileBoardListing(
  db: AppDatabase,
  input: ReconcileBoardListingInput,
): ReconcileBoardListingResult {
  let reopenedCount = 0;
  let visibleReopenedCount = 0;
  const reopenedExternalIds: string[] = [];

  const reopenCandidates = input.closedExternalIds
    ? input.listedExternalIds.filter((id) => input.closedExternalIds?.has(id))
    : input.listedExternalIds;

  if (reopenCandidates.length > 0) {
    const closedRows: Array<{
      id: string;
      externalId: string;
      title: string;
      filterVerdict: string;
      baselined: boolean;
    }> = [];
    forEachChunk(reopenCandidates, (chunk) => {
      const rows = db
        .select({
          id: jobPostings.id,
          externalId: jobPostings.externalId,
          title: jobPostings.title,
          filterVerdict: jobPostings.filterVerdict,
          baselined: jobPostings.baselined,
        })
        .from(jobPostings)
        .where(
          and(
            eq(jobPostings.source, input.source),
            inArray(jobPostings.externalId, chunk),
            isNotNull(jobPostings.closedAt),
          ),
        )
        .all();
      closedRows.push(...rows);
    });

    if (closedRows.length > 0) {
      db.transaction(() => {
        const appPostingIds = new Set<string>();
        forEachChunk(
          closedRows.map((row) => row.id),
          (chunk) => {
            reopenedCount += db
              .update(jobPostings)
              .set({ closedAt: null, closedReason: null, missingSince: null })
              .where(inArray(jobPostings.id, chunk))
              .run().changes;
            const appRows = db
              .select({ jobPostingId: applications.jobPostingId })
              .from(applications)
              .where(inArray(applications.jobPostingId, chunk))
              .all();
            for (const appRow of appRows) {
              appPostingIds.add(appRow.jobPostingId);
            }
          },
        );
        for (const row of closedRows) {
          reopenedExternalIds.push(row.externalId);
          if ((row.filterVerdict === "passed" && !row.baselined) || appPostingIds.has(row.id)) {
            visibleReopenedCount += 1;
          }
        }
        const ftsRows = closedRows.filter(
          (row) => row.filterVerdict === "passed" && (!row.baselined || appPostingIds.has(row.id)),
        );
        if (ftsRows.length > 0) {
          const descriptions = getPostingDescriptions(
            db,
            ftsRows.map((row) => row.id),
          );
          for (const row of ftsRows) {
            syncPostingFts(db, {
              postingId: row.id,
              title: row.title,
              description: descriptions.get(row.id) ?? "",
              filterVerdict: row.filterVerdict,
              baselined: row.baselined,
              hasApplication: appPostingIds.has(row.id),
            });
          }
        }
      });
    }
  }

  // Index-only scan via `idx_job_postings_board_open (board_id, external_id, missing_since) WHERE closed_at IS NULL`.
  const openRows = db
    .select({
      externalId: jobPostings.externalId,
      missingSince: jobPostings.missingSince,
    })
    .from(jobPostings)
    .where(and(eq(jobPostings.boardId, input.boardId), isNull(jobPostings.closedAt)))
    .all();

  const presentSet = new Set<string>([...input.listedExternalIds, ...input.unreadableExternalIds]);
  const nowIso = input.now.toISOString();
  const cutoff = new Date(input.now.getTime() - UNSEEN_GRACE_MS).toISOString();

  const toClearMissing: string[] = [];
  const toMarkMissing: string[] = [];
  const toClose: string[] = [];

  for (const row of openRows) {
    if (presentSet.has(row.externalId)) {
      if (row.missingSince !== null) {
        toClearMissing.push(row.externalId);
      }
    } else if (input.provesCoverage) {
      if (row.missingSince === null) {
        toMarkMissing.push(row.externalId);
      } else if (row.missingSince < cutoff) {
        toClose.push(row.externalId);
      }
    }
  }

  let closedCount = 0;
  let visibleClosedCount = 0;
  if (toClearMissing.length > 0 || toMarkMissing.length > 0 || toClose.length > 0) {
    db.transaction(() => {
      forEachChunk(toClearMissing, (chunk) => {
        db.update(jobPostings)
          .set({ missingSince: null })
          .where(
            and(
              eq(jobPostings.boardId, input.boardId),
              isNull(jobPostings.closedAt),
              inArray(jobPostings.externalId, chunk),
            ),
          )
          .run();
      });
      forEachChunk(toMarkMissing, (chunk) => {
        db.update(jobPostings)
          .set({ missingSince: nowIso })
          .where(
            and(
              eq(jobPostings.boardId, input.boardId),
              isNull(jobPostings.closedAt),
              inArray(jobPostings.externalId, chunk),
            ),
          )
          .run();
      });
      forEachChunk(toClose, (chunk) => {
        const closingRows = db
          .select({
            id: jobPostings.id,
            filterVerdict: jobPostings.filterVerdict,
            baselined: jobPostings.baselined,
          })
          .from(jobPostings)
          .where(
            and(
              eq(jobPostings.boardId, input.boardId),
              isNull(jobPostings.closedAt),
              inArray(jobPostings.externalId, chunk),
            ),
          )
          .all();
        if (closingRows.length > 0) {
          const appPostingIds = new Set(
            db
              .select({ jobPostingId: applications.jobPostingId })
              .from(applications)
              .where(
                inArray(
                  applications.jobPostingId,
                  closingRows.map((row) => row.id),
                ),
              )
              .all()
              .map((row) => row.jobPostingId),
          );
          for (const row of closingRows) {
            if ((row.filterVerdict === "passed" && !row.baselined) || appPostingIds.has(row.id)) {
              visibleClosedCount += 1;
            }
          }
        }
        closedCount += db
          .update(jobPostings)
          .set({ closedAt: nowIso, closedReason: "unseen", missingSince: null })
          .where(
            and(
              eq(jobPostings.boardId, input.boardId),
              isNull(jobPostings.closedAt),
              inArray(jobPostings.externalId, chunk),
            ),
          )
          .run().changes;
      });
    });
  }

  return {
    reopenedCount,
    closedCount,
    visibleReopenedCount,
    visibleClosedCount,
    reopenedExternalIds,
    closedExternalIds: toClose,
  };
}

/**
 * Stores the publish date of each stored posting that has none, from a listing's dates.
 * When `missingPublishedIds` is provided, intersects in JS first so polls with no gaps run
 * zero SQL queries.
 */
export function fillPublishedAt(
  db: AppDatabase,
  source: SourceId,
  publishedAt: ReadonlyMap<string, string>,
  missingPublishedIds?: ReadonlyMap<string, string>,
): number {
  if (publishedAt.size === 0) {
    return 0;
  }

  if (missingPublishedIds !== undefined) {
    const matches: Array<{ id: string; publishedAt: string }> = [];
    for (const [externalId, publishedAtIso] of publishedAt) {
      const id = missingPublishedIds.get(externalId);
      if (id !== undefined) {
        matches.push({ id, publishedAt: publishedAtIso });
      }
    }
    if (matches.length === 0) {
      return 0;
    }
    let filled = 0;
    db.transaction(() => {
      for (const match of matches) {
        filled += db
          .update(jobPostings)
          .set({ publishedAt: match.publishedAt })
          .where(and(eq(jobPostings.id, match.id), isNull(jobPostings.publishedAt)))
          .run().changes;
      }
    });
    return filled;
  }

  const missing: Array<{ id: string; publishedAt: string }> = [];
  forEachChunk([...publishedAt.keys()], (chunk) => {
    const rows = db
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
    for (const row of rows) {
      const publishedAtIso = publishedAt.get(row.externalId);
      if (publishedAtIso !== undefined) {
        missing.push({ id: row.id, publishedAt: publishedAtIso });
      }
    }
  });
  if (missing.length === 0) {
    return 0;
  }
  db.transaction(() => {
    for (const match of missing) {
      db.update(jobPostings)
        .set({ publishedAt: match.publishedAt })
        .where(eq(jobPostings.id, match.id))
        .run();
    }
  });
  return missing.length;
}

export function closeBoardPostings(
  db: AppDatabase,
  boardId: string,
  reason: Exclude<PostingClosedReason, "unseen">,
  now: Date,
): number {
  return db
    .update(jobPostings)
    .set({ closedAt: now.toISOString(), closedReason: reason, missingSince: null })
    .where(and(eq(jobPostings.boardId, boardId), isNull(jobPostings.closedAt)))
    .run().changes;
}

/**
 * Hard deletes postings closed for longer than the retention window. Any application past
 * the filter stage, or any filtered application with a tailored resume, protects its posting.
 * A filter-only application with no resume is deleted with its posting. The RESTRICT foreign
 * key on `applications.job_posting_id` backs this up: a posting with an application left cannot go.
 */
export function deleteExpiredPostings(db: AppDatabase, retentionDays: number, now: Date): number {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS).toISOString();
  return db.transaction((tx) => {
    const hasTailoredResume = tx
      .select({ one: sql`1` })
      .from(tailoredResumes)
      .where(eq(tailoredResumes.applicationId, applications.id));
    const protectedByWork = tx
      .select({ one: sql`1` })
      .from(applications)
      .where(
        and(
          eq(applications.jobPostingId, jobPostings.id),
          or(ne(applications.status, "filtered"), exists(hasTailoredResume)),
        ),
      );
    const expiredUnprotected = tx
      .select({ id: jobPostings.id })
      .from(jobPostings)
      .where(and(lt(jobPostings.closedAt, cutoff), notExists(protectedByWork)));
    tx.delete(applications)
      .where(
        and(
          eq(applications.status, "filtered"),
          notExists(hasTailoredResume),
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
