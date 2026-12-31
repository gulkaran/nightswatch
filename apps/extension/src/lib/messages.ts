import type { PlannedField } from "@nightswatch/form-driver";
import type {
  AnswerAsset,
  FieldAnswer,
  FieldChatResponse,
  FillReport,
  FillStatus,
  FormField,
  ResolveProfileResponse,
  ReviseFieldRequest,
  ReviseFieldResponse,
  SourceId,
} from "@nightswatch/shared";
import type { PrepCaptureDraft } from "./prep-tracker.js";

export type { PrepCaptureDraft };

export interface PendingPrepCapture {
  draft: PrepCaptureDraft;
  capturedAt: number;
  trigger: "accepted" | "manual";
}

/** Marks the file input the debugger should hand the resume to, when a page ignores the DOM's. */
export const ATTACH_MARKER = "data-nightswatch-attach";

/** A file as it crosses extension messaging, which carries JSON rather than bytes. */
export interface WireFile {
  name: string;
  type: string;
  base64: string;
}

export type WireFiles = Partial<Record<AnswerAsset, WireFile>>;

/** What a frame needs to read or fill the application form it renders. */
export interface FrameJob {
  linkCount?: number;
  employmentCount?: number;
  educationCount?: number;
  applicationId: string;
  /** Picks the board's recorded layout. */
  source: SourceId;
  fields: PlannedField[];
  /** The name each attached file goes by, so a read can tell which asset an upload holds. */
  fileNames: Partial<Record<AnswerAsset, string>>;
}

/** One frame's form as a read or a fill left it. */
export interface FrameForm {
  frameId: number;
  report: FillReport;
}

/** What a tab's frames hold. `reached` is false when no frame had the content script yet. */
export interface TabForms {
  reached: boolean;
  /** The board has a recorded layout the Form Driver can fill. */
  supported: boolean;
  /** Only frames that render the board's form. */
  forms: FrameForm[];
  /** A frame shows the board's recorded confirmation marker. */
  confirmed: boolean;
}

/** A tab's address and the address of every frame in it, for matching to a posting. */
export interface TabUrls {
  applicationId?: string;
  tabUrl: string;
  frameUrls: string[];
}

/** One field of the visible walk, as the panel shows its progress. */
export interface WalkProgress {
  key: string;
  label: string;
  /** Null while the field fills. */
  status: FillStatus | null;
}

/** An answer drafted for a field the page showed and Prepare never saw. */
export interface DraftedAnswer {
  key: string;
  answer: FieldAnswer;
}

/** A frame's attempt at the resume through the DOM, before any fallback. */
export type FrameAttach =
  | { kind: "absent" }
  | { kind: "verified" }
  /** The page didn't take the file. `marker` tags the file input for the debugger, when there is one. */
  | { kind: "rejected"; reason: string; marker: string | null };

/** Requests the side panel sends the service worker, which owns every tab's frames. */
export type PanelRequest =
  | { kind: "tab.urls"; tabId: number }
  | {
      kind: "tab.bind";
      tabId: number;
      tabUrl: string;
      applicationId: string;
      source: SourceId;
      submitted: boolean;
    }
  | { kind: "tab.submit"; tabId: number; applicationId: string; confirmationUrl: string }
  | { kind: "tab.unsubmit"; tabId: number; applicationId: string }
  | { kind: "tab.read"; tabId: number; job: FrameJob }
  | { kind: "tab.fill"; tabId: number; job: FrameJob; files: WireFiles }
  | { kind: "tab.prep_pending"; tabId: number }
  | { kind: "tab.prep_clear"; tabId: number }
  | { kind: "tab.panel_close"; tabId: number };

export interface PanelResponses {
  "tab.urls": TabUrls;
  "tab.bind": null;
  "tab.submit": null;
  "tab.unsubmit": null;
  "tab.read": TabForms;
  "tab.fill": TabForms & { uploadFailed: boolean; draftError?: string };
  "tab.prep_pending": PendingPrepCapture | null;
  "tab.prep_clear": null;
  "tab.panel_close": null;
}

/** Requests the service worker sends one frame's content script. */
export type FrameRequest =
  | { kind: "frame.confirmation"; source: SourceId }
  | { kind: "frame.read"; job: FrameJob }
  | { kind: "frame.fill"; job: FrameJob; files: WireFiles }
  | { kind: "frame.fill_drafts"; applicationId: string; files: WireFiles }
  | { kind: "frame.prep_read" };

/** A frame's reply. `report` is null when the frame doesn't render the board's form. */
export interface FrameReply {
  supported: boolean;
  report: FillReport | null;
  confirmed: boolean;
}

export interface FillReply extends FrameReply {
  pending: number;
  uploadFailed: boolean;
  draftError?: string;
}

export interface FrameResponses {
  "frame.confirmation": { url: string; marker: boolean };
  "frame.read": FrameReply;
  "frame.fill": FillReply;
  "frame.fill_drafts": FillReply;
  "frame.prep_read": PrepCaptureDraft | null;
}

/** What a content script tells the extension on its own. */
export type FrameEvent =
  | { kind: "frame.tab" }
  | { kind: "frame.lookup"; url: string }
  | { kind: "frame.confirmed" }
  /** The number of form controls changed: a step or a conditional question appeared. */
  | { kind: "frame.controls_changed" }
  | { kind: "frame.revised"; applicationId: string; key: string; answer: FieldAnswer }
  | { kind: "frame.step"; applicationId: string; progress: WalkProgress }
  /** The person pressed the employer's submit: the form as it was sent. */
  | { kind: "frame.submitting"; applicationId?: string; report: FillReport | null }
  | { kind: "frame.debugger_attach"; applicationId: string; file: WireFile; marker: string }
  | { kind: "frame.resolve_profile"; applicationId: string; fields: FormField[] }
  | { kind: "frame.field_chat"; applicationId: string; fieldKey: string }
  | {
      kind: "frame.revise_field";
      applicationId: string;
      fieldKey: string;
      edit: ReviseFieldRequest;
    }
  | { kind: "frame.draft"; applicationId: string; fields: FormField[] }
  | { kind: "frame.prep_accepted"; draft: PrepCaptureDraft };

export interface FrameEventResponses {
  "frame.tab": number;
  "frame.lookup": string | null;
  "frame.confirmed": null;
  "frame.controls_changed": null;
  "frame.step": null;
  "frame.revised": null;
  "frame.submitting": null;
  "frame.debugger_attach": null;
  "frame.resolve_profile": ResolveProfileResponse;
  "frame.field_chat": FieldChatResponse;
  "frame.revise_field": ReviseFieldResponse;
  "frame.draft": DraftedAnswer[];
  "frame.prep_accepted": null;
}

/** What the service worker tells the panel. */
export type WorkerEvent =
  | { kind: "tab.drafting"; tabId: number; applicationId: string; count: number; tab: TabForms }
  | { kind: "tab.changed"; tabId: number }
  | { kind: "tab.submitted"; tabId: number }
  | { kind: "tab.prep_ready"; tabId: number; pending: PendingPrepCapture };

/** A reply across extension messaging, which can't carry a thrown error. */
export type Reply<T> = { ok: true; value: T } | { ok: false; error: string };

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs a handler and hands its result or its error to `sendResponse`. */
export function respond<T>(work: Promise<T>, sendResponse: (reply: Reply<T>) => void): true {
  work.then(
    (value) => sendResponse({ ok: true, value }),
    (error: unknown) => sendResponse({ ok: false, error: errorText(error) }),
  );
  // Keeps the channel open until the work settles.
  return true;
}

export function unwrap<T>(reply: Reply<T> | undefined): T {
  if (!reply) {
    throw new Error("Nothing answered the request");
  }
  if (!reply.ok) {
    throw new Error(reply.error);
  }
  return reply.value;
}

/** Asks the service worker to act on a tab. */
export async function askWorker<K extends PanelRequest["kind"]>(
  request: Extract<PanelRequest, { kind: K }>,
): Promise<PanelResponses[K]> {
  return unwrap(await chrome.runtime.sendMessage<PanelRequest, Reply<PanelResponses[K]>>(request));
}

/** Tells the extension something from a frame, and waits for the service worker's answer. */
export async function tellExtension<K extends FrameEvent["kind"]>(
  event: Extract<FrameEvent, { kind: K }>,
): Promise<FrameEventResponses[K]> {
  return unwrap(await chrome.runtime.sendMessage<FrameEvent, Reply<FrameEventResponses[K]>>(event));
}

export function base64FromBytes(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function bytesFromBase64(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}
