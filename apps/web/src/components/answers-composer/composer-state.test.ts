import { describe, expect, it } from "vitest";
import {
  answersComposerReducer,
  canSubmitAnswers,
  initialAnswersComposerState,
} from "./composer-state";

describe("answersComposerReducer", () => {
  it("tracks draft, target field, progress, success, and restores input on failure", () => {
    let state = initialAnswersComposerState;
    expect(canSubmitAnswers(state)).toBe(false);

    state = answersComposerReducer(state, {
      type: "target_field_set",
      targetField: { key: "why_us", label: "Why us?" },
    });
    state = answersComposerReducer(state, { type: "draft_changed", draft: "Make it punchier" });
    expect(canSubmitAnswers(state)).toBe(true);

    state = answersComposerReducer(state, { type: "submitted", startedAt: 1000 });
    expect(state.panel).toBe("expanded");
    expect(state.draft).toBe("");
    expect(state.turn.kind).toBe("running");
    expect(canSubmitAnswers(state)).toBe(false);

    state = answersComposerReducer(state, {
      type: "progress",
      progress: { phase: "editing", provider: "claude", model: "claude-sonnet-4-6" },
    });
    expect(state.turn.kind === "running" && state.turn.progress?.phase).toBe("editing");

    const failed = answersComposerReducer(state, { type: "failed", error: "Timed out" });
    expect(failed.turn).toEqual({
      kind: "failed",
      instruction: "Make it punchier",
      error: "Timed out",
    });
    expect(failed.draft).toBe("Make it punchier");
    expect(failed.targetField).toEqual({ key: "why_us", label: "Why us?" });

    const succeeded = answersComposerReducer(state, { type: "succeeded" });
    expect(succeeded.turn).toEqual({ kind: "idle" });
    expect(succeeded.panel).toBe("expanded");
  });
});
