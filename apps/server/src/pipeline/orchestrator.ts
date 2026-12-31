import crypto from "node:crypto";
import {
  type ApplicationDetail,
  type ApplicationStatus,
  type Board,
  type BoardScanError,
  type CliProvider,
  type DiscoveryFilterRules,
  DiscoveryFilterRulesSchema,
  type KeywordSpan,
  type NormalizedAtsPosting,
  type SourceId,
  type TailorResumeResult,
  type ThinkingLevel,
} from "@nightswatch/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  type BoardPollAttempt,
  SOURCE_ADAPTERS,
  fetchPostingByUrl,
  isPollDue,
  pollBoards,
} from "../ats/index.js";
import type { DomainRateLimiter } from "../ats/rate-limit.js";
import { type BoardFailure, classifyPollError } from "../boards/health.js";
import {
  applyBoardSafetyNets,
  claimPostingsForBoard,
  countCoolingDownBoards,
  findBoard,
  listDueBoards,
  loadClosedExternalIds,
  loadMissingPublishedIds,
  loadSeenExternalIdsForBoard,
  loadUnlinkedExternalIds,
  loadUnlinkedSeenExternalIds,
  recordBoardPoll,
} from "../boards/repo.js";
import {
  choosePollMode,
  deduplicateOracleSubsetSites,
  isBoardDue,
  recomputeBoardRings,
} from "../boards/rings.js";
import type { AppDatabase, SqliteDatabase } from "../db/client.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import {
  getPostingDescription,
  insertPostingWithDescription,
  syncPostingFts,
  upsertPostingDescription,
} from "../db/posting-storage.js";
import { getApplicationDetail, getRuntimeState, updateRuntimeState } from "../db/queries.js";
import { applications, candidateProfiles, jobPostings } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import {
  deleteExpiredPostings,
  fillPublishedAt,
  markPostingSeen,
  pollProvesCoverage,
  reconcileBoardListing,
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
import { usageRecorder } from "../usage/record.js";
import { EXPERIENCE_PARSER_VERSION, postingExperience } from "./experience.js";
import { type KeywordExtractionResult, extractKeywordsForPosting } from "./extract-keywords.js";
import {
  EXPERIENCE_REASON_PREFIX,
  type FilterEvaluation,
  type FilterablePosting,
  compileListingHydrationPredicate,
  compilePostingFilter,
  evaluatePostingFilter,
} from "./filter.js";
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
  posting: Pick<JobPostingRow, "id" | "title" | "company">;
  description?: string;
  target: { provider: CliProvider; model?: string; thinkingLevel?: ThinkingLevel };
  runner: StructuredProviderRunner;
  promptOverride?: string;
  timeoutMs?: number;
  maxRetries?: number;
}): Promise<KeywordExtractionResult> {
  const description = input.description ?? getPostingDescription(input.db, input.posting.id);
  const extraction = await extractKeywordsForPosting({
    postingId: input.posting.id,
    title: input.posting.title,
    company: input.posting.company,
    description,
    provider: input.target.provider,
    model: input.target.model,
    thinkingLevel: input.target.thinkingLevel,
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
  thinkingLevel?: ThinkingLevel;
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
    ? { provider: input.provider, model: input.model, thinkingLevel: input.thinkingLevel }
    : resolveStageTarget(input.db, "extract_keywords");
  const startedAt = new Date().toISOString();
  const startedMs = performance.now();

  try {
    const extraction = await extractPostingKeywords({
      db: input.db,
      posting: row.posting,
      target,
      runner:
        input.runner ??
        createCliProviderRunner({ onUsage: usageRecorder(input.db, "extract_keywords") }),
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
  thinkingLevel?: ThinkingLevel;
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

export interface IngestNormalizedPostingInput {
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
  /** Optional hoisted filter evaluator so bulk board polls reuse compiled rules. */
  evaluateFilter?: (posting: FilterablePosting) => FilterEvaluation;
  /** True when the caller already wraps this write in a SQLite transaction. */
  inTransaction?: boolean;
}

interface IngestNormalizedPostingSyncResult extends IngestPostingResult {
  publishedEvent?: {
    type: "application.updated";
    applicationId: string;
    status: ApplicationStatus;
    updatedAt: string;
  };
}

function ingestNormalizedPostingSync(
  input: IngestNormalizedPostingInput,
): IngestNormalizedPostingSyncResult {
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
    let rehydratedDescription: string | null = null;
    if (!existingPosting.hasDescription && input.posting.description !== "") {
      upsertPostingDescription(input.db, existingPosting.id, input.posting.description);
      patch.hasDescription = true;
      rehydratedDescription = input.posting.description;
    }
    if (existingPosting.boardId === null && input.boardId !== null) {
      patch.boardId = input.boardId;
    }
    if (existingPosting.publishedAt === null && input.posting.publishedAt !== null) {
      patch.publishedAt = input.posting.publishedAt;
    }
    const unbaselined = existingPosting.baselined && input.unbaseline === true;
    let resolvedDescription: string | null = rehydratedDescription;
    const readDescription = (): string => {
      if (resolvedDescription === null) {
        resolvedDescription = getPostingDescription(input.db, existingPosting.id);
      }
      return resolvedDescription;
    };

    let requiredExperienceYears = existingPosting.requiredExperienceYears;
    if (
      rehydratedDescription !== null ||
      (unbaselined && existingPosting.experienceParserVersion !== EXPERIENCE_PARSER_VERSION)
    ) {
      const experience = postingExperience(readDescription());
      Object.assign(patch, experience);
      requiredExperienceYears = experience.requiredExperienceYears;
    }

    let effectiveVerdict = existingPosting.filterVerdict as "passed" | "skipped";
    let effectiveReason = existingPosting.filterReason;
    let verdictChanged = false;
    if (unbaselined) {
      patch.baselined = false;
    }
    if (unbaselined || rehydratedDescription !== null) {
      // Re-evaluate against current rules so direct URL ingestion never leaves a stale backlog
      // verdict if a background baselined refilter has not reached this row yet, and so a body
      // that arrives late is held to the experience rule.
      const filterable: FilterablePosting = {
        title: existingPosting.title,
        location: existingPosting.location,
        remotePolicy: existingPosting.remotePolicy,
        salaryRange: existingPosting.salaryRange,
        requiredExperienceYears,
      };
      const reevaluated = input.evaluateFilter
        ? input.evaluateFilter(filterable)
        : evaluatePostingFilter(
            filterable,
            getCandidateProfile(input.db)?.discoveryRules ?? DiscoveryFilterRulesSchema.parse({}),
          );
      if (
        reevaluated.verdict !== existingPosting.filterVerdict ||
        reevaluated.reason !== existingPosting.filterReason
      ) {
        patch.filterVerdict = reevaluated.verdict;
        patch.filterReason = reevaluated.reason;
        effectiveVerdict = reevaluated.verdict;
        effectiveReason = reevaluated.reason;
        verdictChanged = true;
      }
    }

    if (
      effectiveVerdict === "passed" &&
      (rehydratedDescription !== null ||
        ((unbaselined || verdictChanged) &&
          existingPosting.skillTagsVersion !== SKILL_TAGGER_VERSION))
    ) {
      patch.skillTagsJson = JSON.stringify(
        tagPostingSkills({
          title: existingPosting.title,
          description: readDescription(),
        }),
      );
      patch.skillTagsVersion = SKILL_TAGGER_VERSION;
    } else if (rehydratedDescription !== null && effectiveVerdict !== "passed") {
      patch.skillTagsJson = null;
      patch.skillTagsVersion = null;
    }

    if (Object.keys(patch).length > 0) {
      input.db.update(jobPostings).set(patch).where(eq(jobPostings.id, existingPosting.id)).run();
    }

    const existingApp = input.db
      .select({ id: applications.id, status: applications.status })
      .from(applications)
      .where(eq(applications.jobPostingId, existingPosting.id))
      .get();

    if (effectiveVerdict === "passed" && existingApp?.status === "filtered") {
      input.db
        .update(applications)
        .set({ status: "working", updatedAt: new Date().toISOString() })
        .where(eq(applications.id, existingApp.id))
        .run();
    }

    if (rehydratedDescription !== null || unbaselined || verdictChanged) {
      const nextBaselined = unbaselined ? false : existingPosting.baselined;
      syncPostingFts(input.db, {
        postingId: existingPosting.id,
        title: existingPosting.title,
        description: effectiveVerdict === "passed" ? readDescription() : "",
        filterVerdict: effectiveVerdict,
        baselined: nextBaselined,
        hasApplication: existingApp !== undefined,
      });
    }

    return {
      created: false,
      postingId: existingPosting.id,
      applicationId: existingApp?.id ?? null,
      filterVerdict: effectiveVerdict,
      filterReason: effectiveReason,
    };
  }

  const discoveredAt = new Date().toISOString();
  const filterStartMs = performance.now();
  const filterStartIso = new Date(Math.max(Date.now(), Date.parse(discoveredAt) + 1)).toISOString();
  const evaluate =
    input.evaluateFilter ??
    compilePostingFilter(
      getCandidateProfile(input.db)?.discoveryRules ?? DiscoveryFilterRulesSchema.parse({}),
    );
  const metadataResult = evaluate({
    ...input.posting,
    requiredExperienceYears: null,
  });
  let experience: {
    requiredExperienceYears: number | null;
    requiredExperienceEvidence: string | null;
    experienceParserVersion: string | null;
  } = {
    requiredExperienceYears: null,
    requiredExperienceEvidence: null,
    experienceParserVersion: null,
  };
  let filterResult = metadataResult;
  if (metadataResult.verdict === "passed") {
    experience = postingExperience(input.posting.description);
    filterResult = evaluate({
      ...input.posting,
      requiredExperienceYears: experience.requiredExperienceYears,
    });
  }
  const filterDurationMs = Math.max(0, Math.round(performance.now() - filterStartMs));
  const filterEndIso = new Date(Math.max(Date.now(), Date.parse(filterStartIso))).toISOString();

  const baselined = input.baselined ?? false;
  const isExperienceSkip = filterResult.reason?.startsWith(EXPERIENCE_REASON_PREFIX) === true;
  const omitSkippedBaselinePayload =
    baselined && filterResult.verdict === "skipped" && input.indexOnly && !isExperienceSkip;
  const storedDescription = omitSkippedBaselinePayload ? "" : input.posting.description;
  const storedFilterReason = omitSkippedBaselinePayload ? null : filterResult.reason;

  const postingId = makeId("job");
  insertPostingWithDescription(
    input.db,
    {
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
      filterVerdict: filterResult.verdict,
      filterReason: storedFilterReason,
      ...experience,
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
      missingSince: null,
      baselined,
    },
    storedDescription,
    { hasApplication: !input.indexOnly, inTransaction: input.inTransaction },
  );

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

  return {
    created: true,
    postingId,
    applicationId,
    filterVerdict: filterResult.verdict,
    filterReason: filterResult.reason,
    publishedEvent: {
      type: "application.updated" as const,
      applicationId,
      status,
      updatedAt: filterEndIso,
    },
  };
}

export async function ingestNormalizedPosting(
  input: IngestNormalizedPostingInput,
): Promise<IngestPostingResult> {
  const { publishedEvent, ...result } = input.db.transaction(() =>
    ingestNormalizedPostingSync({ ...input, inTransaction: true }),
  );
  if (publishedEvent) {
    input.eventBus?.publish(publishedEvent);
  }
  return result;
}

const INGEST_CHUNK_SIZE = 200;

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

interface SourcePollState {
  unlinkedSeenExternalIds: Set<string>;
  closedExternalIds: Set<string>;
  unlinkedExternalIds: Set<string>;
  missingPublishedIds: Map<string, string>;
}

export async function runBoardPoll(input: {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  eventBus?: EventBus;
  fetchImpl?: typeof fetch;
  sources?: readonly SourceId[];
  minIntervalMs?: number;
  adaptive?: boolean;
  baseIntervalMinutes?: number;
  rateLimiter?: DomainRateLimiter;
  signal?: AbortSignal;
  skipMaintenance?: boolean;
}): Promise<PollRunResult> {
  const isFirstSync = !getRuntimeState(input.db).firstSyncCompleted;
  const autoPrepare = getAppSettings(input.db).autoPrepare;
  let cachedProfileUpdatedAt: string | null | undefined = undefined;
  let evaluateFilter = compilePostingFilter(DiscoveryFilterRulesSchema.parse({}));
  let shouldHydrate = compileListingHydrationPredicate(DiscoveryFilterRulesSchema.parse({}));
  const getCurrentEvaluator = () => {
    const stamp =
      input.db
        .select({ updatedAt: candidateProfiles.updatedAt })
        .from(candidateProfiles)
        .orderBy(desc(candidateProfiles.updatedAt), asc(candidateProfiles.id))
        .limit(1)
        .get()?.updatedAt ?? null;
    if (stamp !== cachedProfileUpdatedAt) {
      cachedProfileUpdatedAt = stamp;
      const rules =
        getCandidateProfile(input.db)?.discoveryRules ?? DiscoveryFilterRulesSchema.parse({});
      evaluateFilter = compilePostingFilter(rules);
      shouldHydrate = compileListingHydrationPredicate(rules);
    }
    return evaluateFilter;
  };
  getCurrentEvaluator();
  const startedAt = new Date();
  const sourceSet = input.sources ? new Set(input.sources) : null;
  const minIntervalMs = input.minIntervalMs ?? 0;
  const dueBoards =
    input.sources !== undefined && input.sources.length === 0
      ? []
      : listDueBoards(
          input.db,
          startedAt,
          input.sources?.length === 1 ? input.sources[0] : undefined,
        ).filter((board) => {
          if (sourceSet !== null && !sourceSet.has(board.source)) {
            return false;
          }
          if (input.adaptive) {
            return isBoardDue(board, startedAt, {
              baseIntervalMinutes: input.baseIntervalMinutes,
            });
          }
          return isPollDue(board, startedAt, minIntervalMs);
        });
  const boardsCoolingDown = countCoolingDownBoards(input.db, startedAt);

  const sourceStates = new Map<SourceId, SourcePollState>();
  const getSourceState = (source: SourceId): SourcePollState => {
    let state = sourceStates.get(source);
    if (!state) {
      state = {
        unlinkedSeenExternalIds: loadUnlinkedSeenExternalIds(input.db, source, startedAt),
        closedExternalIds: loadClosedExternalIds(input.db, source),
        unlinkedExternalIds: loadUnlinkedExternalIds(input.db, source),
        missingPublishedIds: loadMissingPublishedIds(input.db, source),
      };
      sourceStates.set(source, state);
    }
    return state;
  };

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
    if (outcome.notModified) {
      const checkedAt = new Date();
      recordBoardPoll(
        input.db,
        board,
        {
          kind: "succeeded",
          listedCount: board.lastPostingCount ?? 0,
          notModified: true,
        },
        checkedAt,
        {
          ...(outcome.etag !== undefined ? { etag: outcome.etag } : {}),
          ...(outcome.lastModified !== undefined ? { lastModified: outcome.lastModified } : {}),
          lastReconciledAt: checkedAt.toISOString(),
        },
      );
      await yieldToEventLoop();
      return;
    }

    const sourceState = getSourceState(board.source);
    existingCount += outcome.seenExternalIds.length;
    unreadableCount += outcome.unreadableExternalIds.length;
    claimPostingsForBoard(
      input.db,
      board,
      outcome.seenExternalIds,
      sourceState.unlinkedExternalIds,
    );
    if (sourceState.unlinkedExternalIds.size > 0) {
      for (const externalId of outcome.seenExternalIds) {
        sourceState.unlinkedExternalIds.delete(externalId);
      }
    }

    // A board's backlog is baselined and indexed without queueing until its first successful
    // poll, the same way the first sync is, so initial backlogs stay in the seen-set without
    // flooding Recent Findings or the Prepare queue.
    const boardBaselined = isFirstSync || board.lastSuccessAt === null;
    const boardIndexOnly = boardBaselined || !autoPrepare;
    let boardVisibleDiscoveredCount = 0;

    for (let start = 0; start < outcome.postings.length; start += INGEST_CHUNK_SIZE) {
      const chunk = outcome.postings.slice(start, start + INGEST_CHUNK_SIZE);
      const currentEvaluator = getCurrentEvaluator();
      const pendingAppEvents: Array<{
        type: "application.updated";
        applicationId: string;
        status: ApplicationStatus;
        updatedAt: string;
      }> = [];
      input.db.transaction(() => {
        for (const posting of chunk) {
          const ingested = ingestNormalizedPostingSync({
            db: input.db,
            sqlite: input.sqlite,
            eventBus: input.eventBus,
            posting,
            boardId: board.id,
            indexOnly: boardIndexOnly,
            baselined: boardBaselined,
            evaluateFilter: currentEvaluator,
            inTransaction: true,
          });
          if (ingested.publishedEvent) {
            pendingAppEvents.push(ingested.publishedEvent);
          }

          if (!ingested.created) {
            existingCount += 1;
            continue;
          }

          discoveredCount += 1;
          if (ingested.filterVerdict === "passed") {
            passedCount += 1;
            if (!boardBaselined) {
              boardVisibleDiscoveredCount += 1;
            }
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
      });
      for (const event of pendingAppEvents) {
        input.eventBus?.publish(event);
      }
      if (start + INGEST_CHUNK_SIZE < outcome.postings.length) {
        await yieldToEventLoop();
      }
    }

    const listedAt = new Date();
    const provedCoverage = pollProvesCoverage(outcome);
    const {
      reopenedCount: boardReopenedCount,
      closedCount: boardClosedCount,
      visibleReopenedCount,
      visibleClosedCount,
      reopenedExternalIds,
      closedExternalIds,
    } = reconcileBoardListing(input.db, {
      boardId: board.id,
      source: board.source,
      listedExternalIds: [
        ...outcome.postings.map((posting) => posting.externalId),
        ...outcome.seenExternalIds,
      ],
      unreadableExternalIds: outcome.unreadableExternalIds,
      provesCoverage: provedCoverage,
      closedExternalIds: sourceState.closedExternalIds,
      now: listedAt,
    });
    for (const id of reopenedExternalIds) {
      sourceState.closedExternalIds.delete(id);
    }
    for (const id of closedExternalIds) {
      sourceState.closedExternalIds.add(id);
    }
    reopenedCount += boardReopenedCount;
    closedCount += boardClosedCount;
    fillPublishedAt(
      input.db,
      board.source,
      outcome.seenPublishedAt,
      sourceState.missingPublishedIds,
    );
    if (sourceState.missingPublishedIds.size > 0 && outcome.seenPublishedAt.size > 0) {
      for (const externalId of outcome.seenPublishedAt.keys()) {
        sourceState.missingPublishedIds.delete(externalId);
      }
    }

    if (outcome.completedCleanly) {
      recordBoardPoll(
        input.db,
        board,
        {
          kind: "succeeded",
          listedCount:
            outcome.postings.length +
            outcome.seenExternalIds.length +
            outcome.unreadableExternalIds.length,
          partial: outcome.provesCoverage === false,
        },
        listedAt,
        {
          ...(outcome.etag !== undefined ? { etag: outcome.etag } : {}),
          ...(outcome.lastModified !== undefined ? { lastModified: outcome.lastModified } : {}),
          ...(provedCoverage ? { lastReconciledAt: listedAt.toISOString() } : {}),
        },
      );
    } else {
      reportFailure({ kind: "transient", error: "Board listing did not complete" });
    }

    if (boardVisibleDiscoveredCount > 0 || visibleReopenedCount > 0 || visibleClosedCount > 0) {
      input.eventBus?.publish({
        type: "postings.updated",
        discoveredCount: boardVisibleDiscoveredCount,
        reopenedCount: visibleReopenedCount,
        closedCount: visibleClosedCount,
        deletedCount: 0,
        updatedAt: listedAt.toISOString(),
      });
    }

    await yieldToEventLoop();
  };

  await pollBoards(dueBoards, {
    fetchImpl: input.fetchImpl,
    signal: input.signal,
    rateLimiter: input.rateLimiter,
    modeFor: (board) => choosePollMode(board, SOURCE_ADAPTERS[board.source], startedAt),
    conditionalFor: (board) =>
      board.etag || board.lastModified
        ? { etag: board.etag, lastModified: board.lastModified }
        : undefined,
    shouldHydrateFor: (board) => {
      const closedIds = getSourceState(board.source).closedExternalIds;
      return (stub) => {
        // Previously closed postings must hydrate details before reopening proves they are live.
        if (stub.externalId !== undefined && closedIds.has(stub.externalId)) {
          return true;
        }
        getCurrentEvaluator();
        return shouldHydrate ? shouldHydrate(stub) : true;
      };
    },
    seenExternalIdsFor: (board) => {
      const boardSeen = loadSeenExternalIdsForBoard(input.db, board.id, startedAt);
      const unlinkedSeen = getSourceState(board.source).unlinkedSeenExternalIds;
      return unlinkedSeen.size === 0
        ? boardSeen
        : { has: (id: string) => boardSeen.has(id) || unlinkedSeen.has(id) };
    },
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

const RING_MAINTENANCE_INTERVAL_MS = 30 * 60_000;
const lastRingMaintenanceByDb = new WeakMap<object, number>();

/**
 * Runs catalog-wide board safety nets, closed-posting retention cleanup, adaptive ring
 * recomputation, and Oracle duplicate-site cleanup. Call only when no board polls are active.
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

  const dbKey = (db as unknown as { $client?: object }).$client ?? db;
  const lastMaint = lastRingMaintenanceByDb.get(dbKey) ?? 0;
  if (now.getTime() - lastMaint >= RING_MAINTENANCE_INTERVAL_MS) {
    lastRingMaintenanceByDb.set(dbKey, now.getTime());
    recomputeBoardRings(db, now);
    deduplicateOracleSubsetSites(db, now);
  }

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
    .select({
      title: jobPostings.title,
      filterVerdict: jobPostings.filterVerdict,
      filterReason: jobPostings.filterReason,
      baselined: jobPostings.baselined,
      skillTagsVersion: jobPostings.skillTagsVersion,
    })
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
  input.db.transaction(() => {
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
    if (passed) {
      const needsTags = posting.skillTagsVersion !== SKILL_TAGGER_VERSION;
      const needsFts = posting.baselined;
      if (needsTags || needsFts) {
        const description = getPostingDescription(input.db, input.postingId);
        if (needsTags) {
          input.db
            .update(jobPostings)
            .set({
              skillTagsJson: JSON.stringify(
                tagPostingSkills({ title: posting.title, description }),
              ),
              skillTagsVersion: SKILL_TAGGER_VERSION,
            })
            .where(eq(jobPostings.id, input.postingId))
            .run();
        }
        if (needsFts) {
          syncPostingFts(input.db, {
            postingId: input.postingId,
            title: posting.title,
            description,
            filterVerdict: posting.filterVerdict,
            baselined: posting.baselined,
            hasApplication: true,
          });
        }
      }
    }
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
  });
  input.eventBus?.publish({
    type: "application.updated",
    applicationId,
    status,
    updatedAt: now,
  });
  return { applicationId, created: true };
}

/**
 * Ensures a posting's description is stored locally. When a baselined skipped posting was stored
 * without its body, fetches the live posting from its ATS URL and persists the description.
 */
export async function ensurePostingDescription(input: {
  db: AppDatabase;
  postingId: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const row = input.db
    .select({
      id: jobPostings.id,
      url: jobPostings.url,
      title: jobPostings.title,
      hasDescription: jobPostings.hasDescription,
      filterVerdict: jobPostings.filterVerdict,
      baselined: jobPostings.baselined,
      skillTagsVersion: jobPostings.skillTagsVersion,
    })
    .from(jobPostings)
    .where(eq(jobPostings.id, input.postingId))
    .get();
  if (!row) {
    return "";
  }
  if (row.hasDescription) {
    return getPostingDescription(input.db, row.id);
  }

  const fetched = await fetchPostingByUrl(row.url, {
    fetchImpl: input.fetchImpl,
    findBoard: (source, token) => findBoard(input.db, source, token),
  });
  const description = fetched.posting.description;
  if (description.length === 0) {
    return "";
  }

  const experience = postingExperience(description);
  input.db.transaction(() => {
    upsertPostingDescription(input.db, row.id, description);
    const hasApp =
      input.db
        .select({ id: applications.id })
        .from(applications)
        .where(eq(applications.jobPostingId, row.id))
        .get() !== undefined;
    input.db
      .update(jobPostings)
      .set({
        hasDescription: true,
        ...experience,
        ...(row.filterVerdict === "passed" && row.skillTagsVersion !== SKILL_TAGGER_VERSION
          ? {
              skillTagsJson: JSON.stringify(tagPostingSkills({ title: row.title, description })),
              skillTagsVersion: SKILL_TAGGER_VERSION,
            }
          : {}),
      })
      .where(eq(jobPostings.id, row.id))
      .run();
    syncPostingFts(input.db, {
      postingId: row.id,
      title: row.title,
      description,
      filterVerdict: row.filterVerdict,
      baselined: row.baselined,
      hasApplication: hasApp,
    });
  });

  return description;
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
  markPostingSeen(input.db, posting.source, posting.externalId);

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
