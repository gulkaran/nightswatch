export interface EditorSnapshot {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export interface EditorHistory {
  readonly past: readonly EditorSnapshot[];
  readonly present: EditorSnapshot;
  readonly future: readonly EditorSnapshot[];
  readonly lastTypedAt: number;
}

const MAX_HISTORY_ENTRIES = 120;
const DEFAULT_COALESCE_MS = 450;

export function createHistory(value: string): EditorHistory {
  return {
    past: [],
    present: { value, selectionStart: value.length, selectionEnd: value.length },
    future: [],
    lastTypedAt: 0,
  };
}

export function canUndo(history: EditorHistory): boolean {
  return history.past.length > 0;
}

export function canRedo(history: EditorHistory): boolean {
  return history.future.length > 0;
}

export function pushTypingChange(
  history: EditorHistory,
  next: EditorSnapshot,
  now = Date.now(),
  coalesceMs = DEFAULT_COALESCE_MS,
): EditorHistory {
  if (next.value === history.present.value) {
    return {
      ...history,
      present: next,
    };
  }

  const prev = history.present;
  const deltaLen = Math.abs(next.value.length - prev.value.length);
  const insertedNewline =
    next.value.length > prev.value.length &&
    next.value.slice(prev.selectionStart, next.selectionEnd).includes("\n");
  const isRapidSmallEdit =
    history.past.length > 0 &&
    history.lastTypedAt > 0 &&
    now - history.lastTypedAt <= coalesceMs &&
    deltaLen <= 2 &&
    !insertedNewline;

  if (isRapidSmallEdit) {
    return {
      past: history.past,
      present: next,
      future: [],
      lastTypedAt: now,
    };
  }

  const nextPast = [...history.past, prev];
  return {
    past: nextPast.length > MAX_HISTORY_ENTRIES ? nextPast.slice(-MAX_HISTORY_ENTRIES) : nextPast,
    present: next,
    future: [],
    lastTypedAt: now,
  };
}

export function pushDiscreteChange(history: EditorHistory, next: EditorSnapshot): EditorHistory {
  if (next.value === history.present.value) {
    return {
      ...history,
      present: next,
    };
  }

  const nextPast = [...history.past, history.present];
  return {
    past: nextPast.length > MAX_HISTORY_ENTRIES ? nextPast.slice(-MAX_HISTORY_ENTRIES) : nextPast,
    present: next,
    future: [],
    lastTypedAt: 0,
  };
}

export function undoHistory(history: EditorHistory): EditorHistory {
  if (history.past.length === 0) {
    return history;
  }
  const previous = history.past[history.past.length - 1];
  if (!previous) {
    return history;
  }
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, MAX_HISTORY_ENTRIES),
    lastTypedAt: 0,
  };
}

export function redoHistory(history: EditorHistory): EditorHistory {
  if (history.future.length === 0) {
    return history;
  }
  const [next, ...rest] = history.future;
  if (!next) {
    return history;
  }
  return {
    past: [...history.past, history.present].slice(-MAX_HISTORY_ENTRIES),
    present: next,
    future: rest,
    lastTypedAt: 0,
  };
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_-]/.test(ch);
}

/**
 * Toggles an inline Markdown delimiter (e.g. `**`, `*`, `` ` ``, `~~`) around the
 * current selection or word under the cursor.
 */
export function toggleInlineWrap(snapshot: EditorSnapshot, marker: string): EditorSnapshot {
  const { value } = snapshot;
  let start = snapshot.selectionStart;
  let end = snapshot.selectionEnd;
  const len = marker.length;

  // If collapsed inside an empty marker pair (e.g. `**|**`), unwrap it.
  if (
    start === end &&
    start >= len &&
    value.slice(start - len, start) === marker &&
    value.slice(end, end + len) === marker
  ) {
    const nextValue = value.slice(0, start - len) + value.slice(end + len);
    return {
      value: nextValue,
      selectionStart: start - len,
      selectionEnd: start - len,
    };
  }

  // If collapsed inside a word, expand to that word so Cmd+B on a word toggles it cleanly.
  if (start === end && (isWordChar(value[start - 1]) || isWordChar(value[start]))) {
    let wordStart = start;
    let wordEnd = end;
    while (wordStart > 0 && isWordChar(value[wordStart - 1])) {
      wordStart -= 1;
    }
    while (wordEnd < value.length && isWordChar(value[wordEnd])) {
      wordEnd += 1;
    }
    start = wordStart;
    end = wordEnd;
  }

  // Case 1: markers immediately outside selection -> unwrap
  if (
    start >= len &&
    value.slice(start - len, start) === marker &&
    value.slice(end, end + len) === marker &&
    !(
      marker === "*" &&
      value.slice(start - 2, start) === "**" &&
      value.slice(end, end + 2) === "**"
    )
  ) {
    const nextValue =
      value.slice(0, start - len) + value.slice(start, end) + value.slice(end + len);
    return {
      value: nextValue,
      selectionStart: start - len,
      selectionEnd: end - len,
    };
  }

  // Case 2: markers inside the selection itself -> unwrap
  const selected = value.slice(start, end);
  if (
    selected.length >= len * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker) &&
    !(marker === "*" && selected.startsWith("**") && selected.endsWith("**"))
  ) {
    const inner = selected.slice(len, -len);
    const nextValue = value.slice(0, start) + inner + value.slice(end);
    return {
      value: nextValue,
      selectionStart: start,
      selectionEnd: start + inner.length,
    };
  }

  // Case 3: wrap selection (or insert empty pair with cursor in the middle)
  const nextValue = value.slice(0, start) + marker + selected + marker + value.slice(end);
  return {
    value: nextValue,
    selectionStart: start + len,
    selectionEnd: end + len,
  };
}

function getSelectedLineRange(
  value: string,
  start: number,
  end: number,
): {
  lineStart: number;
  lineEnd: number;
} {
  const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const searchFrom = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const nextNewline = value.indexOf("\n", searchFrom);
  const lineEnd = nextNewline === -1 ? value.length : nextNewline;
  return { lineStart, lineEnd };
}

export function toggleLinePrefix(
  snapshot: EditorSnapshot,
  kind: "bullet" | "ordered" | "heading",
): EditorSnapshot {
  const { value, selectionStart, selectionEnd } = snapshot;
  const { lineStart, lineEnd } = getSelectedLineRange(value, selectionStart, selectionEnd);
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split("\n");

  let nextLines: string[];

  if (kind === "heading") {
    nextLines = lines.map((line) => {
      const match = /^(\s*)(#{1,3})\s+(.*)$/.exec(line);
      if (!match) {
        return line.trim().length === 0 ? line : `## ${line.trimStart()}`;
      }
      const [, indent = "", hashes = "##", rest = ""] = match;
      if (hashes === "#") return `${indent}## ${rest}`;
      if (hashes === "##") return `${indent}### ${rest}`;
      return `${indent}${rest}`;
    });
  } else if (kind === "bullet") {
    const nonEmpty = lines.filter((line) => line.trim().length > 0);
    const allBulleted = nonEmpty.length > 0 && nonEmpty.every((line) => /^\s*[-*]\s+/.test(line));
    nextLines = lines.map((line) => {
      if (line.trim().length === 0) return line;
      if (allBulleted) {
        return line.replace(/^(\s*)[-*]\s+/, "$1");
      }
      const stripped = line.replace(/^(\s*)\d+\.\s+/, "$1");
      return stripped.replace(/^(\s*)/, "$1- ");
    });
  } else {
    const nonEmpty = lines.filter((line) => line.trim().length > 0);
    const allOrdered = nonEmpty.length > 0 && nonEmpty.every((line) => /^\s*\d+\.\s+/.test(line));
    let index = 1;
    nextLines = lines.map((line) => {
      if (line.trim().length === 0) return line;
      if (allOrdered) {
        return line.replace(/^(\s*)\d+\.\s+/, "$1");
      }
      const stripped = line.replace(/^(\s*)[-*]\s+/, "$1");
      const numbered = stripped.replace(/^(\s*)/, `$1${index}. `);
      index += 1;
      return numbered;
    });
  }

  const nextBlock = nextLines.join("\n");
  const nextValue = value.slice(0, lineStart) + nextBlock + value.slice(lineEnd);
  const lengthDelta = nextBlock.length - block.length;

  if (selectionStart === selectionEnd && lines.length === 1) {
    const nextCursor = Math.max(lineStart, selectionStart + lengthDelta);
    return {
      value: nextValue,
      selectionStart: nextCursor,
      selectionEnd: nextCursor,
    };
  }

  return {
    value: nextValue,
    selectionStart: lineStart,
    selectionEnd: lineStart + nextBlock.length,
  };
}

export function indentLines(
  snapshot: EditorSnapshot,
  direction: "indent" | "outdent",
): EditorSnapshot {
  const { value, selectionStart, selectionEnd } = snapshot;
  const { lineStart, lineEnd } = getSelectedLineRange(value, selectionStart, selectionEnd);
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split("\n");

  let firstLineDelta = 0;
  let totalDelta = 0;

  const nextLines = lines.map((line, index) => {
    if (direction === "indent") {
      if (index === 0) firstLineDelta = 2;
      totalDelta += 2;
      return `  ${line}`;
    }
    if (line.startsWith("  ")) {
      if (index === 0) firstLineDelta = -2;
      totalDelta -= 2;
      return line.slice(2);
    }
    if (line.startsWith("\t") || line.startsWith(" ")) {
      if (index === 0) firstLineDelta = -1;
      totalDelta -= 1;
      return line.slice(1);
    }
    return line;
  });

  if (totalDelta === 0) {
    return snapshot;
  }

  const nextBlock = nextLines.join("\n");
  const nextValue = value.slice(0, lineStart) + nextBlock + value.slice(lineEnd);

  return {
    value: nextValue,
    selectionStart: Math.max(lineStart, selectionStart + firstLineDelta),
    selectionEnd: Math.max(lineStart, selectionEnd + totalDelta),
  };
}

/**
 * Automatically continues bullet or numbered lists when Enter is pressed on a list line,
 * or exits the list if the current item is empty. Returns `null` when default newline behavior should run.
 */
export function continueListOnEnter(snapshot: EditorSnapshot): EditorSnapshot | null {
  const { value, selectionStart, selectionEnd } = snapshot;
  if (selectionStart !== selectionEnd) {
    return null;
  }

  const lineStart = value.lastIndexOf("\n", Math.max(0, selectionStart - 1)) + 1;
  const currentLineBeforeCursor = value.slice(lineStart, selectionStart);
  const nextNewline = value.indexOf("\n", selectionStart);
  const lineEnd = nextNewline === -1 ? value.length : nextNewline;
  const fullLine = value.slice(lineStart, lineEnd);

  const bulletMatch = /^(\s*)([-*])\s(.*)$/.exec(fullLine);
  if (bulletMatch) {
    const [, indent = "", bullet = "-", content = ""] = bulletMatch;
    if (content.trim().length === 0 && currentLineBeforeCursor.trim().length <= 1) {
      const nextValue = value.slice(0, lineStart) + value.slice(lineEnd);
      return {
        value: nextValue,
        selectionStart: lineStart,
        selectionEnd: lineStart,
      };
    }
    const insertion = `\n${indent}${bullet} `;
    const nextValue = value.slice(0, selectionStart) + insertion + value.slice(selectionEnd);
    const nextCursor = selectionStart + insertion.length;
    return {
      value: nextValue,
      selectionStart: nextCursor,
      selectionEnd: nextCursor,
    };
  }

  const orderedMatch = /^(\s*)(\d+)\.\s(.*)$/.exec(fullLine);
  if (orderedMatch) {
    const [, indent = "", numStr = "1", content = ""] = orderedMatch;
    if (content.trim().length === 0 && /^\s*\d+\.\s*$/.test(currentLineBeforeCursor)) {
      const nextValue = value.slice(0, lineStart) + value.slice(lineEnd);
      return {
        value: nextValue,
        selectionStart: lineStart,
        selectionEnd: lineStart,
      };
    }
    const nextNum = Number.parseInt(numStr, 10) + 1;
    const insertion = `\n${indent}${nextNum}. `;
    const nextValue = value.slice(0, selectionStart) + insertion + value.slice(selectionEnd);
    const nextCursor = selectionStart + insertion.length;
    return {
      value: nextValue,
      selectionStart: nextCursor,
      selectionEnd: nextCursor,
    };
  }

  return null;
}
