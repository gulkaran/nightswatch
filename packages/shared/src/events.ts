import { z } from "zod";
import { ApplicationStatusSchema, DaemonStateSchema, OperatingModeSchema } from "./domain.js";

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

export const SseEventSchema = z.discriminatedUnion("type", [
  SseConnectedEventSchema,
  SseHeartbeatEventSchema,
  SseApplicationUpdatedEventSchema,
  SseDaemonStateChangedEventSchema,
]);
export type SseEvent = z.infer<typeof SseEventSchema>;
