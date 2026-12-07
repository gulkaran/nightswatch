import {
  type ApplicationAnswer,
  ApplicationAnswerSchema,
  type ApplicationBucket,
  type ApplicationBucketCounts,
  type ApplicationDetail,
  ApplicationDetailSchema,
  type ApplicationLatestStep,
  ApplicationLatestStepSchema,
  type ApplicationStatus,
  ApplicationStatusSchema,
  type ApplicationSummary,
  ApplicationSummarySchema,
  type ChatCounts,
  ChatSectionSchema,
  type DaemonState,
  DaemonStateSchema,
  JobPostingSchema,
  KeywordSpanSchema,
  type MissionControlResponse,
  MissionControlResponseSchema,
  type OperatingMode,
  OperatingModeSchema,
  ResumeDiffHunkSchema,
  type TailorTraceSnapshot,
  TailorTraceSnapshotSchema,
  TailoredResumeSchema,
  TraceStepSchema,
  type UpdateOperatingModeRequest,
  getApplicationBucket,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "./client.js";
import {
  applicationAnswers,
  applications,
  chatMessages,
  jobPostings,
  runtimeState,
  tailorTraces,
  tailoredResumes,
  traceSteps,
} from "./schema.js";

export interface RuntimeStateRecord {
  onboarded: boolean;
  firstSyncCompleted: boolean;
  operatingMode: OperatingMode;
  daemonState: DaemonState;
  lastVisitedAt: string | null;
  updatedAt: string;
}

const RuntimeStateParsedSchema = z.object({
  onboarded: z.boolean(),
  firstSyncCompleted: z.boolean(),
  operatingMode: OperatingModeSchema,
  daemonState: DaemonStateSchema,
  lastVisitedAt: z.string().datetime({ offset: true }).nullable(),
  updatedAt: z.string().datetime({ offset: true }),
});

function parseJsonArray<T>(raw: string, itemSchema: z.ZodType<T>): T[] {
  return z.array(itemSchema).parse(JSON.parse(raw));
}

export function getRuntimeState(db: AppDatabase): RuntimeStateRecord {
  const existing = db.select().from(runtimeState).where(eq(runtimeState.id, 1)).get();
  if (existing) {
    return RuntimeStateParsedSchema.parse({
      onboarded: existing.onboarded,
      firstSyncCompleted: existing.firstSyncCompleted,
      operatingMode: existing.operatingMode,
      daemonState: existing.daemonState,
      lastVisitedAt: existing.lastVisitedAt,
      updatedAt: existing.updatedAt,
    });
  }

  const now = new Date().toISOString();
  const defaults: RuntimeStateRecord = {
    onboarded: false,
    firstSyncCompleted: false,
    operatingMode: "discover",
    daemonState: "paused",
    lastVisitedAt: null,
    updatedAt: now,
  };

  db.insert(runtimeState)
    .values({
      id: 1,
      onboarded: defaults.onboarded,
      firstSyncCompleted: defaults.firstSyncCompleted,
      operatingMode: defaults.operatingMode,
      daemonState: defaults.daemonState,
      lastVisitedAt: defaults.lastVisitedAt,
      updatedAt: defaults.updatedAt,
    })
    .onConflictDoNothing()
    .run();

  return defaults;
}

export function updateRuntimeState(
  db: AppDatabase,
  patch: UpdateOperatingModeRequest & { firstSyncCompleted?: boolean },
): RuntimeStateRecord {
  const current = getRuntimeState(db);
  const now = new Date().toISOString();
  const next: RuntimeStateRecord = {
    onboarded: current.onboarded,
    firstSyncCompleted: patch.firstSyncCompleted ?? current.firstSyncCompleted,
    operatingMode: patch.operatingMode ?? current.operatingMode,
    daemonState: patch.daemonState ?? current.daemonState,
    lastVisitedAt: current.lastVisitedAt,
    updatedAt: now,
  };

  db.update(runtimeState)
    .set({
      firstSyncCompleted: next.firstSyncCompleted,
      operatingMode: next.operatingMode,
      daemonState: next.daemonState,
      updatedAt: next.updatedAt,
    })
    .where(eq(runtimeState.id, 1))
    .run();

  return next;
}

function listLatestSteps(db: AppDatabase): Map<string, ApplicationLatestStep> {
  const rows = db
    .select({
      applicationId: traceSteps.applicationId,
      stage: traceSteps.stage,
      status: traceSteps.status,
      provider: traceSteps.provider,
    })
    .from(traceSteps)
    .orderBy(desc(traceSteps.startedAt))
    .all();

  const latest = new Map<string, ApplicationLatestStep>();
  for (const row of rows) {
    if (!latest.has(row.applicationId)) {
      latest.set(row.applicationId, ApplicationLatestStepSchema.parse(row));
    }
  }
  return latest;
}

function getLatestStep(db: AppDatabase, applicationId: string): ApplicationLatestStep | null {
  const row = db
    .select({
      stage: traceSteps.stage,
      status: traceSteps.status,
      provider: traceSteps.provider,
    })
    .from(traceSteps)
    .where(eq(traceSteps.applicationId, applicationId))
    .orderBy(desc(traceSteps.startedAt))
    .get();
  return row ? ApplicationLatestStepSchema.parse(row) : null;
}

export function listApplications(
  db: AppDatabase,
  filters: { bucket?: ApplicationBucket; q?: string } = {},
): ApplicationSummary[] {
  const rows = db
    .select({
      id: applications.id,
      jobPostingId: applications.jobPostingId,
      company: jobPostings.company,
      companyLogoUrl: jobPostings.companyLogoUrl,
      title: jobPostings.title,
      ats: jobPostings.ats,
      status: applications.status,
      needsInputReason: applications.needsInputReason,
      filterReason: jobPostings.filterReason,
      updatedAt: applications.updatedAt,
      submittedAt: applications.submittedAt,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .orderBy(desc(applications.updatedAt))
    .all();

  const latestSteps = listLatestSteps(db);
  const summaries = rows.map((row) =>
    ApplicationSummarySchema.parse({ ...row, latestStep: latestSteps.get(row.id) ?? null }),
  );
  const query = filters.q?.trim().toLowerCase() ?? "";

  return summaries.filter((item) => {
    if (filters.bucket && getApplicationBucket(item.status) !== filters.bucket) {
      return false;
    }
    if (query.length > 0) {
      const haystack = `${item.company} ${item.title} ${item.ats} ${item.status}`.toLowerCase();
      return haystack.includes(query);
    }
    return true;
  });
}

export function getMissionControl(db: AppDatabase): MissionControlResponse {
  const runtime = getRuntimeState(db);
  const allApps = listApplications(db);

  const needsInput: ApplicationSummary[] = [];
  const working: ApplicationSummary[] = [];
  const submitted: ApplicationSummary[] = [];
  const active: ApplicationSummary[] = [];
  const filtered: ApplicationSummary[] = [];
  const closed: ApplicationSummary[] = [];

  for (const app of allApps) {
    const bucket = getApplicationBucket(app.status);
    switch (bucket) {
      case "needs_input":
        needsInput.push(app);
        break;
      case "working":
        working.push(app);
        break;
      case "submitted":
        submitted.push(app);
        break;
      case "active":
        active.push(app);
        break;
      case "filtered":
        filtered.push(app);
        break;
      case "closed":
        closed.push(app);
        break;
      default: {
        const _exhaustive: never = bucket;
        return _exhaustive;
      }
    }
  }

  const counts: ApplicationBucketCounts = {
    needs_input: needsInput.length,
    working: working.length,
    submitted: submitted.length,
    active: active.length,
    filtered: filtered.length,
    closed: closed.length,
  };

  const lastVisited = runtime.lastVisitedAt;
  const isSinceLastVisited = (timestamp: string | null): boolean => {
    if (!timestamp) {
      return false;
    }
    if (!lastVisited) {
      return runtime.onboarded;
    }
    return timestamp > lastVisited;
  };

  const allPostings = db
    .select({
      filterVerdict: jobPostings.filterVerdict,
      discoveredAt: jobPostings.discoveredAt,
    })
    .from(jobPostings)
    .all();

  const sinceLastVisited = {
    submitted: allApps.filter((app) => isSinceLastVisited(app.submittedAt)).length,
    needsInput: needsInput.filter((app) => isSinceLastVisited(app.updatedAt)).length,
    matched: allPostings.filter(
      (posting) => posting.filterVerdict === "passed" && isSinceLastVisited(posting.discoveredAt),
    ).length,
  };

  return MissionControlResponseSchema.parse({
    onboarded: runtime.onboarded,
    operatingMode: runtime.operatingMode,
    daemonState: runtime.daemonState,
    lastVisitedAt: runtime.lastVisitedAt,
    sinceLastVisited,
    counts,
    needsInput,
    working,
    active,
    recentRuns: allApps.slice(0, 10),
    filtered,
    closed,
    submitted,
  });
}

export function getApplicationDetail(
  db: AppDatabase,
  applicationId: string,
): ApplicationDetail | null {
  const appRow = db
    .select({
      application: applications,
      posting: jobPostings,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .where(eq(applications.id, applicationId))
    .get();

  if (!appRow) {
    return null;
  }

  const summary = ApplicationSummarySchema.parse({
    id: appRow.application.id,
    jobPostingId: appRow.application.jobPostingId,
    company: appRow.posting.company,
    companyLogoUrl: appRow.posting.companyLogoUrl,
    title: appRow.posting.title,
    ats: appRow.posting.ats,
    status: appRow.application.status,
    needsInputReason: appRow.application.needsInputReason,
    filterReason: appRow.posting.filterReason,
    updatedAt: appRow.application.updatedAt,
    submittedAt: appRow.application.submittedAt,
    latestStep: getLatestStep(db, applicationId),
  });

  const jobPosting = JobPostingSchema.parse({
    id: appRow.posting.id,
    ats: appRow.posting.ats,
    externalId: appRow.posting.externalId,
    company: appRow.posting.company,
    companyLogoUrl: appRow.posting.companyLogoUrl,
    title: appRow.posting.title,
    location: appRow.posting.location,
    remotePolicy: appRow.posting.remotePolicy,
    salaryRange: appRow.posting.salaryRange,
    url: appRow.posting.url,
    description: appRow.posting.description,
    filterVerdict: appRow.posting.filterVerdict,
    filterReason: appRow.posting.filterReason,
    keywordSpans: parseJsonArray(appRow.posting.keywordSpansJson, KeywordSpanSchema),
    discoveredAt: appRow.posting.discoveredAt,
  });

  const resumeRow = db
    .select()
    .from(tailoredResumes)
    .where(eq(tailoredResumes.applicationId, applicationId))
    .get();

  const tailoredResume = resumeRow
    ? TailoredResumeSchema.parse({
        id: resumeRow.id,
        applicationId: resumeRow.applicationId,
        latexSource: resumeRow.latexSource,
        pdfPath: resumeRow.pdfPath,
        diffHunks: parseJsonArray(resumeRow.diffHunksJson, ResumeDiffHunkSchema),
        updatedAt: resumeRow.updatedAt,
      })
    : null;

  const answerRows = db
    .select()
    .from(applicationAnswers)
    .where(eq(applicationAnswers.applicationId, applicationId))
    .orderBy(asc(applicationAnswers.fieldKey))
    .all();

  const answers = answerRows.map((row) =>
    ApplicationAnswerSchema.parse({
      id: row.id,
      applicationId: row.applicationId,
      fieldKey: row.fieldKey,
      question: row.question,
      answer: row.answer,
      fieldType: row.fieldType,
      required: row.required,
      updatedAt: row.updatedAt,
    }),
  );

  const stepRows = db
    .select()
    .from(traceSteps)
    .where(eq(traceSteps.applicationId, applicationId))
    .orderBy(asc(traceSteps.startedAt))
    .all();

  const steps = stepRows.map((row) =>
    TraceStepSchema.parse({
      id: row.id,
      applicationId: row.applicationId,
      stage: row.stage,
      status: row.status,
      provider: row.provider,
      model: row.model,
      durationMs: row.durationMs,
      retries: row.retries,
      error: row.error,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
    }),
  );

  const chatRows = db
    .select({ section: chatMessages.section })
    .from(chatMessages)
    .where(eq(chatMessages.applicationId, applicationId))
    .all();

  const chatCounts: ChatCounts = {
    job_posting: 0,
    resume: 0,
    answers: 0,
  };
  for (const row of chatRows) {
    const section = ChatSectionSchema.parse(row.section);
    chatCounts[section] += 1;
  }

  return ApplicationDetailSchema.parse({
    application: summary,
    readOnly: isApplicationReadOnly(summary.status),
    jobPosting,
    tailoredResume,
    answers,
    traceSteps: steps,
    chatCounts,
  });
}

export type UpdateAnswerResult =
  | { kind: "not_found" }
  | { kind: "read_only"; status: ApplicationStatus }
  | {
      kind: "updated";
      answer: ApplicationAnswer;
      applicationStatus: ApplicationStatus;
      updatedAt: string;
    };

export function updateApplicationAnswer(
  db: AppDatabase,
  input: { applicationId: string; answerId: string; answer: string },
): UpdateAnswerResult {
  const appRow = db
    .select({ id: applications.id, status: applications.status })
    .from(applications)
    .where(eq(applications.id, input.applicationId))
    .get();

  if (!appRow) {
    return { kind: "not_found" };
  }

  const status = ApplicationStatusSchema.parse(appRow.status);
  if (isApplicationReadOnly(status)) {
    return { kind: "read_only", status };
  }

  const existingAnswer = db
    .select()
    .from(applicationAnswers)
    .where(
      and(
        eq(applicationAnswers.id, input.answerId),
        eq(applicationAnswers.applicationId, input.applicationId),
      ),
    )
    .get();

  if (!existingAnswer) {
    return { kind: "not_found" };
  }

  const updatedAt = new Date().toISOString();
  db.update(applicationAnswers)
    .set({
      answer: input.answer,
      updatedAt,
    })
    .where(eq(applicationAnswers.id, input.answerId))
    .run();

  db.update(applications).set({ updatedAt }).where(eq(applications.id, input.applicationId)).run();

  const updatedAnswer = ApplicationAnswerSchema.parse({
    id: existingAnswer.id,
    applicationId: existingAnswer.applicationId,
    fieldKey: existingAnswer.fieldKey,
    question: existingAnswer.question,
    answer: input.answer,
    fieldType: existingAnswer.fieldType,
    required: existingAnswer.required,
    updatedAt,
  });

  return {
    kind: "updated",
    answer: updatedAnswer,
    applicationStatus: status,
    updatedAt,
  };
}

export function upsertTailorTrace(db: AppDatabase, snapshot: TailorTraceSnapshot): void {
  const validated = TailorTraceSnapshotSchema.parse(snapshot);
  const serialized = JSON.stringify(validated);

  db.insert(tailorTraces)
    .values({
      applicationId: validated.applicationId,
      runId: validated.runId,
      status: validated.status,
      snapshotJson: serialized,
      updatedAt: validated.updatedAt,
    })
    .onConflictDoUpdate({
      target: tailorTraces.applicationId,
      set: {
        runId: validated.runId,
        status: validated.status,
        snapshotJson: serialized,
        updatedAt: validated.updatedAt,
      },
    })
    .run();
}

export function getTailorTrace(db: AppDatabase, applicationId: string): TailorTraceSnapshot | null {
  const row = db
    .select({ snapshotJson: tailorTraces.snapshotJson })
    .from(tailorTraces)
    .where(eq(tailorTraces.applicationId, applicationId))
    .get();

  if (!row) {
    return null;
  }

  try {
    return TailorTraceSnapshotSchema.parse(JSON.parse(row.snapshotJson));
  } catch {
    return null;
  }
}
