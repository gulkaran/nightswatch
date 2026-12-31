import {
  type AnswersChatProgressPhase,
  type CliProvider,
  RESUME_CHAT_MAX_ATTACHMENTS,
  type ResumeChatAttachment,
} from "@nightswatch/shared";

export interface TargetFieldRef {
  key: string;
  label: string;
}

export interface AnswersChatProgressSnapshot {
  phase: AnswersChatProgressPhase;
  provider: CliProvider;
  model: string | null;
}

export type AnswersComposerTurn =
  | { kind: "idle" }
  | {
      kind: "running";
      instruction: string;
      targetField: TargetFieldRef | null;
      attachments: ResumeChatAttachment[];
      startedAt: number;
      progress: AnswersChatProgressSnapshot | null;
    }
  | { kind: "failed"; instruction: string; error: string };

export type AnswersComposerPanel = "expanded" | "collapsed";

export interface AnswersComposerState {
  turn: AnswersComposerTurn;
  panel: AnswersComposerPanel;
  draft: string;
  attachments: ResumeChatAttachment[];
  targetField: TargetFieldRef | null;
}

export type AnswersComposerAction =
  | { type: "draft_changed"; draft: string }
  | { type: "attachment_added"; attachment: ResumeChatAttachment }
  | { type: "attachment_removed"; index: number }
  | { type: "target_field_set"; targetField: TargetFieldRef | null }
  | { type: "submitted"; startedAt: number }
  | {
      type: "resumed";
      instruction: string;
      targetField: TargetFieldRef | null;
      attachments: ResumeChatAttachment[];
      startedAt: number;
    }
  | { type: "progress"; progress: AnswersChatProgressSnapshot }
  | { type: "succeeded" }
  | { type: "failed"; error: string }
  | { type: "expand" }
  | { type: "collapse" };

export const initialAnswersComposerState: AnswersComposerState = {
  turn: { kind: "idle" },
  panel: "collapsed",
  draft: "",
  attachments: [],
  targetField: null,
};

export function canSubmitAnswers(state: AnswersComposerState): boolean {
  return state.turn.kind !== "running" && state.draft.trim().length > 0;
}

export function answersComposerReducer(
  state: AnswersComposerState,
  action: AnswersComposerAction,
): AnswersComposerState {
  switch (action.type) {
    case "draft_changed":
      return { ...state, draft: action.draft };
    case "attachment_added":
      return state.attachments.length >= RESUME_CHAT_MAX_ATTACHMENTS
        ? state
        : { ...state, attachments: [...state.attachments, action.attachment] };
    case "attachment_removed":
      return { ...state, attachments: state.attachments.filter((_, i) => i !== action.index) };
    case "target_field_set":
      return { ...state, targetField: action.targetField };
    case "submitted":
      if (!canSubmitAnswers(state)) {
        return state;
      }
      return {
        turn: {
          kind: "running",
          instruction: state.draft.trim(),
          targetField: state.targetField,
          attachments: state.attachments,
          startedAt: action.startedAt,
          progress: null,
        },
        panel: "expanded",
        draft: "",
        attachments: [],
        targetField: state.targetField,
      };
    case "resumed":
      if (state.turn.kind === "running") {
        return state;
      }
      return {
        ...state,
        turn: {
          kind: "running",
          instruction: action.instruction,
          targetField: action.targetField,
          attachments: action.attachments,
          startedAt: action.startedAt,
          progress: null,
        },
        panel: "expanded",
      };
    case "progress":
      return state.turn.kind === "running"
        ? { ...state, turn: { ...state.turn, progress: action.progress } }
        : state;
    case "succeeded":
      return state.turn.kind === "running"
        ? { ...state, turn: { kind: "idle" }, panel: "expanded" }
        : state;
    case "failed":
      if (state.turn.kind !== "running") {
        return state;
      }
      return {
        turn: { kind: "failed", instruction: state.turn.instruction, error: action.error },
        panel: "expanded",
        draft: state.turn.instruction,
        attachments: state.turn.attachments,
        targetField: state.turn.targetField,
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
