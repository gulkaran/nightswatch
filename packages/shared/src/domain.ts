import { z } from "zod";
import { AnswerValueSchema, type ApplicationField, E164PhoneSchema } from "./form.js";
import { ResumeDiffHunkSchema, ResumeDocumentSchema } from "./resume-document.js";
import type { SubmitRunStatus } from "./submit.js";

export const DaemonStateSchema = z.enum(["running", "paused"]);
export type DaemonState = z.infer<typeof DaemonStateSchema>;

/** Multi-tenant ATS platforms with employer-specific boards. */
export const AtsSourceIdSchema = z.enum([
  "greenhouse",
  "ashby",
  "lever",
  "workable",
  "rippling",
  "gem",
  "smartrecruiters",
  "workday",
  "oracle",
  "icims",
  "jobvite",
  "jazzhr",
  "bamboohr",
  "breezyhr",
  "pinpoint",
  "dover",
  "yc",
]);
export type AtsSourceId = z.infer<typeof AtsSourceIdSchema>;

/** Single-company career sites, each polled as one boardless board. */
export const CompanySourceIdSchema = z.enum([
  "amazon",
  "google",
  "apple",
  "ibm",
  "uber",
  "meta",
  "microsoft",
  "netflix",
  "tesla",
  "bloomberg",
  "intuit",
  "ea",
]);
export type CompanySourceId = z.infer<typeof CompanySourceIdSchema>;

export const SourceIdSchema = z.enum([
  ...AtsSourceIdSchema.options,
  ...CompanySourceIdSchema.options,
]);
export type SourceId = z.infer<typeof SourceIdSchema>;

export const SourceKindSchema = z.enum(["ats", "company"]);
export type SourceKind = z.infer<typeof SourceKindSchema>;

/**
 * How a board's applications get submitted. `automatic` boards may be submitted by the headless
 * Submit Runner. `assisted` boards are submitted by the user with the browser extension. Never
 * shown in the UI.
 */
export const SubmitModeSchema = z.enum(["automatic", "assisted"]);
export type SubmitMode = z.infer<typeof SubmitModeSchema>;

/**
 * Multi-tenant ATS sources need a per-employer board token. Single-company
 * sources are boardless and poll one fixed token.
 */
export type SourceDescriptor = {
  readonly label: string;
  readonly submitMode: SubmitMode;
} & (
  | { readonly id: AtsSourceId; readonly kind: "ats"; readonly boardless: false }
  | { readonly id: CompanySourceId; readonly kind: "company"; readonly boardless: true }
);

export const SOURCE_REGISTRY: Readonly<Record<SourceId, SourceDescriptor>> = Object.freeze({
  greenhouse: {
    id: "greenhouse",
    label: "Greenhouse",
    kind: "ats",
    boardless: false,
    submitMode: "automatic",
  },
  ashby: {
    id: "ashby",
    label: "Ashby",
    kind: "ats",
    boardless: false,
    submitMode: "automatic",
  },
  lever: {
    id: "lever",
    label: "Lever",
    kind: "ats",
    boardless: false,
    submitMode: "automatic",
  },
  workable: {
    id: "workable",
    label: "Workable",
    kind: "ats",
    boardless: false,
    submitMode: "automatic",
  },
  rippling: {
    id: "rippling",
    label: "Rippling",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  gem: {
    id: "gem",
    label: "Gem",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  smartrecruiters: {
    id: "smartrecruiters",
    label: "SmartRecruiters",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  workday: {
    id: "workday",
    label: "Workday",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  oracle: {
    id: "oracle",
    label: "Oracle",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  icims: {
    id: "icims",
    label: "iCIMS",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  jobvite: {
    id: "jobvite",
    label: "Jobvite",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  jazzhr: {
    id: "jazzhr",
    label: "JazzHR",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  bamboohr: {
    id: "bamboohr",
    label: "BambooHR",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  breezyhr: {
    id: "breezyhr",
    label: "Breezy HR",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  pinpoint: {
    id: "pinpoint",
    label: "Pinpoint",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  dover: {
    id: "dover",
    label: "Dover",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  yc: {
    id: "yc",
    label: "YC Work at a Startup",
    kind: "ats",
    boardless: false,
    submitMode: "assisted",
  },
  amazon: {
    id: "amazon",
    label: "Amazon",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  google: {
    id: "google",
    label: "Google",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  apple: {
    id: "apple",
    label: "Apple",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  ibm: {
    id: "ibm",
    label: "IBM",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  uber: {
    id: "uber",
    label: "Uber",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  meta: {
    id: "meta",
    label: "Meta",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  microsoft: {
    id: "microsoft",
    label: "Microsoft",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  netflix: {
    id: "netflix",
    label: "Netflix",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  tesla: {
    id: "tesla",
    label: "Tesla",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  bloomberg: {
    id: "bloomberg",
    label: "Bloomberg",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  intuit: {
    id: "intuit",
    label: "Intuit",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
  ea: {
    id: "ea",
    label: "Electronic Arts",
    kind: "company",
    boardless: true,
    submitMode: "assisted",
  },
});

/** The token of the one board a single-company source polls: the source ID itself. */
export function companyBoardToken(source: CompanySourceId): string {
  return source;
}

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
]);
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;

export const NeedsInputReasonSchema = z.enum([
  /** Prepared on an automatic board. The user reviews and presses Submit. */
  "review_before_submit",
  /** Prepared on an assisted board. The user finishes in their browser with the extension. */
  "extension_required",
  /** A required field has no answer. */
  "unresolved_fields",
  "blocker_captcha",
  "blocker_auth",
  /** The page asked for an emailed security code that was not received in time. */
  "blocker_verification_code",
  /** The Submit Runner clicked submit but saw no confirmation, so it never retries. */
  "submit_unconfirmed",
  "blocker_submission_error",
]);
export type NeedsInputReason = z.infer<typeof NeedsInputReasonSchema>;

/**
 * Where a prepared application waits: on its unresolved required fields first, then on the
 * board's submit path.
 */
export function preparedNeedsInputReason(
  submitMode: SubmitMode,
  fields: readonly ApplicationField[],
): NeedsInputReason {
  if (fields.some((row) => row.field.required && row.answer.status === "unresolved")) {
    return "unresolved_fields";
  }
  return submitMode === "automatic" ? "review_before_submit" : "extension_required";
}

/** The reasons `preparedNeedsInputReason` picks, which a field edit may move between. */
export function isPreparedNeedsInputReason(reason: NeedsInputReason | null): boolean {
  return (
    reason === "unresolved_fields" ||
    reason === "review_before_submit" ||
    reason === "extension_required"
  );
}

/** A Prepare job's place in the queue. Queued and running jobs keep their application `working`. */
export const PrepareJobStatusSchema = z.enum(["queued", "running", "succeeded", "failed"]);
export type PrepareJobStatus = z.infer<typeof PrepareJobStatusSchema>;

export const PrepareJobSchema = z.object({
  applicationId: z.string().min(1),
  status: PrepareJobStatusSchema,
  /** Why the last run failed. Null unless `status` is `failed`. */
  error: z.string().nullable(),
  attempts: z.number().int().nonnegative(),
  queuedAt: z.string().datetime({ offset: true }),
  startedAt: z.string().datetime({ offset: true }).nullable(),
  finishedAt: z.string().datetime({ offset: true }).nullable(),
});
export type PrepareJob = z.infer<typeof PrepareJobSchema>;

export const ApplicationBucketSchema = z.enum([
  "needs_input",
  "working",
  "submitted",
  "active",
  "filtered",
  "closed",
]);
export type ApplicationBucket = z.infer<typeof ApplicationBucketSchema>;

/**
 * Whether a `working` application has actually started Prepare or Submit.
 * Viewing a finding creates a `working` application row without a Prepare job; until Prepare
 * (or Submit) runs, it should not appear under Working.
 */
export function hasStartedPreparing(application: {
  prepareStatus: PrepareJobStatus | null;
  submitStatus?: SubmitRunStatus | null;
}): boolean {
  return application.prepareStatus !== null || (application.submitStatus ?? null) !== null;
}

/**
 * Checks the posting first: a dismissed posting closes its application whatever the status,
 * so restoring the posting brings the application back where it was.
 * A `working` application only enters the `working` bucket once Prepare (or Submit) has started.
 */
export function getApplicationBucket(application: {
  status: ApplicationStatus;
  dismissedAt: string | null;
  prepareStatus: PrepareJobStatus | null;
  submitStatus?: SubmitRunStatus | null;
}): ApplicationBucket | null {
  if (application.dismissedAt !== null) {
    return "closed";
  }
  const { status } = application;
  switch (status) {
    case "needs_input":
      return "needs_input";
    case "working":
      return hasStartedPreparing(application) ? "working" : null;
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
      return true;
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

export const PipelineStageSchema = z.enum([
  "assistant",
  "discover",
  "filter",
  "extract_keywords",
  "tailor_resume",
  "capture_form",
  "draft_answers",
  "fill",
  "submit",
]);
export type PipelineStage = z.infer<typeof PipelineStageSchema>;

export const StageStatusSchema = z.enum(["pending", "running", "succeeded", "failed", "skipped"]);
export type StageStatus = z.infer<typeof StageStatusSchema>;

export const KeywordMatchKindSchema = z.enum(["programmatic", "extracted"]);
export type KeywordMatchKind = z.infer<typeof KeywordMatchKindSchema>;

export const KeywordCategorySchema = z.enum([
  "technology",
  "practice",
  "competency",
  "qualification",
  "domain",
]);
export type KeywordCategory = z.infer<typeof KeywordCategorySchema>;

export const KeywordImportanceSchema = z.enum(["required", "preferred", "implied"]);
export type KeywordImportance = z.infer<typeof KeywordImportanceSchema>;

export const KeywordSpanSchema = z
  .object({
    id: z.string().min(1),
    text: z.string().min(1),
    kind: KeywordMatchKindSchema,
    category: KeywordCategorySchema,
    importance: KeywordImportanceSchema,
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

/** Evidence that closed a posting. Every reason closes only open postings. */
export const PostingClosedReasonSchema = z.enum([
  /** Missing from a board listing that proved coverage, for longer than the grace window. */
  "unseen",
  /** The board answered 404 or 410 for a week while a sibling board on its source worked. */
  "board_gone",
  /** No poll of the board succeeded for 30 days. */
  "board_unreachable",
  /** The board answered cleanly for 30 days but listed nothing. */
  "feed_empty",
  /** The board was retired from the catalog. */
  "board_retired",
]);
export type PostingClosedReason = z.infer<typeof PostingClosedReasonSchema>;

export const PostingClosureSchema = z.object({
  closedAt: z.string().datetime({ offset: true }),
  reason: PostingClosedReasonSchema,
});
export type PostingClosure = z.infer<typeof PostingClosureSchema>;

export const JobPostingSchema = z.object({
  id: z.string().min(1),
  source: SourceIdSchema,
  /** Catalog board that listed the posting. Null for pasted URLs outside the catalog. */
  boardId: z.string().min(1).nullable(),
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
  /** First time a proven poll omitted this open posting. Null while listed or closed. */
  missingSince: z.string().datetime({ offset: true }).nullable(),
  /** Null while the posting is open. */
  closure: PostingClosureSchema.nullable(),
  /** When the user dismissed the posting, which keeps it out of findings. Null until then. */
  dismissedAt: z.string().datetime({ offset: true }).nullable(),
});
export type JobPosting = z.infer<typeof JobPostingSchema>;

export const TailoredResumeSchema = z.object({
  id: z.string().min(1),
  applicationId: z.string().min(1),
  latexSource: z.string(),
  pdfPath: z.string().nullable(),
  resumeJson: ResumeDocumentSchema.nullable().default(null),
  baseResumeJson: ResumeDocumentSchema.nullable().default(null),
  diffHunks: z.array(ResumeDiffHunkSchema),
  updatedAt: z.string().datetime({ offset: true }),
});
export type TailoredResume = z.infer<typeof TailoredResumeSchema>;

/** The longest instruction one Resume Composer turn accepts. */
export const RESUME_CHAT_INSTRUCTION_MAX_CHARS = 4000;
export const RESUME_CHAT_MAX_ATTACHMENTS = 3;
export const RESUME_CHAT_ATTACHMENT_MAX_CHARS = 20_000;

/** A plain text file the user attached to a Resume Composer turn. */
export const ResumeChatAttachmentSchema = z.object({
  name: z.string().trim().min(1).max(200),
  text: z.string().max(RESUME_CHAT_ATTACHMENT_MAX_CHARS),
});
export type ResumeChatAttachment = z.infer<typeof ResumeChatAttachmentSchema>;

/** One committed Resume Composer turn. Only validated, saved turns persist. */
export const ResumeChatTurnSchema = z.object({
  id: z.string().min(1),
  applicationId: z.string().min(1),
  /** The user's message, verbatim. */
  instruction: z.string().min(1),
  /** Files attached to the instruction, in the order the user added them. */
  attachments: z.array(ResumeChatAttachmentSchema),
  /** The agent's one-line summary of what it changed. */
  reply: z.string(),
  /** Exact before and after of this turn: `diffResumeDocuments(before, after)`. Empty on a no-op. */
  changes: z.array(ResumeDiffHunkSchema),
  /** The full resume before the turn, for "vs last edit" and exact undo. */
  beforeResumeJson: ResumeDocumentSchema,
  provider: CliProviderSchema,
  model: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
});
export type ResumeChatTurn = z.infer<typeof ResumeChatTurnSchema>;

/** One field change committed by an Answers Composer turn. */
export const AnswerChatChangeSchema = z.object({
  fieldKey: z.string().min(1),
  fieldLabel: z.string().min(1),
  before: AnswerValueSchema.nullable(),
  after: AnswerValueSchema.nullable(),
});
export type AnswerChatChange = z.infer<typeof AnswerChatChangeSchema>;

/** One committed Answers Composer turn. Only validated, saved turns persist. */
export const AnswerChatTurnSchema = z.object({
  id: z.string().min(1),
  applicationId: z.string().min(1),
  instruction: z.string().min(1),
  targetFieldKey: z.string().min(1).nullable().default(null),
  attachments: z.array(ResumeChatAttachmentSchema),
  reply: z.string(),
  changes: z.array(AnswerChatChangeSchema),
  provider: CliProviderSchema,
  model: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
});
export type AnswerChatTurn = z.infer<typeof AnswerChatTurnSchema>;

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
  fieldKey: z.string().min(1).optional(),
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
  "ready-to-submit",
  "generic-apply",
]);
export type SeedScenario = z.infer<typeof SeedScenarioSchema>;

export const RemotePolicyKindSchema = z.enum(["remote", "hybrid", "onsite"]);
export type RemotePolicyKind = z.infer<typeof RemotePolicyKindSchema>;

export const DiscoveryFilterRulesSchema = z.object({
  targetRoles: z.array(z.string().min(1)).default([]),
  excludedTitleKeywords: z.array(z.string().min(1)).default([]),
  allowedRemotePolicies: z.array(RemotePolicyKindSchema).default([]),
  targetLocations: z.array(z.string().min(1)).default([]),
  minSalaryUsd: z.number().int().positive().nullable().default(null),
  /** Skip postings that require more years than this. Null accepts any requirement. */
  maxRequiredExperienceYears: z.number().int().min(0).nullable().default(null),
});
export type DiscoveryFilterRules = z.infer<typeof DiscoveryFilterRulesSchema>;

/** A limit at or above this many years means no limit. The control shows it as `15+`. */
export const NO_EXPERIENCE_LIMIT_YEARS = 15;

/**
 * The most years a posting may require before it is out of reach, with leeway: two years over
 * the candidate's experience, or half again as much once that is larger.
 */
export function experienceCeilingYears(yearsExperience: number): number {
  return Math.floor(Math.max(yearsExperience + 2, yearsExperience * 1.5));
}

/** The default `maxRequiredExperienceYears` for a candidate, null once it reaches `15+`. */
export function defaultMaxRequiredExperienceYears(yearsExperience: number): number | null {
  const ceiling = experienceCeilingYears(yearsExperience);
  return ceiling >= NO_EXPERIENCE_LIMIT_YEARS ? null : ceiling;
}

export const YesNoUnknownSchema = z.enum(["yes", "no", "unknown"]);
export type YesNoUnknown = z.infer<typeof YesNoUnknownSchema>;

export const EeoGenderSchema = z.enum(["male", "female", "non_binary", "decline", "unset"]);
export type EeoGender = z.infer<typeof EeoGenderSchema>;

export const EeoEthnicitySchema = z.enum([
  "american_indian_alaska_native",
  "east_asian",
  "south_asian",
  "southeast_asian",
  "asian",
  "black_african_american",
  "hispanic_latino",
  "middle_eastern_north_african",
  "native_hawaiian_pacific_islander",
  "white",
  "two_or_more",
  "decline",
  "unset",
]);
export type EeoEthnicity = z.infer<typeof EeoEthnicitySchema>;

export const EeoStatusSchema = z.enum(["yes", "no", "decline", "unset"]);
export type EeoStatus = z.infer<typeof EeoStatusSchema>;

export const CandidateDemographicsSchema = z.object({
  gender: EeoGenderSchema.default("unset"),
  ethnicity: EeoEthnicitySchema.default("unset"),
  hispanicLatino: EeoStatusSchema.default("unset"),
  veteranStatus: EeoStatusSchema.default("unset"),
  disabilityStatus: EeoStatusSchema.default("unset"),
  lgbtqStatus: EeoStatusSchema.default("unset"),
});
export type CandidateDemographics = z.infer<typeof CandidateDemographicsSchema>;

export const SalaryCurrencySchema = z.enum(["USD", "CAD", "EUR", "GBP"]);
export type SalaryCurrency = z.infer<typeof SalaryCurrencySchema>;

export const EducationEntrySchema = z.object({
  id: z.string().min(1),
  school: z.string().trim().min(1),
  degree: z.string().trim().default(""),
  field: z.string().trim().default(""),
  startDate: z.string().trim().default(""),
  endDate: z.string().trim().default(""),
  gpa: z.string().trim().default(""),
});
export type EducationEntry = z.infer<typeof EducationEntrySchema>;

export const ApplicationFacts = {
  address: z
    .object({
      line1: z.string().trim(),
      line2: z.string().trim(),
      city: z.string().trim(),
      region: z.string().trim(),
      postalCode: z.string().trim(),
      country: z.string().trim(),
      county: z.string().trim(),
    })
    .optional(),
  conflictOfInterest: YesNoUnknownSchema.optional(),
};

export const CandidateProfileDetailsSchema = z.object({
  phone: z.string().default(""),
  linkedin: z.string().default(""),
  github: z.string().default(""),
  twitter: z.string().default(""),
  website: z.string().default(""),
  yearsExperience: z.number().min(0).max(65).default(0),
  salaryCurrency: SalaryCurrencySchema.default("USD"),
  citizenship: z.string().default(""),
  authorizedCountries: z.array(z.string().min(1)).default([]),
  unauthorizedCountries: z.array(z.string().min(1)).default([]),
  sponsorshipNow: YesNoUnknownSchema.default("unknown"),
  sponsorshipLater: YesNoUnknownSchema.default("unknown"),
  willingToRelocate: YesNoUnknownSchema.default("unknown"),
  noticePeriod: z.string().default(""),
  ...ApplicationFacts,
  demographics: CandidateDemographicsSchema.default({}),
  education: z.array(EducationEntrySchema).default([]),
  skills: z.array(z.string().min(1)).default([]),
});
export type CandidateProfileDetails = z.infer<typeof CandidateProfileDetailsSchema>;

export const CandidateProfileSchema = z.object({
  id: z.string().min(1),
  fullName: z.string().min(1),
  email: z.string().email(),
  phone: z.string().default(""),
  location: z.string().min(1),
  linkedin: z.string().default(""),
  github: z.string().default(""),
  twitter: z.string().default(""),
  website: z.string().default(""),
  summary: z.string().default(""),
  yearsExperience: z.number().min(0).max(65).default(0),
  salaryCurrency: SalaryCurrencySchema.default("USD"),
  citizenship: z.string().default(""),
  workAuthorization: YesNoUnknownSchema.default("unknown"),
  authorizedCountries: z.array(z.string().min(1)).default([]),
  unauthorizedCountries: z.array(z.string().min(1)).default([]),
  sponsorshipNow: YesNoUnknownSchema.default("unknown"),
  sponsorshipLater: YesNoUnknownSchema.default("unknown"),
  willingToRelocate: YesNoUnknownSchema.default("unknown"),
  noticePeriod: z.string().default(""),
  ...ApplicationFacts,
  demographics: CandidateDemographicsSchema.default({}),
  education: z.array(EducationEntrySchema).default([]),
  skills: z.array(z.string().min(1)).default([]),
  targetRoles: z.array(z.string().min(1)),
  discoveryRules: DiscoveryFilterRulesSchema,
  updatedAt: z.string().datetime({ offset: true }),
});
export type CandidateProfile = z.infer<typeof CandidateProfileSchema>;

export const BoardStatusSchema = z.enum(["active", "paused", "retired"]);
export type BoardStatus = z.infer<typeof BoardStatusSchema>;

export const BoardDiscoverySourceSchema = z.enum(["seed", "common_crawl", "manual"]);
export type BoardDiscoverySource = z.infer<typeof BoardDiscoverySourceSchema>;

/** What an adapter needs to poll one board. */
export const BoardTargetSchema = z.object({
  source: SourceIdSchema,
  boardToken: z.string().trim().min(1),
  company: z.string().trim().min(1),
  companyLogoUrl: z.string().url().nullable().default(null),
});
export type BoardTarget = z.infer<typeof BoardTargetSchema>;

/** Why the last poll failed. `gone` boards (404 or 410) are candidates for retirement. */
export const BoardFailureKindSchema = z.enum(["transient", "rate_limited", "gone"]);
export type BoardFailureKind = z.infer<typeof BoardFailureKindSchema>;

/** Runtime health of one board, rewritten after every poll. */
export const BoardHealthSchema = z.object({
  consecutiveFailures: z.number().int().nonnegative(),
  cooldownUntil: z.string().datetime({ offset: true }).nullable(),
  lastPolledAt: z.string().datetime({ offset: true }).nullable(),
  lastSuccessAt: z.string().datetime({ offset: true }).nullable(),
  lastYieldAt: z.string().datetime({ offset: true }).nullable(),
  lastPostingCount: z.number().int().nonnegative().nullable(),
  lastError: z.string().nullable(),
  lastFailureKind: BoardFailureKindSchema.nullable(),
  /** Consecutive polls that answered 404 or 410. Any other result resets the streak. */
  goneFailures: z.number().int().nonnegative(),
  /** When the current gone streak began. Null while `goneFailures` is 0. */
  goneSince: z.string().datetime({ offset: true }).nullable(),
});
export type BoardHealth = z.infer<typeof BoardHealthSchema>;

export const BoardPollRingSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
]);
export type BoardPollRing = z.infer<typeof BoardPollRingSchema>;

export const BoardSchema = BoardTargetSchema.extend({
  id: z.string().min(1),
  status: BoardStatusSchema,
  discoverySource: BoardDiscoverySourceSchema,
  etag: z.string().nullable().default(null),
  lastModified: z.string().nullable().default(null),
  lastReconciledAt: z.string().datetime({ offset: true }).nullable().default(null),
  pollRing: BoardPollRingSchema.default(1),
  pinned: z.boolean().default(false),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
}).merge(BoardHealthSchema);
export type Board = z.infer<typeof BoardSchema>;

export const BoardHarvestStatusSchema = z.enum(["running", "succeeded", "failed"]);
export type BoardHarvestStatus = z.infer<typeof BoardHarvestStatusSchema>;

export const BoardHarvestTriggerSchema = z.enum(["cli", "settings"]);
export type BoardHarvestTrigger = z.infer<typeof BoardHarvestTriggerSchema>;

/** One source's yield from a harvest run, from Common Crawl candidates to inserted boards. */
export const BoardHarvestSourceReportSchema = z.object({
  source: AtsSourceIdSchema,
  /** Distinct tokens Common Crawl named, case-folded. */
  candidateCount: z.number().int().nonnegative(),
  /** Candidates already in `boards` in any status, so never probed. */
  knownCount: z.number().int().nonnegative(),
  probedCount: z.number().int().nonnegative(),
  /** Probed boards with at least one open posting. */
  liveCount: z.number().int().nonnegative(),
  /** Live boards with at least one North America posting. */
  northAmericaCount: z.number().int().nonnegative(),
  /** Boards written to `boards`. Zero on a dry run. */
  insertedCount: z.number().int().nonnegative(),
  /** Probes that failed transiently, so the candidate was neither kept nor ruled out. */
  probeFailureCount: z.number().int().nonnegative(),
  /** Failed Common Crawl snapshots or pages that the sweep skipped. */
  crawlFailures: z.array(z.string()),
  /** Set when the source yielded nothing because Common Crawl failed outright. */
  error: z.string().nullable(),
});
export type BoardHarvestSourceReport = z.infer<typeof BoardHarvestSourceReportSchema>;

export const BoardHarvestRunSchema = z.object({
  id: z.string().min(1),
  trigger: BoardHarvestTriggerSchema,
  sources: z.array(AtsSourceIdSchema).min(1),
  dryRun: z.boolean(),
  status: BoardHarvestStatusSchema,
  /** Finished sources so far, in run order. */
  reports: z.array(BoardHarvestSourceReportSchema),
  error: z.string().nullable(),
  startedAt: z.string().datetime({ offset: true }),
  finishedAt: z.string().datetime({ offset: true }).nullable(),
});
export type BoardHarvestRun = z.infer<typeof BoardHarvestRunSchema>;

export const NormalizedAtsPostingSchema = z.object({
  source: SourceIdSchema,
  externalId: z.string().min(1),
  company: z.string().min(1),
  companyLogoUrl: z.string().nullable(),
  title: z.string().min(1),
  location: z.string(),
  remotePolicy: z.string(),
  salaryRange: z.string().nullable(),
  url: z.string().url(),
  description: z.string(),
  publishedAt: z.string().datetime({ offset: true }).nullable(),
});
export type NormalizedAtsPosting = z.infer<typeof NormalizedAtsPostingSchema>;

export const ExtractedKeywordSchema = z.object({
  keyword: z.string().min(1),
  category: KeywordCategorySchema,
  importance: KeywordImportanceSchema,
});
export type ExtractedKeyword = z.infer<typeof ExtractedKeywordSchema>;

export const ResumeValidationMetricsSchema = z.object({
  ok: z.boolean(),
  pageCount: z.number().int().nonnegative(),
  fillPct: z.number().nonnegative(),
  remainingHeightPt: z.number().nonnegative(),
  remainingLines: z.number().int().nonnegative(),
  overflowLines: z.number().int().nonnegative(),
  overfullBoxes: z.array(z.string()),
  marginIssues: z.array(z.string()),
  overlappingText: z.boolean(),
  errors: z.array(z.string()),
  hint: z.string(),
});
export type ResumeValidationMetrics = z.infer<typeof ResumeValidationMetricsSchema>;

export const SkippedHardSkillSchema = z.object({
  keyword: z.string().min(1),
  reason: z.string(),
});
export type SkippedHardSkill = z.infer<typeof SkippedHardSkillSchema>;

export const ValidationAttemptSchema = z.object({
  attempt: z.number().int().positive(),
  ok: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  pageCount: z.number().int().nonnegative().nullable(),
  fillPct: z.number().nonnegative().nullable(),
  errors: z.array(z.string()),
  timestamp: z.string().datetime({ offset: true }),
});
export type ValidationAttempt = z.infer<typeof ValidationAttemptSchema>;

export const TailorToolTraceEventKindSchema = z.enum([
  "tool_call",
  "tool_result",
  "validate",
  "message",
  "error",
]);
export type TailorToolTraceEventKind = z.infer<typeof TailorToolTraceEventKindSchema>;

export const TailorToolTraceEventSchema = z.object({
  kind: TailorToolTraceEventKindSchema,
  name: z.string().optional(),
  summary: z.string(),
  timestamp: z.string().datetime({ offset: true }),
  durationMs: z.number().int().nonnegative().optional(),
});
export type TailorToolTraceEvent = z.infer<typeof TailorToolTraceEventSchema>;

export const TailorTraceSpanKindSchema = z.enum(["llm", "tool", "validate", "error"]);
export type TailorTraceSpanKind = z.infer<typeof TailorTraceSpanKindSchema>;

export const TailorTraceSpanStatusSchema = z.enum(["running", "succeeded", "failed"]);
export type TailorTraceSpanStatus = z.infer<typeof TailorTraceSpanStatusSchema>;

export const TailorTraceSpanSchema = z.object({
  id: z.string().min(1),
  kind: TailorTraceSpanKindSchema,
  name: z.string().min(1),
  detail: z.string().nullable().default(null),
  summary: z.string(),
  status: TailorTraceSpanStatusSchema,
  startedAtMs: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative().nullable().default(null),
  cachedInputTokens: z.number().int().nonnegative().nullable().default(null),
  outputTokens: z.number().int().nonnegative().nullable().default(null),
  error: z.string().nullable().default(null),
});
export type TailorTraceSpan = z.infer<typeof TailorTraceSpanSchema>;

export const TailorTraceRunStatusSchema = z.enum(["running", "succeeded", "failed"]);
export type TailorTraceRunStatus = z.infer<typeof TailorTraceRunStatusSchema>;

export const TailorTraceSnapshotSchema = z.object({
  runId: z.string().min(1),
  applicationId: z.string().min(1),
  provider: CliProviderSchema,
  model: z.string().nullable(),
  status: TailorTraceRunStatusSchema,
  startedAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  finishedAt: z.string().datetime({ offset: true }).nullable(),
  durationMs: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  llmCalls: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  errors: z.number().int().nonnegative(),
  spans: z.array(TailorTraceSpanSchema),
  error: z.string().nullable(),
});
export type TailorTraceSnapshot = z.infer<typeof TailorTraceSnapshotSchema>;

export const TailorResumeResultSchema = z.object({
  applicationId: z.string().min(1),
  pdfPath: z.string().min(1),
  latexSource: z.string(),
  resumeJson: ResumeDocumentSchema,
  baseResumeJson: ResumeDocumentSchema,
  metrics: ResumeValidationMetricsSchema,
  diffHunks: z.array(ResumeDiffHunkSchema),
  skippedHardSkills: z.array(SkippedHardSkillSchema),
  validationAttempts: z.array(ValidationAttemptSchema),
  toolTrace: z.array(TailorToolTraceEventSchema),
  provider: CliProviderSchema,
  model: z.string(),
  durationMs: z.number().int().nonnegative(),
});
export type TailorResumeResult = z.infer<typeof TailorResumeResultSchema>;

export const OnboardingAgentKindSchema = z.enum(["resume_conversion", "resume_research"]);
export type OnboardingAgentKind = z.infer<typeof OnboardingAgentKindSchema>;

export const OnboardingAgentStatusSchema = z.enum(["queued", "running", "succeeded", "failed"]);
export type OnboardingAgentStatus = z.infer<typeof OnboardingAgentStatusSchema>;

export const OnboardingAgentSourceKindSchema = z.enum([
  "github",
  "linkedin",
  "website",
  "blog",
  "resume",
  "doc",
]);
export type OnboardingAgentSourceKind = z.infer<typeof OnboardingAgentSourceKindSchema>;

export const OnboardingAgentSourceStatusSchema = z.enum(["searching", "done", "unavailable"]);
export type OnboardingAgentSourceStatus = z.infer<typeof OnboardingAgentSourceStatusSchema>;

export const OnboardingAgentSourceSchema = z.object({
  id: z.string().min(1),
  kind: OnboardingAgentSourceKindSchema,
  label: z.string().min(1),
  url: z.string().nullable().default(null),
  status: OnboardingAgentSourceStatusSchema.default("done"),
});
export type OnboardingAgentSource = z.infer<typeof OnboardingAgentSourceSchema>;

export const OnboardingAgentStepStatusSchema = z.enum(["running", "done", "failed"]);
export type OnboardingAgentStepStatus = z.infer<typeof OnboardingAgentStepStatusSchema>;

export const OnboardingAgentStepSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  status: OnboardingAgentStepStatusSchema,
  detail: z.string().nullable().default(null),
  timestamp: z.string().datetime({ offset: true }),
});
export type OnboardingAgentStep = z.infer<typeof OnboardingAgentStepSchema>;

export const OnboardingContactSuggestionsSchema = z.object({
  fullName: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  location: z.string().optional(),
  linkedin: z.string().optional(),
  github: z.string().optional(),
  website: z.string().optional(),
  education: z.array(EducationEntrySchema).optional(),
  skills: z.array(z.string().min(1)).optional(),
});
export type OnboardingContactSuggestions = z.infer<typeof OnboardingContactSuggestionsSchema>;

export const OnboardingResearchFactSchema = z.object({
  sourceId: z.string().min(1),
  sourceUrl: z.string().nullable().default(null),
  quote: z.string().min(1),
  strength: z.enum(["contribution", "scope", "background"]).default("background"),
});
export type OnboardingResearchFact = z.infer<typeof OnboardingResearchFactSchema>;

export const OnboardingAgentRunSchema = z.object({
  id: z.string().min(1),
  kind: OnboardingAgentKindSchema,
  title: z.string().min(1),
  status: OnboardingAgentStatusSchema,
  provider: CliProviderSchema.nullable(),
  model: z.string().nullable(),
  modelLabel: z.string().nullable().default(null),
  stepNumber: z.number().int().nonnegative().default(0),
  totalSteps: z.number().int().positive().nullable().default(null),
  currentStepLabel: z.string().nullable().default(null),
  sources: z.array(OnboardingAgentSourceSchema).default([]),
  steps: z.array(OnboardingAgentStepSchema).default([]),
  doneLabel: z.string().nullable().default(null),
  warning: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
  pdfAvailable: z.boolean().default(false),
  contactSuggestions: OnboardingContactSuggestionsSchema.nullable().default(null),
  factsCount: z.number().int().nonnegative().default(0),
  resumeHash: z.string().nullable().default(null),
  startedAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  finishedAt: z.string().datetime({ offset: true }).nullable().default(null),
  durationMs: z.number().int().nonnegative().default(0),
});
export type OnboardingAgentRun = z.infer<typeof OnboardingAgentRunSchema>;

export const OnboardingAgentsStateSchema = z.object({
  conversion: OnboardingAgentRunSchema.nullable().default(null),
  research: OnboardingAgentRunSchema.nullable().default(null),
});
export type OnboardingAgentsState = z.infer<typeof OnboardingAgentsStateSchema>;

export const ThemePreferenceSchema = z.enum(["system", "light", "dark"]);
export type ThemePreference = z.infer<typeof ThemePreferenceSchema>;

export const LogoThemeSchema = z.enum(["light", "dark"]);
export type LogoTheme = z.infer<typeof LogoThemeSchema>;

export const FontPreferenceSchema = z.enum(["sf-pro", "inter", "system", "mono"]);
export type FontPreference = z.infer<typeof FontPreferenceSchema>;

export const ThinkingLevelSchema = z.enum(["low", "medium", "high", "extra"]);
export type ThinkingLevel = z.infer<typeof ThinkingLevelSchema>;

export const RoutableStageSchema = z.enum([
  "extract_keywords",
  "tailor_resume",
  "draft_answers",
  "onboarding_conversion",
  "onboarding_research",
  "assistant",
]);
export type RoutableStage = z.infer<typeof RoutableStageSchema>;

export const StageModelRouteSchema = z.object({
  stage: RoutableStageSchema,
  provider: CliProviderSchema,
  model: z.string().min(1),
  thinkingLevel: ThinkingLevelSchema.default("medium"),
  updatedAt: z.string().datetime({ offset: true }).nullable().default(null),
});
export type StageModelRoute = z.infer<typeof StageModelRouteSchema>;

export const StagePromptEntrySchema = z.object({
  stage: RoutableStageSchema,
  label: z.string().min(1),
  description: z.string(),
  prompt: z.string(),
  defaultPrompt: z.string(),
  isCustom: z.boolean(),
  updatedAt: z.string().datetime({ offset: true }).nullable().default(null),
});
export type StagePromptEntry = z.infer<typeof StagePromptEntrySchema>;

export const ScheduleDaySchema = z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
export type ScheduleDay = z.infer<typeof ScheduleDaySchema>;

export const ScheduleKindSchema = z.enum(["recurring", "one_time"]);
export type ScheduleKind = z.infer<typeof ScheduleKindSchema>;

export const ScheduleWindowSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  kind: ScheduleKindSchema.default("recurring"),
  days: z.array(ScheduleDaySchema).default(["mon", "tue", "wed", "thu", "fri"]),
  date: z.string().nullable().default(null),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  timezone: z.string().min(1).default("UTC"),
  enabled: z.boolean().default(true),
});
export type ScheduleWindow = z.infer<typeof ScheduleWindowSchema>;

export const ConnectionStatusSchema = z.enum(["disconnected", "connected", "error"]);
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;

export const GmailConnectionConfigSchema = z.object({
  enabled: z.boolean().default(false),
  email: z.string().default(""),
  imapHost: z.string().default("imap.gmail.com"),
  imapPort: z.number().int().min(1).max(65535).default(993),
  hasAppPassword: z.boolean().default(false),
  status: ConnectionStatusSchema.default("disconnected"),
  lastSyncAt: z.string().datetime({ offset: true }).nullable().default(null),
  error: z.string().nullable().default(null),
});
export type GmailConnectionConfig = z.infer<typeof GmailConnectionConfigSchema>;

export const LinqPhoneSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\p{Zs}().\p{Pd}]/gu, ""))
  .pipe(E164PhoneSchema);
export const LinqRecipientSchema = z
  .string()
  .trim()
  .pipe(z.union([z.literal(""), LinqPhoneSchema]));

export const LinqConnectionConfigSchema = z.object({
  enabled: z.boolean().default(false),
  senderPhoneNumber: E164PhoneSchema.nullable().default(null),
  chatId: z.string().nullable().default(null),
  pairedAt: z.string().datetime().nullable().default(null),
  recipientHandle: LinqRecipientSchema.default(""),
  status: ConnectionStatusSchema.default("disconnected"),
  lastTestedAt: z.string().datetime({ offset: true }).nullable().default(null),
  error: z.string().nullable().default(null),
});
export type LinqConnectionConfig = z.infer<typeof LinqConnectionConfigSchema>;

export const ConnectionsConfigSchema = z.object({
  gmail: GmailConnectionConfigSchema.default({}),
  linq: LinqConnectionConfigSchema.default({}),
});
export type ConnectionsConfig = z.infer<typeof ConnectionsConfigSchema>;

export const ConnectionSecretIdSchema = z.enum(["logo_dev", "gmail_app_password", "linq_api_key"]);
export type ConnectionSecretId = z.infer<typeof ConnectionSecretIdSchema>;

/** Whether each write-only connection secret is saved. Secret values never leave the server. */
export const ConnectionSecretsStatusSchema = z.object({
  logo_dev: z.boolean(),
  gmail_app_password: z.boolean(),
  linq_api_key: z.boolean(),
}) satisfies z.ZodType<Record<ConnectionSecretId, boolean>>;
export type ConnectionSecretsStatus = z.infer<typeof ConnectionSecretsStatusSchema>;

export const TestGmailConnectionResponseSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  checkedAt: z.string().datetime({ offset: true }),
});
export type TestGmailConnectionResponse = z.infer<typeof TestGmailConnectionResponseSchema>;

export const NotificationPreferencesSchema = z.object({
  gmailInterview: z.boolean().default(true),
  gmailOffer: z.boolean().default(true),
  gmailAssessment: z.boolean().default(true),
  gmailRejection: z.boolean().default(false),
  gmailNeedsReview: z.boolean().default(false),
  applicationNeedsInput: z.boolean().default(true),
});
export const NotificationKindSchema = z.enum([
  "gmail.interview",
  "gmail.offer",
  "gmail.assessment",
  "gmail.rejection",
  "gmail.needs_review",
  "application.needs_input",
]);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;

export const AppSettingsSchema = z.object({
  timezone: z.string().min(1).default("UTC"),
  language: z.string().min(1).default("en-US"),
  theme: ThemePreferenceSchema.default("system"),
  font: FontPreferenceSchema.default("sf-pro"),
  glassOpacity: z.number().int().min(20).max(100).default(75),
  pollingIntervalMinutes: z.number().int().min(1).max(1440).default(15),
  dailySubmissionCap: z.number().int().min(1).max(500).nullable().default(null),
  deleteClosedPostingsAfterDays: z.number().int().min(1).max(365).default(7),
  notifications: NotificationPreferencesSchema.default({}),
  autoPrepare: z.boolean().default(false),
  autoSubmit: z.boolean().default(false),
  schedulesEnabled: z.boolean().default(false),
  schedules: z.array(ScheduleWindowSchema).default([]),
  connections: ConnectionsConfigSchema.default({}),
  updatedAt: z.string().datetime({ offset: true }),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;
