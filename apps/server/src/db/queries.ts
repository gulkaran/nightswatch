import crypto from "node:crypto";
import {
  type ApplicationBucket,
  type ApplicationDetail,
  ApplicationDetailSchema,
  type ApplicationLatestStep,
  ApplicationLatestStepSchema,
  type ApplicationStatus,
  ApplicationStatusSchema,
  type ApplicationSummary,
  ApplicationSummarySchema,
  type CandidateEvidenceBank,
  CandidateEvidenceBankSchema,
  CandidateProfileDetailsSchema,
  type ChatCounts,
  ChatSectionSchema,
  type CliProvider,
  CliProviderSchema,
  type CompleteOnboardingRequest,
  type DaemonState,
  DaemonStateSchema,
  type Finding,
  FindingSchema,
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
  PrepareJobSchema,
  ResumeDiffHunkSchema,
  type SourceId,
  type TailorTraceSnapshot,
  TailorTraceSnapshotSchema,
  TailoredResumeSchema,
  TraceStepSchema,
  type UpdateProviderPreferenceRequest,
  getApplicationBucket,
  isApplicationReadOnly,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { and, asc, desc, eq, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  type CandidateSignals,
  parseSkillTagsJson,
  readCandidateSignals,
  readRelevancePercentiles,
  scoreFinding,
} from "../skills/match.js";
import { latestSubmitRun } from "../submit/runs.js";
import type { AppDatabase } from "./client.js";
import { listApplicationFields } from "./fields-repo.js";
import { getPostingDescription } from "./posting-storage.js";
import {
  applications,
  candidateEvidenceBank,
  candidateProfiles,
  chatMessages,
  jobPostings,
  knowledgeDocs,
  onboardingAgentRuns,
  onboardingResumeSources,
  prepareJobs,
  providerPreferences,
  runtimeState,
  submitRuns,
  tailorTraces,
  tailoredResumes,
  traceSteps,
} from "./schema.js";

export interface RuntimeStateRecord {
  onboarded: boolean;
  firstSyncCompleted: boolean;
  daemonState: DaemonState;
  lastVisitedAt: string | null;
  updatedAt: string;
}

const RuntimeStateParsedSchema = z.object({
  onboarded: z.boolean(),
  firstSyncCompleted: z.boolean(),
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
      daemonState: existing.daemonState,
      lastVisitedAt: existing.lastVisitedAt,
      updatedAt: existing.updatedAt,
    });
  }

  const now = new Date().toISOString();
  const defaults: RuntimeStateRecord = {
    onboarded: false,
    firstSyncCompleted: false,
    daemonState: "paused",
    lastVisitedAt: null,
    updatedAt: now,
  };

  db.insert(runtimeState)
    .values({
      id: 1,
      onboarded: defaults.onboarded,
      firstSyncCompleted: defaults.firstSyncCompleted,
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
  patch: {
    daemonState?: DaemonState;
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
    daemonState: patch.daemonState ?? current.daemonState,
    lastVisitedAt: patch.lastVisitedAt !== undefined ? patch.lastVisitedAt : current.lastVisitedAt,
    updatedAt: now,
  };

  db.update(runtimeState)
    .set({
      onboarded: next.onboarded,
      firstSyncCompleted: next.firstSyncCompleted,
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

/** The status of the application's newest Submit Runner run, or null before its first. */
const latestSubmitStatus = sql<string | null>`(
  SELECT ${submitRuns.status} FROM ${submitRuns}
  WHERE ${submitRuns.applicationId} = ${applications.id}
  ORDER BY ${submitRuns.queuedAt} DESC, ${submitRuns.id} DESC
  LIMIT 1
)`;

interface ScoringContext {
  candidate: CandidateSignals;
  relevance: Map<string, number>;
}

function createScoringContextLoader(db: AppDatabase): () => ScoringContext {
  let cached: ScoringContext | null = null;
  return () => {
    if (cached === null) {
      const candidate = readCandidateSignals(db);
      cached = {
        candidate,
        relevance: readRelevancePercentiles(db, candidate.relevanceQuery),
      };
    }
    return cached;
  };
}

function listApplicationsWithScoring(
  db: AppDatabase,
  filters: {
    bucket?: ApplicationBucket;
    status?: ApplicationStatus;
    source?: SourceId;
    company?: string;
    q?: string;
  },
  getScoringContext: () => ScoringContext,
  nowMs: number,
): ApplicationSummary[] {
  const rows = db
    .select({
      id: applications.id,
      jobPostingId: applications.jobPostingId,
      company: jobPostings.company,
      companyLogoUrl: jobPostings.companyLogoUrl,
      title: jobPostings.title,
      source: jobPostings.source,
      postingUrl: jobPostings.url,
      status: applications.status,
      needsInputReason: applications.needsInputReason,
      filterReason: jobPostings.filterReason,
      updatedAt: applications.updatedAt,
      submittedAt: applications.submittedAt,
      dismissedAt: jobPostings.dismissedAt,
      prepareStatus: prepareJobs.status,
      submitStatus: latestSubmitStatus,
      publishedAt: jobPostings.publishedAt,
      discoveredAt: jobPostings.discoveredAt,
      skillTagsJson: jobPostings.skillTagsJson,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .leftJoin(prepareJobs, eq(prepareJobs.applicationId, applications.id))
    // A filtered application on a closed posting is discovery noise awaiting retention.
    // Applications past the filter stage stay listed after their posting closes.
    .where(or(isNull(jobPostings.closedAt), ne(applications.status, "filtered")))
    .orderBy(desc(applications.updatedAt))
    .all();

  const latestSteps = listLatestSteps(db);
  const scoring = rows.length > 0 ? getScoringContext() : null;
  const summaries = rows.map(({ publishedAt, discoveredAt, skillTagsJson, ...row }) => {
    const matchScore =
      scoring !== null
        ? scoreFinding({
            company: row.company,
            title: row.title,
            skillTags: parseSkillTagsJson(skillTagsJson),
            relevancePercentile: scoring.relevance.get(row.jobPostingId) ?? 0,
            publishedAt,
            discoveredAt,
            candidate: scoring.candidate,
            nowMs,
          }).score
        : 0;
    return ApplicationSummarySchema.parse({
      ...row,
      matchScore,
      latestStep: latestSteps.get(row.id) ?? null,
    });
  });
  const query = filters.q?.trim().toLowerCase() ?? "";
  const companyFilter = filters.company?.trim().toLowerCase() ?? "";

  return summaries.filter((item) => {
    if (filters.bucket && getApplicationBucket(item) !== filters.bucket) {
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
  return listApplicationsWithScoring(db, filters, createScoringContextLoader(db), Date.now());
}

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

/**
 * Open, undismissed postings that passed the filter and have not been actioned on yet, newest
 * posted first (`publishedAt ?? discoveredAt` descending, breaking ties by match score). Postings
 * that were merely viewed (a `working` row with no Prepare or Submit run) stay in findings;
 * anything needing user action or already in progress/submitted is excluded.
 * Scored now, so profile edits apply.
 */
function listFindings(
  db: AppDatabase,
  nowMs: number,
  getScoringContext: () => ScoringContext,
): Finding[] {
  const rows = db
    .select({
      postingId: jobPostings.id,
      applicationId: applications.id,
      applicationStatus: applications.status,
      prepareStatus: prepareJobs.status,
      submitStatus: latestSubmitStatus,
      company: jobPostings.company,
      companyLogoUrl: jobPostings.companyLogoUrl,
      title: jobPostings.title,
      location: jobPostings.location,
      remotePolicy: jobPostings.remotePolicy,
      salaryRange: jobPostings.salaryRange,
      source: jobPostings.source,
      discoveredAt: jobPostings.discoveredAt,
      publishedAt: jobPostings.publishedAt,
      skillTagsJson: jobPostings.skillTagsJson,
    })
    .from(jobPostings)
    .leftJoin(applications, eq(applications.jobPostingId, jobPostings.id))
    .leftJoin(prepareJobs, eq(prepareJobs.applicationId, applications.id))
    .where(
      and(
        isNull(jobPostings.closedAt),
        isNull(jobPostings.dismissedAt),
        eq(jobPostings.filterVerdict, "passed"),
        eq(jobPostings.baselined, false),
      ),
    )
    .all()
    .filter((row) => {
      if (row.applicationStatus === null) {
        return true;
      }
      const status = ApplicationStatusSchema.parse(row.applicationStatus);
      const prepareStatus =
        row.prepareStatus === null ? null : PrepareJobSchema.shape.status.parse(row.prepareStatus);
      const submitStatus =
        row.submitStatus === null
          ? null
          : ApplicationSummarySchema.shape.submitStatus.parse(row.submitStatus);
      return (
        getApplicationBucket({
          status,
          dismissedAt: null,
          prepareStatus,
          submitStatus,
        }) === null
      );
    });
  if (rows.length === 0) return [];

  const { candidate, relevance } = getScoringContext();
  const findings = rows.map(({ skillTagsJson, submitStatus: _submitStatus, ...row }) =>
    FindingSchema.parse({
      ...row,
      match: scoreFinding({
        company: row.company,
        title: row.title,
        skillTags: parseSkillTagsJson(skillTagsJson),
        relevancePercentile: relevance.get(row.postingId) ?? 0,
        publishedAt: row.publishedAt,
        discoveredAt: row.discoveredAt,
        candidate,
        nowMs,
      }),
    }),
  );
  return findings.sort(
    (a, b) =>
      (b.publishedAt ?? b.discoveredAt).localeCompare(a.publishedAt ?? a.discoveredAt) ||
      b.match.score - a.match.score,
  );
}

export function getMissionControl(db: AppDatabase): MissionControlResponse {
  const now = new Date();
  const nowMs = now.getTime();
  const runtime = getRuntimeState(db);
  const getScoringContext = createScoringContextLoader(db);
  const allApps = listApplicationsWithScoring(db, {}, getScoringContext, nowMs);
  const inBucket = (bucket: ApplicationBucket) =>
    allApps.filter((app) => getApplicationBucket(app) === bucket);
  const needsInput = inBucket("needs_input");
  const working = inBucket("working");
  const submitted = inBucket("submitted");
  const active = inBucket("active");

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

  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth();
  const currentMonthIndex = currentYear * 12 + currentMonth;
  const previousMonthIndex = currentMonthIndex - 1;
  const currentMonthStartIso = new Date(Date.UTC(currentYear, currentMonth, 1)).toISOString();
  const nextMonthStartIso = new Date(Date.UTC(currentYear, currentMonth + 1, 1)).toISOString();
  const prevMonthStartIso = new Date(Date.UTC(currentYear, currentMonth - 1, 1)).toISOString();

  const matchedStats = db
    .select({
      totalMatched: sql<number>`COUNT(*)`,
      matchedThisMonth: sql<number>`COALESCE(SUM(CASE WHEN ${jobPostings.discoveredAt} >= ${currentMonthStartIso} AND ${jobPostings.discoveredAt} < ${nextMonthStartIso} THEN 1 ELSE 0 END), 0)`,
      matchedPrevMonth: sql<number>`COALESCE(SUM(CASE WHEN ${jobPostings.discoveredAt} >= ${prevMonthStartIso} AND ${jobPostings.discoveredAt} < ${currentMonthStartIso} THEN 1 ELSE 0 END), 0)`,
      sinceLastVisitedMatched:
        lastVisited !== null
          ? sql<number>`COALESCE(SUM(CASE WHEN ${jobPostings.discoveredAt} > ${lastVisited} THEN 1 ELSE 0 END), 0)`
          : runtime.onboarded
            ? sql<number>`COUNT(*)`
            : sql<number>`0`,
    })
    .from(jobPostings)
    .where(eq(jobPostings.filterVerdict, "passed"))
    .get();

  const totalMatched = matchedStats?.totalMatched ?? 0;
  const matchedThisMonth = matchedStats?.matchedThisMonth ?? 0;
  const matchedPrevMonth = matchedStats?.matchedPrevMonth ?? 0;

  const sinceLastVisited = {
    submitted: allApps.filter((app) => isSinceLastVisited(app.submittedAt)).length,
    needsInput: needsInput.filter((app) => isSinceLastVisited(app.updatedAt)).length,
    matched: matchedStats?.sinceLastVisitedMatched ?? 0,
  };

  const dailyCounts = new Map<string, number>();
  let totalSubmitted = 0;
  let submittedThisMonth = 0;
  let submittedPrevMonth = 0;

  for (const app of allApps) {
    const dateKey = toUtcDateKey(app.submittedAt);
    if (!dateKey) {
      continue;
    }
    totalSubmitted += 1;
    dailyCounts.set(dateKey, (dailyCounts.get(dateKey) ?? 0) + 1);
    const monthIndex = toUtcMonthIndex(app.submittedAt);
    if (monthIndex === currentMonthIndex) {
      submittedThisMonth += 1;
    } else if (monthIndex === previousMonthIndex) {
      submittedPrevMonth += 1;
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

  const prefs = getProviderPreferences(db);
  const enabledProviders = CliProviderSchema.options.filter(
    (provider) => prefs.get(provider)?.enabled ?? true,
  );
  const usageByProvider = new Map<
    CliProvider,
    { runs: number; inputTokens: number; outputTokens: number; totalTokens: number }
  >();
  for (const provider of enabledProviders) {
    usageByProvider.set(provider, { runs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 });
  }

  const stepRows = db
    .select({ provider: traceSteps.provider, startedAt: traceSteps.startedAt })
    .from(traceSteps)
    .all();
  for (const step of stepRows) {
    if (toUtcMonthIndex(step.startedAt) !== currentMonthIndex) {
      continue;
    }
    const parsed = CliProviderSchema.safeParse(step.provider);
    if (!parsed.success) {
      continue;
    }
    const bucket = usageByProvider.get(parsed.data);
    if (bucket) {
      bucket.runs += 1;
    }
  }

  const traceRows = db
    .select({ snapshotJson: tailorTraces.snapshotJson, updatedAt: tailorTraces.updatedAt })
    .from(tailorTraces)
    .all();
  for (const row of traceRows) {
    if (toUtcMonthIndex(row.updatedAt) !== currentMonthIndex) {
      continue;
    }
    try {
      const snap = JSON.parse(row.snapshotJson) as {
        provider?: string;
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
      };
      const parsed = CliProviderSchema.safeParse(snap.provider);
      if (!parsed.success) {
        continue;
      }
      const bucket = usageByProvider.get(parsed.data);
      if (bucket) {
        const input = Math.max(0, Math.round(Number(snap.inputTokens ?? 0) || 0));
        const output = Math.max(0, Math.round(Number(snap.outputTokens ?? 0) || 0));
        const total = Math.max(0, Math.round(Number(snap.totalTokens ?? input + output) || 0));
        bucket.inputTokens += input;
        bucket.outputTokens += output;
        bucket.totalTokens += total;
      }
    } catch {
      // Skip malformed trace JSON.
    }
  }

  const providerUsageRows = enabledProviders
    .map((provider) => {
      const bucket = usageByProvider.get(provider) ?? {
        runs: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      };
      return { provider, ...bucket };
    })
    .sort((a, b) => b.totalTokens - a.totalTokens || b.runs - a.runs);

  const usage = {
    totalTokens: providerUsageRows.reduce((sum, item) => sum + item.totalTokens, 0),
    totalRuns: providerUsageRows.reduce((sum, item) => sum + item.runs, 0),
    providers: providerUsageRows,
  };

  const thisMonth = {
    submitted: submittedThisMonth,
    submittedDelta: submittedThisMonth - submittedPrevMonth,
    matched: matchedThisMonth,
    matchedDelta: matchedThisMonth - matchedPrevMonth,
  };

  return MissionControlResponseSchema.parse({
    onboarded: runtime.onboarded,
    daemonState: runtime.daemonState,
    lastVisitedAt: runtime.lastVisitedAt,
    sinceLastVisited,
    activity,
    usage,
    thisMonth,
    needsInput,
    working,
    submitted,
    findings: listFindings(db, nowMs, getScoringContext),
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

  const prepareRow = db
    .select()
    .from(prepareJobs)
    .where(eq(prepareJobs.applicationId, applicationId))
    .get();
  const prepare = prepareRow ? PrepareJobSchema.parse(prepareRow) : null;
  const submitRun = latestSubmitRun(db, applicationId);

  const candidate = readCandidateSignals(db);
  const relevance = readRelevancePercentiles(db, candidate.relevanceQuery);
  const matchScore = scoreFinding({
    company: appRow.posting.company,
    title: appRow.posting.title,
    skillTags: parseSkillTagsJson(appRow.posting.skillTagsJson),
    relevancePercentile: relevance.get(appRow.posting.id) ?? 0,
    publishedAt: appRow.posting.publishedAt,
    discoveredAt: appRow.posting.discoveredAt,
    candidate,
    nowMs: Date.now(),
  }).score;

  const summary = ApplicationSummarySchema.parse({
    id: appRow.application.id,
    jobPostingId: appRow.application.jobPostingId,
    company: appRow.posting.company,
    companyLogoUrl: appRow.posting.companyLogoUrl,
    title: appRow.posting.title,
    source: appRow.posting.source,
    postingUrl: appRow.posting.url,
    status: appRow.application.status,
    needsInputReason: appRow.application.needsInputReason,
    filterReason: appRow.posting.filterReason,
    updatedAt: appRow.application.updatedAt,
    submittedAt: appRow.application.submittedAt,
    dismissedAt: appRow.posting.dismissedAt,
    prepareStatus: prepare?.status ?? null,
    submitStatus: submitRun?.status ?? null,
    matchScore,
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
    description: getPostingDescription(db, appRow.posting.id),
    filterVerdict: appRow.posting.filterVerdict,
    filterReason: appRow.posting.filterReason,
    keywordSpans: parseJsonArray(appRow.posting.keywordSpansJson, KeywordSpanSchema),
    discoveredAt: appRow.posting.discoveredAt,
    missingSince: appRow.posting.missingSince,
    closure:
      appRow.posting.closedAt === null
        ? null
        : { closedAt: appRow.posting.closedAt, reason: appRow.posting.closedReason },
    dismissedAt: appRow.posting.dismissedAt,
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
        resumeJson: resumeRow.resumeJson ? tryParseResumeDocumentJson(resumeRow.resumeJson) : null,
        baseResumeJson: resumeRow.baseResumeJson
          ? tryParseResumeDocumentJson(resumeRow.baseResumeJson)
          : null,
        diffHunks: parseJsonArray(resumeRow.diffHunksJson, ResumeDiffHunkSchema),
        updatedAt: resumeRow.updatedAt,
      })
    : null;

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
    fields: listApplicationFields(db, applicationId),
    prepare,
    submitRun,
    traceSteps: steps,
    chatCounts,
  });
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
    saveOnboardingResumeSource(db, {
      title: input.baseResume.title,
      rawText: input.baseResume.content,
    });
    if (tryParseResumeDocumentJson(input.baseResume.content)) {
      saveBaseResumeDoc(db, {
        title: input.baseResume.title,
        content: input.baseResume.content,
      });
    }
  }

  const runtime = updateRuntimeState(db, {
    onboarded: true,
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

export function deleteOnboardingResumeSource(db: AppDatabase): boolean {
  const existing = db
    .select({ id: onboardingResumeSources.id })
    .from(onboardingResumeSources)
    .where(eq(onboardingResumeSources.id, 1))
    .get();
  if (!existing) {
    return false;
  }
  db.delete(onboardingResumeSources).where(eq(onboardingResumeSources.id, 1)).run();
  return true;
}

export function onboardingResumeSourceAsDoc(db: AppDatabase): KnowledgeDoc | null {
  const source = getOnboardingResumeSource(db);
  if (!source) {
    return null;
  }
  return KnowledgeDocSchema.parse({
    id: "onboarding-resume-source",
    kind: "base_resume",
    title: source.title,
    content: source.rawText,
    sourceUrl: source.storedPath,
    updatedAt: source.updatedAt,
  });
}

export interface StoredCandidateEvidenceBank {
  bank: CandidateEvidenceBank;
  sourceHash: string;
  updatedAt: string;
}

export function getCandidateEvidenceBank(db: AppDatabase): StoredCandidateEvidenceBank | null {
  const row = db.select().from(candidateEvidenceBank).where(eq(candidateEvidenceBank.id, 1)).get();
  if (!row) {
    return null;
  }
  try {
    return {
      bank: CandidateEvidenceBankSchema.parse(JSON.parse(row.bankJson)),
      sourceHash: row.sourceHash,
      updatedAt: row.updatedAt,
    };
  } catch {
    return null;
  }
}

export function saveCandidateEvidenceBank(
  db: AppDatabase,
  input: { bank: CandidateEvidenceBank; sourceHash: string },
): StoredCandidateEvidenceBank {
  const now = new Date().toISOString();
  const parsed = CandidateEvidenceBankSchema.parse(input.bank);
  const bankJson = JSON.stringify(parsed);

  db.insert(candidateEvidenceBank)
    .values({
      id: 1,
      bankJson,
      sourceHash: input.sourceHash,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: candidateEvidenceBank.id,
      set: {
        bankJson,
        sourceHash: input.sourceHash,
        updatedAt: now,
      },
    })
    .run();

  return {
    bank: parsed,
    sourceHash: input.sourceHash,
    updatedAt: now,
  };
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
