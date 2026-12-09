import { describe, expect, it } from "vitest";
import {
  canRedo,
  canUndo,
  continueListOnEnter,
  createHistory,
  indentLines,
  pushDiscreteChange,
  pushTypingChange,
  redoHistory,
  toggleInlineWrap,
  toggleLinePrefix,
  undoHistory,
} from "./markdown-editor";

describe("markdown-editor history", () => {
  it("coalesces rapid typing and undoes/redoes with selection restoration", () => {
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

    expect(history.past).toHaveLength(1);
    expect(canUndo(history)).toBe(true);

    history = pushTypingChange(
      history,
      { value: "hello world", selectionStart: 11, selectionEnd: 11 },
      2500,
    );
    expect(history.past).toHaveLength(2);

    history = undoHistory(history);
    expect(history.present).toEqual({ value: "hello wo", selectionStart: 8, selectionEnd: 8 });
    expect(canRedo(history)).toBe(true);

    history = undoHistory(history);
    expect(history.present.value).toBe("hello");

    history = redoHistory(history);
    expect(history.present.value).toBe("hello wo");
  });

  it("records discrete formatting edits separately and clears redo stack on new edit", () => {
    let history = createHistory("bold me");
    const wrapped = toggleInlineWrap(
      { value: "bold me", selectionStart: 0, selectionEnd: 4 },
      "**",
    );
    history = pushDiscreteChange(history, wrapped);
    expect(history.present.value).toBe("**bold** me");

    history = undoHistory(history);
    expect(history.present.value).toBe("bold me");
    expect(canRedo(history)).toBe(true);

    history = pushTypingChange(
      history,
      { value: "bold me!", selectionStart: 8, selectionEnd: 8 },
      2000,
    );
    expect(canRedo(history)).toBe(false);
  });
});

describe("markdown-editor formatting transforms", () => {
  it("toggles bold, italic, and inline code around selection and unwraps cleanly", () => {
    const bolded = toggleInlineWrap(
      { value: "keep metrics exact", selectionStart: 5, selectionEnd: 12 },
      "**",
    );
    expect(bolded).toEqual({
      value: "keep **metrics** exact",
      selectionStart: 7,
      selectionEnd: 14,
    });

    const unbolded = toggleInlineWrap(bolded, "**");
    expect(unbolded).toEqual({
      value: "keep metrics exact",
      selectionStart: 5,
      selectionEnd: 12,
    });

    const italic = toggleInlineWrap(
      { value: "good slot", selectionStart: 5, selectionEnd: 9 },
      "*",
    );
    expect(italic.value).toBe("good *slot*");

    const code = toggleInlineWrap(
      { value: "call resume_validate", selectionStart: 5, selectionEnd: 20 },
      "`",
    );
    expect(code.value).toBe("call `resume_validate`");
  });

  it("wraps the word under a collapsed cursor or inserts an empty marker pair", () => {
    const wordWrapped = toggleInlineWrap(
      { value: "hello world", selectionStart: 7, selectionEnd: 7 },
      "**",
    );
    expect(wordWrapped).toEqual({
      value: "hello **world**",
      selectionStart: 8,
      selectionEnd: 13,
    });

    const emptyPair = toggleInlineWrap(
      { value: "hello ", selectionStart: 6, selectionEnd: 6 },
      "**",
    );
    expect(emptyPair).toEqual({
      value: "hello ****",
      selectionStart: 8,
      selectionEnd: 8,
    });

    const unwrappedEmpty = toggleInlineWrap(emptyPair, "**");
    expect(unwrappedEmpty).toEqual({
      value: "hello ",
      selectionStart: 6,
      selectionEnd: 6,
    });
  });

  it("toggles bullet, ordered, and heading line prefixes", () => {
    const bulleted = toggleLinePrefix(
      { value: "first\nsecond", selectionStart: 0, selectionEnd: 12 },
      "bullet",
    );
    expect(bulleted.value).toBe("- first\n- second");

    const unbulleted = toggleLinePrefix(bulleted, "bullet");
    expect(unbulleted.value).toBe("first\nsecond");

    const ordered = toggleLinePrefix(
      { value: "first\nsecond", selectionStart: 0, selectionEnd: 12 },
      "ordered",
    );
    expect(ordered.value).toBe("1. first\n2. second");

    const h2 = toggleLinePrefix({ value: "Rules", selectionStart: 2, selectionEnd: 2 }, "heading");
    expect(h2.value).toBe("## Rules");
    const h3 = toggleLinePrefix(h2, "heading");
    expect(h3.value).toBe("### Rules");
    const plain = toggleLinePrefix(h3, "heading");
    expect(plain.value).toBe("Rules");
  });

  it("indents and outdents selected lines by two spaces", () => {
    const indented = indentLines(
      { value: "- one\n- two", selectionStart: 0, selectionEnd: 11 },
      "indent",
    );
    expect(indented.value).toBe("  - one\n  - two");

    const outdented = indentLines(indented, "outdent");
    expect(outdented.value).toBe("- one\n- two");
  });

  it("continues bullet and numbered lists on Enter and exits on empty item", () => {
    const nextBullet = continueListOnEnter({
      value: "- first item",
      selectionStart: 12,
      selectionEnd: 12,
    });
    expect(nextBullet).toEqual({
      value: "- first item\n- ",
      selectionStart: 15,
      selectionEnd: 15,
    });

    const exitedBullet = continueListOnEnter({
      value: "- first item\n- ",
      selectionStart: 15,
      selectionEnd: 15,
    });
    expect(exitedBullet).toEqual({
      value: "- first item\n",
      selectionStart: 13,
      selectionEnd: 13,
    });

    const nextOrdered = continueListOnEnter({
      value: "2. second step",
      selectionStart: 14,
      selectionEnd: 14,
    });
    expect(nextOrdered).toEqual({
      value: "2. second step\n3. ",
      selectionStart: 18,
      selectionEnd: 18,
    });

    expect(continueListOnEnter({ value: "plain text", selectionStart: 10, selectionEnd: 10 })).toBe(
      null,
    );
  });
});
