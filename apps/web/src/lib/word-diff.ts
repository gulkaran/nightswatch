export type WordDiffSegmentKind = "equal" | "removed" | "added";

export interface WordDiffSegment {
  kind: WordDiffSegmentKind;
  text: string;
}

export type SmartWordDiff =
  | {
      mode: "inline";
      segments: WordDiffSegment[];
    }
  | {
      mode: "split";
      before: string;
      after: string;
    };

const TOKEN_PATTERN = /[A-Za-z0-9]+(?:['’.-][A-Za-z0-9]+)*\+?|[^\sA-Za-z0-9]+|\s+/g;

function tokenize(text: string): string[] {
  return text.match(TOKEN_PATTERN) ?? [];
}

function isWhitespace(token: string): boolean {
  return /^\s+$/.test(token);
}

function computeLcsOps(beforeTokens: string[], afterTokens: string[]): WordDiffSegment[] {
  const m = beforeTokens.length;
  const n = afterTokens.length;

  // Guard against pathological inputs with huge token counts.
  if (m * n > 250_000) {
    return [
      { kind: "removed", text: beforeTokens.join("") },
      { kind: "added", text: afterTokens.join("") },
    ];
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (!row || !nextRow) {
      continue;
    }
    for (let j = n - 1; j >= 0; j -= 1) {
      if (beforeTokens[i] === afterTokens[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const raw: WordDiffSegment[] = [];
  let i = 0;
  let j = 0;

  while (i < m && j < n) {
    const beforeToken = beforeTokens[i] ?? "";
    const afterToken = afterTokens[j] ?? "";
    if (beforeToken === afterToken) {
      raw.push({ kind: "equal", text: beforeToken });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      raw.push({ kind: "removed", text: beforeToken });
      i += 1;
    } else {
      raw.push({ kind: "added", text: afterToken });
      j += 1;
    }
  }

  while (i < m) {
    raw.push({ kind: "removed", text: beforeTokens[i] ?? "" });
    i += 1;
  }

  while (j < n) {
    raw.push({ kind: "added", text: afterTokens[j] ?? "" });
    j += 1;
  }

  return mergeSegments(raw);
}

function mergeSegments(segments: WordDiffSegment[]): WordDiffSegment[] {
  const merged: WordDiffSegment[] = [];
  for (const segment of segments) {
    if (segment.text.length === 0) {
      continue;
    }
    const last = merged[merged.length - 1];
    if (last && last.kind === segment.kind) {
      last.text += segment.text;
    } else {
      merged.push({ ...segment });
    }
  }
  return merged;
}

const INLINE_SIMILARITY_THRESHOLD = 0.25;

export function computeSmartWordDiff(rawBefore: string, rawAfter: string): SmartWordDiff {
  const before = rawBefore.trim();
  const after = rawAfter.trim();

  if (before.length === 0 || after.length === 0) {
    return { mode: "split", before, after };
  }

  if (before === after) {
    return {
      mode: "inline",
      segments: [{ kind: "equal", text: after }],
    };
  }

  const beforeTokens = tokenize(before);
  const afterTokens = tokenize(after);
  const segments = computeLcsOps(beforeTokens, afterTokens);

  let unchangedWordChars = 0;
  for (const segment of segments) {
    if (segment.kind === "equal") {
      for (const token of tokenize(segment.text)) {
        if (!isWhitespace(token)) {
          unchangedWordChars += token.length;
        }
      }
    }
  }

  const beforeWordChars = beforeTokens
    .filter((token) => !isWhitespace(token))
    .reduce((sum, token) => sum + token.length, 0);
  const afterWordChars = afterTokens
    .filter((token) => !isWhitespace(token))
    .reduce((sum, token) => sum + token.length, 0);
  const maxWordChars = Math.max(beforeWordChars, afterWordChars, 1);
  const similarity = unchangedWordChars / maxWordChars;

  if (similarity < INLINE_SIMILARITY_THRESHOLD) {
    return { mode: "split", before, after };
  }

  return { mode: "inline", segments };
}
