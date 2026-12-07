import { z } from "zod";
import {
  ApplicationAnswerSchema,
  type ApplicationBucket,
  ApplicationStatusSchema,
  AtsProviderSchema,
  type ChatSection,
  CliProviderSchema,
  DaemonStateSchema,
  JobPostingSchema,
  NeedsInputReasonSchema,
  OperatingModeSchema,
  PipelineStageSchema,
  StageStatusSchema,
  TailorResumeResultSchema,
  TailorTraceSnapshotSchema,
  TailoredResumeSchema,
  TraceStepSchema,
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

export const ProviderHealthSchema = z.object({
  provider: CliProviderSchema,
  binary: z.string().min(1),
  installed: z.boolean(),
  resolvedPath: z.string().nullable(),
  loginCommand: z.string().min(1),
});
export type ProviderHealth = z.infer<typeof ProviderHealthSchema>;

export const ProvidersHealthResponseSchema = z.object({
  providers: z.array(ProviderHealthSchema),
});
export type ProvidersHealthResponse = z.infer<typeof ProvidersHealthResponseSchema>;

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
