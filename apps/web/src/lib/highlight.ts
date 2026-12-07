import type {
  KeywordCategory,
  KeywordImportance,
  KeywordMatchKind,
  KeywordSpan,
} from "@nightswatch/shared";

export type HighlightSegment =
  | {
      kind: "plain";
      key: string;
      text: string;
    }
  | {
      kind: "keyword";
      key: string;
      spanId: string;
      matchKind: KeywordMatchKind;
      category: KeywordCategory;
      importance: KeywordImportance;
      text: string;
    };

export function buildHighlightSegments(
  description: string,
  spans: readonly KeywordSpan[],
): HighlightSegment[] {
  if (description.length === 0) {
    return [];
  }

  const normalized = spans
    .filter((span) => span.startOffset < description.length && span.endOffset > 0)
    .map((span) => ({
      ...span,
      startOffset: Math.max(0, span.startOffset),
      endOffset: Math.min(description.length, span.endOffset),
    }))
    .filter((span) => span.endOffset > span.startOffset)
    .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);

  const segments: HighlightSegment[] = [];
  let cursor = 0;

  for (const span of normalized) {
    if (span.startOffset < cursor) {
      continue;
    }

    if (span.startOffset > cursor) {
      segments.push({
        kind: "plain",
        key: `plain-${cursor}-${span.startOffset}`,
        text: description.slice(cursor, span.startOffset),
      });
    }

    segments.push({
      kind: "keyword",
      key: `span-${span.id}-${span.startOffset}-${span.endOffset}`,
      spanId: span.id,
      matchKind: span.kind,
      category: span.category,
      importance: span.importance,
      text: description.slice(span.startOffset, span.endOffset),
    });

    cursor = span.endOffset;
  }

  if (cursor < description.length) {
    segments.push({
      kind: "plain",
      key: `plain-${cursor}-${description.length}`,
      text: description.slice(cursor),
    });
  }

  return segments;
}
