import { z } from "zod";
import {
  ApplicationStatusSchema,
  CliProviderSchema,
  DaemonStateSchema,
  OnboardingAgentKindSchema,
  OnboardingAgentRunSchema,
  TailorTraceSnapshotSchema,
} from "./domain.js";
import { PrepTrackSchema } from "./prep.js";

export const SseConnectedEventSchema = z.object({
  type: z.literal("connected"),
  timestamp: z.string().datetime({ offset: true }),
  daemonState: DaemonStateSchema,
});
export type SseConnectedEvent = z.infer<typeof SseConnectedEventSchema>;

export const SseHeartbeatEventSchema = z.object({
  type: z.literal("heartbeat"),
  timestamp: z.string().datetime({ offset: true }),
});
export type SseHeartbeatEvent = z.infer<typeof SseHeartbeatEventSchema>;

export const SseApplicationUpdatedEventSchema = z.object({
  type: z.literal("application.updated"),
  applicationId: z.string().min(1),
  status: ApplicationStatusSchema,
  updatedAt: z.string().datetime({ offset: true }),
});
export type SseApplicationUpdatedEvent = z.infer<typeof SseApplicationUpdatedEventSchema>;

/** Postings left findings or came back. The applications on them keep their status. */
export const SsePostingsDismissalChangedEventSchema = z.object({
  type: z.literal("postings.dismissal_changed"),
  postingIds: z.array(z.string().min(1)).min(1),
  /** Null when the postings were restored. */
  dismissedAt: z.string().datetime({ offset: true }).nullable(),
});
export type SsePostingsDismissalChangedEvent = z.infer<
  typeof SsePostingsDismissalChangedEventSchema
>;

/** A board poll discovered, reopened, closed, or expired postings in the findings catalog. */
export const SsePostingsUpdatedEventSchema = z.object({
  type: z.literal("postings.updated"),
  discoveredCount: z.number().int().nonnegative(),
  reopenedCount: z.number().int().nonnegative(),
  closedCount: z.number().int().nonnegative(),
  deletedCount: z.number().int().nonnegative(),
  updatedAt: z.string().datetime({ offset: true }),
});
export type SsePostingsUpdatedEvent = z.infer<typeof SsePostingsUpdatedEventSchema>;

export const SseDaemonStateChangedEventSchema = z.object({
  type: z.literal("daemon.state_changed"),
  daemonState: DaemonStateSchema,
  updatedAt: z.string().datetime({ offset: true }),
});
export type SseDaemonStateChangedEvent = z.infer<typeof SseDaemonStateChangedEventSchema>;

export const SseTailorTraceUpdatedEventSchema = z.object({
  type: z.literal("tailor.trace_updated"),
  applicationId: z.string().min(1),
  trace: TailorTraceSnapshotSchema,
});
export type SseTailorTraceUpdatedEvent = z.infer<typeof SseTailorTraceUpdatedEventSchema>;

/** Live progress of a Resume Composer turn. Never persisted, and never written to `tailor_traces`. */
export const SseResumeChatProgressEventSchema = z.object({
  type: z.literal("resume_chat.progress"),
  applicationId: z.string().min(1),
  trace: TailorTraceSnapshotSchema,
});
export type SseResumeChatProgressEvent = z.infer<typeof SseResumeChatProgressEventSchema>;

export const AnswersChatProgressPhaseSchema = z.enum(["selecting_evidence", "editing", "saving"]);
export type AnswersChatProgressPhase = z.infer<typeof AnswersChatProgressPhaseSchema>;

/** Live progress of an Answers Composer turn. Never persisted. */
export const SseAnswersChatProgressEventSchema = z.object({
  type: z.literal("answers_chat.progress"),
  applicationId: z.string().min(1),
  phase: AnswersChatProgressPhaseSchema,
  provider: CliProviderSchema,
  model: z.string().nullable(),
});
export type SseAnswersChatProgressEvent = z.infer<typeof SseAnswersChatProgressEventSchema>;

export const SseOnboardingAgentUpdatedEventSchema = z.object({
  type: z.literal("onboarding.agent_updated"),
  kind: OnboardingAgentKindSchema,
  run: OnboardingAgentRunSchema,
});
export type SseOnboardingAgentUpdatedEvent = z.infer<typeof SseOnboardingAgentUpdatedEventSchema>;

export const SseEvalUpdatedEventSchema = z.object({
  type: z.literal("eval.updated"),
  entity: z.enum(["dataset", "run", "comparison"]),
  id: z.string().min(1),
  updatedAt: z.string().datetime({ offset: true }),
});
export type SseEvalUpdatedEvent = z.infer<typeof SseEvalUpdatedEventSchema>;

export const SsePrepUpdatedEventSchema = z.object({
  type: z.literal("prep.updated"),
  pageId: z.string().min(1),
  track: PrepTrackSchema,
  updatedAt: z.string().datetime({ offset: true }),
});
export type SsePrepUpdatedEvent = z.infer<typeof SsePrepUpdatedEventSchema>;

export const SseEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("gmail.updated") }),
  z.object({ type: z.literal("linq.updated") }),
  SseConnectedEventSchema,
  SseHeartbeatEventSchema,
  SseApplicationUpdatedEventSchema,
  SsePostingsDismissalChangedEventSchema,
  SsePostingsUpdatedEventSchema,
  SseDaemonStateChangedEventSchema,
  SseTailorTraceUpdatedEventSchema,
  SseResumeChatProgressEventSchema,
  SseAnswersChatProgressEventSchema,
  SseOnboardingAgentUpdatedEventSchema,
  SseEvalUpdatedEventSchema,
  SsePrepUpdatedEventSchema,
]);
export type SseEvent = z.infer<typeof SseEventSchema>;
