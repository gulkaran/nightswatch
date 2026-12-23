import { z } from "zod";
import {
  ApplicationStatusSchema,
  CandidateProfileSchema,
  ChatMessageSchema,
  NeedsInputReasonSchema,
  PrepareJobStatusSchema,
  SourceIdSchema,
} from "./domain.js";
import {
  ApplicationFieldSchema,
  FieldAnswerSchema,
  FillReportSchema,
  FormFieldSchema,
} from "./form.js";
import { ResumeDocumentSchema } from "./resume-document.js";

const TimestampSchema = z.string().datetime({ offset: true });

/** A one-time code the web app shows. The extension trades it for its own token. */
export const ExtensionPairingCodeSchema = z.object({
  engineUrl: z.string().url().optional(),
  /** Shown as `XXXX-XXXX`. Case and separators don't matter when it is typed back. */
  code: z.string().min(1),
  expiresAt: TimestampSchema,
});
export type ExtensionPairingCode = z.infer<typeof ExtensionPairingCodeSchema>;

export const PairExtensionRequestSchema = z.object({
  code: z.string().trim().min(1).max(32),
  /** How Settings lists this browser, such as "Chrome on macOS". */
  deviceName: z.string().trim().min(1).max(80),
});
export type PairExtensionRequest = z.infer<typeof PairExtensionRequestSchema>;

/** A browser holding an extension token. The token itself is never shown again. */
export const PairedExtensionSchema = z.object({
  id: z.string().min(1),
  deviceName: z.string().min(1),
  pairedAt: TimestampSchema,
  lastUsedAt: TimestampSchema.nullable(),
});
export type PairedExtension = z.infer<typeof PairedExtensionSchema>;

export const PairExtensionResponseSchema = z.object({
  engineUrl: z.string().url().optional(),
  /** Sent as `Authorization: Bearer <token>` on every other extension request. */
  token: z.string().min(1),
  extension: PairedExtensionSchema,
});
export type PairExtensionResponse = z.infer<typeof PairExtensionResponseSchema>;

export const PairedExtensionsResponseSchema = z.object({
  extensions: z.array(PairedExtensionSchema),
});
export type PairedExtensionsResponse = z.infer<typeof PairedExtensionsResponseSchema>;

/** The browser a token pairs, for the extension to show while its connection stays live. */
export const ExtensionStatusResponseSchema = z.object({
  engineUrl: z.string().url().optional(),
  extension: PairedExtensionSchema,
});
export type ExtensionStatusResponse = z.infer<typeof ExtensionStatusResponseSchema>;

/** The browser tab to match: its top URL and the URL of every frame inside it. */
export const MatchTabRequestSchema = z.object({
  applicationId: z.string().min(1).optional(),
  tabUrl: z.string().max(8192),
  frameUrls: z.array(z.string().max(8192)).max(100).default([]),
});
export type MatchTabRequest = z.input<typeof MatchTabRequestSchema>;

export const MatchedPostingSchema = z.object({
  id: z.string().min(1),
  source: SourceIdSchema,
  company: z.string().min(1),
  title: z.string().min(1),
  location: z.string(),
  remotePolicy: z.string(),
  salaryRange: z.string().nullable(),
  postedAt: TimestampSchema.nullable(),
  /** Fetch relative paths with the extension token. Never send it to an HTTPS logo URL. */
  companyLogoUrl: z.string().nullable(),
});
export type MatchedPosting = z.infer<typeof MatchedPostingSchema>;

/** A prepared application, as the extension fills it. */
export const ExtensionApplicationSchema = z.object({
  id: z.string().min(1),
  status: ApplicationStatusSchema,
  needsInputReason: NeedsInputReasonSchema.nullable(),
  submittedAt: TimestampSchema.nullable(),
  fields: z.array(ApplicationFieldSchema),
  /** Engine path of the tailored resume PDF, null until one exists on disk. */
  resumePath: z.string().min(1).nullable(),
});
export type ExtensionApplication = z.infer<typeof ExtensionApplicationSchema>;

/** The contact and profile details the extension fills and exposes for quick copy. */
export const ExtensionProfileSchema = CandidateProfileSchema.pick({
  fullName: true,
  email: true,
  phone: true,
  location: true,
  linkedin: true,
  github: true,
  twitter: true,
  website: true,
  address: true,
  skills: true,
  education: true,
});
export type ExtensionProfile = z.infer<typeof ExtensionProfileSchema>;

export const ExtensionResumeSourceSchema = z.enum(["tailored", "base"]);
export type ExtensionResumeSource = z.infer<typeof ExtensionResumeSourceSchema>;

/** Engine logo paths for the resume's employers, keyed by company name. */
const CompanyLogosSchema = z.record(z.string(), z.string()).default({});

/** Standalone profile + base resume payload for the extension's Profile tab on any page. */
export const ExtensionProfileSnapshotSchema = z.object({
  profile: ExtensionProfileSchema.nullable(),
  resume: ResumeDocumentSchema.nullable(),
  resumeSource: ExtensionResumeSourceSchema.nullable(),
  companyLogos: CompanyLogosSchema,
});
export type ExtensionProfileSnapshot = z.infer<typeof ExtensionProfileSnapshotSchema>;

/**
 * What Nightswatch knows about the posting in a tab. `prepared` covers an application waiting in
 * Needs Your Input and one already submitted (read-only). `not_prepared` is a known posting whose
 * application, if any, hasn't finished Prepare.
 */
export const MatchTabResponseSchema = z.discriminatedUnion("match", [
  z.object({
    match: z.literal("prepared"),
    posting: MatchedPostingSchema,
    application: ExtensionApplicationSchema,
    profile: ExtensionProfileSchema.nullable(),
    resume: ResumeDocumentSchema.nullable().default(null),
    resumeSource: ExtensionResumeSourceSchema.nullable().default(null),
    companyLogos: CompanyLogosSchema,
  }),
  z.object({
    match: z.literal("not_prepared"),
    posting: MatchedPostingSchema,
    applicationId: z.string().min(1).nullable(),
    prepareStatus: PrepareJobStatusSchema.nullable(),
  }),
  z.object({ match: z.literal("unknown") }),
]);
export type MatchTabResponse = z.infer<typeof MatchTabResponseSchema>;

/** Fields the extension found on the page with no stored answer. */
export const DraftPageFieldsRequestSchema = z.object({
  fields: z
    .array(
      FormFieldSchema.refine((field) => field.source === "page", {
        message: 'A field read off the page has source "page"',
      }),
    )
    .min(1)
    .max(100)
    .refine(
      (fields) => new Set(fields.map((field) => field.key)).size === fields.length,
      "Page field keys must be unique",
    ),
});
export type DraftPageFieldsRequest = z.infer<typeof DraftPageFieldsRequestSchema>;

/** The requested fields with their answers, in request order. */
export const DraftPageFieldsResponseSchema = z.object({
  fields: z.array(ApplicationFieldSchema),
});
export type DraftPageFieldsResponse = z.infer<typeof DraftPageFieldsResponseSchema>;

export const ResolveProfileRequestSchema = DraftPageFieldsRequestSchema;
export type ResolveProfileRequest = z.infer<typeof ResolveProfileRequestSchema>;

export const ResolveProfileResponseSchema = DraftPageFieldsResponseSchema.extend({
  pendingAiKeys: z.array(z.string().min(1)),
});
export type ResolveProfileResponse = z.infer<typeof ResolveProfileResponseSchema>;

export const ReviseFieldRequestSchema = z.object({
  instruction: z.string().trim().min(1),
  currentText: z.string(),
  fieldLabel: z.string().trim().min(1).optional(),
});
export type ReviseFieldRequest = z.infer<typeof ReviseFieldRequestSchema>;

export const FieldChatResponseSchema = z.object({
  messages: z.array(ChatMessageSchema),
});
export type FieldChatResponse = z.infer<typeof FieldChatResponseSchema>;

export const ReviseFieldResponseSchema = FieldChatResponseSchema.extend({
  text: z.string().min(1),
  answer: FieldAnswerSchema,
});
export type ReviseFieldResponse = z.infer<typeof ReviseFieldResponseSchema>;

/**
 * The record of what was sent: the final fill report of every frame and form step. A field in
 * more than one report takes its value from the last one that renders it.
 */
export const MarkSubmittedRequestSchema = z.object({
  reports: z.array(FillReportSchema).max(50),
  confirmationUrl: z.string().max(8192).optional(),
});
export type MarkSubmittedRequest = z.infer<typeof MarkSubmittedRequestSchema>;

export const MarkSubmittedResponseSchema = z.object({
  application: ExtensionApplicationSchema,
});
export type MarkSubmittedResponse = z.infer<typeof MarkSubmittedResponseSchema>;

export const UnsubmitExtensionApplicationResponseSchema = z.object({
  application: ExtensionApplicationSchema,
});
export type UnsubmitExtensionApplicationResponse = z.infer<
  typeof UnsubmitExtensionApplicationResponseSchema
>;
