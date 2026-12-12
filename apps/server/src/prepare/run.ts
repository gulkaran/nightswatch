import {
  ApplicationStatusSchema,
  NeedsInputReasonSchema,
  SOURCE_REGISTRY,
  SourceIdSchema,
  isPreparedNeedsInputReason,
  preparedNeedsInputReason,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { parseJobUrl } from "../ats/url-parser.js";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields, upsertFormFields } from "../db/fields-repo.js";
import { applications, boards, jobPostings, tailoredResumes } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import {
  ensureApplicationForPosting,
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
import { getCustomStagePrompt, resolveStageTarget } from "../settings/index.js";
import { type CapturablePosting, captureFormSchema } from "./capture-form.js";
import { draftAnswers } from "./draft-answers.js";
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

async function captureForm(deps: PrepareDependencies, applicationId: string): Promise<void> {
  const row = loadPreparable(deps.db, applicationId);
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
    agenticRunner: deps.agenticRunner,
    tectonicBin: deps.tectonicBin,
    validateFinalTex: deps.validateFinalTex,
  });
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
): Promise<void> {
  const target = resolveStageTarget(deps.db, "draft_answers");
  const step = startTraceStep(deps.db, {
    applicationId,
    stage: "draft_answers",
    provider: target.provider,
    model: target.model,
  });
  try {
    const result = await draftAnswers({
      db: deps.db,
      applicationId,
      ...(fieldKeys ? { fieldKeys } : {}),
      runner: deps.structuredRunner ?? createCliProviderRunner(),
      target,
      promptOverride: getCustomStagePrompt(deps.db, "draft_answers"),
    });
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

/**
 * Prepares one application: captures the form, extracts keywords, tailors the resume, and
 * drafts every answer, then moves it to Needs Your Input with the reason its board calls for.
 * Each stage reuses finished work, so a retry after a failure only redoes what failed.
 */
export async function runPrepare(deps: PrepareDependencies, applicationId: string): Promise<void> {
  publishApplicationState(deps, applicationId);

  await captureForm(deps, applicationId);

  const spans: unknown[] = JSON.parse(
    loadPreparable(deps.db, applicationId).posting.keywordSpansJson,
  );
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
  await draftApplicationAnswers(deps, applicationId);

  const row = loadPreparable(deps.db, applicationId);
  if (row.status !== "working") {
    // The user moved the application on while Prepare ran.
    return;
  }
  deps.db
    .update(applications)
    .set({
      status: "needs_input",
      needsInputReason: preparedReason(deps.db, applicationId, row.posting.source),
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
    .select({ dismissedAt: jobPostings.dismissedAt })
    .from(jobPostings)
    .where(eq(jobPostings.id, input.postingId))
    .get();
  if (!posting) {
    return { kind: "not_found" };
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
