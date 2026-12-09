import {
  type MarkdownBlock,
  type MarkdownInline,
  type MarkdownListItem,
  parseMarkdown,
} from "./markdown-parser";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlinesToHtml(inlines: readonly MarkdownInline[]): string {
  return inlines
    .map((node) => {
      switch (node.type) {
        case "text":
          return escapeHtml(node.value);
        case "code":
          return `<code>${escapeHtml(node.value)}</code>`;
        case "bold":
          return `<strong>${renderInlinesToHtml(node.children)}</strong>`;
        case "italic":
          return `<em>${renderInlinesToHtml(node.children)}</em>`;
        case "strike":
          return `<del>${renderInlinesToHtml(node.children)}</del>`;
        case "link":
          return `<a href="${escapeHtml(node.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(node.label)}</a>`;
      }
    })
    .join("");
}

function renderListItemsToHtml(items: readonly MarkdownListItem[]): string {
  return items
    .map((item) => {
      const inner = renderInlinesToHtml(item.inlines);
      const nested = item.children.length > 0 ? renderBlocksToHtml(item.children) : "";
      return `<li>${inner || "<br>"}${nested}</li>`;
    })
    .join("");
}

function renderBlocksToHtml(blocks: readonly MarkdownBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "heading": {
          const tag = `h${block.level}`;
          return `<${tag}>${renderInlinesToHtml(block.inlines) || "<br>"}</${tag}>`;
        }
        case "paragraph":
          return `<p>${renderInlinesToHtml(block.inlines) || "<br>"}</p>`;
        case "code_block": {
          const langAttr = block.language ? ` data-lang="${escapeHtml(block.language)}"` : "";
          const unfencedAttr = block.unfenced ? ' data-unfenced="true"' : "";
          return `<pre${langAttr}${unfencedAttr}><code>${escapeHtml(block.code)}</code></pre>`;
        }
        case "blockquote":
          return `<blockquote>${renderBlocksToHtml(block.blocks)}</blockquote>`;
        case "hr":
          return "<hr>";
        case "list": {
          const tag = block.ordered ? "ol" : "ul";
          return `<${tag}>${renderListItemsToHtml(block.items)}</${tag}>`;
        }
      }
    })
    .join("");
}

/**
 * Converts Markdown into clean semantic HTML suitable for a contentEditable live editor.
 */
export function markdownToHtml(source: string): string {
  const blocks = parseMarkdown(source);
  if (blocks.length === 0) {
    return "<p><br></p>";
  }
  return renderBlocksToHtml(blocks);
}

function normalizeText(raw: string): string {
  return raw.replace(/\u00a0/g, " ").replace(/\u200b/g, "");
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === 3) {
    return normalizeText(node.textContent ?? "");
  }
  if (node.nodeType !== 1) {
    return "";
  }
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === "br") {
    return "";
  }
  if (tag === "code") {
    const text = normalizeText(el.textContent ?? "");
    return text.length > 0 ? `\`${text}\`` : "";
  }

  const childrenText = Array.from(el.childNodes).map(serializeInlineNode).join("");

  if (tag === "strong" || tag === "b") {
    return childrenText.length > 0 ? `**${childrenText}**` : "";
  }
  if (tag === "em" || tag === "i") {
    return childrenText.length > 0 ? `*${childrenText}*` : "";
  }
  if (tag === "del" || tag === "s" || tag === "strike") {
    return childrenText.length > 0 ? `~~${childrenText}~~` : "";
  }
  if (tag === "a") {
    const href = el.getAttribute("href")?.trim() ?? "";
    if (href.length > 0 && childrenText.length > 0) {
      return `[${childrenText}](${href})`;
    }
    return childrenText;
  }

  return childrenText;
}

function serializeListElement(listEl: HTMLElement, indentLevel: number): string {
  const ordered = listEl.tagName.toLowerCase() === "ol";
  const indent = "  ".repeat(indentLevel);
  const lines: string[] = [];
  let itemIndex = 1;

  for (const child of Array.from(listEl.children)) {
    const childTag = child.tagName.toLowerCase();

    // Some browsers insert nested <ul>/<ol> as direct children of a list on Tab/indent.
    if (childTag === "ul" || childTag === "ol") {
      const nested = serializeListElement(child as HTMLElement, indentLevel + 1);
      if (nested.length > 0) {
        lines.push(nested);
      }
      continue;
    }

    if (childTag !== "li") {
      continue;
    }

    const inlineParts: string[] = [];
    const nestedLists: string[] = [];

    for (const liChild of Array.from(child.childNodes)) {
      if (liChild.nodeType === 1) {
        const liChildTag = (liChild as HTMLElement).tagName.toLowerCase();
        if (liChildTag === "ul" || liChildTag === "ol") {
          const nested = serializeListElement(liChild as HTMLElement, indentLevel + 1);
          if (nested.length > 0) {
            nestedLists.push(nested);
          }
          continue;
        }
      }
      inlineParts.push(serializeInlineNode(liChild));
    }

    const prefix = ordered ? `${itemIndex}. ` : "- ";
    itemIndex += 1;
    const text = inlineParts.join("").trimEnd();
    lines.push(`${indent}${prefix}${text}`);
    for (const nested of nestedLists) {
      lines.push(nested);
    }
  }

  return lines.join("\n");
}

function serializeBlockNode(node: Node): string | null {
  if (node.nodeType === 3) {
    const text = normalizeText(node.textContent ?? "").trim();
    return text.length > 0 ? text : null;
  }
  if (node.nodeType !== 1) {
    return null;
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") {
    const level = Number.parseInt(tag.slice(1), 10);
    const content = Array.from(el.childNodes).map(serializeInlineNode).join("").trim();
    return content.length > 0 ? `${"#".repeat(level)} ${content}` : "";
  }

  if (tag === "ul" || tag === "ol") {
    return serializeListElement(el, 0);
  }

  if (tag === "pre") {
    const code = normalizeText(el.textContent ?? "").replace(/\n$/, "");
    if (el.getAttribute("data-unfenced") === "true") {
      return code;
    }
    const lang = el.getAttribute("data-lang")?.trim() ?? "";
    return `\`\`\`${lang}\n${code}\n\`\`\``;
  }

  if (tag === "blockquote") {
    const inner = serializeElementToMarkdown(el);
    return inner
      .split("\n")
      .map((line) => (line.length > 0 ? `> ${line}` : ">"))
      .join("\n");
  }

  if (tag === "hr") {
    return "---";
  }

  if (tag === "p" || tag === "div") {
    const content = Array.from(el.childNodes).map(serializeInlineNode).join("").trimEnd();
    return content;
  }

  const fallback = Array.from(el.childNodes).map(serializeInlineNode).join("").trimEnd();
  return fallback.length > 0 ? fallback : null;
}

/**
 * Serializes a contentEditable Markdown DOM root back into clean Markdown text.
 */
export function serializeElementToMarkdown(root: HTMLElement): string {
  const blocks: string[] = [];

  for (const child of Array.from(root.childNodes)) {
    const serialized = serializeBlockNode(child);
    if (serialized !== null && serialized.length > 0) {
      blocks.push(serialized);
    }
  }

  return blocks.join("\n\n").trimEnd();
}

export interface SelectionOffsets {
  readonly start: number;
  readonly end: number;
}

/**
 * Computes the current selection's start/end character offsets relative to `root`'s text nodes.
 */
export function getSelectionOffsets(root: HTMLElement): SelectionOffsets | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }

  const preRange = document.createRange();
  preRange.selectNodeContents(root);
  preRange.setEnd(range.startContainer, range.startOffset);
  const start = preRange.toString().length;

  const endRange = document.createRange();
  endRange.selectNodeContents(root);
  endRange.setEnd(range.endContainer, range.endOffset);
  const end = endRange.toString().length;

  return { start, end };
}

/**
 * Restores a selection range by character offsets within `root`.
 */
export function restoreSelectionOffsets(root: HTMLElement, start: number, end: number): void {
  const selection = window.getSelection();
  if (!selection) {
    return;
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let currentOffset = 0;
  let startNode: Node | null = null;
  let startNodeOffset = 0;
  let endNode: Node | null = null;
  let endNodeOffset = 0;

  let textNode = walker.nextNode();
  while (textNode) {
    const len = textNode.textContent?.length ?? 0;
    if (!startNode && currentOffset + len >= start) {
      startNode = textNode;
      startNodeOffset = Math.max(0, start - currentOffset);
    }
    if (!endNode && currentOffset + len >= end) {
      endNode = textNode;
      endNodeOffset = Math.max(0, end - currentOffset);
      break;
    }
    currentOffset += len;
    textNode = walker.nextNode();
  }

  const range = document.createRange();
  if (startNode && endNode) {
    range.setStart(startNode, startNodeOffset);
    range.setEnd(endNode, endNodeOffset);
  } else {
    range.selectNodeContents(root);
    range.collapse(false);
  }

  selection.removeAllRanges();
  selection.addRange(range);
}

function findClosestBlock(root: HTMLElement, node: Node | null): HTMLElement | null {
  let current: Node | null = node;
  while (current && current !== root) {
    if (current.nodeType === 1) {
      const tag = (current as HTMLElement).tagName.toLowerCase();
      if (
        tag === "p" ||
        tag === "div" ||
        tag === "h1" ||
        tag === "h2" ||
        tag === "h3" ||
        tag === "h4" ||
        tag === "li" ||
        tag === "blockquote" ||
        tag === "pre"
      ) {
        return current as HTMLElement;
      }
    }
    current = current.parentNode;
  }
  return null;
}

/**
 * Toggles inline `<code>` formatting around the current selection (or unwraps if already inside `<code>`).
 */
export function toggleInlineCodeOnSelection(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return false;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) {
    return false;
  }

  // If already inside an inline <code> element, unwrap it.
  let node: Node | null = range.commonAncestorContainer;
  while (node && node !== root) {
    if (node.nodeType === 1 && (node as HTMLElement).tagName.toLowerCase() === "code") {
      const codeEl = node as HTMLElement;
      if (codeEl.parentElement?.tagName.toLowerCase() === "pre") {
        return false;
      }
      const textNode = document.createTextNode(codeEl.textContent ?? "");
      codeEl.replaceWith(textNode);
      const nextRange = document.createRange();
      nextRange.selectNodeContents(textNode);
      selection.removeAllRanges();
      selection.addRange(nextRange);
      return true;
    }
    node = node.parentNode;
  }

  if (range.collapsed) {
    const codeEl = document.createElement("code");
    const zwsp = document.createTextNode("\u200b");
    codeEl.appendChild(zwsp);
    range.insertNode(codeEl);
    const nextRange = document.createRange();
    nextRange.setStart(zwsp, 1);
    nextRange.collapse(true);
    selection.removeAllRanges();
    selection.addRange(nextRange);
    return true;
  }

  const text = range.toString();
  const codeEl = document.createElement("code");
  codeEl.textContent = text;
  range.deleteContents();
  range.insertNode(codeEl);

  const nextRange = document.createRange();
  nextRange.selectNodeContents(codeEl);
  selection.removeAllRanges();
  selection.addRange(nextRange);
  return true;
}

/**
 * Cycles the active block between H2 -> H3 -> P.
 */
export function cycleHeadingOnSelection(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return false;
  }
  const block = findClosestBlock(root, selection.anchorNode);
  if (!block || block.tagName.toLowerCase() === "pre" || block.tagName.toLowerCase() === "li") {
    return false;
  }

  const tag = block.tagName.toLowerCase();
  const nextTag = tag === "h1" ? "h2" : tag === "h2" ? "h3" : tag === "h3" ? "p" : "h2";
  const offsets = getSelectionOffsets(root);

  const replacement = document.createElement(nextTag);
  while (block.firstChild) {
    replacement.appendChild(block.firstChild);
  }
  if (!replacement.firstChild) {
    replacement.appendChild(document.createElement("br"));
  }
  block.replaceWith(replacement);

  if (offsets) {
    restoreSelectionOffsets(root, offsets.start, offsets.end);
  }
  return true;
}

/**
 * Applies live Markdown input rules as the user types:
 * - Block rules on Space: `# `, `## `, `### `, `- `, `* `, `1. `, `> `
 * - Inline rules when closing delimiter is typed: `**bold**`, `*italic*`, `` `code` ``, `~~strike~~`
 */
export function tryApplyMarkdownInputRule(root: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) {
    return false;
  }
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || range.startContainer.nodeType !== 3) {
    return false;
  }

  const textNode = range.startContainer as Text;
  const cursorOffset = range.startOffset;
  const textBefore = normalizeText(textNode.data.slice(0, cursorOffset));
  const block = findClosestBlock(root, textNode);
  if (!block) {
    return false;
  }
  const blockTag = block.tagName.toLowerCase();
  if (blockTag === "pre") {
    return false;
  }

  // Block-level input rules (only inside plain paragraphs / divs)
  if (blockTag === "p" || blockTag === "div") {
    const fullBefore = normalizeText(block.textContent ?? "").slice(0, cursorOffset);

    // Headings: `# `, `## `, `### `
    const headingMatch = /^(#{1,3}) $/.exec(fullBefore);
    if (headingMatch) {
      const level = headingMatch[1]?.length ?? 2;
      const heading = document.createElement(`h${level}`);
      const remainder = textNode.data.slice(cursorOffset);
      if (remainder.length > 0) {
        heading.textContent = remainder;
      } else {
        heading.appendChild(document.createElement("br"));
      }
      block.replaceWith(heading);
      const nextRange = document.createRange();
      nextRange.setStart(heading, 0);
      nextRange.collapse(true);
      selection.removeAllRanges();
      selection.addRange(nextRange);
      return true;
    }

    // Unordered list: `- ` or `* `
    if (/^[-*] $/.test(fullBefore)) {
      const ul = document.createElement("ul");
      const li = document.createElement("li");
      const remainder = textNode.data.slice(cursorOffset);
      if (remainder.length > 0) {
        li.textContent = remainder;
      } else {
        li.appendChild(document.createElement("br"));
      }
      ul.appendChild(li);
      block.replaceWith(ul);
      const nextRange = document.createRange();
      nextRange.setStart(li, 0);
      nextRange.collapse(true);
      selection.removeAllRanges();
      selection.addRange(nextRange);
      return true;
    }

    // Ordered list: `1. `
    if (/^\d+\. $/.test(fullBefore)) {
      const ol = document.createElement("ol");
      const li = document.createElement("li");
      const remainder = textNode.data.slice(cursorOffset);
      if (remainder.length > 0) {
        li.textContent = remainder;
      } else {
        li.appendChild(document.createElement("br"));
      }
      ol.appendChild(li);
      block.replaceWith(ol);
      const nextRange = document.createRange();
      nextRange.setStart(li, 0);
      nextRange.collapse(true);
      selection.removeAllRanges();
      selection.addRange(nextRange);
      return true;
    }

    // Blockquote: `> `
    if (fullBefore === "> ") {
      const quote = document.createElement("blockquote");
      const p = document.createElement("p");
      const remainder = textNode.data.slice(cursorOffset);
      if (remainder.length > 0) {
        p.textContent = remainder;
      } else {
        p.appendChild(document.createElement("br"));
      }
      quote.appendChild(p);
      block.replaceWith(quote);
      const nextRange = document.createRange();
      nextRange.setStart(p, 0);
      nextRange.collapse(true);
      selection.removeAllRanges();
      selection.addRange(nextRange);
      return true;
    }
  }

  // Inline input rules (don't trigger inside <code>)
  if (textNode.parentElement?.tagName.toLowerCase() === "code") {
    return false;
  }

  const inlineRules: ReadonlyArray<{ pattern: RegExp; tag: string }> = [
    { pattern: /\*\*([^*]+)\*\*$/, tag: "strong" },
    { pattern: /~~([^~]+)~~$/, tag: "del" },
    { pattern: /`([^`]+)`$/, tag: "code" },
    { pattern: /(?<!\*)\*([^*]+)\*$/, tag: "em" },
  ];

  for (const rule of inlineRules) {
    const match = rule.pattern.exec(textBefore);
    if (!match) continue;
    const [fullMatch, inner = ""] = match;
    if (inner.trim().length === 0) continue;

    const matchStart = cursorOffset - fullMatch.length;
    const before = textNode.data.slice(0, matchStart);
    const after = textNode.data.slice(cursorOffset);

    const formatted = document.createElement(rule.tag);
    formatted.textContent = inner;
    const trailingSpace = document.createTextNode(after.length > 0 ? after : "\u200b");

    const parent = textNode.parentNode;
    if (!parent) return false;

    if (before.length > 0) {
      parent.insertBefore(document.createTextNode(before), textNode);
    }
    parent.insertBefore(formatted, textNode);
    parent.insertBefore(trailingSpace, textNode);
    parent.removeChild(textNode);

    const nextRange = document.createRange();
    nextRange.setStart(trailingSpace, after.length > 0 ? 0 : 1);
    nextRange.collapse(true);
    selection.removeAllRanges();
    selection.addRange(nextRange);
    return true;
  }

  return false;
}
