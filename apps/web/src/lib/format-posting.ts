import { type HighlightSegment, buildHighlightSegments } from "@/lib/highlight";
import type { KeywordSpan } from "@nightswatch/shared";

export interface PostingTextRange {
  text: string;
  startOffset: number;
  endOffset: number;
  segments: HighlightSegment[];
}

export type PostingBlock =
  | {
      kind: "heading";
      key: string;
      content: PostingTextRange;
    }
  | {
      kind: "list";
      key: string;
      items: PostingTextRange[];
    }
  | {
      kind: "paragraph";
      key: string;
      content: PostingTextRange;
    };

const MARKDOWN_HEADING_PATTERN = /^#{1,6}\s+(.*)$/;
const BULLET_LINE_PATTERN = /^(\s*(?:[-*•–])\s+)(.*)$/;

interface RawLine {
  text: string;
  startOffset: number;
  endOffset: number;
}

function splitLinesWithOffsets(input: string): RawLine[] {
  const lines: RawLine[] = [];
  let offset = 0;

  while (offset <= input.length) {
    const newlineIdx = input.indexOf("\n", offset);
    if (newlineIdx === -1) {
      lines.push({
        text: input.slice(offset),
        startOffset: offset,
        endOffset: input.length,
      });
      break;
    }

    lines.push({
      text: input.slice(offset, newlineIdx),
      startOffset: offset,
      endOffset: newlineIdx,
    });
    offset = newlineIdx + 1;
  }

  return lines;
}

function sliceSpansForRange(
  spans: readonly KeywordSpan[],
  startOffset: number,
  endOffset: number,
): KeywordSpan[] {
  const sliced: KeywordSpan[] = [];
  for (const span of spans) {
    if (span.endOffset <= startOffset || span.startOffset >= endOffset) {
      continue;
    }
    const localStart = Math.max(0, span.startOffset - startOffset);
    const localEnd = Math.min(endOffset - startOffset, span.endOffset - startOffset);
    if (localEnd > localStart) {
      sliced.push({
        ...span,
        startOffset: localStart,
        endOffset: localEnd,
      });
    }
  }
  return sliced;
}

function buildRange(
  description: string,
  startOffset: number,
  endOffset: number,
  spans: readonly KeywordSpan[],
): PostingTextRange {
  const text = description.slice(startOffset, endOffset);
  const localSpans = sliceSpansForRange(spans, startOffset, endOffset);
  return {
    text,
    startOffset,
    endOffset,
    segments: buildHighlightSegments(text, localSpans),
  };
}

function isImplicitHeading(trimmed: string, hasFollowingContent: boolean): boolean {
  if (trimmed.length === 0 || trimmed.length > 80) {
    return false;
  }
  if (!hasFollowingContent && !trimmed.endsWith(":")) {
    return false;
  }
  if (BULLET_LINE_PATTERN.test(trimmed)) {
    return false;
  }
  // Sentences ending in period/exclamation/comma/semicolon are paragraphs, not headings.
  if (/[.!;,]$/.test(trimmed)) {
    return false;
  }
  // Must start with an uppercase letter or number (or emoji/symbol before an uppercase word).
  if (!/^[A-Z0-9]/.test(trimmed)) {
    return false;
  }
  // Avoid treating URLs or email addresses as headings.
  if (/https?:\/\/|@/.test(trimmed)) {
    return false;
  }
  // At most 10 words for an implicit heading.
  const wordCount = trimmed.split(/\s+/).length;
  return wordCount <= 10;
}

export function formatPostingBlocks(
  description: string,
  spans: readonly KeywordSpan[],
): PostingBlock[] {
  if (description.trim().length === 0) {
    return [];
  }

  const lines = splitLinesWithOffsets(description);
  const blocks: PostingBlock[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line) {
      break;
    }

    const trimmed = line.text.trim();
    if (trimmed.length === 0) {
      i += 1;
      continue;
    }

    // 1. Explicit Markdown heading (e.g. "## About the Role")
    const mdHeadingMatch = MARKDOWN_HEADING_PATTERN.exec(trimmed);
    if (mdHeadingMatch) {
      const headingText = mdHeadingMatch[1] ?? "";
      const leadingSpaces = line.text.indexOf(trimmed);
      const prefixLen = trimmed.length - headingText.length;
      const start = line.startOffset + leadingSpaces + prefixLen;
      const end = start + headingText.length;
      blocks.push({
        kind: "heading",
        key: `heading-${start}-${end}`,
        content: buildRange(description, start, end, spans),
      });
      i += 1;
      continue;
    }

    // 2. Bullet list (one or more consecutive bullet lines)
    if (BULLET_LINE_PATTERN.test(line.text)) {
      const items: PostingTextRange[] = [];
      const listStart = line.startOffset;

      while (i < lines.length) {
        const current = lines[i];
        if (!current) {
          break;
        }
        const bulletMatch = BULLET_LINE_PATTERN.exec(current.text);
        if (!bulletMatch) {
          break;
        }
        const prefix = bulletMatch[1] ?? "";
        const itemStart = current.startOffset + prefix.length;
        const itemEnd = current.endOffset;
        items.push(buildRange(description, itemStart, itemEnd, spans));
        i += 1;
      }

      blocks.push({
        kind: "list",
        key: `list-${listStart}-${items.length}`,
        items,
      });
      continue;
    }

    // 3. Collect consecutive non-empty, non-bullet, non-markdown-heading lines
    const groupStartIdx = i;
    while (i < lines.length) {
      const current = lines[i];
      if (!current) {
        break;
      }
      const currentTrimmed = current.text.trim();
      if (
        currentTrimmed.length === 0 ||
        BULLET_LINE_PATTERN.test(current.text) ||
        MARKDOWN_HEADING_PATTERN.test(currentTrimmed)
      ) {
        break;
      }
      i += 1;
    }

    const groupLines = lines.slice(groupStartIdx, i);
    const hasFollowingContent = lines.slice(i).some((nextLine) => nextLine.text.trim().length > 0);

    // If the group is a single standalone line that looks like a section header, render as heading.
    if (groupLines.length === 1) {
      const onlyLine = groupLines[0];
      if (onlyLine) {
        const onlyTrimmed = onlyLine.text.trim();
        const leadingSpaces = onlyLine.text.indexOf(onlyTrimmed);
        const start = onlyLine.startOffset + leadingSpaces;
        const end = start + onlyTrimmed.length;

        if (isImplicitHeading(onlyTrimmed, hasFollowingContent)) {
          blocks.push({
            kind: "heading",
            key: `heading-${start}-${end}`,
            content: buildRange(description, start, end, spans),
          });
          continue;
        }
      }
    }

    const firstLine = groupLines[0];
    const lastLine = groupLines[groupLines.length - 1];
    if (firstLine && lastLine) {
      const start = firstLine.startOffset;
      const end = lastLine.endOffset;
      blocks.push({
        kind: "paragraph",
        key: `paragraph-${start}-${end}`,
        content: buildRange(description, start, end, spans),
      });
    }
  }

  return blocks;
}
