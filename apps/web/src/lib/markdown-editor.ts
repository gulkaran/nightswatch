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
