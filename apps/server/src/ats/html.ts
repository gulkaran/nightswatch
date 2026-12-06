const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  pound: "£",
  yen: "¥",
};

const ENTITY_PATTERN = /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g;

export function decodeHtmlEntities(input: string): string {
  if (!input.includes("&")) {
    return input;
  }

  return input.replace(ENTITY_PATTERN, (match, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const codePoint = Number.parseInt(body.slice(2), 16);
      if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return match;
    }

    if (body.startsWith("#")) {
      const codePoint = Number.parseInt(body.slice(1), 10);
      if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        return String.fromCodePoint(codePoint);
      }
      return match;
    }

    return NAMED_HTML_ENTITIES[body.toLowerCase()] ?? match;
  });
}

const DOUBLE_BREAK_TAGS =
  /<\/?(?:p|h[1-6]|ul|ol|dl|section|article|blockquote|pre|table|hr)\b[^>]*>/gi;
const SINGLE_BREAK_TAGS = /<\/?(?:div|header|footer|main|aside|tr|dt|dd)\b[^>]*>/gi;

export function htmlToPlainText(input: string): string {
  if (input.length === 0) {
    return "";
  }

  let text = input.replace(/\r\n?/g, "\n");

  // Drop script, style, and HTML comments completely before stripping tags.
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  text = text.replace(/<!--[\s\S]*?-->/g, "");

  // Preserve readable list items and line/paragraph breaks.
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/(?:<\/(?:p|div)>\s*)*<\/li>\s*(?=<li\b)/gi, "");
  text = text.replace(/<li\b[^>]*>(?:\s*<(?:p|div)\b[^>]*>)*/gi, "\n- ");
  text = text.replace(/(?:<\/(?:p|div)>\s*)*<\/li>/gi, "\n");
  text = text.replace(/<\/t[dh]>/gi, " ");
  text = text.replace(DOUBLE_BREAK_TAGS, "\n\n");
  text = text.replace(SINGLE_BREAK_TAGS, "\n");

  // Remove remaining HTML tags.
  text = text.replace(/<[^>]+>/g, "");

  // Decode entities after tag removal so literal escaped angle brackets remain text.
  text = decodeHtmlEntities(text);

  // Normalize whitespace and collapse excess blank lines.
  text = text.replace(/\u00a0/g, " ");
  const normalizedLines = text.split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim());

  return normalizedLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
