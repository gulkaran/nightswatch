import type { TailorTraceSnapshot } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  type ComposerState,
  composerReducer,
  initialComposerState,
  parseAttachment,
} from "./composer-state";

const notes = { name: "notes.md", text: "Led the offline sync rewrite." };

function typed(draft: string): ComposerState {
  return composerReducer(initialComposerState, { type: "draft_changed", draft });
}

function running(): ComposerState {
  const withFile = composerReducer(typed("  Tighten the second bullet. "), {
    type: "attachment_added",
    attachment: notes,
  });
  return composerReducer(withFile, { type: "submitted", startedAt: 1_000 });
}

const trace = { runId: "chat-1", status: "running", spans: [] } as unknown as TailorTraceSnapshot;

describe("composerReducer", () => {
  it("sends the trimmed draft and its files as a running turn and opens the panel", () => {
    expect(running()).toEqual({
      turn: {
        kind: "running",
        instruction: "Tighten the second bullet.",
        attachments: [notes],
        startedAt: 1_000,
        trace: null,
      },
      panel: "expanded",
      draft: "",
      attachments: [],
    });
  });

  it("refuses a blank draft and a second send while a turn runs", () => {
    expect(composerReducer(typed("   "), { type: "submitted", startedAt: 1 })).toEqual(
      typed("   "),
    );
    const busy = composerReducer(running(), { type: "draft_changed", draft: "Another edit" });
    expect(composerReducer(busy, { type: "submitted", startedAt: 2 })).toBe(busy);
  });

  it("routes live traces to the running turn only", () => {
    const withTrace = composerReducer(running(), { type: "progress", trace });
    expect(withTrace.turn).toMatchObject({ kind: "running", trace });
    expect(composerReducer(initialComposerState, { type: "progress", trace })).toBe(
      initialComposerState,
    );
  });

  it("returns to idle and opens the panel on the reply when the turn commits", () => {
    const collapsed = composerReducer(running(), { type: "collapse" });
    const committed = composerReducer(collapsed, { type: "succeeded" });
    expect(committed.turn).toEqual({ kind: "idle" });
    expect(committed.panel).toBe("expanded");
  });

  it("shows a failure and gives the instruction and its files back to retry", () => {
    const failed = composerReducer(running(), { type: "failed", error: "The resume changed." });
    expect(failed).toEqual({
      turn: {
        kind: "failed",
        instruction: "Tighten the second bullet.",
        error: "The resume changed.",
      },
      panel: "expanded",
      draft: "Tighten the second bullet.",
      attachments: [notes],
    });
    const retried = composerReducer(failed, { type: "submitted", startedAt: 5 });
    expect(retried.turn).toMatchObject({
      kind: "running",
      instruction: "Tighten the second bullet.",
    });
  });

  it("caps attachments at three", () => {
    let state = initialComposerState;
    for (let i = 0; i < 4; i += 1) {
      state = composerReducer(state, {
        type: "attachment_added",
        attachment: { name: `${i}.txt`, text: "" },
      });
    }
    expect(state.attachments.map((file) => file.name)).toEqual(["0.txt", "1.txt", "2.txt"]);
  });

  it("collapses and expands the panel without touching the turn", () => {
    const collapsed = composerReducer(running(), { type: "collapse" });
    expect(collapsed.panel).toBe("collapsed");
    expect(collapsed.turn.kind).toBe("running");
    expect(composerReducer(collapsed, { type: "expand" }).panel).toBe("expanded");
  });
});

describe("parseAttachment", () => {
  it("accepts plain text files up to 20,000 characters", () => {
    expect(parseAttachment("notes.md", "x".repeat(20_000), 0)).toEqual({
      ok: true,
      attachment: { name: "notes.md", text: "x".repeat(20_000) },
    });
  });

  it("rejects a fourth file, other file types, and long files", () => {
    expect(parseAttachment("a.txt", "", 3).ok).toBe(false);
    expect(parseAttachment("resume.pdf", "", 0).ok).toBe(false);
    expect(parseAttachment("long.tex", "x".repeat(20_001), 0).ok).toBe(false);
  });
});
