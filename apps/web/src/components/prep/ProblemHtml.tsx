import { type ReactNode, createElement, useMemo } from "react";
import { safeWebUrl } from "./prep-meta";

const KEPT = new Set(
  "p br strong b em i u s code pre kbd ul ol li sup sub blockquote h1 h2 h3 h4 h5 h6 table thead tbody tr th td hr div span".split(
    " ",
  ),
);
const DROPPED = new Set(
  "script style iframe object embed template noscript svg math form input button textarea select link meta title".split(
    " ",
  ),
);
/** React rejects whitespace text directly inside these. */
const STRUCTURAL = new Set(["table", "thead", "tbody", "tr"]);
const VOID = new Set(["br", "hr"]);

function toReact(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? "";
    const parent = node.parentNode?.nodeName.toLowerCase() ?? "";
    return STRUCTURAL.has(parent) && !text.trim() ? null : text;
  }
  if (!(node instanceof Element)) return null;
  const tag = node.localName;
  if (DROPPED.has(tag)) return null;
  if (tag === "img") {
    const src = safeWebUrl(node.getAttribute("src"));
    return src ? (
      <img
        key={key}
        src={src}
        alt={node.getAttribute("alt") ?? ""}
        loading="lazy"
        referrerPolicy="no-referrer"
      />
    ) : null;
  }
  const children = Array.from(node.childNodes, toReact);
  if (tag === "a") {
    const href = safeWebUrl(node.getAttribute("href"));
    if (href) {
      return (
        <a key={key} href={href} target="_blank" rel="noreferrer">
          {children}
        </a>
      );
    }
  }
  const kept = KEPT.has(tag) ? tag : "span";
  return VOID.has(kept) ? createElement(kept, { key }) : createElement(kept, { key }, ...children);
}

/**
 * Renders a captured problem statement. The HTML comes from other sites, so it is rebuilt from
 * an allowlist of tags with every attribute dropped instead of being injected.
 */
export function ProblemHtml({ html }: { html: string }) {
  const content = useMemo(() => {
    const { body } = new DOMParser().parseFromString(html, "text/html");
    return Array.from(body.childNodes, toReact);
  }, [html]);
  return <div className="prep-problem-html">{content}</div>;
}

/** Turns a plain-text statement into paragraphs, and leaves text that already has tags alone. */
export function statementToHtml(input: string): string {
  const text = input.trim();
  if (!text || /<\/?[a-z][^>]*>/i.test(text)) return text;
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return escaped
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${paragraph.replace(/\n/g, "<br>")}</p>`)
    .join("");
}
