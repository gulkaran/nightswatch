import {
  RESUME_CHAT_ATTACHMENT_MAX_CHARS,
  RESUME_CHAT_MAX_ATTACHMENTS,
  type ResumeChatAttachment,
  type TailorTraceSnapshot,
} from "@nightswatch/shared";

/** The turn the composer is working on. Committed turns live on the application detail. */
export type ComposerTurn =
  | { kind: "idle" }
  | {
      kind: "running";
      instruction: string;
      attachments: ResumeChatAttachment[];
      startedAt: number;
      trace: TailorTraceSnapshot | null;
    }
  | { kind: "failed"; instruction: string; error: string };

export type ComposerPanel = "expanded" | "collapsed";

export interface ComposerState {
  turn: ComposerTurn;
  panel: ComposerPanel;
  /** What the user is typing for the next turn. */
  draft: string;
  /** Files attached to the next turn. */
  attachments: ResumeChatAttachment[];
}

export type ComposerAction =
  | { type: "draft_changed"; draft: string }
  | { type: "attachment_added"; attachment: ResumeChatAttachment }
  | { type: "attachment_removed"; index: number }
  | { type: "submitted"; startedAt: number }
  | {
      type: "resumed";
      instruction: string;
      attachments: ResumeChatAttachment[];
      startedAt: number;
    }
  | { type: "progress"; trace: TailorTraceSnapshot }
  | { type: "succeeded" }
  | { type: "failed"; error: string }
  | { type: "expand" }
  | { type: "collapse" };

export const initialComposerState: ComposerState = {
  turn: { kind: "idle" },
  panel: "collapsed",
  draft: "",
  attachments: [],
};

export function canSubmit(state: ComposerState): boolean {
  return state.turn.kind !== "running" && state.draft.trim().length > 0;
}

export function composerReducer(state: ComposerState, action: ComposerAction): ComposerState {
  switch (action.type) {
    case "draft_changed":
      return { ...state, draft: action.draft };
    case "attachment_added":
      return state.attachments.length >= RESUME_CHAT_MAX_ATTACHMENTS
        ? state
        : { ...state, attachments: [...state.attachments, action.attachment] };
    case "attachment_removed":
      return { ...state, attachments: state.attachments.filter((_, i) => i !== action.index) };
    case "submitted":
      if (!canSubmit(state)) {
        return state;
      }
      return {
        turn: {
          kind: "running",
          instruction: state.draft.trim(),
          attachments: state.attachments,
          startedAt: action.startedAt,
          trace: null,
        },
        panel: "expanded",
        draft: "",
        attachments: [],
      };
    case "resumed":
      // A turn sent before the composer remounted is still in flight.
      if (state.turn.kind === "running") {
        return state;
      }
      return {
        ...state,
        turn: {
          kind: "running",
          instruction: action.instruction,
          attachments: action.attachments,
          startedAt: action.startedAt,
          trace: null,
        },
        panel: "expanded",
      };
    case "progress":
      return state.turn.kind === "running"
        ? { ...state, turn: { ...state.turn, trace: action.trace } }
        : state;
    case "succeeded":
      // Open the panel on the reply: the user may have collapsed it, or left the page, mid-turn.
      return state.turn.kind === "running"
        ? { ...state, turn: { kind: "idle" }, panel: "expanded" }
        : state;
    case "failed":
      if (state.turn.kind !== "running") {
        return state;
      }
      // Give the instruction back so the user can retry or reword it.
      return {
        turn: { kind: "failed", instruction: state.turn.instruction, error: action.error },
        panel: "expanded",
        draft: state.turn.instruction,
        attachments: state.turn.attachments,
      };
    case "expand":
      return { ...state, panel: "expanded" };
    case "collapse":
      return { ...state, panel: "collapsed" };
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

export const ATTACHMENT_EXTENSIONS = [".txt", ".md", ".tex", ".json"] as const;

/** Checks a picked file against the composer's attachment rules. */
export function parseAttachment(
  name: string,
  text: string,
  attachedCount: number,
): { ok: true; attachment: ResumeChatAttachment } | { ok: false; error: string } {
  if (attachedCount >= RESUME_CHAT_MAX_ATTACHMENTS) {
    return { ok: false, error: `Attach at most ${RESUME_CHAT_MAX_ATTACHMENTS} files.` };
  }
  const lower = name.toLowerCase();
  if (!ATTACHMENT_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    return { ok: false, error: `${name} is not a .txt, .md, .tex, or .json file.` };
  }
  if (text.length > RESUME_CHAT_ATTACHMENT_MAX_CHARS) {
    return {
      ok: false,
      error: `${name} is over ${RESUME_CHAT_ATTACHMENT_MAX_CHARS.toLocaleString("en-US")} characters.`,
    };
  }
  return { ok: true, attachment: { name, text } };
}
