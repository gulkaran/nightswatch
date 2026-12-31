import { z } from "zod";
import {
  AnswerChatTurnSchema,
  AppSettingsSchema,
  ApplicationFacts,
  ApplicationStatusSchema,
  AtsSourceIdSchema,
  BoardFailureKindSchema,
  BoardHarvestRunSchema,
  BoardSchema,
  BoardStatusSchema,
  CandidateDemographicsSchema,
  CandidateProfileSchema,
  type ChatSection,
  CliProviderSchema,
  ConnectionSecretsStatusSchema,
  ConnectionsConfigSchema,
  DaemonStateSchema,
  DiscoveryFilterRulesSchema,
  EducationEntrySchema,
  FontPreferenceSchema,
  JobPostingSchema,
  KnowledgeDocSchema,
  LinqConnectionConfigSchema,
  LinqPhoneSchema,
  NeedsInputReasonSchema,
  NotificationKindSchema,
  NotificationPreferencesSchema,
  OnboardingAgentKindSchema,
  OnboardingAgentRunSchema,
  OnboardingAgentsStateSchema,
  PipelineStageSchema,
  PrepareJobSchema,
  PrepareJobStatusSchema,
  RESUME_CHAT_INSTRUCTION_MAX_CHARS,
  RESUME_CHAT_MAX_ATTACHMENTS,
  ResumeChatAttachmentSchema,
  ResumeChatTurnSchema,
  RoutableStageSchema,
  SalaryCurrencySchema,
  ScheduleWindowSchema,
  SourceIdSchema,
  StageModelRouteSchema,
  StagePromptEntrySchema,
  StageStatusSchema,
  TailorResumeResultSchema,
  TailorTraceSnapshotSchema,
  TailoredResumeSchema,
  ThemePreferenceSchema,
  ThinkingLevelSchema,
  TraceStepSchema,
  YesNoUnknownSchema,
} from "./domain.js";
import { AnswerValueSchema, ApplicationFieldSchema } from "./form.js";
import { SubmitRunSchema, SubmitRunStatusSchema } from "./submit.js";

/** Most recent pipeline stage recorded for an application, used for compact status rows. */
export const ApplicationLatestStepSchema = z.object({
  stage: PipelineStageSchema,
  status: StageStatusSchema,
  provider: CliProviderSchema.nullable(),
});
export type ApplicationLatestStep = z.infer<typeof ApplicationLatestStepSchema>;

export const ApplicationSummarySchema = z.object({
  id: z.string().min(1),
  jobPostingId: z.string().min(1),
  company: z.string().min(1),
  companyLogoUrl: z.string().nullable(),
  title: z.string().min(1),
  location: z.string(),
  remotePolicy: z.string(),
  salaryRange: z.string().nullable(),
  source: SourceIdSchema,
  /** The posting's page, for finishing an application in the browser. */
  postingUrl: z.string().url(),
  status: ApplicationStatusSchema,
  needsInputReason: NeedsInputReasonSchema.nullable(),
  filterReason: z.string().nullable(),
  updatedAt: z.string().datetime({ offset: true }),
  submittedAt: z.string().datetime({ offset: true }).nullable(),
  /** When the user dismissed the posting. A dismissed posting puts its application in `closed`. */
  dismissedAt: z.string().datetime({ offset: true }).nullable(),
  latestStep: ApplicationLatestStepSchema.nullable(),
  /** The application's Prepare job. Null until someone presses Prepare or Auto Prepare runs. */
  prepareStatus: PrepareJobStatusSchema.nullable(),
  /** The application's latest Submit Runner run. Null until one is queued. */
  submitStatus: SubmitRunStatusSchema.nullable(),
  /** Local deterministic match score (0-100) for the underlying posting. */
  matchScore: z.number().int().min(0).max(100),
});
export type ApplicationSummary = z.infer<typeof ApplicationSummarySchema>;

export const ApplicationSummaryListSchema = z.array(ApplicationSummarySchema);
export type ApplicationSummaryList = z.infer<typeof ApplicationSummaryListSchema>;

export const ChatCountsSchema = z.object({
  job_posting: z.number().int().nonnegative(),
  resume: z.number().int().nonnegative(),
  answers: z.number().int().nonnegative(),
}) satisfies z.ZodType<Record<ChatSection, number>>;
export type ChatCounts = z.infer<typeof ChatCountsSchema>;

/** Points each signal contributed to a match score. They sum to the score before rounding. */
export const MatchBreakdownSchema = z.object({
  /** Up to 40. Share of the posting's skills the candidate has, discounted below 5 skills. */
  skills: z.number().nonnegative(),
  /** Up to 25. The posting's BM25 percentile against the candidate's résumé, skills and roles. */
  relevance: z.number().nonnegative(),
  /** Up to 20. How fully the title contains a target role. */
  title: z.number().nonnegative(),
  freshness: z.number().nonnegative(),
});
export type MatchBreakdown = z.infer<typeof MatchBreakdownSchema>;

/** Programmatic match score before vs after resume tailoring. */
export const ResumeScoreComparisonSchema = z.object({
  before: z.number().int().min(0).max(100),
  after: z.number().int().min(0).max(100),
  beforeBreakdown: MatchBreakdownSchema,
  afterBreakdown: MatchBreakdownSchema,
});
export type ResumeScoreComparison = z.infer<typeof ResumeScoreComparisonSchema>;

export const ApplicationDetailSchema = z.object({
  application: ApplicationSummarySchema,
  readOnly: z.boolean(),
  jobPosting: JobPostingSchema,
  tailoredResume: TailoredResumeSchema.nullable(),
  /** Programmatic match score before vs after tailoring, when a tailored resume exists. */
  resumeScore: ResumeScoreComparisonSchema.nullable().default(null),
  /** Resume Composer turns on the tailored resume, oldest first. A full re-tailor clears them. */
  resumeChatTurns: z.array(ResumeChatTurnSchema),
  /** Answers Composer turns on the application answers, oldest first. */
  answersChatTurns: z.array(AnswerChatTurnSchema).default([]),
  /** The application form's fields with their answers, in form order. */
  fields: z.array(ApplicationFieldSchema),
  prepare: PrepareJobSchema.nullable(),
  /** The latest Submit Runner run, with its fill report. */
  submitRun: SubmitRunSchema.nullable(),
  traceSteps: z.array(TraceStepSchema),
  chatCounts: ChatCountsSchema,
});
export type ApplicationDetail = z.infer<typeof ApplicationDetailSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("nightswatch-server"),
  version: z.string().min(1),
  authMode: z.enum(["local", "token"]),
  schemaVersion: z.number().int().nonnegative(),
  uptimeSeconds: z.number().nonnegative(),
  /** Whether this request comes from the server's own Mac, so it can show resume files in Finder. */
  revealFiles: z.boolean(),
  mobileApiVersion: z.number().int().positive(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const SinceLastVisitedSchema = z.object({
  submitted: z.number().int().nonnegative(),
  needsInput: z.number().int().nonnegative(),
  matched: z.number().int().nonnegative(),
});
export type SinceLastVisited = z.infer<typeof SinceLastVisitedSchema>;

export const ActivityDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  count: z.number().int().nonnegative(),
});
export type ActivityDay = z.infer<typeof ActivityDaySchema>;

export const MissionControlActivitySchema = z.object({
  timezone: z.string().min(1),
  today: ActivityDaySchema.shape.date,
  nextDayAt: z.string().datetime(),
  days: z.array(ActivityDaySchema),
  totalSubmitted: z.number().int().nonnegative(),
  totalInterviews: z.number().int().nonnegative(),
});
export type MissionControlActivity = z.infer<typeof MissionControlActivitySchema>;

export const MissionControlProviderUsageSchema = z.object({
  provider: CliProviderSchema,
  runs: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
});
export type MissionControlProviderUsage = z.infer<typeof MissionControlProviderUsageSchema>;

export const MissionControlUsageDayProviderSchema = z.object({
  provider: CliProviderSchema,
  tokens: z.number().int().nonnegative(),
  runs: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
});
export type MissionControlUsageDayProvider = z.infer<typeof MissionControlUsageDayProviderSchema>;

export const MissionControlUsageDaySchema = z.object({
  date: ActivityDaySchema.shape.date,
  totalTokens: z.number().int().nonnegative(),
  runs: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  providers: z.array(MissionControlUsageDayProviderSchema),
});
export type MissionControlUsageDay = z.infer<typeof MissionControlUsageDaySchema>;

export const MissionControlUsageSchema = z.object({
  totalTokens: z.number().int().nonnegative(),
  totalRuns: z.number().int().nonnegative(),
  totalCostUsd: z.number().nonnegative(),
  providers: z.array(MissionControlProviderUsageSchema),
  dailySeries: z.array(MissionControlUsageDaySchema),
});
export type MissionControlUsage = z.infer<typeof MissionControlUsageSchema>;

export const MissionControlMonthlyStatsSchema = z.object({
  submitted: z.number().int().nonnegative(),
  submittedDelta: z.number().int(),
});
export type MissionControlMonthlyStats = z.infer<typeof MissionControlMonthlyStatsSchema>;

export const MissionControlFunnelSchema = z.object({
  submitted: z.number().int().nonnegative(),
  awaiting: z.number().int().nonnegative(),
  screening: z.number().int().nonnegative(),
  interviewing: z.number().int().nonnegative(),
  offer: z.number().int().nonnegative(),
  rejected: z.number().int().nonnegative(),
  gmailConnected: z.boolean(),
});
export type MissionControlFunnel = z.infer<typeof MissionControlFunnelSchema>;

/** A canonical skill from the Freehire dictionary. */
export const SkillTagSchema = z.object({
  slug: z.string().min(1),
  label: z.string().min(1),
});
export type SkillTag = z.infer<typeof SkillTagSchema>;

/** How well a finding fits the candidate, computed locally from the profile at read time. */
export const FindingMatchSchema = z.object({
  score: z.number().int().min(0).max(100),
  breakdown: MatchBreakdownSchema,
  matchedSkills: z.array(SkillTagSchema),
  missingSkills: z.array(SkillTagSchema),
});
export type FindingMatch = z.infer<typeof FindingMatchSchema>;

/** An open posting that passed the filter. It has an application only once someone opens it. */
export const FindingSchema = z.object({
  postingId: z.string().min(1),
  applicationId: z.string().min(1).nullable(),
  applicationStatus: ApplicationStatusSchema.nullable(),
  prepareStatus: PrepareJobStatusSchema.nullable(),
  company: z.string().min(1),
  companyLogoUrl: z.string().nullable(),
  postingUrl: z.string().url().optional(),
  title: z.string().min(1),
  location: z.string(),
  remotePolicy: z.string(),
  salaryRange: z.string().nullable(),
  source: SourceIdSchema,
  discoveredAt: z.string().datetime({ offset: true }),
  /** When the ATS says the posting went live. Null when the board does not report it. */
  publishedAt: z.string().datetime({ offset: true }).nullable(),
  match: FindingMatchSchema,
});
export type Finding = z.infer<typeof FindingSchema>;

export const MissionControlResponseSchema = z.object({
  onboarded: z.boolean(),
  daemonState: DaemonStateSchema,
  logoVersion: z.string().min(1),
  lastVisitedAt: z.string().datetime({ offset: true }).nullable(),
  sinceLastVisited: SinceLastVisitedSchema,
  activity: MissionControlActivitySchema,
  usage: MissionControlUsageSchema,
  thisMonth: MissionControlMonthlyStatsSchema,
  funnel: MissionControlFunnelSchema,
  needsInput: z.array(ApplicationSummarySchema),
  working: z.array(ApplicationSummarySchema),
  submitted: z.array(ApplicationSummarySchema),
  /** Newest posted first (`publishedAt ?? discoveredAt` descending). */
  findings: z.array(FindingSchema),
});
export type MissionControlResponse = z.infer<typeof MissionControlResponseSchema>;

export const UpdateDaemonStateRequestSchema = z.object({
  daemonState: DaemonStateSchema,
});
export type UpdateDaemonStateRequest = z.infer<typeof UpdateDaemonStateRequestSchema>;

/** A null value clears the answer. */
export const UpdateFieldAnswerRequestSchema = z.object({
  value: AnswerValueSchema.nullable(),
});
export type UpdateFieldAnswerRequest = z.infer<typeof UpdateFieldAnswerRequestSchema>;

export const IngestJobUrlRequestSchema = z.object({
  url: z.string().url(),
});
export type IngestJobUrlRequest = z.infer<typeof IngestJobUrlRequestSchema>;

export const IngestJobUrlResponseSchema = z.object({
  created: z.boolean(),
  detail: ApplicationDetailSchema,
});
export type IngestJobUrlResponse = z.infer<typeof IngestJobUrlResponseSchema>;

export const OpenFindingResponseSchema = z.object({
  applicationId: z.string().min(1),
  detail: ApplicationDetailSchema,
});
export type OpenFindingResponse = z.infer<typeof OpenFindingResponseSchema>;

export const PreparePostingResponseSchema = z.object({
  applicationId: z.string().min(1),
  prepare: PrepareJobSchema,
});
export type PreparePostingResponse = z.infer<typeof PreparePostingResponseSchema>;

/** Matches postings by their exact `company`, the key findings group by. */
export const PrepareCompanyRequestSchema = z.object({
  company: z.string().min(1),
});
export type PrepareCompanyRequest = z.infer<typeof PrepareCompanyRequestSchema>;

export const PrepareCompanyResponseSchema = z.object({
  /** Applications whose Prepare jobs were enqueued by this request. */
  applicationIds: z.array(z.string().min(1)),
});
export type PrepareCompanyResponse = z.infer<typeof PrepareCompanyResponseSchema>;

/** The postings one dismiss request hid from findings. Restore exactly these to undo it. */
export const PostingDismissalSchema = z.object({
  postingIds: z.array(z.string().min(1)),
  dismissedAt: z.string().datetime({ offset: true }),
});
export type PostingDismissal = z.infer<typeof PostingDismissalSchema>;

/** Matches postings by their exact `company`, the key findings group by. */
export const DismissCompanyRequestSchema = z.object({
  company: z.string().min(1),
});
export type DismissCompanyRequest = z.infer<typeof DismissCompanyRequestSchema>;

export const RestorePostingsRequestSchema = z.object({
  postingIds: z.array(z.string().min(1)).min(1),
});
export type RestorePostingsRequest = z.infer<typeof RestorePostingsRequestSchema>;

export const RestorePostingsResponseSchema = z.object({
  /** The requested postings that were dismissed and are back in findings. */
  postingIds: z.array(z.string().min(1)),
});
export type RestorePostingsResponse = z.infer<typeof RestorePostingsResponseSchema>;

export const ProviderModelSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  favorite: z.boolean().default(false),
  thinkingLevels: z.array(ThinkingLevelSchema).optional(),
});
export type ProviderModel = z.infer<typeof ProviderModelSchema>;

export const ProviderHealthSchema = z.object({
  provider: CliProviderSchema,
  binary: z.string().min(1),
  installed: z.boolean(),
  version: z.string().nullable().default(null),
  resolvedPath: z.string().nullable(),
  authenticated: z.boolean().default(false),
  authDetail: z.string().nullable().default(null),
  loginCommand: z.string().min(1),
  logoutSupported: z.boolean().default(false),
  enabled: z.boolean().default(true),
  models: z.array(ProviderModelSchema).default([]),
});
export type ProviderHealth = z.infer<typeof ProviderHealthSchema>;

export const ProvidersHealthResponseSchema = z.object({
  providers: z.array(ProviderHealthSchema),
});
export type ProvidersHealthResponse = z.infer<typeof ProvidersHealthResponseSchema>;

export const UpdateProviderPreferenceRequestSchema = z.object({
  enabled: z.boolean().optional(),
  favoriteModels: z.array(z.string().min(1)).optional(),
});
export type UpdateProviderPreferenceRequest = z.infer<typeof UpdateProviderPreferenceRequestSchema>;

export const ProviderStatusResponseSchema = z.object({
  provider: ProviderHealthSchema,
});
export type ProviderStatusResponse = z.infer<typeof ProviderStatusResponseSchema>;

export const TailorResumeRequestSchema = z.object({
  provider: CliProviderSchema.optional(),
  model: z.string().min(1).optional(),
});
export type TailorResumeRequest = z.infer<typeof TailorResumeRequestSchema>;

export const TailorResumeResponseSchema = TailorResumeResultSchema;
export type TailorResumeResponse = z.infer<typeof TailorResumeResponseSchema>;

export const ResumeChatRequestSchema = z.object({
  instruction: z.string().trim().min(1).max(RESUME_CHAT_INSTRUCTION_MAX_CHARS),
  /** The `tailoredResume.updatedAt` the client is looking at. A mismatch is a 409 `stale`. */
  expectedUpdatedAt: z.string(),
  attachments: z.array(ResumeChatAttachmentSchema).max(RESUME_CHAT_MAX_ATTACHMENTS).default([]),
  provider: CliProviderSchema.optional(),
  model: z.string().min(1).optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});
export type ResumeChatRequest = z.infer<typeof ResumeChatRequestSchema>;

export const ResumeChatResponseSchema = z.object({
  turn: ResumeChatTurnSchema,
  tailoredResume: TailoredResumeSchema,
});
export type ResumeChatResponse = z.infer<typeof ResumeChatResponseSchema>;

export const ResumeChatConflictCodeSchema = z.enum([
  "no_tailored_resume",
  "tailor_running",
  "stale",
]);
export type ResumeChatConflictCode = z.infer<typeof ResumeChatConflictCodeSchema>;

export const AnswersChatRequestSchema = z.object({
  instruction: z.string().trim().min(1).max(RESUME_CHAT_INSTRUCTION_MAX_CHARS),
  /** The `application.updatedAt` the client is looking at. A mismatch is a 409 `stale`. */
  expectedUpdatedAt: z.string(),
  targetFieldKey: z.string().trim().min(1).optional(),
  attachments: z.array(ResumeChatAttachmentSchema).max(RESUME_CHAT_MAX_ATTACHMENTS).default([]),
  provider: CliProviderSchema.optional(),
  model: z.string().min(1).optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});
export type AnswersChatRequest = z.infer<typeof AnswersChatRequestSchema>;

export const AnswersChatResponseSchema = z.object({
  turn: AnswerChatTurnSchema,
  fields: z.array(ApplicationFieldSchema),
  updatedAt: z.string().datetime({ offset: true }),
});
export type AnswersChatResponse = z.infer<typeof AnswersChatResponseSchema>;

export const AnswersChatConflictCodeSchema = z.enum(["no_fields", "stale"]);
export type AnswersChatConflictCode = z.infer<typeof AnswersChatConflictCodeSchema>;

export const TailorTraceResponseSchema = z.object({
  trace: TailorTraceSnapshotSchema.nullable(),
});
export type TailorTraceResponse = z.infer<typeof TailorTraceResponseSchema>;

export const BoardScanErrorSchema = z.object({
  boardId: z.string().min(1),
  source: SourceIdSchema,
  boardToken: z.string(),
  company: z.string(),
  failureKind: BoardFailureKindSchema,
  error: z.string(),
});
export type BoardScanError = z.infer<typeof BoardScanErrorSchema>;

export const ScanNowResponseSchema = z.object({
  isFirstSync: z.boolean(),
  boardsPolled: z.number().int().nonnegative(),
  boardsCoolingDown: z.number().int().nonnegative(),
  unreadableCount: z.number().int().nonnegative(),
  discoveredCount: z.number().int().nonnegative(),
  existingCount: z.number().int().nonnegative(),
  passedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  createdApplicationIds: z.array(z.string().min(1)),
  /** Applications Auto Prepare queued for Prepare. Empty while Auto Prepare is off. */
  queuedPrepareIds: z.array(z.string().min(1)),
  boardErrors: z.array(BoardScanErrorSchema),
  /** Closed postings a board listed again. */
  reopenedCount: z.number().int().nonnegative(),
  /** Postings closed by the unseen sweep or a board safety net. */
  closedCount: z.number().int().nonnegative(),
  /** Closed postings removed by the retention pass. */
  deletedCount: z.number().int().nonnegative(),
});
export type ScanNowResponse = z.infer<typeof ScanNowResponseSchema>;

export const BoardListQuerySchema = z.object({
  /** Case-insensitive match on board token or company. */
  q: z.string().trim().optional(),
  status: BoardStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
});
export type BoardListQuery = z.infer<typeof BoardListQuerySchema>;

export const BoardListResponseSchema = z.object({
  boards: z.array(BoardSchema),
  /** Boards matching the query before `limit` applied. */
  total: z.number().int().nonnegative(),
});
export type BoardListResponse = z.infer<typeof BoardListResponseSchema>;

const CreateBoardFieldsSchema = z.object({
  /** Resolved from the live board when omitted. */
  company: z.string().trim().min(1).optional(),
  companyLogoUrl: z.string().url().nullable().optional(),
});

/**
 * A manual board, named by source and token or by any board or job URL. Only multi-tenant
 * ATS sources take manual boards; single-company boards are seeded.
 */
export const CreateBoardRequestSchema = z.union([
  CreateBoardFieldsSchema.extend({
    source: AtsSourceIdSchema,
    boardToken: z.string().trim().min(1),
  }),
  CreateBoardFieldsSchema.extend({
    url: z.string().trim().url(),
  }),
]);
export type CreateBoardRequest = z.infer<typeof CreateBoardRequestSchema>;

export const BoardSourceCountsSchema = z.object({
  source: SourceIdSchema,
  /** Active and due for the next poll. */
  active: z.number().int().nonnegative(),
  /** Active but skipped until `cooldownUntil`. */
  coolingDown: z.number().int().nonnegative(),
  paused: z.number().int().nonnegative(),
  retired: z.number().int().nonnegative(),
});
export type BoardSourceCounts = z.infer<typeof BoardSourceCountsSchema>;

export const BoardCatalogSummarySchema = z.object({
  sources: z.array(BoardSourceCountsSchema),
  latestHarvest: BoardHarvestRunSchema.nullable(),
});
export type BoardCatalogSummary = z.infer<typeof BoardCatalogSummarySchema>;

export const StartBoardHarvestRequestSchema = z.object({
  sources: z.array(AtsSourceIdSchema).min(1).optional(),
});
export type StartBoardHarvestRequest = z.infer<typeof StartBoardHarvestRequestSchema>;

export const BoardHarvestResponseSchema = z.object({
  run: BoardHarvestRunSchema,
});
export type BoardHarvestResponse = z.infer<typeof BoardHarvestResponseSchema>;

export const UpdateBoardRequestSchema = z.object({
  status: BoardStatusSchema,
});
export type UpdateBoardRequest = z.infer<typeof UpdateBoardRequestSchema>;

export const BoardResponseSchema = z.object({
  board: BoardSchema,
});
export type BoardResponse = z.infer<typeof BoardResponseSchema>;

export const OnboardingStateResponseSchema = z.object({
  onboarded: z.boolean(),
  providers: z.array(ProviderHealthSchema),
  profile: CandidateProfileSchema.nullable(),
  baseResume: KnowledgeDocSchema.nullable(),
  supportingDocs: z.array(KnowledgeDocSchema).default([]),
  agents: OnboardingAgentsStateSchema.default({ conversion: null, research: null }),
});
export type OnboardingStateResponse = z.infer<typeof OnboardingStateResponseSchema>;

export const StartOnboardingAgentsRequestSchema = z.object({
  kinds: z.array(OnboardingAgentKindSchema).min(1).optional(),
  force: z.boolean().optional(),
  provider: CliProviderSchema.optional(),
  model: z.string().trim().min(1).optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});
export type StartOnboardingAgentsRequest = z.infer<typeof StartOnboardingAgentsRequestSchema>;

export const OnboardingAgentsResponseSchema = OnboardingAgentsStateSchema;
export type OnboardingAgentsResponse = z.infer<typeof OnboardingAgentsResponseSchema>;

export const KnowledgeDocResponseSchema = z.object({
  doc: KnowledgeDocSchema,
});
export type KnowledgeDocResponse = z.infer<typeof KnowledgeDocResponseSchema>;

export const ReplaceBaseResumeResponseSchema = z.object({
  doc: KnowledgeDocSchema,
  conversion: OnboardingAgentRunSchema,
});
export type ReplaceBaseResumeResponse = z.infer<typeof ReplaceBaseResumeResponseSchema>;

export const DeleteKnowledgeDocResponseSchema = z.object({
  deleted: z.boolean(),
  id: z.string().min(1),
});
export type DeleteKnowledgeDocResponse = z.infer<typeof DeleteKnowledgeDocResponseSchema>;

export const CompleteOnboardingRequestSchema = z.object({
  profile: z.object({
    fullName: z.string().trim().min(1),
    email: z.string().trim().email(),
    phone: z.string().trim().default(""),
    location: z.string().trim().min(1),
    linkedin: z.string().trim().default(""),
    github: z.string().trim().default(""),
    twitter: z.string().trim().default(""),
    website: z.string().trim().default(""),
    summary: z.string().trim().default(""),
    yearsExperience: z.number().min(0).max(65).default(0),
    salaryCurrency: SalaryCurrencySchema.default("USD"),
    citizenship: z.string().trim().default(""),
    workAuthorization: YesNoUnknownSchema.default("unknown"),
    authorizedCountries: z.array(z.string().trim().min(1)).default([]),
    unauthorizedCountries: z.array(z.string().trim().min(1)).default([]),
    sponsorshipNow: YesNoUnknownSchema.default("unknown"),
    sponsorshipLater: YesNoUnknownSchema.default("unknown"),
    willingToRelocate: YesNoUnknownSchema.default("unknown"),
    noticePeriod: z.string().trim().default(""),
    ...ApplicationFacts,
    demographics: CandidateDemographicsSchema.default({}),
    targetRoles: z.array(z.string().trim().min(1)).default([]),
    discoveryRules: DiscoveryFilterRulesSchema.default({}),
  }),
  baseResume: z
    .object({
      title: z.string().trim().min(1).default("Base Resume"),
      content: z.string().trim().min(1),
    })
    .optional(),
  daemonState: DaemonStateSchema.optional(),
});
export type CompleteOnboardingInput = z.input<typeof CompleteOnboardingRequestSchema>;
export type CompleteOnboardingRequest = z.infer<typeof CompleteOnboardingRequestSchema>;

export const AuthLoginRequestSchema = z.object({
  token: z.string().min(1),
});
export type AuthLoginRequest = z.infer<typeof AuthLoginRequestSchema>;

export const AuthLoginResponseSchema = z.object({
  authenticated: z.boolean(),
  authMode: z.enum(["local", "token"]),
});
export type AuthLoginResponse = z.infer<typeof AuthLoginResponseSchema>;

export const ConnectionSecretsResponseSchema = z.object({
  connectionSecrets: ConnectionSecretsStatusSchema,
  logoVersion: z.string().min(1),
});
export type ConnectionSecretsResponse = z.infer<typeof ConnectionSecretsResponseSchema>;

export const SettingsResponseSchema = ConnectionSecretsResponseSchema.extend({
  settings: AppSettingsSchema,
  daemonState: DaemonStateSchema,
  profile: CandidateProfileSchema.nullable(),
  baseResume: KnowledgeDocSchema.nullable(),
  baseResumePdfAvailable: z.boolean().default(false),
  resumeConversion: OnboardingAgentRunSchema.nullable().default(null),
  supportingDocs: z.array(KnowledgeDocSchema).default([]),
  stories: z.array(KnowledgeDocSchema).default([]),
  modelRoutes: z.array(StageModelRouteSchema).default([]),
  prompts: z.array(StagePromptEntrySchema).default([]),
});
export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;

export const UpdateAppSettingsRequestSchema = z.object({
  timezone: z
    .string()
    .trim()
    .min(1)
    .refine((timeZone) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone });
        return true;
      } catch {
        return false;
      }
    }, "Invalid time zone")
    .optional(),
  language: z.string().trim().min(1).optional(),
  theme: ThemePreferenceSchema.optional(),
  font: FontPreferenceSchema.optional(),
  glassOpacity: z.number().int().min(20).max(100).optional(),
  pollingIntervalMinutes: z.number().int().min(1).max(1440).optional(),
  dailySubmissionCap: z.number().int().min(1).max(500).nullable().optional(),
  deleteClosedPostingsAfterDays: z.number().int().min(1).max(365).optional(),
  notifications: NotificationPreferencesSchema.partial().optional(),
  autoPrepare: z.boolean().optional(),
  autoSubmit: z.boolean().optional(),
  schedulesEnabled: z.boolean().optional(),
  schedules: z.array(ScheduleWindowSchema).optional(),
  connections: z
    .object({
      gmail: ConnectionsConfigSchema.shape.gmail.removeDefault().optional(),
      linq: LinqConnectionConfigSchema.pick({
        enabled: true,
        recipientHandle: true,
      })
        .partial()
        .optional(),
    })
    .optional(),
});
export type UpdateAppSettingsRequest = z.infer<typeof UpdateAppSettingsRequestSchema>;

/** A string saves the secret and null deletes it. */
export const SetConnectionSecretRequestSchema = z.object({
  value: z.string().trim().min(1).max(512).nullable(),
});
export type SetConnectionSecretRequest = z.infer<typeof SetConnectionSecretRequestSchema>;

export const UpdateProfileSettingsRequestSchema = z.object({
  fullName: z.string().trim().min(1),
  email: z.string().trim().email(),
  phone: z.string().trim().default(""),
  location: z.string().trim().min(1),
  linkedin: z.string().trim().default(""),
  github: z.string().trim().default(""),
  twitter: z.string().trim().default(""),
  website: z.string().trim().default(""),
  summary: z.string().trim().default(""),
  yearsExperience: z.number().min(0).max(65).default(0),
  salaryCurrency: SalaryCurrencySchema.default("USD"),
  citizenship: z.string().trim().default(""),
  workAuthorization: YesNoUnknownSchema.default("unknown"),
  authorizedCountries: z.array(z.string().trim().min(1)).default([]),
  unauthorizedCountries: z.array(z.string().trim().min(1)).default([]),
  sponsorshipNow: YesNoUnknownSchema.default("unknown"),
  sponsorshipLater: YesNoUnknownSchema.default("unknown"),
  willingToRelocate: YesNoUnknownSchema.default("unknown"),
  noticePeriod: z.string().trim().default(""),
  ...ApplicationFacts,
  demographics: CandidateDemographicsSchema.default({}),
  education: z.array(EducationEntrySchema).default([]),
  skills: z.array(z.string().trim().min(1)).default([]),
  targetRoles: z.array(z.string().trim().min(1)).default([]),
  discoveryRules: DiscoveryFilterRulesSchema.default({}),
});
export type UpdateProfileSettingsInput = z.input<typeof UpdateProfileSettingsRequestSchema>;
export type UpdateProfileSettingsRequest = z.infer<typeof UpdateProfileSettingsRequestSchema>;

export const RefilterSummarySchema = z.object({
  evaluatedCount: z.number().int().nonnegative(),
  newlyPassedCount: z.number().int().nonnegative(),
  newlySkippedCount: z.number().int().nonnegative(),
});
export type RefilterSummary = z.infer<typeof RefilterSummarySchema>;

export const UpdateProfileSettingsResponseSchema = z.object({
  profile: CandidateProfileSchema.nullable(),
  refiltered: RefilterSummarySchema.nullable().default(null),
});
export type UpdateProfileSettingsResponse = z.infer<typeof UpdateProfileSettingsResponseSchema>;

export const UpdateStageModelRouteRequestSchema = z.object({
  provider: CliProviderSchema,
  model: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema.default("medium"),
});
export type UpdateStageModelRouteRequest = z.infer<typeof UpdateStageModelRouteRequestSchema>;

export const UpdateStageModelRouteResponseSchema = z.object({
  route: StageModelRouteSchema,
});
export type UpdateStageModelRouteResponse = z.infer<typeof UpdateStageModelRouteResponseSchema>;

export const UpdateStagePromptRequestSchema = z.object({
  prompt: z.string().trim().min(1),
});
export type UpdateStagePromptRequest = z.infer<typeof UpdateStagePromptRequestSchema>;

export const UpdateStagePromptResponseSchema = z.object({
  entry: StagePromptEntrySchema,
});
export type UpdateStagePromptResponse = z.infer<typeof UpdateStagePromptResponseSchema>;

export const CreateKnowledgeStoryRequestSchema = z.object({
  title: z.string().trim().min(1),
  content: z.string().trim().min(1),
});
export type CreateKnowledgeStoryRequest = z.infer<typeof CreateKnowledgeStoryRequestSchema>;

export const RoutableStageParamSchema = RoutableStageSchema;

export const LinqTestResponseSchema = z.object({
  ok: z.boolean(),
  linq: LinqConnectionConfigSchema,
});
export type LinqTestResponse = z.infer<typeof LinqTestResponseSchema>;
export const LinqPairingCodeResponseSchema = z.object({
  code: z.string().regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/),
  expiresAt: z.string().datetime(),
  senderPhoneNumber: LinqPhoneSchema,
});
export type LinqPairingCodeResponse = z.infer<typeof LinqPairingCodeResponseSchema>;
export const LinqSendTestResponseSchema = z.object({ ok: z.literal(true) });
export const NotificationsResponseSchema = z.object({
  notifications: z.array(
    z.object({
      id: z.string(),
      kind: NotificationKindSchema,
      dedupeKey: z.string(),
      title: z.string(),
      body: z.string(),
      applicationId: z.string().nullable(),
      metadata: z.record(z.unknown()),
      channel: z.string(),
      status: z.enum(["pending", "sent", "failed", "skipped"]),
      error: z.string().nullable(),
      createdAt: z.string().datetime(),
      sentAt: z.string().datetime().nullable(),
    }),
  ),
});
export type NotificationsResponse = z.infer<typeof NotificationsResponseSchema>;
