import crypto from "node:crypto";
import {
  type ApplicationDetail,
  type ApplicationStatus,
  type Board,
  type BoardScanError,
  type CliProvider,
  DiscoveryFilterRulesSchema,
  type KeywordSpan,
  type NormalizedAtsPosting,
  type SourceId,
  type TailorResumeResult,
} from "@nightswatch/shared";
import { and, eq } from "drizzle-orm";
import { type BoardPollAttempt, fetchPostingByUrl, isPollDue, pollBoards } from "../ats/index.js";
import { type BoardFailure, classifyPollError } from "../boards/health.js";
import {
  applyBoardSafetyNets,
  claimPostingsForBoard,
  countCoolingDownBoards,
  findBoard,
  listDueBoards,
  loadSeenExternalIds,
  recordBoardPoll,
} from "../boards/repo.js";
import type { AppDatabase, SqliteDatabase } from "../db/client.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import { getApplicationDetail, getRuntimeState, updateRuntimeState } from "../db/queries.js";
import { applications, jobPostings } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import {
  closeUnseenPostings,
  deleteExpiredPostings,
  fillPublishedAt,
  markPostingsListed,
  pollProvesCoverage,
  touchUnreadablePostings,
} from "../postings/lifecycle.js";
import { enqueuePrepare } from "../prepare/jobs.js";
import {
  type AgenticProviderRunner,
  type StructuredProviderRunner,
  createCliProviderRunner,
} from "../providers/index.js";
import { type FinalResumeValidator, tailorResumeForApplication } from "../resume/index.js";
import { getAppSettings, getCustomStagePrompt, resolveStageTarget } from "../settings/index.js";
import { tagPostingSkills } from "../skills/match.js";
import { SKILL_TAGGER_VERSION } from "../skills/tagger.js";
import { type KeywordExtractionResult, extractKeywordsForPosting } from "./extract-keywords.js";
import { evaluatePostingFilter } from "./filter.js";
import { recordTraceStep } from "./trace.js";

export interface IngestPostingResult {
  created: boolean;
  postingId: string;
  applicationId: string | null;
  filterVerdict: "passed" | "skipped";
  filterReason: string | null;
}

export interface PollRunResult {
  isFirstSync: boolean;
  boardsPolled: number;
  boardsCoolingDown: number;
  discoveredCount: number;
  existingCount: number;
  unreadableCount: number;
  passedCount: number;
  skippedCount: number;
  createdApplicationIds: string[];
  queuedPrepareIds: string[];
  boardErrors: BoardScanError[];
  reopenedCount: number;
  closedCount: number;
  deletedCount: number;
}

export interface IngestJobUrlResult {
  created: boolean;
  detail: ApplicationDetail;
}

export interface RunKeywordExtractionResult {
  applicationId: string;
  postingId: string;
  spans: KeywordSpan[];
  provider: CliProvider;
  model: string | null;
  durationMs: number;
  retries: number;
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

type JobPostingRow = typeof jobPostings.$inferSelect;

/** Runs the fast keyword model on one posting and caches its spans on the posting row. */
export async function extractPostingKeywords(input: {
  db: AppDatabase;
  posting: JobPostingRow;
  target: { provider: CliProvider; model?: string };
  runner: StructuredProviderRunner;
  promptOverride?: string;
  timeoutMs?: number;
  maxRetries?: number;
}): Promise<KeywordExtractionResult> {
  const extraction = await extractKeywordsForPosting({
    postingId: input.posting.id,
    title: input.posting.title,
    company: input.posting.company,
    description: input.posting.description,
    provider: input.target.provider,
    model: input.target.model,
    promptOverride: input.promptOverride ?? getCustomStagePrompt(input.db, "extract_keywords"),
    runner: input.runner,
    timeoutMs: input.timeoutMs,
    maxRetries: input.maxRetries,
  });
  input.db
    .update(jobPostings)
    .set({ keywordSpansJson: JSON.stringify(extraction.spans) })
    .where(eq(jobPostings.id, input.posting.id))
    .run();
  return extraction;
}

export async function runKeywordExtractionForApplication(input: {
  db: AppDatabase;
  eventBus?: EventBus;
  applicationId: string;
  /** Overrides the configured extract_keywords route. */
  provider?: CliProvider;
  model?: string;
  promptOverride?: string;
  runner?: StructuredProviderRunner;
  timeoutMs?: number;
  maxRetries?: number;
}): Promise<RunKeywordExtractionResult> {
  const row = input.db
    .select({
      application: applications,
      posting: jobPostings,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .where(eq(applications.id, input.applicationId))
    .get();

  if (!row) {
    throw new Error(`Application not found: ${input.applicationId}`);
  }

  const target = input.provider
    ? { provider: input.provider, model: input.model }
    : resolveStageTarget(input.db, "extract_keywords");
  const startedAt = new Date().toISOString();
  const startedMs = performance.now();

  try {
    const extraction = await extractPostingKeywords({
      db: input.db,
      posting: row.posting,
      target,
      runner: input.runner ?? createCliProviderRunner(),
      promptOverride: input.promptOverride,
      timeoutMs: input.timeoutMs,
      maxRetries: input.maxRetries,
    });
    const finishedAt = new Date().toISOString();

    input.db
      .update(applications)
      .set({ updatedAt: finishedAt })
      .where(eq(applications.id, input.applicationId))
      .run();

    recordTraceStep(input.db, {
      applicationId: input.applicationId,
      stage: "extract_keywords",
      status: "succeeded",
      provider: extraction.provider,
      model: extraction.model,
      durationMs: extraction.durationMs,
      retries: extraction.retries,
      startedAt,
      finishedAt,
    });

    input.eventBus?.publish({
      type: "application.updated",
      applicationId: input.applicationId,
      status: row.application.status as ApplicationStatus,
      updatedAt: finishedAt,
    });

    return {
      applicationId: input.applicationId,
      postingId: row.posting.id,
      spans: extraction.spans,
      provider: extraction.provider,
      model: extraction.model,
      durationMs: extraction.durationMs,
      retries: extraction.retries,
    };
  } catch (error) {
    const finishedAt = new Date().toISOString();
    const message = error instanceof Error ? error.message : String(error);
    recordTraceStep(input.db, {
      applicationId: input.applicationId,
      stage: "extract_keywords",
      status: "failed",
      provider: target.provider,
      model: target.model ?? null,
      durationMs: Math.round(performance.now() - startedMs),
      retries: 0,
      error: message,
      startedAt,
      finishedAt,
    });
    throw error;
  }
}

export async function runResumeTailoringForApplication(input: {
  db: AppDatabase;
  dataDir: string;
  eventBus?: EventBus;
  applicationId: string;
  provider?: CliProvider;
  model?: string;
  baseResumeOverride?: string;
  promptOverride?: string;
  timeoutMs?: number;
  keepTmp?: boolean;
  agenticRunner?: AgenticProviderRunner;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
}): Promise<TailorResumeResult> {
  return tailorResumeForApplication({
    ...input,
    promptOverride: input.promptOverride ?? getCustomStagePrompt(input.db, "tailor_resume"),
  });
}

export async function ingestNormalizedPosting(input: {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  eventBus?: EventBus;
  posting: NormalizedAtsPosting;
  /** Catalog board that listed or owns the posting, or null when the catalog has none. */
  boardId: string | null;
  indexOnly: boolean;
  baselined?: boolean;
  /** Only explicit user actions (such as pasting a URL) clear an existing baseline flag. */
  unbaseline?: boolean;
}): Promise<IngestPostingResult> {
  const existingPosting = input.db
    .select()
    .from(jobPostings)
    .where(
      and(
        eq(jobPostings.source, input.posting.source),
        eq(jobPostings.externalId, input.posting.externalId),
      ),
    )
    .get();

  if (existingPosting) {
    // Fill gaps only: a re-hydrated body for an empty one, a board for an unlinked row, and a
    // publish date the row was ingested without.
    const patch: Partial<typeof jobPostings.$inferInsert> = {};
    if (existingPosting.description === "" && input.posting.description !== "") {
      patch.description = input.posting.description;
      if (existingPosting.filterVerdict === "passed") {
        patch.skillTagsJson = JSON.stringify(
          tagPostingSkills({ title: existingPosting.title, description: patch.description }),
        );
        patch.skillTagsVersion = SKILL_TAGGER_VERSION;
      }
    }
    if (existingPosting.boardId === null && input.boardId !== null) {
      patch.boardId = input.boardId;
    }
    if (existingPosting.publishedAt === null && input.posting.publishedAt !== null) {
      patch.publishedAt = input.posting.publishedAt;
    }
    if (existingPosting.baselined && input.unbaseline === true) {
      patch.baselined = false;
    }
    if (Object.keys(patch).length > 0) {
      input.db.update(jobPostings).set(patch).where(eq(jobPostings.id, existingPosting.id)).run();
    }

    const existingApp = input.db
      .select({ id: applications.id })
      .from(applications)
      .where(eq(applications.jobPostingId, existingPosting.id))
      .get();

    return {
      created: false,
      postingId: existingPosting.id,
      applicationId: existingApp?.id ?? null,
      filterVerdict: existingPosting.filterVerdict as "passed" | "skipped",
      filterReason: existingPosting.filterReason,
    };
  }

  const discoveredAt = new Date().toISOString();
  const profile = getCandidateProfile(input.db);
  const rules = profile?.discoveryRules ?? DiscoveryFilterRulesSchema.parse({});
  const filterStartMs = performance.now();
  const filterStartIso = new Date(Math.max(Date.now(), Date.parse(discoveredAt) + 1)).toISOString();
  const filterResult = evaluatePostingFilter(input.posting, rules);
  const filterDurationMs = Math.max(0, Math.round(performance.now() - filterStartMs));
  const filterEndIso = new Date(Math.max(Date.now(), Date.parse(filterStartIso))).toISOString();

  const postingId = makeId("job");
  input.db
    .insert(jobPostings)
    .values({
      id: postingId,
      source: input.posting.source,
      boardId: input.boardId,
      externalId: input.posting.externalId,
      company: input.posting.company,
      companyLogoUrl: input.posting.companyLogoUrl,
      title: input.posting.title,
      location: input.posting.location,
      remotePolicy: input.posting.remotePolicy,
      salaryRange: input.posting.salaryRange,
      url: input.posting.url,
      description: input.posting.description,
      filterVerdict: filterResult.verdict,
      filterReason: filterResult.reason,
      keywordSpansJson: "[]",
      // Passed postings are tagged now, so every finding is scorable the moment it lands.
      ...(filterResult.verdict === "passed"
        ? {
            skillTagsJson: JSON.stringify(tagPostingSkills(input.posting)),
            skillTagsVersion: SKILL_TAGGER_VERSION,
          }
        : {}),
      publishedAt: input.posting.publishedAt,
      discoveredAt,
      lastSeenAt: discoveredAt,
      baselined: input.baselined ?? false,
    })
    .run();

  if (input.indexOnly) {
    return {
      created: true,
      postingId,
      applicationId: null,
      filterVerdict: filterResult.verdict,
      filterReason: filterResult.reason,
    };
  }

  const status: ApplicationStatus = filterResult.verdict === "passed" ? "working" : "filtered";
  const applicationId = makeId("app");
  input.db
    .insert(applications)
    .values({
      id: applicationId,
      jobPostingId: postingId,
      status,
      needsInputReason: null,
      submittedAt: null,
      createdAt: discoveredAt,
      updatedAt: filterEndIso,
    })
    .run();

  recordTraceStep(input.db, {
    applicationId,
    stage: "discover",
    status: "succeeded",
    durationMs: 0,
    startedAt: discoveredAt,
    finishedAt: discoveredAt,
  });

  recordTraceStep(input.db, {
    applicationId,
    stage: "filter",
    status: filterResult.verdict === "passed" ? "succeeded" : "skipped",
    durationMs: filterDurationMs,
    error: filterResult.reason,
    startedAt: filterStartIso,
    finishedAt: filterEndIso,
  });

  input.eventBus?.publish({
    type: "application.updated",
    applicationId,
    status,
    updatedAt: filterEndIso,
  });

  return {
    created: true,
    postingId,
    applicationId,
    filterVerdict: filterResult.verdict,
    filterReason: filterResult.reason,
  };
}

export async function runBoardPoll(input: {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  eventBus?: EventBus;
  fetchImpl?: typeof fetch;
  sources?: readonly SourceId[];
  minIntervalMs?: number;
  signal?: AbortSignal;
  skipMaintenance?: boolean;
}): Promise<PollRunResult> {
  const isFirstSync = !getRuntimeState(input.db).firstSyncCompleted;
  const autoPrepare = getAppSettings(input.db).autoPrepare;
  const startedAt = new Date();
  const sourceSet = input.sources ? new Set(input.sources) : null;
  const minIntervalMs = input.minIntervalMs ?? 0;
  const dueBoards = listDueBoards(input.db, startedAt).filter(
    (board) =>
      (sourceSet === null || sourceSet.has(board.source)) &&
      isPollDue(board, startedAt, minIntervalMs),
  );
  const boardsCoolingDown = countCoolingDownBoards(input.db, startedAt);

  let discoveredCount = 0;
  let existingCount = 0;
  let unreadableCount = 0;
  let passedCount = 0;
  let skippedCount = 0;
  let reopenedCount = 0;
  let closedCount = 0;
  const createdApplicationIds: string[] = [];
  const queuedPrepareIds: string[] = [];
  const boardErrors: BoardScanError[] = [];

  const handleAttempt = async (attempt: BoardPollAttempt<Board>) => {
    // Intentional cancellation (such as daemon shutdown) must never mutate board health or
    // record partial/unclean outcomes as failures.
    if (input.signal?.aborted) {
      return;
    }

    const { board } = attempt;
    const reportFailure = (failure: BoardFailure) => {
      recordBoardPoll(input.db, board, { kind: "failed", failure });
      boardErrors.push({
        boardId: board.id,
        source: board.source,
        boardToken: board.boardToken,
        company: board.company,
        failureKind: failure.kind,
        error: failure.error,
      });
    };

    if (!attempt.ok) {
      reportFailure(classifyPollError(attempt.error));
      return;
    }

    const { outcome } = attempt;
    existingCount += outcome.seenExternalIds.length;
    unreadableCount += outcome.unreadableExternalIds.length;
    claimPostingsForBoard(input.db, board, outcome.seenExternalIds);

    // A board's backlog is baselined and indexed without queueing until its first successful
    // poll, the same way the first sync is, so initial backlogs stay in the seen-set without
    // flooding Recent Findings or the Prepare queue.
    const boardBaselined = isFirstSync || board.lastSuccessAt === null;
    const boardIndexOnly = boardBaselined || !autoPrepare;
    let boardDiscoveredCount = 0;

    for (const posting of outcome.postings) {
      const ingested = await ingestNormalizedPosting({
        db: input.db,
        sqlite: input.sqlite,
        eventBus: input.eventBus,
        posting,
        boardId: board.id,
        indexOnly: boardIndexOnly,
        baselined: boardBaselined,
      });

      if (!ingested.created) {
        existingCount += 1;
        continue;
      }

      discoveredCount += 1;
      boardDiscoveredCount += 1;
      if (ingested.filterVerdict === "passed") {
        passedCount += 1;
      } else {
        skippedCount += 1;
      }
      if (ingested.applicationId) {
        createdApplicationIds.push(ingested.applicationId);
        // Applications exist for new postings only while Auto Prepare is on.
        if (
          ingested.filterVerdict === "passed" &&
          enqueuePrepare(input.db, ingested.applicationId).kind === "enqueued"
        ) {
          queuedPrepareIds.push(ingested.applicationId);
        }
      }
    }

    const listedAt = new Date();
    const boardReopenedCount = markPostingsListed(
      input.db,
      board.source,
      [...outcome.postings.map((posting) => posting.externalId), ...outcome.seenExternalIds],
      listedAt,
    );
    reopenedCount += boardReopenedCount;
    fillPublishedAt(input.db, board.source, outcome.seenPublishedAt);
    touchUnreadablePostings(input.db, board.source, outcome.unreadableExternalIds, listedAt);
    const boardClosedCount = pollProvesCoverage(outcome)
      ? closeUnseenPostings(input.db, board.id, listedAt)
      : 0;
    closedCount += boardClosedCount;

    if (outcome.completedCleanly) {
      recordBoardPoll(input.db, board, {
        kind: "succeeded",
        listedCount:
          outcome.postings.length +
          outcome.seenExternalIds.length +
          outcome.unreadableExternalIds.length,
      });
    } else {
      reportFailure({ kind: "transient", error: "Board listing did not complete" });
    }

    if (boardDiscoveredCount > 0 || boardReopenedCount > 0 || boardClosedCount > 0) {
      input.eventBus?.publish({
        type: "postings.updated",
        discoveredCount: boardDiscoveredCount,
        reopenedCount: boardReopenedCount,
        closedCount: boardClosedCount,
        deletedCount: 0,
        updatedAt: listedAt.toISOString(),
      });
    }
  };

  await pollBoards(dueBoards, {
    fetchImpl: input.fetchImpl,
    signal: input.signal,
    seenExternalIdsFor: (source: SourceId) => loadSeenExternalIds(input.db, source, startedAt),
    onAttempt: handleAttempt,
  });

  if (isFirstSync && !input.signal?.aborted) {
    updateRuntimeState(input.db, { firstSyncCompleted: true });
  }

  const finishedAt = new Date();
  let safetyClosedCount = 0;
  let deletedCount = 0;
  if (!input.skipMaintenance && !input.signal?.aborted) {
    const maintenance = runCatalogMaintenance(input.db, input.eventBus, finishedAt);
    safetyClosedCount = maintenance.closedCount;
    deletedCount = maintenance.deletedCount;
    closedCount += safetyClosedCount;
  }

  if (isFirstSync && !input.signal?.aborted && safetyClosedCount === 0 && deletedCount === 0) {
    input.eventBus?.publish({
      type: "postings.updated",
      discoveredCount: 0,
      reopenedCount: 0,
      closedCount: 0,
      deletedCount: 0,
      updatedAt: finishedAt.toISOString(),
    });
  }

  return {
    isFirstSync,
    boardsPolled: dueBoards.length,
    boardsCoolingDown,
    discoveredCount,
    existingCount,
    unreadableCount,
    passedCount,
    skippedCount,
    createdApplicationIds,
    queuedPrepareIds,
    boardErrors,
    reopenedCount,
    closedCount,
    deletedCount,
  };
}

/**
 * Runs catalog-wide board safety nets and closed-posting retention cleanup. Call only when no
 * board polls are active so safety nets never race with an in-flight poll.
 */
export function runCatalogMaintenance(
  db: AppDatabase,
  eventBus?: EventBus,
  now: Date = new Date(),
): { closedCount: number; deletedCount: number } {
  const closedCount = applyBoardSafetyNets(db, now);
  const deletedCount = deleteExpiredPostings(
    db,
    getAppSettings(db).deleteClosedPostingsAfterDays,
    now,
  );
  if (closedCount > 0 || deletedCount > 0) {
    eventBus?.publish({
      type: "postings.updated",
      discoveredCount: 0,
      reopenedCount: 0,
      closedCount,
      deletedCount,
      updatedAt: now.toISOString(),
    });
  }
  return { closedCount, deletedCount };
}

/**
 * Returns the posting's application, creating it with discover and filter trace steps when the
 * posting has none yet. Null when the posting does not exist.
 */
export function ensureApplicationForPosting(input: {
  db: AppDatabase;
  eventBus?: EventBus;
  postingId: string;
}): { applicationId: string; created: boolean } | null {
  const posting = input.db
    .select({ filterVerdict: jobPostings.filterVerdict, filterReason: jobPostings.filterReason })
    .from(jobPostings)
    .where(eq(jobPostings.id, input.postingId))
    .get();
  if (!posting) {
    return null;
  }
  const existing = input.db
    .select({ id: applications.id })
    .from(applications)
    .where(eq(applications.jobPostingId, input.postingId))
    .get();
  if (existing) {
    return { applicationId: existing.id, created: false };
  }

  const now = new Date().toISOString();
  const passed = posting.filterVerdict === "passed";
  const status: ApplicationStatus = passed ? "working" : "filtered";
  const applicationId = makeId("app");
  input.db
    .insert(applications)
    .values({
      id: applicationId,
      jobPostingId: input.postingId,
      status,
      needsInputReason: null,
      submittedAt: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  recordTraceStep(input.db, {
    applicationId,
    stage: "discover",
    status: "succeeded",
    durationMs: 0,
    startedAt: now,
    finishedAt: now,
  });
  recordTraceStep(input.db, {
    applicationId,
    stage: "filter",
    status: passed ? "succeeded" : "skipped",
    durationMs: 0,
    error: posting.filterReason,
    startedAt: now,
    finishedAt: now,
  });
  input.eventBus?.publish({
    type: "application.updated",
    applicationId,
    status,
    updatedAt: now,
  });
  return { applicationId, created: true };
}

export async function ingestJobByUrl(input: {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  eventBus?: EventBus;
  url: string;
  fetchImpl?: typeof fetch;
}): Promise<IngestJobUrlResult> {
  const { posting, board } = await fetchPostingByUrl(input.url, {
    fetchImpl: input.fetchImpl,
    findBoard: (source, boardToken) => findBoard(input.db, source, boardToken),
  });
  const ingested = await ingestNormalizedPosting({
    db: input.db,
    sqlite: input.sqlite,
    eventBus: input.eventBus,
    posting,
    boardId: board?.id ?? null,
    indexOnly: false,
    baselined: false,
    unbaseline: true,
  });
  // A successful direct fetch is evidence the posting is live.
  markPostingsListed(input.db, posting.source, [posting.externalId], new Date());

  const ensured = ensureApplicationForPosting({
    db: input.db,
    eventBus: input.eventBus,
    postingId: ingested.postingId,
  });
  if (!ensured) {
    throw new Error(`Failed to load ingested posting ${ingested.postingId}`);
  }
  const detail = getApplicationDetail(input.db, ensured.applicationId);
  if (!detail) {
    throw new Error(`Failed to load application ${ensured.applicationId}`);
  }
  return { created: ingested.created || ensured.created, detail };
}
