import { z } from "zod";
import {
  ApplicationAnswerSchema,
  type ApplicationBucket,
  ApplicationStatusSchema,
  AtsProviderSchema,
  CandidateProfileSchema,
  type ChatSection,
  CliProviderSchema,
  DaemonStateSchema,
  DiscoveryFilterRulesSchema,
  JobPostingSchema,
  KnowledgeDocSchema,
  NeedsInputReasonSchema,
  OnboardingAgentKindSchema,
  OnboardingAgentsStateSchema,
  OperatingModeSchema,
  PipelineStageSchema,
  SalaryCurrencySchema,
  StageStatusSchema,
  TailorResumeResultSchema,
  TailorTraceSnapshotSchema,
  TailoredResumeSchema,
  TraceStepSchema,
  YesNoUnknownSchema,
} from "./domain.js";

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
  ats: AtsProviderSchema,
  status: ApplicationStatusSchema,
  needsInputReason: NeedsInputReasonSchema.nullable(),
  filterReason: z.string().nullable(),
  updatedAt: z.string().datetime({ offset: true }),
  submittedAt: z.string().datetime({ offset: true }).nullable(),
  latestStep: ApplicationLatestStepSchema.nullable(),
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

export const ApplicationBucketCountsSchema = z.object({
  needs_input: z.number().int().nonnegative(),
  working: z.number().int().nonnegative(),
  submitted: z.number().int().nonnegative(),
  active: z.number().int().nonnegative(),
  filtered: z.number().int().nonnegative(),
  closed: z.number().int().nonnegative(),
}) satisfies z.ZodType<Record<ApplicationBucket, number>>;
export type ApplicationBucketCounts = z.infer<typeof ApplicationBucketCountsSchema>;

export const ApplicationDetailSchema = z.object({
  application: ApplicationSummarySchema,
  readOnly: z.boolean(),
  jobPosting: JobPostingSchema,
  tailoredResume: TailoredResumeSchema.nullable(),
  answers: z.array(ApplicationAnswerSchema),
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
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const SinceLastVisitedSchema = z.object({
  submitted: z.number().int().nonnegative(),
  needsInput: z.number().int().nonnegative(),
  matched: z.number().int().nonnegative(),
});
export type SinceLastVisited = z.infer<typeof SinceLastVisitedSchema>;

export const MissionControlResponseSchema = z.object({
  onboarded: z.boolean(),
  operatingMode: OperatingModeSchema,
  daemonState: DaemonStateSchema,
  lastVisitedAt: z.string().datetime({ offset: true }).nullable(),
  sinceLastVisited: SinceLastVisitedSchema,
  counts: ApplicationBucketCountsSchema,
  needsInput: z.array(ApplicationSummarySchema),
  working: z.array(ApplicationSummarySchema),
  active: z.array(ApplicationSummarySchema),
  recentRuns: z.array(ApplicationSummarySchema),
  filtered: z.array(ApplicationSummarySchema),
  closed: z.array(ApplicationSummarySchema),
  submitted: z.array(ApplicationSummarySchema),
});
export type MissionControlResponse = z.infer<typeof MissionControlResponseSchema>;

export const UpdateOperatingModeRequestSchema = z.object({
  operatingMode: OperatingModeSchema.optional(),
  daemonState: DaemonStateSchema.optional(),
});
export type UpdateOperatingModeRequest = z.infer<typeof UpdateOperatingModeRequestSchema>;

export const UpdateAnswerRequestSchema = z.object({
  answer: z.string(),
});
export type UpdateAnswerRequest = z.infer<typeof UpdateAnswerRequestSchema>;

export const IngestJobUrlRequestSchema = z.object({
  url: z.string().url(),
});
export type IngestJobUrlRequest = z.infer<typeof IngestJobUrlRequestSchema>;

export const IngestJobUrlResponseSchema = z.object({
  created: z.boolean(),
  detail: ApplicationDetailSchema,
});
export type IngestJobUrlResponse = z.infer<typeof IngestJobUrlResponseSchema>;

export const ProviderModelSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  favorite: z.boolean().default(false),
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

export const TailorTraceResponseSchema = z.object({
  trace: TailorTraceSnapshotSchema.nullable(),
});
export type TailorTraceResponse = z.infer<typeof TailorTraceResponseSchema>;

export const BoardScanErrorSchema = z.object({
  ats: z.string(),
  boardToken: z.string(),
  company: z.string(),
  error: z.string(),
});
export type BoardScanError = z.infer<typeof BoardScanErrorSchema>;

export const ScanNowResponseSchema = z.object({
  isFirstSync: z.boolean(),
  boardsPolled: z.number().int().nonnegative(),
  discoveredCount: z.number().int().nonnegative(),
  existingCount: z.number().int().nonnegative(),
  passedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  createdApplicationIds: z.array(z.string().min(1)),
  boardErrors: z.array(BoardScanErrorSchema),
});
export type ScanNowResponse = z.infer<typeof ScanNowResponseSchema>;

export const RunAnywayResponseSchema = z.object({
  detail: ApplicationDetailSchema,
});
export type RunAnywayResponse = z.infer<typeof RunAnywayResponseSchema>;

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
});
export type StartOnboardingAgentsRequest = z.infer<typeof StartOnboardingAgentsRequestSchema>;

export const OnboardingAgentsResponseSchema = OnboardingAgentsStateSchema;
export type OnboardingAgentsResponse = z.infer<typeof OnboardingAgentsResponseSchema>;

export const KnowledgeDocResponseSchema = z.object({
  doc: KnowledgeDocSchema,
});
export type KnowledgeDocResponse = z.infer<typeof KnowledgeDocResponseSchema>;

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
    website: z.string().trim().default(""),
    summary: z.string().trim().default(""),
    yearsExperience: z.number().min(0).max(65).default(0),
    experienceMinYears: z.number().min(0).max(65).default(0),
    experienceMaxYears: z.number().min(0).max(65).nullable().default(null),
    salaryCurrency: SalaryCurrencySchema.default("USD"),
    workAuthorization: z.string().trim().min(1),
    authorizedCountries: z.array(z.string().trim().min(1)).default([]),
    sponsorshipNow: YesNoUnknownSchema.default("unknown"),
    sponsorshipLater: YesNoUnknownSchema.default("unknown"),
    willingToRelocate: YesNoUnknownSchema.default("unknown"),
    noticePeriod: z.string().trim().default(""),
    targetRoles: z.array(z.string().trim().min(1)).default([]),
    discoveryRules: DiscoveryFilterRulesSchema.default({}),
  }),
  baseResume: z
    .object({
      title: z.string().trim().min(1).default("Base Resume"),
      content: z.string().trim().min(1),
    })
    .optional(),
  operatingMode: OperatingModeSchema.optional(),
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
