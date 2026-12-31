import {
  type ApplicationField,
  ApplicationStatusSchema,
  type FormField,
  NeedsInputReasonSchema,
  type ResolveProfileResponse,
  SOURCE_REGISTRY,
  SourceIdSchema,
  isPreparedNeedsInputReason,
  preparedNeedsInputReason,
} from "@nightswatch/shared";
import { and, eq, isNull } from "drizzle-orm";
import { AtsJobNotFoundError } from "../ats/client.js";
import { parseJobUrl } from "../ats/url-parser.js";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields, upsertFormFields } from "../db/fields-repo.js";
import { applications, boards, jobPostings, tailoredResumes } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import {
  ensureApplicationForPosting,
  ensurePostingDescription,
  runKeywordExtractionForApplication,
  runResumeTailoringForApplication,
} from "../pipeline/orchestrator.js";
import { recordTraceStep, startTraceStep } from "../pipeline/trace.js";
import {
  type AgenticProviderRunner,
  type StructuredProviderRunner,
  createCliProviderRunner,
} from "../providers/index.js";
import type { FinalResumeValidator } from "../resume/index.js";
import { getAppSettings, getCustomStagePrompt, resolveStageTarget } from "../settings/index.js";
import { enqueueSubmit } from "../submit/runs.js";
import { usageRecorder } from "../usage/record.js";
import { type CapturablePosting, captureFormSchema, hasFormApi } from "./capture-form.js";
import { draftAnswers, resolveProfileAnswers } from "./draft-answers.js";
import { type EnqueuePrepareResult, enqueuePrepare } from "./jobs.js";

export interface PrepareDependencies {
  db: AppDatabase;
  dataDir: string;
  eventBus?: EventBus;
  fetchImpl?: typeof fetch;
  structuredRunner?: StructuredProviderRunner;
  agenticRunner?: AgenticProviderRunner;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
}

function loadPreparable(db: AppDatabase, applicationId: string) {
  const row = db
    .select({
      status: applications.status,
      posting: jobPostings,
      boardToken: boards.boardToken,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .leftJoin(boards, eq(jobPostings.boardId, boards.id))
    .where(eq(applications.id, applicationId))
    .get();
  if (!row) {
    throw new Error(`Application not found: ${applicationId}`);
  }
  return row;
}

function skipStep(
  db: AppDatabase,
  applicationId: string,
  stage: "extract_keywords" | "tailor_resume",
  reason: string,
): void {
  const now = new Date().toISOString();
  recordTraceStep(db, {
    applicationId,
    stage,
    status: "skipped",
    durationMs: 0,
    error: reason,
    startedAt: now,
    finishedAt: now,
  });
}

/** Tells listeners an application changed, with its current status. */
export function publishApplicationState(
  deps: Pick<PrepareDependencies, "db" | "eventBus">,
  applicationId: string,
): void {
  const app = deps.db
    .select({ status: applications.status, updatedAt: applications.updatedAt })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .get();
  if (app) {
    deps.eventBus?.publish({
      type: "application.updated",
      applicationId,
      status: ApplicationStatusSchema.parse(app.status),
      updatedAt: app.updatedAt,
    });
  }
}

async function captureForm(
  deps: PrepareDependencies,
  applicationId: string,
  row: ReturnType<typeof loadPreparable>,
): Promise<void> {
  const source = SourceIdSchema.parse(row.posting.source);
  const step = startTraceStep(deps.db, { applicationId, stage: "capture_form" });
  try {
    const posting: CapturablePosting = {
      source,
      boardToken: row.boardToken ?? parseJobUrl(row.posting.url).boardToken,
      externalId: row.posting.externalId,
    };
    const captured = await captureFormSchema(posting, { fetchImpl: deps.fetchImpl });
    upsertFormFields(deps.db, applicationId, captured.fields, {
      replace: true,
      now: new Date().toISOString(),
    });
    step.finish({ status: "succeeded" });
  } catch (error) {
    if (error instanceof AtsJobNotFoundError && row.posting.closedAt === null) {
      deps.db
        .update(jobPostings)
        .set({ closedAt: new Date().toISOString(), closedReason: "unseen", missingSince: null })
        .where(and(eq(jobPostings.id, row.posting.id), isNull(jobPostings.closedAt)))
        .run();
    }
    step.finish({
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

async function tailorResume(deps: PrepareDependencies, applicationId: string): Promise<void> {
  const existing = deps.db
    .select({ pdfPath: tailoredResumes.pdfPath })
    .from(tailoredResumes)
    .where(eq(tailoredResumes.applicationId, applicationId))
    .get();
  if (existing?.pdfPath) {
    skipStep(deps.db, applicationId, "tailor_resume", "Reused the tailored resume");
    return;
  }
  const target = resolveStageTarget(deps.db, "tailor_resume");
  await runResumeTailoringForApplication({
    db: deps.db,
    dataDir: deps.dataDir,
    eventBus: deps.eventBus,
    applicationId,
    provider: target.provider,
    model: target.model,
    thinkingLevel: target.thinkingLevel,
    agenticRunner: deps.agenticRunner,
    tectonicBin: deps.tectonicBin,
    validateFinalTex: deps.validateFinalTex,
  });
}

export function draftConfiguration(deps: PrepareDependencies, applicationId: string) {
  return {
    db: deps.db,
    applicationId,
    runner:
      deps.structuredRunner ??
      createCliProviderRunner({ onUsage: usageRecorder(deps.db, "draft_answers") }),
    target: resolveStageTarget(deps.db, "draft_answers"),
    promptOverride: getCustomStagePrompt(deps.db, "draft_answers"),
  };
}

/**
 * The `draft_answers` stage: drafts the given fields, or every field nobody has answered, and
 * records a trace step. Prepare runs it on the whole form; the extension runs it on the fields it
 * found on the page.
 */
export async function draftApplicationAnswers(
  deps: PrepareDependencies,
  applicationId: string,
  fieldKeys?: readonly string[],
  allowCompanyResearch = true,
): Promise<void> {
  const config = draftConfiguration(deps, applicationId);
  const step = startTraceStep(deps.db, {
    applicationId,
    stage: "draft_answers",
    ...config.target,
  });
  try {
    const result = await draftAnswers({ ...config, fieldKeys, allowCompanyResearch });
    // A form the profile answered alone made no model call.
    step.finish({
      status: "succeeded",
      provider: result.run?.provider ?? null,
      model: result.run?.model ?? null,
      retries: result.run?.retries ?? 0,
    });
  } catch (error) {
    step.finish({
      status: "failed",
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

function storePageFields(db: AppDatabase, applicationId: string, pageFields: readonly FormField[]) {
  upsertFormFields(db, applicationId, pageFields, {
    replace: false,
    now: new Date().toISOString(),
  });
}

function requestedFields(db: AppDatabase, applicationId: string, pageFields: readonly FormField[]) {
  const byKey = new Map(
    listApplicationFields(db, applicationId).map((entry) => [entry.field.key, entry]),
  );
  return pageFields.flatMap((field) => byKey.get(field.key) ?? []);
}

export function resolvePageProfile(
  deps: PrepareDependencies,
  applicationId: string,
  pageFields: readonly FormField[],
): ResolveProfileResponse {
  const result = deps.db.transaction(() => {
    storePageFields(deps.db, applicationId, pageFields);
    const { toDraft } = resolveProfileAnswers({
      db: deps.db,
      applicationId,
      fieldKeys: pageFields.map((field) => field.key),
      refreshProfile: true,
    });
    refreshPreparedNeedsInput(deps.db, applicationId);
    const pending = new Set(toDraft.map((field) => field.key));
    return {
      fields: requestedFields(deps.db, applicationId, pageFields),
      pendingAiKeys: pageFields.map((field) => field.key).filter((key) => pending.has(key)),
    };
  });
  publishApplicationState(deps, applicationId);
  return result;
}

/**
 * Stores fields read off the live page and drafts the ones nobody has answered, so asking again
 * spends nothing. Returns the fields in the order given. Throws what drafting throws, after the
 * profile's answers are saved.
 */
export async function draftPageFields(
  deps: PrepareDependencies,
  applicationId: string,
  pageFields: readonly FormField[],
): Promise<ApplicationField[]> {
  storePageFields(deps.db, applicationId, pageFields);
  const unanswered = requestedFields(deps.db, applicationId, pageFields)
    .filter((entry) => entry.answer.origin === null)
    .map((entry) => entry.field.key);
  try {
    if (unanswered.length > 0) {
      await draftApplicationAnswers(deps, applicationId, unanswered, true);
    }
  } finally {
    refreshPreparedNeedsInput(deps.db, applicationId);
    publishApplicationState(deps, applicationId);
  }
  return requestedFields(deps.db, applicationId, pageFields);
}

/**
 * Prepares one application: captures the form, extracts keywords, tailors the resume, and
 * drafts every answer, then moves it to Needs Your Input with the reason its board calls for, or,
 * with Auto Submit on and every answer ready on an automatic board, queues the Submit Runner.
 * Each stage reuses finished work, so a retry after a failure only redoes what failed.
 */
export async function runPrepare(deps: PrepareDependencies, applicationId: string): Promise<void> {
  publishApplicationState(deps, applicationId);

  const initial = loadPreparable(deps.db, applicationId);
  if (!initial.posting.hasDescription) {
    await ensurePostingDescription({
      db: deps.db,
      postingId: initial.posting.id,
      fetchImpl: deps.fetchImpl,
    });
  }
  const capture = hasFormApi(SourceIdSchema.parse(initial.posting.source));
  if (capture) await captureForm(deps, applicationId, initial);

  const spans: unknown[] = JSON.parse(initial.posting.keywordSpansJson);
  if (spans.length > 0) {
    skipStep(deps.db, applicationId, "extract_keywords", "Reused the posting's keywords");
  } else {
    await runKeywordExtractionForApplication({
      db: deps.db,
      eventBus: deps.eventBus,
      applicationId,
      runner: deps.structuredRunner,
    });
  }

  await tailorResume(deps, applicationId);
  if (capture) await draftApplicationAnswers(deps, applicationId);

  const row = loadPreparable(deps.db, applicationId);
  if (row.status !== "working") {
    // The user moved the application on while Prepare ran.
    return;
  }
  const reason = preparedReason(deps.db, applicationId, row.posting.source);
  if (
    row.posting.dismissedAt === null &&
    reason === "review_before_submit" &&
    getAppSettings(deps.db).autoSubmit
  ) {
    // Auto Submit takes over: the application stays in Working with a queued Submit Runner run.
    if (enqueueSubmit(deps.db, applicationId, "auto").kind === "enqueued") {
      return;
    }
  }
  deps.db
    .update(applications)
    .set({
      status: "needs_input",
      needsInputReason: capture ? reason : "extension_required",
      updatedAt: new Date().toISOString(),
    })
    .where(eq(applications.id, applicationId))
    .run();
}

function preparedReason(db: AppDatabase, applicationId: string, source: string) {
  return preparedNeedsInputReason(
    SOURCE_REGISTRY[SourceIdSchema.parse(source)].submitMode,
    listApplicationFields(db, applicationId),
  );
}

/**
 * Moves a prepared application between its Prepare reasons after an answer changes, so
 * resolving the last required field turns `unresolved_fields` into the board's next action.
 */
export function refreshPreparedNeedsInput(db: AppDatabase, applicationId: string): void {
  const row = db
    .select({
      status: applications.status,
      needsInputReason: applications.needsInputReason,
      source: jobPostings.source,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .where(eq(applications.id, applicationId))
    .get();
  const current = NeedsInputReasonSchema.nullable().parse(row?.needsInputReason ?? null);
  if (!row || row.status !== "needs_input" || !isPreparedNeedsInputReason(current)) {
    return;
  }
  const next = preparedReason(db, applicationId, row.source);
  if (next !== current) {
    db.update(applications)
      .set({ needsInputReason: next })
      .where(eq(applications.id, applicationId))
      .run();
  }
}

export type PreparePostingResult =
  | { kind: "not_found" }
  | { kind: "closed" }
  | { kind: "dismissed" }
  | { kind: "read_only" }
  | (Extract<EnqueuePrepareResult, { job: unknown }> & { applicationId: string });

/** The user's Prepare on a finding: opens its application if needed, then queues the job. */
export function preparePosting(input: {
  db: AppDatabase;
  eventBus?: EventBus;
  postingId: string;
}): PreparePostingResult {
  const posting = input.db
    .select({ closedAt: jobPostings.closedAt, dismissedAt: jobPostings.dismissedAt })
    .from(jobPostings)
    .where(eq(jobPostings.id, input.postingId))
    .get();
  if (!posting) {
    return { kind: "not_found" };
  }
  if (posting.closedAt !== null) {
    return { kind: "closed" };
  }
  if (posting.dismissedAt !== null) {
    return { kind: "dismissed" };
  }
  const ensured = ensureApplicationForPosting(input);
  if (!ensured) {
    return { kind: "not_found" };
  }
  const result = enqueuePrepare(input.db, ensured.applicationId);
  if (result.kind === "not_found" || result.kind === "read_only") {
    return result;
  }
  return { ...result, applicationId: ensured.applicationId };
}

/**
 * Queues Prepare for every open, undismissed, passed posting of a company that isn't already
 * prepared, in flight, or read-only. Returns the application IDs newly enqueued.
 */
export function prepareCompany(input: {
  db: AppDatabase;
  eventBus?: EventBus;
  company: string;
}): string[] {
  const postings = input.db
    .select({
      id: jobPostings.id,
      applicationStatus: applications.status,
    })
    .from(jobPostings)
    .leftJoin(applications, eq(applications.jobPostingId, jobPostings.id))
    .where(
      and(
        eq(jobPostings.company, input.company),
        isNull(jobPostings.closedAt),
        isNull(jobPostings.dismissedAt),
        eq(jobPostings.filterVerdict, "passed"),
      ),
    )
    .all();

  const enqueued: string[] = [];
  for (const posting of postings) {
    if (posting.applicationStatus !== null && posting.applicationStatus !== "working") {
      continue;
    }
    const result = preparePosting({
      db: input.db,
      eventBus: input.eventBus,
      postingId: posting.id,
    });
    if (result.kind === "enqueued") {
      enqueued.push(result.applicationId);
    }
  }
  return enqueued;
}
