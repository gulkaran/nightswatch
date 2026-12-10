import crypto from "node:crypto";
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
  CandidateProfileDetailsSchema,
  type ChatCounts,
  ChatSectionSchema,
  type CliProvider,
  CliProviderSchema,
  type CompleteOnboardingRequest,
  type DaemonState,
  DaemonStateSchema,
  JobPostingSchema,
  KeywordSpanSchema,
  type KnowledgeDoc,
  KnowledgeDocSchema,
  type MissionControlResponse,
  MissionControlResponseSchema,
  type OnboardingAgentKind,
  type OnboardingAgentRun,
  OnboardingAgentRunSchema,
  type OnboardingAgentsState,
  OnboardingAgentsStateSchema,
  type OperatingMode,
  OperatingModeSchema,
  ResumeDiffHunkSchema,
  type SourceId,
  type TailorTraceSnapshot,
  TailorTraceSnapshotSchema,
  TailoredResumeSchema,
  TraceStepSchema,
  type UpdateOperatingModeRequest,
  type UpdateProviderPreferenceRequest,
  getApplicationBucket,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { and, asc, desc, eq, isNull, ne, or } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "./client.js";
import {
  appSettings,
  applicationAnswers,
  applications,
  candidateProfiles,
  chatMessages,
  jobPostings,
  knowledgeDocs,
  onboardingAgentRuns,
  onboardingResumeSources,
  providerPreferences,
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
  patch: UpdateOperatingModeRequest & {
    onboarded?: boolean;
    firstSyncCompleted?: boolean;
    lastVisitedAt?: string | null;
  },
): RuntimeStateRecord {
  const current = getRuntimeState(db);
  const now = new Date().toISOString();
  const next: RuntimeStateRecord = {
    onboarded: patch.onboarded ?? current.onboarded,
    firstSyncCompleted: patch.firstSyncCompleted ?? current.firstSyncCompleted,
    operatingMode: patch.operatingMode ?? current.operatingMode,
    daemonState: patch.daemonState ?? current.daemonState,
    lastVisitedAt: patch.lastVisitedAt !== undefined ? patch.lastVisitedAt : current.lastVisitedAt,
    updatedAt: now,
  };

  db.update(runtimeState)
    .set({
      onboarded: next.onboarded,
      firstSyncCompleted: next.firstSyncCompleted,
      operatingMode: next.operatingMode,
      daemonState: next.daemonState,
      lastVisitedAt: next.lastVisitedAt,
      updatedAt: next.updatedAt,
    })
    .where(eq(runtimeState.id, 1))
    .run();

  return next;
}

export function markRuntimeVisited(db: AppDatabase): RuntimeStateRecord {
  return updateRuntimeState(db, { lastVisitedAt: new Date().toISOString() });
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
  filters: {
    bucket?: ApplicationBucket;
    status?: ApplicationStatus;
    source?: SourceId;
    company?: string;
    q?: string;
  } = {},
): ApplicationSummary[] {
  const rows = db
    .select({
      id: applications.id,
      jobPostingId: applications.jobPostingId,
      company: jobPostings.company,
      companyLogoUrl: jobPostings.companyLogoUrl,
      title: jobPostings.title,
      source: jobPostings.source,
      status: applications.status,
      needsInputReason: applications.needsInputReason,
      filterReason: jobPostings.filterReason,
      updatedAt: applications.updatedAt,
      submittedAt: applications.submittedAt,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    // A filtered application on a closed posting is discovery noise awaiting retention.
    // Applications past the filter stage stay listed after their posting closes.
    .where(or(isNull(jobPostings.closedAt), ne(applications.status, "filtered")))
    .orderBy(desc(applications.updatedAt))
    .all();

  const latestSteps = listLatestSteps(db);
  const summaries = rows.map((row) =>
    ApplicationSummarySchema.parse({ ...row, latestStep: latestSteps.get(row.id) ?? null }),
  );
  const query = filters.q?.trim().toLowerCase() ?? "";
  const companyFilter = filters.company?.trim().toLowerCase() ?? "";

  return summaries.filter((item) => {
    if (filters.bucket && getApplicationBucket(item.status) !== filters.bucket) {
      return false;
    }
    if (filters.status && item.status !== filters.status) {
      return false;
    }
    if (filters.source && item.source !== filters.source) {
      return false;
    }
    if (companyFilter.length > 0 && item.company.toLowerCase() !== companyFilter) {
      return false;
    }
    if (query.length > 0) {
      const haystack = `${item.company} ${item.title} ${item.source} ${item.status}`.toLowerCase();
      return haystack.includes(query);
    }
    return true;
  });
}

const DEFAULT_DAILY_SUBMISSION_CAP = 25;

function toUtcDateKey(iso: string | null): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

function toUtcMonthIndex(iso: string | null): number | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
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

  const now = new Date();
  const todayKey = now.toISOString().slice(0, 10);
  const currentMonthIndex = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const previousMonthIndex = currentMonthIndex - 1;
  const resetsAt = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  ).toISOString();

  const dailyCounts = new Map<string, number>();
  let totalSubmitted = 0;
  let submittedToday = 0;
  let submittedThisMonth = 0;
  let submittedPrevMonth = 0;

  for (const app of allApps) {
    const dateKey = toUtcDateKey(app.submittedAt);
    if (!dateKey) {
      continue;
    }
    totalSubmitted += 1;
    dailyCounts.set(dateKey, (dailyCounts.get(dateKey) ?? 0) + 1);
    if (dateKey === todayKey) {
      submittedToday += 1;
    }
    const monthIndex = toUtcMonthIndex(app.submittedAt);
    if (monthIndex === currentMonthIndex) {
      submittedThisMonth += 1;
    } else if (monthIndex === previousMonthIndex) {
      submittedPrevMonth += 1;
    }
  }

  let totalMatched = 0;
  let matchedThisMonth = 0;
  let matchedPrevMonth = 0;

  for (const posting of allPostings) {
    if (posting.filterVerdict !== "passed") {
      continue;
    }
    totalMatched += 1;
    const monthIndex = toUtcMonthIndex(posting.discoveredAt);
    if (monthIndex === currentMonthIndex) {
      matchedThisMonth += 1;
    } else if (monthIndex === previousMonthIndex) {
      matchedPrevMonth += 1;
    }
  }

  const activity = {
    days: Array.from(dailyCounts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({ date, count })),
    totalSubmitted,
    totalMatched,
    totalInterviews: active.length,
  };

  const settingsRow = db
    .select({ dailySubmissionCap: appSettings.dailySubmissionCap })
    .from(appSettings)
    .where(eq(appSettings.id, 1))
    .get();

  const usage = {
    submittedToday,
    dailyLimit: settingsRow?.dailySubmissionCap ?? DEFAULT_DAILY_SUBMISSION_CAP,
    resetsAt,
  };

  const thisMonth = {
    submitted: submittedThisMonth,
    submittedDelta: submittedThisMonth - submittedPrevMonth,
    matched: matchedThisMonth,
    matchedDelta: matchedThisMonth - matchedPrevMonth,
  };

  return MissionControlResponseSchema.parse({
    onboarded: runtime.onboarded,
    operatingMode: runtime.operatingMode,
    daemonState: runtime.daemonState,
    lastVisitedAt: runtime.lastVisitedAt,
    sinceLastVisited,
    activity,
    usage,
    thisMonth,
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
    source: appRow.posting.source,
    status: appRow.application.status,
    needsInputReason: appRow.application.needsInputReason,
    filterReason: appRow.posting.filterReason,
    updatedAt: appRow.application.updatedAt,
    submittedAt: appRow.application.submittedAt,
    latestStep: getLatestStep(db, applicationId),
  });

  const jobPosting = JobPostingSchema.parse({
    id: appRow.posting.id,
    source: appRow.posting.source,
    boardId: appRow.posting.boardId,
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
    lastSeenAt: appRow.posting.lastSeenAt,
    closure:
      appRow.posting.closedAt === null
        ? null
        : { closedAt: appRow.posting.closedAt, reason: appRow.posting.closedReason },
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

export type RunAnywayResult =
  | { kind: "not_found" }
  | { kind: "not_filtered"; status: ApplicationStatus }
  | { kind: "updated"; detail: ApplicationDetail; updatedAt: string };

export function overrideFilteredApplication(
  db: AppDatabase,
  applicationId: string,
): RunAnywayResult {
  const row = db
    .select({
      id: applications.id,
      status: applications.status,
    })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .get();

  if (!row) {
    return { kind: "not_found" };
  }

  const currentStatus = ApplicationStatusSchema.parse(row.status);
  if (currentStatus !== "filtered") {
    return { kind: "not_filtered", status: currentStatus };
  }

  const updatedAt = new Date().toISOString();
  db.update(applications)
    .set({
      status: "working",
      needsInputReason: null,
      updatedAt,
    })
    .where(eq(applications.id, applicationId))
    .run();

  db.insert(traceSteps)
    .values({
      id: `step-${crypto.randomUUID().slice(0, 12)}`,
      applicationId,
      stage: "filter",
      status: "succeeded",
      provider: null,
      model: null,
      durationMs: 0,
      retries: 0,
      error: "Manual Run Anyway override",
      startedAt: updatedAt,
      finishedAt: updatedAt,
    })
    .run();

  const detail = getApplicationDetail(db, applicationId);
  if (!detail) {
    return { kind: "not_found" };
  }

  return {
    kind: "updated",
    detail,
    updatedAt,
  };
}

export interface ProviderPreferenceRecord {
  provider: CliProvider;
  enabled: boolean;
  favoriteModels: string[];
  updatedAt: string;
}

export function getProviderPreferences(
  db: AppDatabase,
): Map<CliProvider, ProviderPreferenceRecord> {
  const rows = db.select().from(providerPreferences).all();
  const result = new Map<CliProvider, ProviderPreferenceRecord>();
  for (const row of rows) {
    const parsedProvider = CliProviderSchema.safeParse(row.provider);
    if (!parsedProvider.success) {
      continue;
    }
    const favoriteModels = parseJsonArray(row.favoriteModelsJson, z.string().min(1));
    result.set(parsedProvider.data, {
      provider: parsedProvider.data,
      enabled: row.enabled,
      favoriteModels,
      updatedAt: row.updatedAt,
    });
  }
  return result;
}

export function upsertProviderPreference(
  db: AppDatabase,
  provider: CliProvider,
  input: UpdateProviderPreferenceRequest,
): ProviderPreferenceRecord {
  const now = new Date().toISOString();
  const existing = db
    .select()
    .from(providerPreferences)
    .where(eq(providerPreferences.provider, provider))
    .get();

  const existingFavorites = existing
    ? parseJsonArray(existing.favoriteModelsJson, z.string().min(1))
    : [];
  const nextEnabled = input.enabled ?? existing?.enabled ?? true;
  const nextFavorites =
    input.favoriteModels !== undefined
      ? [...new Set(input.favoriteModels.map((item) => item.trim()).filter(Boolean))]
      : existingFavorites;

  if (existing) {
    db.update(providerPreferences)
      .set({
        enabled: nextEnabled,
        favoriteModelsJson: JSON.stringify(nextFavorites),
        updatedAt: now,
      })
      .where(eq(providerPreferences.provider, provider))
      .run();
  } else {
    db.insert(providerPreferences)
      .values({
        provider,
        enabled: nextEnabled,
        favoriteModelsJson: JSON.stringify(nextFavorites),
        updatedAt: now,
      })
      .run();
  }

  return {
    provider,
    enabled: nextEnabled,
    favoriteModels: nextFavorites,
    updatedAt: now,
  };
}

export function saveBaseResumeDoc(
  db: AppDatabase,
  input: { title: string; content: string; sourceUrl?: string | null },
): KnowledgeDoc {
  const now = new Date().toISOString();
  const existing = db
    .select({ id: knowledgeDocs.id })
    .from(knowledgeDocs)
    .where(eq(knowledgeDocs.kind, "base_resume"))
    .orderBy(desc(knowledgeDocs.updatedAt), asc(knowledgeDocs.id))
    .limit(1)
    .get();

  if (existing) {
    db.update(knowledgeDocs)
      .set({
        title: input.title,
        content: input.content,
        sourceUrl: input.sourceUrl ?? null,
        updatedAt: now,
      })
      .where(eq(knowledgeDocs.id, existing.id))
      .run();
    return KnowledgeDocSchema.parse({
      id: existing.id,
      kind: "base_resume",
      title: input.title,
      content: input.content,
      sourceUrl: input.sourceUrl ?? null,
      updatedAt: now,
    });
  }

  const id = "doc-base-resume";
  db.insert(knowledgeDocs)
    .values({
      id,
      kind: "base_resume",
      title: input.title,
      content: input.content,
      sourceUrl: input.sourceUrl ?? null,
      updatedAt: now,
    })
    .run();

  return KnowledgeDocSchema.parse({
    id,
    kind: "base_resume",
    title: input.title,
    content: input.content,
    sourceUrl: input.sourceUrl ?? null,
    updatedAt: now,
  });
}

export function deleteBaseResumeDoc(db: AppDatabase): string | null {
  const existing = db
    .select({ id: knowledgeDocs.id })
    .from(knowledgeDocs)
    .where(eq(knowledgeDocs.kind, "base_resume"))
    .get();

  if (!existing) {
    return null;
  }

  db.delete(knowledgeDocs).where(eq(knowledgeDocs.id, existing.id)).run();
  return existing.id;
}

export function createSupportingDoc(
  db: AppDatabase,
  input: { title: string; content: string; sourceUrl?: string | null },
): KnowledgeDoc {
  const now = new Date().toISOString();
  const id = `doc-upload-${crypto.randomUUID().slice(0, 12)}`;
  db.insert(knowledgeDocs)
    .values({
      id,
      kind: "uploaded_doc",
      title: input.title,
      content: input.content,
      sourceUrl: input.sourceUrl ?? null,
      updatedAt: now,
    })
    .run();

  return KnowledgeDocSchema.parse({
    id,
    kind: "uploaded_doc",
    title: input.title,
    content: input.content,
    sourceUrl: input.sourceUrl ?? null,
    updatedAt: now,
  });
}

export function deleteSupportingDoc(db: AppDatabase, id: string): boolean {
  const existing = db
    .select({ id: knowledgeDocs.id })
    .from(knowledgeDocs)
    .where(and(eq(knowledgeDocs.id, id), eq(knowledgeDocs.kind, "uploaded_doc")))
    .get();

  if (!existing) {
    return false;
  }

  db.delete(knowledgeDocs).where(eq(knowledgeDocs.id, id)).run();
  return true;
}

export function completeOnboarding(
  db: AppDatabase,
  input: CompleteOnboardingRequest,
): { runtime: RuntimeStateRecord; missionControl: MissionControlResponse } {
  const now = new Date().toISOString();
  const targetRoles =
    input.profile.targetRoles.length > 0
      ? input.profile.targetRoles
      : input.profile.discoveryRules.targetRoles;

  const researchRun = getOnboardingAgentRun(db, "resume_research");
  const extractedEducation = researchRun?.contactSuggestions?.education ?? [];
  const extractedSkills = researchRun?.contactSuggestions?.skills ?? [];

  const details = CandidateProfileDetailsSchema.parse({
    phone: input.profile.phone,
    linkedin: input.profile.linkedin,
    github: input.profile.github,
    website: input.profile.website,
    yearsExperience: input.profile.yearsExperience,
    experienceMinYears: input.profile.experienceMinYears,
    experienceMaxYears: input.profile.experienceMaxYears,
    salaryCurrency: input.profile.salaryCurrency,
    authorizedCountries: input.profile.authorizedCountries,
    sponsorshipNow: input.profile.sponsorshipNow,
    sponsorshipLater: input.profile.sponsorshipLater,
    willingToRelocate: input.profile.willingToRelocate,
    noticePeriod: input.profile.noticePeriod,
    education: extractedEducation,
    skills: extractedSkills,
  });

  const existingProfile = db
    .select({ id: candidateProfiles.id })
    .from(candidateProfiles)
    .orderBy(desc(candidateProfiles.updatedAt), asc(candidateProfiles.id))
    .limit(1)
    .get();

  if (existingProfile) {
    db.update(candidateProfiles)
      .set({
        fullName: input.profile.fullName,
        email: input.profile.email,
        location: input.profile.location,
        summary: input.profile.summary,
        workAuthorization: input.profile.workAuthorization,
        targetRolesJson: JSON.stringify(targetRoles),
        discoveryRulesJson: JSON.stringify(input.profile.discoveryRules),
        detailsJson: JSON.stringify(details),
        updatedAt: now,
      })
      .where(eq(candidateProfiles.id, existingProfile.id))
      .run();
  } else {
    db.insert(candidateProfiles)
      .values({
        id: "profile-primary",
        fullName: input.profile.fullName,
        email: input.profile.email,
        location: input.profile.location,
        summary: input.profile.summary,
        workAuthorization: input.profile.workAuthorization,
        targetRolesJson: JSON.stringify(targetRoles),
        discoveryRulesJson: JSON.stringify(input.profile.discoveryRules),
        detailsJson: JSON.stringify(details),
        updatedAt: now,
      })
      .run();
  }

  if (input.baseResume) {
    saveBaseResumeDoc(db, {
      title: input.baseResume.title,
      content: input.baseResume.content,
    });
  }

  const runtime = updateRuntimeState(db, {
    onboarded: true,
    operatingMode: input.operatingMode,
    daemonState: input.daemonState,
  });

  return {
    runtime,
    missionControl: getMissionControl(db),
  };
}

export interface ExtractedResumeLink {
  label: string;
  url: string;
}

const ExtractedResumeLinkSchema = z.object({
  label: z.string(),
  url: z.string().min(1),
});

export interface OnboardingResumeSourceRecord {
  resumeHash: string;
  title: string;
  rawText: string;
  links: ExtractedResumeLink[];
  storedPath: string | null;
  convertedPdfPath: string | null;
  updatedAt: string;
}

export function hashResumeContent(content: string): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

export function saveOnboardingResumeSource(
  db: AppDatabase,
  input: {
    title: string;
    rawText: string;
    links?: ExtractedResumeLink[];
    storedPath?: string | null;
    resumeHash?: string;
  },
): OnboardingResumeSourceRecord {
  const now = new Date().toISOString();
  const resumeHash = input.resumeHash ?? hashResumeContent(input.rawText);
  const links = (input.links ?? []).map((item) => ExtractedResumeLinkSchema.parse(item));

  db.insert(onboardingResumeSources)
    .values({
      id: 1,
      resumeHash,
      title: input.title,
      rawText: input.rawText,
      linksJson: JSON.stringify(links),
      storedPath: input.storedPath ?? null,
      convertedPdfPath: null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: onboardingResumeSources.id,
      set: {
        resumeHash,
        title: input.title,
        rawText: input.rawText,
        linksJson: JSON.stringify(links),
        storedPath: input.storedPath ?? null,
        convertedPdfPath: null,
        updatedAt: now,
      },
    })
    .run();

  return {
    resumeHash,
    title: input.title,
    rawText: input.rawText,
    links,
    storedPath: input.storedPath ?? null,
    convertedPdfPath: null,
    updatedAt: now,
  };
}

export function setOnboardingConvertedPdfPath(db: AppDatabase, pdfPath: string): void {
  const now = new Date().toISOString();
  db.update(onboardingResumeSources)
    .set({
      convertedPdfPath: pdfPath,
      updatedAt: now,
    })
    .where(eq(onboardingResumeSources.id, 1))
    .run();
}

export function getOnboardingResumeSource(db: AppDatabase): OnboardingResumeSourceRecord | null {
  const row = db
    .select()
    .from(onboardingResumeSources)
    .where(eq(onboardingResumeSources.id, 1))
    .get();
  if (!row) {
    return null;
  }

  let links: ExtractedResumeLink[] = [];
  try {
    links = parseJsonArray(row.linksJson, ExtractedResumeLinkSchema);
  } catch {
    links = [];
  }

  return {
    resumeHash: row.resumeHash,
    title: row.title,
    rawText: row.rawText,
    links,
    storedPath: row.storedPath,
    convertedPdfPath: row.convertedPdfPath,
    updatedAt: row.updatedAt,
  };
}

export function upsertOnboardingAgentRun(db: AppDatabase, run: OnboardingAgentRun): void {
  const validated = OnboardingAgentRunSchema.parse(run);
  const serialized = JSON.stringify(validated);

  db.insert(onboardingAgentRuns)
    .values({
      kind: validated.kind,
      runId: validated.id,
      status: validated.status,
      resumeHash: validated.resumeHash,
      snapshotJson: serialized,
      updatedAt: validated.updatedAt,
    })
    .onConflictDoUpdate({
      target: onboardingAgentRuns.kind,
      set: {
        runId: validated.id,
        status: validated.status,
        resumeHash: validated.resumeHash,
        snapshotJson: serialized,
        updatedAt: validated.updatedAt,
      },
    })
    .run();
}

export function getOnboardingAgentRun(
  db: AppDatabase,
  kind: OnboardingAgentKind,
): OnboardingAgentRun | null {
  const row = db
    .select({ snapshotJson: onboardingAgentRuns.snapshotJson })
    .from(onboardingAgentRuns)
    .where(eq(onboardingAgentRuns.kind, kind))
    .get();

  if (!row) {
    return null;
  }

  try {
    return OnboardingAgentRunSchema.parse(JSON.parse(row.snapshotJson));
  } catch {
    return null;
  }
}

export function getOnboardingAgentsState(db: AppDatabase): OnboardingAgentsState {
  return OnboardingAgentsStateSchema.parse({
    conversion: getOnboardingAgentRun(db, "resume_conversion"),
    research: getOnboardingAgentRun(db, "resume_research"),
  });
}

export function clearOnboardingAgentRuns(db: AppDatabase): void {
  db.delete(onboardingAgentRuns).run();
}

export function replaceOnboardingResearchDocs(
  db: AppDatabase,
  docs: Array<{ id: string; title: string; content: string; sourceUrl: string | null }>,
): void {
  const now = new Date().toISOString();
  const existing = db
    .select({ id: knowledgeDocs.id })
    .from(knowledgeDocs)
    .where(eq(knowledgeDocs.kind, "portfolio_snapshot"))
    .all();

  for (const row of existing) {
    if (row.id.startsWith("doc-onboarding-research-")) {
      db.delete(knowledgeDocs).where(eq(knowledgeDocs.id, row.id)).run();
    }
  }

  for (const doc of docs) {
    db.insert(knowledgeDocs)
      .values({
        id: doc.id,
        kind: "portfolio_snapshot",
        title: doc.title,
        content: doc.content,
        sourceUrl: doc.sourceUrl,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: knowledgeDocs.id,
        set: {
          title: doc.title,
          content: doc.content,
          sourceUrl: doc.sourceUrl,
          updatedAt: now,
        },
      })
      .run();
  }
}
