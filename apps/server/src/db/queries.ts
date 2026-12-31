import crypto from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import {
  type ApplicationBucket,
  type ApplicationDetail,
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
  FindingSchema,
  JobPostingSchema,
  KeywordSpanSchema,
  type KnowledgeDoc,
  KnowledgeDocSchema,
  type MissionControlResponse,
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
import { and, asc, desc, eq, gt, gte, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getAppSettings } from "../settings/index.js";
import { getConnectionSecretsStatus } from "../settings/secrets.js";
import {
  type ScoringContext,
  getCachedScoringContext,
  parseSkillTagsJson,
  scoreFinding,
  scoreResumeComparison,
} from "../skills/match.js";
import { locateProgrammaticSkillSpans } from "../skills/tagger.js";
import { latestSubmitRun } from "../submit/runs.js";
import { getDailyProviderUsageSeries, getProviderUsageMetrics } from "../usage/report.js";
import { listAnswersChatTurns } from "./answers-chat-repo.js";
import type { AppDatabase } from "./client.js";
import { listApplicationFields } from "./fields-repo.js";
import { getBaseResumeDoc } from "./knowledge-repo.js";
import { getPostingDescription } from "./posting-storage.js";
import { listResumeChatTurns } from "./resume-chat-repo.js";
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

export function applicationExists(db: AppDatabase, applicationId: string): boolean {
  const row = db
    .select({ id: applications.id })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .limit(1)
    .get();
  return row !== undefined;
}

function listLatestSteps(db: AppDatabase): Map<string, ApplicationLatestStep> {
  // SQLite selects bare columns from the row that attains MAX(started_at) per group.
  const rows = db
    .select({
      applicationId: traceSteps.applicationId,
      stage: traceSteps.stage,
      status: traceSteps.status,
      provider: traceSteps.provider,
      latestStartedAt: sql<string>`MAX(${traceSteps.startedAt})`,
    })
    .from(traceSteps)
    .groupBy(traceSteps.applicationId)
    .all();

  const latest = new Map<string, ApplicationLatestStep>();
  for (const row of rows) {
    latest.set(row.applicationId, ApplicationLatestStepSchema.parse(row));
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

function createScoringContextLoader(db: AppDatabase): () => ScoringContext {
  let cached: ScoringContext | null = null;
  return () => {
    if (cached === null) {
      cached = getCachedScoringContext(db);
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
      location: jobPostings.location,
      remotePolicy: jobPostings.remotePolicy,
      salaryRange: jobPostings.salaryRange,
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
  search?: JobSearch,
) {
  const rows = db
    .select({
      postingId: jobPostings.id,
      url: jobPostings.url,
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
        search?.discoveredWithinMinutes !== undefined
          ? gte(
              jobPostings.discoveredAt,
              new Date(nowMs - search.discoveredWithinMinutes * 60000).toISOString(),
            )
          : undefined,
        search?.excludeApplied ? isNull(applications.submittedAt) : undefined,
      ),
    )
    .all()
    .filter((row) => {
      if (search)
        return (
          (!search.location ||
            row.location.toLowerCase().includes(search.location.toLowerCase())) &&
          (search.remote === undefined ||
            search.remote === (row.remotePolicy.toLowerCase() === "remote"))
        );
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
  const findings = rows.map(({ skillTagsJson, submitStatus: _submitStatus, ...row }) => ({
    url: row.url,
    ...FindingSchema.parse({
      ...row,
      postingUrl: row.url,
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
  }));
  if (search) return findings;
  return findings.sort(
    (a, b) =>
      (b.publishedAt ?? b.discoveredAt).localeCompare(a.publishedAt ?? a.discoveredAt) ||
      b.match.score - a.match.score,
  );
}

export const JobSearchSchema = z.object({
  discoveredWithinMinutes: z.number().int().positive().max(5256000).optional(),
  minScore: z.number().min(0).max(100).default(0),
  sortBy: z.enum(["matchScore", "recent"]).default("matchScore"),
  excludeApplied: z.boolean().default(true),
  location: z.string().optional(),
  remote: z.boolean().optional(),
  limit: z.number().int().min(1).max(20).default(5),
});
type JobSearch = z.infer<typeof JobSearchSchema>;
export function searchJobs(
  db: AppDatabase,
  input: z.input<typeof JobSearchSchema>,
  now = Date.now(),
) {
  const search = JobSearchSchema.parse(input);
  return listFindings(db, now, createScoringContextLoader(db), search)
    .filter((row) => row.match.score >= search.minScore)
    .sort(
      (a, b) =>
        (search.sortBy === "matchScore" ? b.match.score - a.match.score : 0) ||
        b.discoveredAt.localeCompare(a.discoveredAt),
    )
    .slice(0, search.limit)
    .map(({ postingId, company, title, url, location, remotePolicy, discoveredAt, match }) => ({
      postingId,
      company,
      title,
      url,
      location,
      remotePolicy,
      discoveredAt,
      matchScore: match.score,
    }));
}

export function getJob(db: AppDatabase, postingId: string) {
  const row = db
    .select({
      id: jobPostings.id,
      company: jobPostings.company,
      title: jobPostings.title,
      url: jobPostings.url,
      location: jobPostings.location,
      remotePolicy: jobPostings.remotePolicy,
      salary: jobPostings.salaryRange,
      closedAt: jobPostings.closedAt,
    })
    .from(jobPostings)
    .where(eq(jobPostings.id, postingId))
    .get();
  return row ? { ...row, description: getPostingDescription(db, postingId).slice(0, 6000) } : null;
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
  const submitted = allApps.filter((app) => app.submittedAt !== null && app.dismissedAt === null);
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

  const settings = getAppSettings(db);
  const { timezone } = settings;
  const { connectionSecrets, logoVersion } = getConnectionSecretsStatus(db);
  const today = Temporal.Instant.fromEpochMilliseconds(nowMs)
    .toZonedDateTimeISO(timezone)
    .toPlainDate();
  const month = today.with({ day: 1 });
  const previousMonth = month.subtract({ months: 1 });
  const nextMonth = month.add({ months: 1 });
  const startIso = (date: Temporal.PlainDate) =>
    date.toZonedDateTime(timezone).toInstant().toString({ fractionalSecondDigits: 3 });
  const currentMonthStartIso = startIso(month);

  const sinceLastVisitedMatched =
    lastVisited !== null
      ? (db
          .select({ count: sql<number>`COUNT(*)` })
          .from(jobPostings)
          .where(
            and(eq(jobPostings.filterVerdict, "passed"), gt(jobPostings.discoveredAt, lastVisited)),
          )
          .get()?.count ?? 0)
      : runtime.onboarded
        ? (db
            .select({ count: sql<number>`COUNT(*)` })
            .from(jobPostings)
            .where(eq(jobPostings.filterVerdict, "passed"))
            .get()?.count ?? 0)
        : 0;

  const sinceLastVisited = {
    submitted: allApps.filter((app) => isSinceLastVisited(app.submittedAt)).length,
    needsInput: needsInput.filter((app) => isSinceLastVisited(app.updatedAt)).length,
    matched: sinceLastVisitedMatched,
  };

  const todayKey = today.toString();
  const monthKey = month.toString();
  const previousMonthKey = previousMonth.toString();
  const nextMonthKey = nextMonth.toString();
  const dailyCounts = new Map<string, number>();
  let totalSubmitted = 0;
  let submittedThisMonth = 0;
  let submittedPrevMonth = 0;

  for (const app of allApps) {
    if (!app.submittedAt) continue;
    const dateKey = Temporal.Instant.from(app.submittedAt)
      .toZonedDateTimeISO(timezone)
      .toPlainDate()
      .toString();
    totalSubmitted += 1;
    dailyCounts.set(dateKey, (dailyCounts.get(dateKey) ?? 0) + 1);
    if (dateKey >= monthKey && dateKey < nextMonthKey) {
      submittedThisMonth += 1;
    } else if (dateKey >= previousMonthKey && dateKey < monthKey) {
      submittedPrevMonth += 1;
    }
  }

  const activity = {
    timezone,
    today: todayKey,
    nextDayAt: startIso(today.add({ days: 1 })),
    days: Array.from(dailyCounts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({ date, count })),
    totalSubmitted,
    totalInterviews: active.length,
  };

  const prefs = getProviderPreferences(db);
  const enabledProviders = new Set(
    CliProviderSchema.options.filter((provider) => prefs.get(provider)?.enabled ?? true),
  );
  const providerUsageRows = getProviderUsageMetrics(db, currentMonthStartIso)
    .filter(({ provider }) => enabledProviders.has(provider))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.runs - a.runs);
  const dailySeries = getDailyProviderUsageSeries(db, {
    today,
    timezone,
    days: 30,
    enabledProviders,
  });

  const usage = {
    totalTokens: providerUsageRows.reduce((sum, item) => sum + item.totalTokens, 0),
    totalRuns: providerUsageRows.reduce((sum, item) => sum + item.runs, 0),
    totalCostUsd: providerUsageRows.reduce((sum, item) => sum + item.costUsd, 0),
    providers: providerUsageRows,
    dailySeries,
  };

  const thisMonth = {
    submitted: submittedThisMonth,
    submittedDelta: submittedThisMonth - submittedPrevMonth,
  };

  const funnel = {
    submitted: submitted.length,
    awaiting: 0,
    screening: 0,
    interviewing: 0,
    offer: 0,
    rejected: 0,
    gmailConnected: Boolean(
      settings.connections.gmail.enabled &&
        settings.connections.gmail.email.trim() &&
        connectionSecrets.gmail_app_password,
    ),
  };
  for (const app of submitted) {
    switch (app.status) {
      case "screening":
        funnel.screening += 1;
        break;
      case "interviewing":
      case "post_interview":
        funnel.interviewing += 1;
        break;
      case "offer":
        funnel.offer += 1;
        break;
      case "rejected":
      case "withdrawn":
        funnel.rejected += 1;
        break;
      default:
        funnel.awaiting += 1;
        break;
    }
  }

  return {
    onboarded: runtime.onboarded,
    daemonState: runtime.daemonState,
    logoVersion,
    lastVisitedAt: runtime.lastVisitedAt,
    sinceLastVisited,
    activity,
    usage,
    thisMonth,
    funnel,
    needsInput,
    working,
    submitted,
    findings: listFindings(db, nowMs, getScoringContext),
  };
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

  const nowMs = Date.now();
  const postingSkillTags = parseSkillTagsJson(appRow.posting.skillTagsJson);
  const { candidate, relevance } = getCachedScoringContext(db);
  const matchScore = scoreFinding({
    company: appRow.posting.company,
    title: appRow.posting.title,
    skillTags: postingSkillTags,
    relevancePercentile: relevance.get(appRow.posting.id) ?? 0,
    publishedAt: appRow.posting.publishedAt,
    discoveredAt: appRow.posting.discoveredAt,
    candidate,
    nowMs,
  }).score;

  const summary = ApplicationSummarySchema.parse({
    id: appRow.application.id,
    jobPostingId: appRow.application.jobPostingId,
    company: appRow.posting.company,
    companyLogoUrl: appRow.posting.companyLogoUrl,
    title: appRow.posting.title,
    location: appRow.posting.location,
    remotePolicy: appRow.posting.remotePolicy,
    salaryRange: appRow.posting.salaryRange,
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

  const description = getPostingDescription(db, appRow.posting.id);
  const persistedSpans = parseJsonArray(appRow.posting.keywordSpansJson, KeywordSpanSchema);
  const keywordSpans =
    persistedSpans.length > 0
      ? persistedSpans
      : locateProgrammaticSkillSpans(description, postingSkillTags);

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
    description,
    filterVerdict: appRow.posting.filterVerdict,
    filterReason: appRow.posting.filterReason,
    keywordSpans,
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

  let resumeScore = null;
  if (tailoredResume) {
    const baseDocRaw = tailoredResume.baseResumeJson
      ? null
      : (getBaseResumeDoc(db)?.content ?? null);
    const baseResumeDoc =
      tailoredResume.baseResumeJson ?? (baseDocRaw ? tryParseResumeDocumentJson(baseDocRaw) : null);
    resumeScore = scoreResumeComparison(db, {
      postingId: appRow.posting.id,
      company: appRow.posting.company,
      title: appRow.posting.title,
      skillTags: postingSkillTags,
      publishedAt: appRow.posting.publishedAt,
      discoveredAt: appRow.posting.discoveredAt,
      targetRoles: candidate.targetRoles,
      baseResumeDoc,
      baseLatexSource: baseResumeDoc ? null : baseDocRaw,
      tailoredResumeDoc: tailoredResume.resumeJson,
      tailoredLatexSource: tailoredResume.latexSource,
      nowMs,
    });
  }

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
    .where(and(eq(chatMessages.applicationId, applicationId), isNull(chatMessages.fieldKey)))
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

  const answersChatTurns = listAnswersChatTurns(db, applicationId);
  const resumeChatTurns = listResumeChatTurns(db, applicationId);
  chatCounts.resume += resumeChatTurns.length;
  chatCounts.answers += answersChatTurns.length;

  return {
    application: summary,
    readOnly: isApplicationReadOnly(summary.status),
    jobPosting,
    tailoredResume,
    resumeScore,
    resumeChatTurns,
    answersChatTurns,
    fields: listApplicationFields(db, applicationId),
    prepare,
    submitRun,
    traceSteps: steps,
    chatCounts,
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
    twitter: input.profile.twitter,
    website: input.profile.website,
    yearsExperience: input.profile.yearsExperience,
    salaryCurrency: input.profile.salaryCurrency,
    citizenship: input.profile.citizenship,
    authorizedCountries: input.profile.authorizedCountries,
    unauthorizedCountries: input.profile.unauthorizedCountries,
    sponsorshipNow: input.profile.sponsorshipNow,
    sponsorshipLater: input.profile.sponsorshipLater,
    willingToRelocate: input.profile.willingToRelocate,
    noticePeriod: input.profile.noticePeriod,
    address: input.profile.address,
    conflictOfInterest: input.profile.conflictOfInterest,
    demographics: input.profile.demographics,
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
