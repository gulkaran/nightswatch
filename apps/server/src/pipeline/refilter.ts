import type { DiscoveryFilterRules, FilterVerdict, RefilterSummary } from "@nightswatch/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { AppDatabase, SqliteDatabase } from "../db/client.js";
import {
  getPostingDescriptions,
  removePostingsFromFts,
  syncPostingFts,
} from "../db/posting-storage.js";
import { applications, jobPostings } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { tagPostingSkills } from "../skills/match.js";
import { SKILL_TAGGER_VERSION } from "../skills/tagger.js";
import { compilePostingFilter } from "./filter.js";

const IN_CLAUSE_CHUNK_SIZE = 500;
const DEFAULT_BASELINED_CHUNK_SIZE = 5_000;

interface ActivePostingChange {
  id: string;
  title: string;
  verdict: FilterVerdict;
  reason: string | null;
  newlyPassed: boolean;
  needsSkillTags: boolean;
}

interface BaselinedPostingRow {
  rowid: number;
  id: string;
  title: string;
  location: string;
  remotePolicy: string;
  salaryRange: string | null;
  filterVerdict: string;
  filterReason: string | null;
  skillTagsVersion: string | null;
}

function promoteFilteredApplications(
  db: AppDatabase,
  postingIds: readonly string[],
  nowIso: string,
): void {
  for (let start = 0; start < postingIds.length; start += IN_CLAUSE_CHUNK_SIZE) {
    const chunk = postingIds.slice(start, start + IN_CLAUSE_CHUNK_SIZE);
    db.update(applications)
      .set({ status: "working", updatedAt: nowIso })
      .where(and(inArray(applications.jobPostingId, chunk), eq(applications.status, "filtered")))
      .run();
  }
}

/**
 * Re-evaluates all open, non-baselined postings against updated discovery rules.
 * Newly passing postings get skill tags, FTS entries from compressed descriptions, and
 * filter-only applications promoted to `working`. Newly skipped postings leave FTS while
 * worked applications remain intact.
 */
export function refilterActiveOpenPostings(
  db: AppDatabase,
  rules: DiscoveryFilterRules,
  eventBus?: EventBus,
): RefilterSummary {
  const rows = db
    .select({
      id: jobPostings.id,
      title: jobPostings.title,
      location: jobPostings.location,
      remotePolicy: jobPostings.remotePolicy,
      salaryRange: jobPostings.salaryRange,
      filterVerdict: jobPostings.filterVerdict,
      filterReason: jobPostings.filterReason,
      skillTagsVersion: jobPostings.skillTagsVersion,
    })
    .from(jobPostings)
    .where(and(isNull(jobPostings.closedAt), eq(jobPostings.baselined, false)))
    .all();

  const evaluate = compilePostingFilter(rules);
  const changes: ActivePostingChange[] = [];
  const newlyPassedIds: string[] = [];
  const newlySkippedIds: string[] = [];

  for (const row of rows) {
    const evaluation = evaluate(row);
    if (evaluation.verdict === row.filterVerdict && evaluation.reason === row.filterReason) {
      continue;
    }

    const newlyPassed = row.filterVerdict !== "passed" && evaluation.verdict === "passed";
    const newlySkipped = row.filterVerdict === "passed" && evaluation.verdict !== "passed";

    if (newlyPassed) {
      newlyPassedIds.push(row.id);
    } else if (newlySkipped) {
      newlySkippedIds.push(row.id);
    }

    changes.push({
      id: row.id,
      title: row.title,
      verdict: evaluation.verdict,
      reason: evaluation.reason,
      newlyPassed,
      needsSkillTags: newlyPassed && row.skillTagsVersion !== SKILL_TAGGER_VERSION,
    });
  }

  if (changes.length === 0) {
    return {
      evaluatedCount: rows.length,
      newlyPassedCount: 0,
      newlySkippedCount: 0,
    };
  }

  const descriptions =
    newlyPassedIds.length > 0
      ? getPostingDescriptions(db, newlyPassedIds)
      : new Map<string, string>();
  const computedSkillTags = new Map<string, string>();
  for (const change of changes) {
    if (!change.needsSkillTags) {
      continue;
    }
    const description = descriptions.get(change.id) ?? "";
    computedSkillTags.set(
      change.id,
      JSON.stringify(tagPostingSkills({ title: change.title, description })),
    );
  }

  const nowIso = new Date().toISOString();
  db.transaction((tx) => {
    const txDb = tx as unknown as AppDatabase;
    for (const change of changes) {
      const skillTagsJson = computedSkillTags.get(change.id);
      if (skillTagsJson !== undefined) {
        tx.update(jobPostings)
          .set({
            filterVerdict: change.verdict,
            filterReason: change.reason,
            skillTagsJson,
            skillTagsVersion: SKILL_TAGGER_VERSION,
          })
          .where(eq(jobPostings.id, change.id))
          .run();
      } else {
        tx.update(jobPostings)
          .set({
            filterVerdict: change.verdict,
            filterReason: change.reason,
          })
          .where(eq(jobPostings.id, change.id))
          .run();
      }

      if (change.newlyPassed) {
        syncPostingFts(txDb, {
          postingId: change.id,
          title: change.title,
          description: descriptions.get(change.id) ?? "",
          filterVerdict: "passed",
          baselined: false,
        });
      }
    }

    if (newlyPassedIds.length > 0) {
      promoteFilteredApplications(txDb, newlyPassedIds, nowIso);
    }
    if (newlySkippedIds.length > 0) {
      removePostingsFromFts(txDb, newlySkippedIds);
    }
  });

  if (newlyPassedIds.length > 0 || newlySkippedIds.length > 0) {
    eventBus?.publish({
      type: "postings.updated",
      discoveredCount: newlyPassedIds.length,
      reopenedCount: 0,
      closedCount: newlySkippedIds.length,
      deletedCount: 0,
      updatedAt: nowIso,
    });
  }

  return {
    evaluatedCount: rows.length,
    newlyPassedCount: newlyPassedIds.length,
    newlySkippedCount: newlySkippedIds.length,
  };
}

/**
 * Re-evaluates open baselined postings in chunks, yielding to the event loop between chunks.
 * Keeps `baselined = 1` intact while preserving FTS, skill tags, and application promotion
 * for any baselined posting backed by an application.
 */
export async function startBaselinedRefilter(input: {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  rules: DiscoveryFilterRules;
  signal?: AbortSignal;
  chunkSize?: number;
}): Promise<{ evaluatedCount: number; changedCount: number }> {
  const chunkSize = Math.max(1, Math.floor(input.chunkSize ?? DEFAULT_BASELINED_CHUNK_SIZE));
  const evaluate = compilePostingFilter(input.rules);

  let evaluatedCount = 0;
  let changedCount = 0;

  if (input.signal?.aborted || !input.sqlite.open) {
    return { evaluatedCount, changedCount };
  }

  try {
    const selectChunk = input.sqlite.prepare<[number, number], BaselinedPostingRow>(
      `SELECT
        rowid,
        id,
        title,
        location,
        remote_policy AS remotePolicy,
        salary_range AS salaryRange,
        filter_verdict AS filterVerdict,
        filter_reason AS filterReason,
        skill_tags_version AS skillTagsVersion
      FROM job_postings
      WHERE closed_at IS NULL AND baselined = 1 AND rowid > ?
      ORDER BY rowid ASC
      LIMIT ?`,
    );

    const updateRow = input.sqlite.prepare<[string, string | null, string]>(
      "UPDATE job_postings SET filter_verdict = ?, filter_reason = ? WHERE id = ?",
    );
    const updateRowWithSkills = input.sqlite.prepare<
      [string, string | null, string, string, string]
    >(
      "UPDATE job_postings SET filter_verdict = ?, filter_reason = ?, skill_tags_json = ?, skill_tags_version = ? WHERE id = ?",
    );

    let lastRowId = 0;

    while (true) {
      if (input.signal?.aborted || !input.sqlite.open) {
        break;
      }

      const rows = selectChunk.all(lastRowId, chunkSize);
      if (rows.length === 0) {
        break;
      }

      evaluatedCount += rows.length;
      const lastRow = rows[rows.length - 1];
      if (!lastRow) {
        break;
      }
      lastRowId = lastRow.rowid;

      const updates: Array<{
        id: string;
        title: string;
        verdict: FilterVerdict;
        reason: string | null;
        newlyPassed: boolean;
        newlySkipped: boolean;
        skillTagsVersion: string | null;
      }> = [];
      for (const row of rows) {
        const evaluation = evaluate(row);
        if (evaluation.verdict !== row.filterVerdict || evaluation.reason !== row.filterReason) {
          updates.push({
            id: row.id,
            title: row.title,
            verdict: evaluation.verdict,
            reason: evaluation.reason,
            newlyPassed: row.filterVerdict !== "passed" && evaluation.verdict === "passed",
            newlySkipped: row.filterVerdict === "passed" && evaluation.verdict !== "passed",
            skillTagsVersion: row.skillTagsVersion,
          });
        }
      }

      if (updates.length > 0) {
        if (input.signal?.aborted || !input.sqlite.open) {
          break;
        }
        const nowIso = new Date().toISOString();

        input.db.transaction((tx) => {
          const txDb = tx as unknown as AppDatabase;
          // Query live application membership inside the chunk transaction so applications
          // created between yielded chunks are never missed.
          const appPostingIds = new Set<string>();
          for (let start = 0; start < updates.length; start += IN_CLAUSE_CHUNK_SIZE) {
            const chunkIds = updates.slice(start, start + IN_CLAUSE_CHUNK_SIZE).map((u) => u.id);
            const appRows = tx
              .select({ jobPostingId: applications.jobPostingId })
              .from(applications)
              .where(inArray(applications.jobPostingId, chunkIds))
              .all();
            for (const appRow of appRows) {
              appPostingIds.add(appRow.jobPostingId);
            }
          }

          const appNewlyPassedIds: string[] = [];
          const appNewlySkippedIds: string[] = [];
          for (const update of updates) {
            if (!appPostingIds.has(update.id)) {
              continue;
            }
            if (update.newlyPassed) {
              appNewlyPassedIds.push(update.id);
            } else if (update.newlySkipped) {
              appNewlySkippedIds.push(update.id);
            }
          }

          const descriptions =
            appNewlyPassedIds.length > 0
              ? getPostingDescriptions(txDb, appNewlyPassedIds)
              : new Map<string, string>();

          for (const update of updates) {
            const hasApplication = appPostingIds.has(update.id);
            const needsSkillTags =
              hasApplication &&
              update.newlyPassed &&
              update.skillTagsVersion !== SKILL_TAGGER_VERSION;
            if (needsSkillTags) {
              const description = descriptions.get(update.id) ?? "";
              updateRowWithSkills.run(
                update.verdict,
                update.reason,
                JSON.stringify(tagPostingSkills({ title: update.title, description })),
                SKILL_TAGGER_VERSION,
                update.id,
              );
            } else {
              updateRow.run(update.verdict, update.reason, update.id);
            }

            if (hasApplication && update.newlyPassed) {
              syncPostingFts(txDb, {
                postingId: update.id,
                title: update.title,
                description: descriptions.get(update.id) ?? "",
                filterVerdict: "passed",
                baselined: true,
                hasApplication: true,
              });
            }
          }

          if (appNewlyPassedIds.length > 0) {
            promoteFilteredApplications(txDb, appNewlyPassedIds, nowIso);
          }
          if (appNewlySkippedIds.length > 0) {
            removePostingsFromFts(txDb, appNewlySkippedIds);
          }
        });
        changedCount += updates.length;
      }

      if (rows.length < chunkSize) {
        break;
      }

      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  } catch (error) {
    if (input.signal?.aborted || !input.sqlite.open) {
      return { evaluatedCount, changedCount };
    }
    throw error;
  }

  return { evaluatedCount, changedCount };
}
