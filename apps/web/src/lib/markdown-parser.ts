export type MarkdownInline =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "code"; readonly value: string }
  | { readonly type: "bold"; readonly children: readonly MarkdownInline[] }
  | { readonly type: "italic"; readonly children: readonly MarkdownInline[] }
  | { readonly type: "strike"; readonly children: readonly MarkdownInline[] }
  | { readonly type: "link"; readonly label: string; readonly href: string };

export interface MarkdownListItem {
  readonly inlines: readonly MarkdownInline[];
  readonly children: readonly MarkdownBlock[];
}

export type MarkdownBlock =
  | {
      readonly type: "heading";
      readonly level: 1 | 2 | 3 | 4;
      readonly inlines: readonly MarkdownInline[];
    }
  | { readonly type: "paragraph"; readonly inlines: readonly MarkdownInline[] }
  | {
      readonly type: "code_block";
      readonly language: string | null;
      readonly code: string;
      readonly unfenced?: boolean;
    }
  | { readonly type: "blockquote"; readonly blocks: readonly MarkdownBlock[] }
  | { readonly type: "hr" }
  | {
      readonly type: "list";
      readonly ordered: boolean;
      readonly items: readonly MarkdownListItem[];
    };

const SAFE_LINK_PROTOCOL = /^(https?:\/\/|mailto:)/i;

function isSafeHref(href: string): boolean {
  return SAFE_LINK_PROTOCOL.test(href.trim());
}

/**
 * Tokenizes inline Markdown into a safe AST.
 * Backtick code spans are matched first so LaTeX escapes like `\_` or `\&`
 * never trigger italic or emphasis parsing. Underscore italics require word
 * boundaries so snake_case identifiers like `resume_validate` remain plain text.
 */
export function parseInlineMarkdown(input: string): MarkdownInline[] {
  const nodes: MarkdownInline[] = [];
  let cursor = 0;

  const pushText = (text: string) => {
    if (text.length === 0) return;
    const last = nodes[nodes.length - 1];
    if (last && last.type === "text") {
      nodes[nodes.length - 1] = { type: "text", value: last.value + text };
    } else {
      nodes.push({ type: "text", value: text });
    }
  };

  while (cursor < input.length) {
    const rest = input.slice(cursor);

    // 1. Inline code: `...`
    if (rest.startsWith("`")) {
      const closeIdx = rest.indexOf("`", 1);
      if (closeIdx > 1) {
        nodes.push({ type: "code", value: rest.slice(1, closeIdx) });
        cursor += closeIdx + 1;
        continue;
      }
    }

    // 2. Bold: **...**
    if (rest.startsWith("**")) {
      const closeIdx = rest.indexOf("**", 2);
      if (closeIdx > 2) {
        nodes.push({
          type: "bold",
          children: parseInlineMarkdown(rest.slice(2, closeIdx)),
        });
        cursor += closeIdx + 2;
        continue;
      }
    }

    // 3. Strikethrough: ~~...~~
    if (rest.startsWith("~~")) {
      const closeIdx = rest.indexOf("~~", 2);
      if (closeIdx > 2) {
        nodes.push({
          type: "strike",
          children: parseInlineMarkdown(rest.slice(2, closeIdx)),
        });
        cursor += closeIdx + 2;
        continue;
      }
    }

    // 4. Link: [label](href)
    if (rest.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
      if (linkMatch) {
        const [full, label = "", href = ""] = linkMatch;
        if (isSafeHref(href)) {
          nodes.push({ type: "link", label, href });
        } else {
          pushText(full);
        }
        cursor += full.length;
        continue;
      }
    }

    // 5. Italic with asterisks: *...* (not starting with space)
    if (rest.startsWith("*") && !rest.startsWith("**") && rest.length > 2 && rest[1] !== " ") {
      const closeIdx = rest.indexOf("*", 1);
      if (closeIdx > 1 && rest[closeIdx - 1] !== " ") {
        nodes.push({
          type: "italic",
          children: parseInlineMarkdown(rest.slice(1, closeIdx)),
        });
        cursor += closeIdx + 1;
        continue;
      }
    }

    // 6. Italic with underscores: _..._ (word-bounded so snake_case stays literal)
    if (rest.startsWith("_") && rest.length > 2 && rest[1] !== " " && rest[1] !== "_") {
      const prevChar = cursor > 0 ? input[cursor - 1] : undefined;
      const validStart = prevChar === undefined || !/[A-Za-z0-9]/.test(prevChar);
      if (validStart) {
        const closeIdx = rest.indexOf("_", 1);
        const afterClose = closeIdx !== -1 ? rest[closeIdx + 1] : undefined;
        const validEnd = afterClose === undefined || !/[A-Za-z0-9]/.test(afterClose);
        if (closeIdx > 1 && rest[closeIdx - 1] !== " " && validEnd) {
          nodes.push({
            type: "italic",
            children: parseInlineMarkdown(rest.slice(1, closeIdx)),
          });
          cursor += closeIdx + 1;
          continue;
        }
      }
    }

    pushText(rest[0] ?? "");
    cursor += 1;
  }

  return nodes;
}

interface ParsedListLine {
  readonly indent: number;
  readonly ordered: boolean;
  readonly content: string;
}

function matchListLine(line: string): ParsedListLine | null {
  const unordered = /^(\s*)[-*]\s+(.*)$/.exec(line);
  if (unordered) {
    return {
      indent: (unordered[1] ?? "").replace(/\t/g, "  ").length,
      ordered: false,
      content: unordered[2] ?? "",
    };
  }
  const ordered = /^(\s*)\d+\.\s+(.*)$/.exec(line);
  if (ordered) {
    return {
      indent: (ordered[1] ?? "").replace(/\t/g, "  ").length,
      ordered: true,
      content: ordered[2] ?? "",
    };
  }
  return null;
}

function isBlockStart(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0) return true;
  if (/^#{1,4}\s+/.test(trimmed)) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) return true;
  if (matchListLine(line) !== null) return true;
  return false;
}

function parseListBlock(
  lines: readonly string[],
  startIndex: number,
  baseIndent: number,
  ordered: boolean,
): { block: MarkdownBlock; nextIndex: number } {
  const items: MarkdownListItem[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim().length === 0) {
      break;
    }

    const parsed = matchListLine(line);
    if (
      !parsed ||
      parsed.indent < baseIndent ||
      (parsed.indent === baseIndent && parsed.ordered !== ordered)
    ) {
      break;
    }

    if (parsed.indent > baseIndent) {
      const nested = parseListBlock(lines, i, parsed.indent, parsed.ordered);
      const prevItem = items[items.length - 1];
      if (prevItem) {
        items[items.length - 1] = {
          inlines: prevItem.inlines,
          children: [...prevItem.children, nested.block],
        };
      }
      i = nested.nextIndex;
      continue;
    }

    let itemText = parsed.content;
    i += 1;
    const children: MarkdownBlock[] = [];

    while (i < lines.length) {
      const nextLine = lines[i] ?? "";
      if (nextLine.trim().length === 0) {
        break;
      }
      const nextList = matchListLine(nextLine);
      if (nextList) {
        if (nextList.indent > baseIndent) {
          const nested = parseListBlock(lines, i, nextList.indent, nextList.ordered);
          children.push(nested.block);
          i = nested.nextIndex;
          continue;
        }
        break;
      }
      const nextIndent = nextLine.length - nextLine.trimStart().length;
      if (nextIndent > baseIndent) {
        itemText = `${itemText} ${nextLine.trim()}`;
        i += 1;
        continue;
      }
      break;
    }

    items.push({
      inlines: parseInlineMarkdown(itemText),
      children,
    });
  }

  return {
    block: { type: "list", ordered, items },
    nextIndex: i,
  };
}

/**
 * Parses a Markdown document into lightweight block & inline AST nodes.
 */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      i += 1;
      continue;
    }

    // Fenced code block: ```lang ... ```
    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim() || null;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) {
        i += 1;
      }
      blocks.push({
        type: "code_block",
        language,
        code: codeLines.join("\n"),
      });
      continue;
    }

    // Heading: # to ####
    const headingMatch = /^(#{1,4})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const level = (headingMatch[1]?.length ?? 1) as 1 | 2 | 3 | 4;
      blocks.push({
        type: "heading",
        level,
        inlines: parseInlineMarkdown(headingMatch[2] ?? ""),
      });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[i] ?? "").trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({
        type: "blockquote",
        blocks: parseMarkdown(quoteLines.join("\n")),
      });
      continue;
    }

    // Unordered or ordered list
    const listLine = matchListLine(line);
    if (listLine) {
      const parsed = parseListBlock(lines, i, listLine.indent, listLine.ordered);
      blocks.push(parsed.block);
      i = parsed.nextIndex;
      continue;
    }

    // Unfenced JSON block (common in system prompts like Keyword Extraction)
    if (trimmed === "{") {
      let depth = 0;
      let j = i;
      const jsonLines: string[] = [];
      let closed = false;
      while (j < lines.length) {
        const candidate = lines[j] ?? "";
        jsonLines.push(candidate);
        for (const ch of candidate) {
          if (ch === "{") depth += 1;
          if (ch === "}") depth -= 1;
        }
        j += 1;
        if (depth === 0) {
          closed = true;
          break;
        }
        if (depth < 0) {
          break;
        }
      }
      if (closed && jsonLines.length > 1) {
        blocks.push({
          type: "code_block",
          language: "json",
          code: jsonLines.join("\n"),
          unfenced: true,
        });
        i = j;
        continue;
      }
    }

    // Paragraph (join consecutive non-block lines)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockStart(lines[i] ?? "")) {
      paraLines.push(lines[i] ?? "");
      i += 1;
    }
    blocks.push({
      type: "paragraph",
      inlines: parseInlineMarkdown(paraLines.map((part) => part.trim()).join(" ")),
    });
  }

  return blocks;
}
