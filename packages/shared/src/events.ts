import { z } from "zod";
import {
  ApplicationStatusSchema,
  DaemonStateSchema,
  OnboardingAgentKindSchema,
  OnboardingAgentRunSchema,
  OperatingModeSchema,
  TailorTraceSnapshotSchema,
} from "./domain.js";

export const SseConnectedEventSchema = z.object({
  type: z.literal("connected"),
  timestamp: z.string().datetime({ offset: true }),
  daemonState: DaemonStateSchema,
  operatingMode: OperatingModeSchema,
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

export const SseDaemonStateChangedEventSchema = z.object({
  type: z.literal("daemon.state_changed"),
  daemonState: DaemonStateSchema,
  operatingMode: OperatingModeSchema,
  updatedAt: z.string().datetime({ offset: true }),
});
export type SseDaemonStateChangedEvent = z.infer<typeof SseDaemonStateChangedEventSchema>;

export const SseTailorTraceUpdatedEventSchema = z.object({
  type: z.literal("tailor.trace_updated"),
  applicationId: z.string().min(1),
  trace: TailorTraceSnapshotSchema,
});
export type SseTailorTraceUpdatedEvent = z.infer<typeof SseTailorTraceUpdatedEventSchema>;

export const SseOnboardingAgentUpdatedEventSchema = z.object({
  type: z.literal("onboarding.agent_updated"),
  kind: OnboardingAgentKindSchema,
  run: OnboardingAgentRunSchema,
});
export type SseOnboardingAgentUpdatedEvent = z.infer<typeof SseOnboardingAgentUpdatedEventSchema>;

/** A company's Rank run progressed, finished, or failed. */
export const SseFindingsRankUpdatedEventSchema = z.object({
  type: z.literal("findings.rank_updated"),
  company: z.string().min(1),
});
export type SseFindingsRankUpdatedEvent = z.infer<typeof SseFindingsRankUpdatedEventSchema>;

export const SseEventSchema = z.discriminatedUnion("type", [
  SseConnectedEventSchema,
  SseHeartbeatEventSchema,
  SseApplicationUpdatedEventSchema,
  SseDaemonStateChangedEventSchema,
  SseTailorTraceUpdatedEventSchema,
  SseOnboardingAgentUpdatedEventSchema,
  SseFindingsRankUpdatedEventSchema,
]);
export type SseEvent = z.infer<typeof SseEventSchema>;
