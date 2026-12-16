import { describe, expect, it } from "vitest";
import {
  canRedo,
  canUndo,
  createHistory,
  pushDiscreteChange,
  pushTypingChange,
  redoHistory,
  undoHistory,
} from "./markdown-editor";

describe("markdown-editor history", () => {
  it("coalesces rapid typing and splits on coalesce timeout with selection restoration", () => {
    let history = createHistory("hello");
    expect(canUndo(history)).toBe(false);
    expect(canRedo(history)).toBe(false);

    history = pushTypingChange(
      history,
      { value: "hello ", selectionStart: 6, selectionEnd: 6 },
      1000,
    );
    history = pushTypingChange(
      history,
      { value: "hello w", selectionStart: 7, selectionEnd: 7 },
      1100,
    );
    history = pushTypingChange(
      history,
      { value: "hello wo", selectionStart: 8, selectionEnd: 8 },
      1200,
    );
    expect(canUndo(history)).toBe(true);

    history = pushTypingChange(
      history,
      { value: "hello wor", selectionStart: 9, selectionEnd: 9 },
      2500,
    );

    history = undoHistory(history);
    expect(history.present).toEqual({ value: "hello wo", selectionStart: 8, selectionEnd: 8 });
    expect(canUndo(history)).toBe(true);
    expect(canRedo(history)).toBe(true);

    history = undoHistory(history);
    expect(history.present).toEqual({ value: "hello", selectionStart: 5, selectionEnd: 5 });
    expect(canUndo(history)).toBe(false);

    history = redoHistory(history);
    expect(history.present).toEqual({ value: "hello wo", selectionStart: 8, selectionEnd: 8 });

    history = redoHistory(history);
    expect(history.present).toEqual({ value: "hello wor", selectionStart: 9, selectionEnd: 9 });
    expect(canRedo(history)).toBe(false);
  });

  it("records discrete formatting edits separately and clears redo stack on new edit", () => {
    let history = createHistory("bold me");
    history = pushDiscreteChange(history, {
      value: "**bold** me",
      selectionStart: 2,
      selectionEnd: 6,
    });
    expect(history.present).toEqual({
      value: "**bold** me",
      selectionStart: 2,
      selectionEnd: 6,
    });

    history = undoHistory(history);
    expect(history.present).toEqual({ value: "bold me", selectionStart: 7, selectionEnd: 7 });
    expect(canRedo(history)).toBe(true);

    history = pushTypingChange(
      history,
      { value: "bold me!", selectionStart: 8, selectionEnd: 8 },
      2000,
    );
    expect(canRedo(history)).toBe(false);
  });
});
