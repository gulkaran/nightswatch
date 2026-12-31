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
  employmentCount: z.number().int().nonnegative().optional(),
  educationCount: z.number().int().nonnegative().optional(),
});
export type BrowserApplicationContext = z.infer<typeof BrowserApplicationContextSchema>;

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
}
