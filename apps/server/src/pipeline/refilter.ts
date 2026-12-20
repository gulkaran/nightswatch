import {
  type DiscoveryFilterRules,
  DiscoveryFilterRulesSchema,
  type RefilterSummary,
} from "@nightswatch/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { AppDatabase, SqliteDatabase } from "../db/client.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import {
  getPostingDescriptions,
  removePostingsFromFts,
  syncPostingFts,
} from "../db/posting-storage.js";
import { applications, jobPostings } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { tagPostingSkills } from "../skills/match.js";
import { SKILL_TAGGER_VERSION } from "../skills/tagger.js";
import {
  EXPERIENCE_PARSER_VERSION,
  type PostingExperience,
  postingExperience,
} from "./experience.js";
import {
  EXPERIENCE_REASON_PREFIX,
  type FilterEvaluation,
  type FilterablePosting,
  compilePostingFilter,
} from "./filter.js";

const IN_CLAUSE_CHUNK_SIZE = 500;
const DEFAULT_BASELINED_CHUNK_SIZE = 5_000;
const EXPERIENCE_BACKFILL_CHUNK_SIZE = 1_000;

/** The posting columns a refilter reads to decide and apply a verdict. */
const REFILTER_COLUMNS = {
  id: jobPostings.id,
  title: jobPostings.title,
  location: jobPostings.location,
  remotePolicy: jobPostings.remotePolicy,
  salaryRange: jobPostings.salaryRange,
  baselined: jobPostings.baselined,
  filterVerdict: jobPostings.filterVerdict,
  filterReason: jobPostings.filterReason,
  skillTagsVersion: jobPostings.skillTagsVersion,
  hasDescription: jobPostings.hasDescription,
  requiredExperienceYears: jobPostings.requiredExperienceYears,
  experienceParserVersion: jobPostings.experienceParserVersion,
};

interface RefilterRow extends FilterablePosting {
  id: string;
  baselined: boolean;
  hasDescription: boolean;
  filterVerdict: string;
  filterReason: string | null;
  skillTagsVersion: string | null;
  experienceParserVersion: string | null;
}

interface RowDecision {
  row: RefilterRow;
  evaluation: FilterEvaluation;
  /** Set when the row was parsed again because its parser version was stale. */
  experience: PostingExperience | null;
  newlyPassed: boolean;
  newlySkipped: boolean;
}

interface RefilterOutcome {
  changedCount: number;
  newlyPassedIds: string[];
  newlySkippedIds: string[];
}

/**
 * Open postings whose verdict hinges on the experience parser: passed postings and those the
 * experience rule skipped. `idx_job_postings_experience_pending` repeats this exact predicate.
 */
const EXPERIENCE_DEPENDENT = sql`${jobPostings.closedAt} IS NULL AND (${jobPostings.filterVerdict} = 'passed' OR ${jobPostings.filterReason} GLOB 'Requires *')`;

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

function postingIdsWithApplications(db: AppDatabase, postingIds: readonly string[]): Set<string> {
  const result = new Set<string>();
  for (let start = 0; start < postingIds.length; start += IN_CLAUSE_CHUNK_SIZE) {
    const chunk = postingIds.slice(start, start + IN_CLAUSE_CHUNK_SIZE);
    const rows = db
      .select({ jobPostingId: applications.jobPostingId })
      .from(applications)
      .where(inArray(applications.jobPostingId, chunk))
      .all();
    for (const row of rows) result.add(row.jobPostingId);
  }
  return result;
}

/**
 * Decides each row against the rules. A row that clears every rule but the experience one,
 * and whose parser version is stale, is parsed from its description first so its verdict
 * reflects the current parser. Rows already decided the same way are left out.
 */
function decideRows(
  db: AppDatabase,
  rows: readonly RefilterRow[],
  evaluate: (posting: FilterablePosting) => FilterEvaluation,
): { decisions: RowDecision[]; descriptions: Map<string, string> } {
  const evaluations = new Map<string, FilterEvaluation>();
  const staleIds: string[] = [];
  for (const row of rows) {
    const evaluation = evaluate(row);
    evaluations.set(row.id, evaluation);
    // The experience rule runs last, so these verdicts mean every other rule passed.
    const othersPass =
      evaluation.verdict === "passed" ||
      evaluation.reason?.startsWith(EXPERIENCE_REASON_PREFIX) === true;
    if (
      othersPass &&
      row.hasDescription &&
      row.experienceParserVersion !== EXPERIENCE_PARSER_VERSION
    ) {
      staleIds.push(row.id);
    }
  }

  const descriptions = getPostingDescriptions(db, staleIds);
  const reparsed = new Map<string, PostingExperience>();
  for (const id of staleIds) reparsed.set(id, postingExperience(descriptions.get(id) ?? ""));

  const decisions: RowDecision[] = [];
  for (const row of rows) {
    const experience = reparsed.get(row.id) ?? null;
    const evaluation = experience
      ? evaluate({ ...row, requiredExperienceYears: experience.requiredExperienceYears })
      : (evaluations.get(row.id) ?? evaluate(row));
    const verdictChanged =
      evaluation.verdict !== row.filterVerdict || evaluation.reason !== row.filterReason;
    if (!verdictChanged && experience === null) continue;
    decisions.push({
      row,
      evaluation,
      experience,
      newlyPassed: row.filterVerdict !== "passed" && evaluation.verdict === "passed",
      newlySkipped: row.filterVerdict === "passed" && evaluation.verdict !== "passed",
    });
  }
  return { decisions, descriptions };
}

/**
 * Re-decides rows and writes every change in one transaction. Newly passing postings that
 * findings show (unbaselined, or backed by an application) get skill tags and an FTS entry,
 * and their filter-only applications move to `working`. Newly skipped postings leave FTS
 * while worked applications stay intact.
 */
function refilterRows(
  db: AppDatabase,
  rows: readonly RefilterRow[],
  evaluate: (posting: FilterablePosting) => FilterEvaluation,
): RefilterOutcome {
  const { decisions, descriptions } = decideRows(db, rows, evaluate);
  const newlyPassedIds = decisions.filter((d) => d.newlyPassed).map((d) => d.row.id);
  const newlySkippedIds = decisions.filter((d) => d.newlySkipped).map((d) => d.row.id);
  if (decisions.length === 0) return { changedCount: 0, newlyPassedIds, newlySkippedIds };

  const nowIso = new Date().toISOString();
  db.transaction((tx) => {
    const txDb = tx as unknown as AppDatabase;
    // Read application membership inside the transaction so applications created between
    // yielded chunks of a sweep are never missed.
    const withApplication = postingIdsWithApplications(txDb, newlyPassedIds);
    const surfacing = decisions.filter(
      (d) => d.newlyPassed && (!d.row.baselined || withApplication.has(d.row.id)),
    );
    const unread = surfacing.map((d) => d.row.id).filter((id) => !descriptions.has(id));
    for (const [id, description] of getPostingDescriptions(txDb, unread)) {
      descriptions.set(id, description);
    }
    const surfacingIds = new Set(surfacing.map((d) => d.row.id));

    for (const { row, evaluation, experience } of decisions) {
      const surfaces = surfacingIds.has(row.id);
      const description = descriptions.get(row.id) ?? "";
      tx.update(jobPostings)
        .set({
          filterVerdict: evaluation.verdict,
          filterReason: evaluation.reason,
          ...(experience ?? {}),
          ...(surfaces && row.skillTagsVersion !== SKILL_TAGGER_VERSION
            ? {
                skillTagsJson: JSON.stringify(tagPostingSkills({ title: row.title, description })),
                skillTagsVersion: SKILL_TAGGER_VERSION,
              }
            : {}),
        })
        .where(eq(jobPostings.id, row.id))
        .run();
      if (surfaces) {
        syncPostingFts(txDb, {
          postingId: row.id,
          title: row.title,
          description,
          filterVerdict: "passed",
          baselined: row.baselined,
          hasApplication: withApplication.has(row.id),
        });
      }
    }

    promoteFilteredApplications(txDb, newlyPassedIds, nowIso);
    removePostingsFromFts(txDb, newlySkippedIds);
  });

  return { changedCount: decisions.length, newlyPassedIds, newlySkippedIds };
}

/** Re-evaluates all open, non-baselined postings against updated discovery rules. */
export function refilterActiveOpenPostings(
  db: AppDatabase,
  rules: DiscoveryFilterRules,
  eventBus?: EventBus,
): RefilterSummary {
  const rows = db
    .select(REFILTER_COLUMNS)
    .from(jobPostings)
    .where(and(sql`${jobPostings.closedAt} IS NULL`, eq(jobPostings.baselined, false)))
    .all();

  const { newlyPassedIds, newlySkippedIds } = refilterRows(db, rows, compilePostingFilter(rules));

  if (newlyPassedIds.length > 0 || newlySkippedIds.length > 0) {
    eventBus?.publish({
      type: "postings.updated",
      discoveredCount: newlyPassedIds.length,
      reopenedCount: 0,
      closedCount: newlySkippedIds.length,
      deletedCount: 0,
      updatedAt: new Date().toISOString(),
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
  const stopped = () => input.signal?.aborted === true || !input.sqlite.open;

  let evaluatedCount = 0;
  let changedCount = 0;
  let lastRowId = 0;

  try {
    while (!stopped()) {
      const rows = input.db
        .select({ ...REFILTER_COLUMNS, rowid: sql<number>`rowid` })
        .from(jobPostings)
        .where(
          sql`${jobPostings.closedAt} IS NULL AND ${jobPostings.baselined} = 1 AND rowid > ${lastRowId}`,
        )
        .orderBy(sql`rowid`)
        .limit(chunkSize)
        .all();
      const lastRow = rows.at(-1);
      if (lastRow === undefined) break;
      evaluatedCount += rows.length;
      lastRowId = lastRow.rowid;

      if (stopped()) break;
      changedCount += refilterRows(input.db, rows, evaluate).changedCount;

      if (rows.length < chunkSize) break;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  } catch (error) {
    if (stopped()) return { evaluatedCount, changedCount };
    throw error;
  }

  return { evaluatedCount, changedCount };
}

/** One chunk of experience-dependent postings parsed by another parser version, if any. */
export function selectExperiencePending(db: AppDatabase) {
  return db
    .select(REFILTER_COLUMNS)
    .from(jobPostings)
    .where(
      and(
        EXPERIENCE_DEPENDENT,
        eq(jobPostings.hasDescription, true),
        sql`${jobPostings.experienceParserVersion} IS NOT ${EXPERIENCE_PARSER_VERSION}`,
      ),
    )
    .limit(EXPERIENCE_BACKFILL_CHUNK_SIZE);
}

/**
 * Brings every open posting whose verdict hinges on the experience parser to the current
 * parser version and re-decides it. Safe on every start: a current database does one indexed
 * read and no writes. Every row it touches leaves the pending set, either stamped with the
 * current version or skipped by another rule.
 */
export function backfillExperienceRequirements(db: AppDatabase): number {
  const rules = getCandidateProfile(db)?.discoveryRules ?? DiscoveryFilterRulesSchema.parse({});
  const evaluate = compilePostingFilter(rules);
  const seen = new Set<string>();
  while (true) {
    const rows = selectExperiencePending(db).all();
    if (rows.length === 0 || rows.some((row) => seen.has(row.id))) break;
    for (const row of rows) seen.add(row.id);
    refilterRows(db, rows, evaluate);
  }
  return seen.size;
}
