import {
  type ExtractedKeyword,
  type KeywordMatchKind,
  type KeywordSpan,
  KeywordSpanSchema,
} from "@nightswatch/shared";

const KIND_PRIORITY: Record<KeywordMatchKind, number> = {
  matched: 0,
  stretch: 1,
  missing: 2,
  extracted: 3,
};

interface CandidateSpan {
  text: string;
  kind: KeywordMatchKind;
  startOffset: number;
  endOffset: number;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findSpanRange(
  description: string,
  query: string,
): { startOffset: number; endOffset: number } | null {
  const exactIndex = description.indexOf(query);
  if (exactIndex !== -1) {
    return {
      startOffset: exactIndex,
      endOffset: exactIndex + query.length,
    };
  }

  const match = new RegExp(escapeRegExp(query), "i").exec(description);
  if (!match || match[0].length === 0) {
    return null;
  }

  return {
    startOffset: match.index,
    endOffset: match.index + match[0].length,
  };
}

function overlaps(a: CandidateSpan, b: CandidateSpan): boolean {
  return a.startOffset < b.endOffset && b.startOffset < a.endOffset;
}

function compareCandidatePriority(a: CandidateSpan, b: CandidateSpan): number {
  const lengthDiff = b.endOffset - b.startOffset - (a.endOffset - a.startOffset);
  if (lengthDiff !== 0) {
    return lengthDiff;
  }

  const startDiff = a.startOffset - b.startOffset;
  if (startDiff !== 0) {
    return startDiff;
  }

  return KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind];
}

export function locateKeywordSpans(
  description: string,
  extracted: readonly (string | ExtractedKeyword)[],
  idPrefix = "kw",
): KeywordSpan[] {
  if (description.length === 0 || extracted.length === 0) {
    return [];
  }

  const candidates: CandidateSpan[] = [];

  for (const item of extracted) {
    const query = (typeof item === "string" ? item : item.text).trim();
    const kind: KeywordMatchKind = typeof item === "string" ? "extracted" : item.kind;
    if (query.length === 0) {
      continue;
    }

    const range = findSpanRange(description, query);
    if (!range) {
      continue;
    }

    const verbatimText = description.slice(range.startOffset, range.endOffset);
    if (verbatimText.length === 0) {
      continue;
    }

    candidates.push({
      text: verbatimText,
      kind,
      startOffset: range.startOffset,
      endOffset: range.endOffset,
    });
  }

  candidates.sort(compareCandidatePriority);

  const selected: CandidateSpan[] = [];
  for (const candidate of candidates) {
    if (selected.some((existing) => overlaps(existing, candidate))) {
      continue;
    }
    selected.push(candidate);
  }

  selected.sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);

  const resolvedPrefix = idPrefix.trim().length > 0 ? idPrefix.trim() : "kw";

  return selected.map((span, index) =>
    KeywordSpanSchema.parse({
      id: `${resolvedPrefix}-${index + 1}`,
      text: span.text,
      kind: span.kind,
      startOffset: span.startOffset,
      endOffset: span.endOffset,
    }),
  );
}
