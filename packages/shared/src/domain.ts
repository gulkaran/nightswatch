import { z } from "zod";

export const OperatingModeSchema = z.enum(["full_autopilot", "approve_before_submit", "discover"]);
export type OperatingMode = z.infer<typeof OperatingModeSchema>;

export const DaemonStateSchema = z.enum(["running", "paused"]);
export type DaemonState = z.infer<typeof DaemonStateSchema>;

export const AtsProviderSchema = z.enum(["greenhouse", "ashby", "lever"]);
export type AtsProvider = z.infer<typeof AtsProviderSchema>;

export const CliProviderSchema = z.enum(["codex", "claude", "agy"]);
export type CliProvider = z.infer<typeof CliProviderSchema>;

export const ApplicationStatusSchema = z.enum([
  "working",
  "needs_input",
  "submitted",
  "screening",
  "interviewing",
  "post_interview",
  "offer",
  "filtered",
  "rejected",
  "withdrawn",
  "dismissed",
]);
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;

export const NeedsInputReasonSchema = z.enum([
  "approval_required",
  "blocker_captcha",
  "blocker_auth",
  "blocker_missing_info",
  "blocker_submission_error",
]);
export type NeedsInputReason = z.infer<typeof NeedsInputReasonSchema>;

export const ApplicationBucketSchema = z.enum([
  "needs_input",
  "working",
  "submitted",
  "active",
  "filtered",
  "closed",
]);
export type ApplicationBucket = z.infer<typeof ApplicationBucketSchema>;

export function getApplicationBucket(status: ApplicationStatus): ApplicationBucket {
  switch (status) {
    case "needs_input":
      return "needs_input";
    case "working":
      return "working";
    case "submitted":
      return "submitted";
    case "screening":
    case "interviewing":
    case "post_interview":
    case "offer":
      return "active";
    case "filtered":
      return "filtered";
    case "rejected":
    case "withdrawn":
    case "dismissed":
      return "closed";
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export function isApplicationReadOnly(status: ApplicationStatus): boolean {
  switch (status) {
    case "working":
    case "needs_input":
    case "filtered":
      return false;
    case "submitted":
    case "screening":
    case "interviewing":
    case "post_interview":
    case "offer":
    case "rejected":
    case "withdrawn":
    case "dismissed":
      return true;
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export const PipelineStageSchema = z.enum([
  "discover",
  "filter",
  "extract_keywords",
  "tailor_resume",
  "autofill",
  "submit",
]);
export type PipelineStage = z.infer<typeof PipelineStageSchema>;

export const StageStatusSchema = z.enum(["pending", "running", "succeeded", "failed", "skipped"]);
export type StageStatus = z.infer<typeof StageStatusSchema>;

export const KeywordMatchKindSchema = z.enum(["matched", "missing", "stretch"]);
export type KeywordMatchKind = z.infer<typeof KeywordMatchKindSchema>;

export const KeywordSpanSchema = z
  .object({
    id: z.string().min(1),
    text: z.string().min(1),
    kind: KeywordMatchKindSchema,
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().positive(),
  })
  .refine((span) => span.endOffset > span.startOffset, {
    message: "endOffset must be greater than startOffset",
    path: ["endOffset"],
  });
export type KeywordSpan = z.infer<typeof KeywordSpanSchema>;

export const FilterVerdictSchema = z.enum(["passed", "skipped"]);
export type FilterVerdict = z.infer<typeof FilterVerdictSchema>;

export const JobPostingSchema = z.object({
  id: z.string().min(1),
  ats: AtsProviderSchema,
  externalId: z.string().min(1),
  company: z.string().min(1),
  companyLogoUrl: z.string().nullable(),
  title: z.string().min(1),
  location: z.string(),
  remotePolicy: z.string(),
  salaryRange: z.string().nullable(),
  url: z.string().url(),
  description: z.string(),
  filterVerdict: FilterVerdictSchema,
  filterReason: z.string().nullable(),
  keywordSpans: z.array(KeywordSpanSchema),
  discoveredAt: z.string().datetime({ offset: true }),
});
export type JobPosting = z.infer<typeof JobPostingSchema>;

export const ResumeDiffHunkSchema = z.object({
  id: z.string().min(1),
  section: z.string().min(1),
  before: z.string(),
  after: z.string(),
  reason: z.string(),
});
export type ResumeDiffHunk = z.infer<typeof ResumeDiffHunkSchema>;

export const TailoredResumeSchema = z.object({
  id: z.string().min(1),
  applicationId: z.string().min(1),
  latexSource: z.string(),
  pdfPath: z.string().nullable(),
  diffHunks: z.array(ResumeDiffHunkSchema),
  updatedAt: z.string().datetime({ offset: true }),
});
export type TailoredResume = z.infer<typeof TailoredResumeSchema>;

export const AnswerFieldTypeSchema = z.enum([
  "text",
  "textarea",
  "select",
  "checkbox",
  "url",
  "number",
]);
export type AnswerFieldType = z.infer<typeof AnswerFieldTypeSchema>;

export const ApplicationAnswerSchema = z.object({
  id: z.string().min(1),
  applicationId: z.string().min(1),
  fieldKey: z.string().min(1),
  question: z.string().min(1),
  answer: z.string(),
  fieldType: AnswerFieldTypeSchema,
  required: z.boolean(),
  updatedAt: z.string().datetime({ offset: true }),
});
export type ApplicationAnswer = z.infer<typeof ApplicationAnswerSchema>;

export const TraceStepSchema = z.object({
  id: z.string().min(1),
  applicationId: z.string().min(1),
  stage: PipelineStageSchema,
  status: StageStatusSchema,
  provider: CliProviderSchema.nullable(),
  model: z.string().nullable(),
  durationMs: z.number().int().nonnegative(),
  retries: z.number().int().nonnegative(),
  error: z.string().nullable(),
  startedAt: z.string().datetime({ offset: true }),
  finishedAt: z.string().datetime({ offset: true }).nullable(),
});
export type TraceStep = z.infer<typeof TraceStepSchema>;

export const ChatSectionSchema = z.enum(["job_posting", "resume", "answers"]);
export type ChatSection = z.infer<typeof ChatSectionSchema>;

export const ChatMessageRoleSchema = z.enum(["user", "assistant"]);
export type ChatMessageRole = z.infer<typeof ChatMessageRoleSchema>;

export const ChatMessageSchema = z.object({
  id: z.string().min(1),
  applicationId: z.string().min(1),
  section: ChatSectionSchema,
  role: ChatMessageRoleSchema,
  content: z.string(),
  createdAt: z.string().datetime({ offset: true }),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const KnowledgeDocKindSchema = z.enum([
  "base_resume",
  "story",
  "uploaded_doc",
  "portfolio_snapshot",
]);
export type KnowledgeDocKind = z.infer<typeof KnowledgeDocKindSchema>;

export const KnowledgeDocSchema = z.object({
  id: z.string().min(1),
  kind: KnowledgeDocKindSchema,
  title: z.string().min(1),
  content: z.string(),
  sourceUrl: z.string().nullable(),
  updatedAt: z.string().datetime({ offset: true }),
});
export type KnowledgeDoc = z.infer<typeof KnowledgeDocSchema>;

export const SeedScenarioSchema = z.enum([
  "fresh",
  "onboarded",
  "active-autopilot",
  "manual-review",
]);
export type SeedScenario = z.infer<typeof SeedScenarioSchema>;
