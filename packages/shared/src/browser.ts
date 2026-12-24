import { z } from "zod";
import { SourceIdSchema } from "./domain.js";
import { ExtensionApplicationSchema, ExtensionProfileSchema } from "./extension.js";
import { FillReportSchema } from "./form.js";

export const BrowserBoundsSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
});
export type BrowserBounds = z.infer<typeof BrowserBoundsSchema>;

export const BrowserBlockerKindSchema = z.enum(["captcha", "login_wall", "verification_code"]);
export type BrowserBlockerKind = z.infer<typeof BrowserBlockerKindSchema>;

export const BrowserBlockerSchema = z.object({
  kind: BrowserBlockerKindSchema,
  detail: z.string().min(1),
});
export type BrowserBlocker = z.infer<typeof BrowserBlockerSchema>;

export const BrowserFillPhaseSchema = z.enum([
  "idle",
  "loading",
  "autofilling",
  "drafting",
  "ready",
  "submitted",
  "error",
]);
export type BrowserFillPhase = z.infer<typeof BrowserFillPhaseSchema>;

export const BrowserViewStateSchema = z.object({
  applicationId: z.string().min(1),
  url: z.string(),
  title: z.string(),
  loading: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  visible: z.boolean(),
  phase: BrowserFillPhaseSchema,
  filledCount: z.number().int().nonnegative(),
  totalCount: z.number().int().nonnegative(),
  missingRequiredCount: z.number().int().nonnegative(),
  pendingDraftCount: z.number().int().nonnegative(),
  blocker: BrowserBlockerSchema.nullable(),
  error: z.string().nullable(),
  confirmed: z.boolean(),
  lastReport: FillReportSchema.nullable(),
});
export type BrowserViewState = z.infer<typeof BrowserViewStateSchema>;

export const OpenDesktopBrowserRequestSchema = z.object({
  applicationId: z.string().min(1),
  url: z.string().url(),
  bounds: BrowserBoundsSchema,
});
export type OpenDesktopBrowserRequest = z.infer<typeof OpenDesktopBrowserRequestSchema>;

export const BrowserApplicationContextSchema = z.object({
  application: ExtensionApplicationSchema,
  postingUrl: z.string().url(),
  source: SourceIdSchema,
  company: z.string().min(1),
  title: z.string().min(1),
  profile: ExtensionProfileSchema.nullable(),
  resumeFileName: z.string().min(1).nullable(),
  resumeUrl: z.string().min(1).nullable(),
});
export type BrowserApplicationContext = z.infer<typeof BrowserApplicationContextSchema>;

export const BrowserBridgeActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("autofill") }),
  z.object({ kind: z.literal("snapshot") }),
  z.object({ kind: z.literal("click"), ref: z.string().min(1) }),
  z.object({
    kind: z.literal("type"),
    ref: z.string().min(1),
    text: z.string(),
    clear: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("select"),
    ref: z.string().min(1),
    value: z.string().min(1),
  }),
  z.object({ kind: z.literal("upload_resume"), ref: z.string().min(1).optional() }),
  z.object({ kind: z.literal("navigate"), url: z.string().url() }),
  z.object({
    kind: z.literal("scroll"),
    direction: z.enum(["up", "down"]),
    pixels: z.number().int().positive().max(4000).optional(),
  }),
  z.object({ kind: z.literal("screenshot") }),
  z.object({ kind: z.literal("click_at"), x: z.number().finite(), y: z.number().finite() }),
  z.object({
    kind: z.literal("type_text"),
    text: z.string(),
    pressEnter: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("mark_submitted") }),
]);
export type BrowserBridgeAction = z.infer<typeof BrowserBridgeActionSchema>;

export const BrowserBridgeCommandSchema = z.object({
  commandId: z.string().min(1),
  applicationId: z.string().min(1),
  action: BrowserBridgeActionSchema,
});
export type BrowserBridgeCommand = z.infer<typeof BrowserBridgeCommandSchema>;

export const BrowserBridgeResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), error: z.string().min(1) }),
]);
export type BrowserBridgeResult = z.infer<typeof BrowserBridgeResultSchema>;

export const BrowserBridgeStatusResponseSchema = z.object({
  connected: z.boolean(),
  clientCount: z.number().int().nonnegative(),
});
export type BrowserBridgeStatusResponse = z.infer<typeof BrowserBridgeStatusResponseSchema>;

export const BrowserAgentStatusSchema = z.enum([
  "running",
  "paused",
  "completed",
  "failed",
  "stopped",
]);
export type BrowserAgentStatus = z.infer<typeof BrowserAgentStatusSchema>;

export const BrowserAgentModeSchema = z.enum(["fill_only", "auto_submit"]);
export type BrowserAgentMode = z.infer<typeof BrowserAgentModeSchema>;

export const BrowserAgentRunSchema = z.object({
  runId: z.string().min(1),
  applicationId: z.string().min(1),
  status: BrowserAgentStatusSchema,
  mode: BrowserAgentModeSchema,
  stepCount: z.number().int().nonnegative(),
  maxSteps: z.number().int().positive(),
  lastAction: z.string().nullable(),
  pauseReason: BrowserBlockerSchema.nullable(),
  awaitingCode: z.boolean().default(false),
  summary: z.string().nullable(),
  error: z.string().nullable(),
  startedAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  finishedAt: z.string().datetime({ offset: true }).nullable(),
});
export type BrowserAgentRun = z.infer<typeof BrowserAgentRunSchema>;

export const StartBrowserApplyRequestSchema = z.object({
  allowSubmit: z.boolean().optional(),
  maxSteps: z.number().int().min(1).max(60).optional(),
});
export type StartBrowserApplyRequest = z.infer<typeof StartBrowserApplyRequestSchema>;

export const ResumeBrowserApplyRequestSchema = z.object({
  note: z.string().trim().max(500).optional(),
  allowSubmit: z.boolean().optional(),
});
export type ResumeBrowserApplyRequest = z.infer<typeof ResumeBrowserApplyRequestSchema>;

export const BrowserApplyRunResponseSchema = z.object({
  run: BrowserAgentRunSchema.nullable(),
});
export type BrowserApplyRunResponse = z.infer<typeof BrowserApplyRunResponseSchema>;

export interface DesktopBrowserBridge {
  open(input: OpenDesktopBrowserRequest): Promise<BrowserViewState>;
  setBounds(applicationId: string, bounds: BrowserBounds): void;
  setVisible(applicationId: string, visible: boolean): void;
  navigate(applicationId: string, url: string): Promise<void>;
  goBack(applicationId: string): void;
  goForward(applicationId: string): void;
  reload(applicationId: string): void;
  autofill(applicationId: string): Promise<BrowserViewState>;
  markSubmitted(applicationId: string): Promise<BrowserViewState>;
  captureSnapshot(applicationId: string): Promise<string | null>;
  close(applicationId: string): Promise<void>;
  getState(applicationId: string): Promise<BrowserViewState | null>;
  onState(callback: (state: BrowserViewState) => void): () => void;
  onDockRequest?(callback: (applicationId: string) => void): () => void;
}
