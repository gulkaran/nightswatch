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
import { applications, jobPostings, traceSteps } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import {
  closeUnseenPostings,
  deleteExpiredPostings,
  markPostingsListed,
  pollProvesCoverage,
  touchUnreadablePostings,
} from "../postings/lifecycle.js";
import {
  type AgenticProviderRunner,
  type StructuredProviderRunner,
  createCliProviderRunner,
} from "../providers/index.js";
import { type FinalResumeValidator, tailorResumeForApplication } from "../resume/index.js";
import { getAppSettings, getCustomStagePrompt } from "../settings/index.js";
import { extractKeywordsForPosting } from "./extract-keywords.js";
import { evaluatePostingFilter } from "./filter.js";

export interface KeywordExtractionOptions {
  enabled: boolean;
  provider: CliProvider;
  model?: string;
  promptOverride?: string;
  runner?: StructuredProviderRunner;
  timeoutMs?: number;
  maxRetries?: number;
}

export interface IngestPostingResult {
  created: boolean;
  postingId: string;
  applicationId: string | null;
  filterVerdict: "passed" | "skipped";
  filterReason: string | null;
  keywordSpans: KeywordSpan[];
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

function recordTraceStep(
  db: AppDatabase,
  input: {
    applicationId: string;
    stage: "discover" | "filter" | "extract_keywords";
    status: "succeeded" | "failed" | "skipped";
    provider?: CliProvider | null;
    model?: string | null;
    durationMs: number;
    retries?: number;
    error?: string | null;
    startedAt: string;
    finishedAt: string;
  },
): void {
  db.insert(traceSteps)
    .values({
      id: makeId("step"),
      applicationId: input.applicationId,
      stage: input.stage,
      status: input.status,
      provider: input.provider ?? null,
      model: input.model ?? null,
      durationMs: Math.max(0, Math.round(input.durationMs)),
      retries: input.retries ?? 0,
      error: input.error ?? null,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
    })
    .run();
}

export async function runKeywordExtractionForApplication(input: {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  eventBus?: EventBus;
  applicationId: string;
  provider: CliProvider;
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

  const runner = input.runner ?? createCliProviderRunner();
  const startedAt = new Date().toISOString();
  const startedMs = performance.now();

  try {
    const extraction = await extractKeywordsForPosting({
      postingId: row.posting.id,
      title: row.posting.title,
      company: row.posting.company,
      description: row.posting.description,
      provider: input.provider,
      model: input.model,
      promptOverride: input.promptOverride ?? getCustomStagePrompt(input.db, "extract_keywords"),
      runner,
      timeoutMs: input.timeoutMs,
      maxRetries: input.maxRetries,
    });
    const finishedAt = new Date().toISOString();

    input.db
      .update(jobPostings)
      .set({
        keywordSpansJson: JSON.stringify(extraction.spans),
      })
      .where(eq(jobPostings.id, row.posting.id))
      .run();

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
      provider: input.provider,
      model: input.model ?? null,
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
  extractKeywords?: KeywordExtractionOptions;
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
    // Fill gaps only: a re-hydrated body for an empty one, and a board for an unlinked row.
    const patch: Partial<typeof jobPostings.$inferInsert> = {};
    if (existingPosting.description === "" && input.posting.description !== "") {
      patch.description = input.posting.description;
    }
    if (existingPosting.boardId === null && input.boardId !== null) {
      patch.boardId = input.boardId;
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
      keywordSpans: JSON.parse(existingPosting.keywordSpansJson) as KeywordSpan[],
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
      discoveredAt,
      lastSeenAt: discoveredAt,
    })
    .run();

  if (input.indexOnly) {
    return {
      created: true,
      postingId,
      applicationId: null,
      filterVerdict: filterResult.verdict,
      filterReason: filterResult.reason,
      keywordSpans: [],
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

  let keywordSpans: KeywordSpan[] = [];
  if (filterResult.verdict === "passed" && input.extractKeywords?.enabled) {
    const extraction = await runKeywordExtractionForApplication({
      db: input.db,
      sqlite: input.sqlite,
      eventBus: input.eventBus,
      applicationId,
      provider: input.extractKeywords.provider,
      model: input.extractKeywords.model,
      promptOverride: input.extractKeywords.promptOverride,
      runner: input.extractKeywords.runner,
      timeoutMs: input.extractKeywords.timeoutMs,
      maxRetries: input.extractKeywords.maxRetries,
    });
    keywordSpans = extraction.spans;
  }

  return {
    created: true,
    postingId,
    applicationId,
    filterVerdict: filterResult.verdict,
    filterReason: filterResult.reason,
    keywordSpans,
  };
}

export async function runBoardPoll(input: {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  eventBus?: EventBus;
  fetchImpl?: typeof fetch;
  extractKeywords?: KeywordExtractionOptions;
}): Promise<PollRunResult> {
  const runtime = getRuntimeState(input.db);
  const isFirstSync = !runtime.firstSyncCompleted;
  const indexOnly = isFirstSync || runtime.operatingMode === "discover";
  const startedAt = new Date();
  const dueBoards = listDueBoards(input.db, startedAt).filter((board) =>
    isPollDue(board, startedAt),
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
  const boardErrors: BoardScanError[] = [];

  const handleAttempt = async (attempt: BoardPollAttempt<Board>) => {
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

    // A board's backlog is indexed, not queued, until its first successful poll, the same way
    // the first sync is, so a new board never floods the pipeline with old postings.
    const boardIndexOnly = indexOnly || board.lastSuccessAt === null;

    for (const posting of outcome.postings) {
      const ingested = await ingestNormalizedPosting({
        db: input.db,
        sqlite: input.sqlite,
        eventBus: input.eventBus,
        posting,
        boardId: board.id,
        indexOnly: boardIndexOnly,
        extractKeywords: boardIndexOnly ? undefined : input.extractKeywords,
      });

      if (!ingested.created) {
        existingCount += 1;
        continue;
      }

      discoveredCount += 1;
      if (ingested.filterVerdict === "passed") {
        passedCount += 1;
      } else {
        skippedCount += 1;
      }
      if (ingested.applicationId) {
        createdApplicationIds.push(ingested.applicationId);
      }
    }

    const listedAt = new Date();
    reopenedCount += markPostingsListed(
      input.db,
      board.source,
      [...outcome.postings.map((posting) => posting.externalId), ...outcome.seenExternalIds],
      listedAt,
    );
    touchUnreadablePostings(input.db, board.source, outcome.unreadableExternalIds, listedAt);
    if (pollProvesCoverage(outcome)) {
      closedCount += closeUnseenPostings(input.db, board.id, listedAt);
    }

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
  };

  await pollBoards(dueBoards, {
    fetchImpl: input.fetchImpl,
    seenExternalIdsFor: (source: SourceId) => loadSeenExternalIds(input.db, source, startedAt),
    onAttempt: handleAttempt,
  });

  if (isFirstSync) {
    updateRuntimeState(input.db, { firstSyncCompleted: true });
  }

  const finishedAt = new Date();
  closedCount += applyBoardSafetyNets(input.db, finishedAt);
  const deletedCount = deleteExpiredPostings(
    input.db,
    getAppSettings(input.db).deleteClosedPostingsAfterDays,
    finishedAt,
  );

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
    boardErrors,
    reopenedCount,
    closedCount,
    deletedCount,
  };
}

export async function ingestJobByUrl(input: {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  eventBus?: EventBus;
  url: string;
  fetchImpl?: typeof fetch;
  extractKeywords?: KeywordExtractionOptions;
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
    extractKeywords: input.extractKeywords,
  });
  // A successful direct fetch is evidence the posting is live.
  markPostingsListed(input.db, posting.source, [posting.externalId], new Date());

  if (!ingested.applicationId) {
    const now = new Date().toISOString();
    const status: ApplicationStatus = ingested.filterVerdict === "passed" ? "working" : "filtered";
    const applicationId = makeId("app");
    input.db
      .insert(applications)
      .values({
        id: applicationId,
        jobPostingId: ingested.postingId,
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
      status: ingested.filterVerdict === "passed" ? "succeeded" : "skipped",
      durationMs: 0,
      error: ingested.filterReason,
      startedAt: now,
      finishedAt: now,
    });

    input.eventBus?.publish({
      type: "application.updated",
      applicationId,
      status,
      updatedAt: now,
    });

    if (ingested.filterVerdict === "passed" && input.extractKeywords?.enabled) {
      await runKeywordExtractionForApplication({
        db: input.db,
        sqlite: input.sqlite,
        eventBus: input.eventBus,
        applicationId,
        provider: input.extractKeywords.provider,
        model: input.extractKeywords.model,
        promptOverride: input.extractKeywords.promptOverride,
        runner: input.extractKeywords.runner,
        timeoutMs: input.extractKeywords.timeoutMs,
        maxRetries: input.extractKeywords.maxRetries,
      });
    }

    const detail = getApplicationDetail(input.db, applicationId);
    if (!detail) {
      throw new Error(`Failed to load newly created application ${applicationId}`);
    }
    return { created: true, detail };
  }

  const detail = getApplicationDetail(input.db, ingested.applicationId);
  if (!detail) {
    throw new Error(`Failed to load application ${ingested.applicationId}`);
  }
  return { created: ingested.created, detail };
}
