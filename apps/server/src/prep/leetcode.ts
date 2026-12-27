import { type PrepDifficulty, PrepDifficultySchema, normalizePrepSlug } from "@nightswatch/shared";
import { type HTMLElement, type Node, NodeType, parse } from "node-html-parser";
import { z } from "zod";
import { PrepNotFoundError, PrepUpstreamError } from "./errors.js";

const LEETCODE_GRAPHQL_URL = "https://leetcode.com/graphql";
const LEETCODE_TIMEOUT_MS = 15_000;

const LEETCODE_QUESTION_QUERY = `
query questionData($titleSlug: String!) {
  question(titleSlug: $titleSlug) {
    questionFrontendId
    title
    titleSlug
    difficulty
    topicTags {
      name
      slug
    }
    content
  }
}
`;

const LeetCodeGraphQLResponseSchema = z.object({
  data: z
    .object({
      question: z
        .object({
          questionFrontendId: z.string().nullable().optional(),
          title: z.string().min(1),
          titleSlug: z.string().min(1),
          difficulty: z.string().nullable().optional(),
          topicTags: z
            .array(
              z.object({
                name: z.string().min(1),
                slug: z.string().optional(),
              }),
            )
            .nullable()
            .optional(),
          content: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  errors: z
    .array(
      z
        .object({
          message: z.string().optional(),
        })
        .passthrough(),
    )
    .optional(),
});

export interface LeetCodeQuestion {
  slug: string;
  leetcodeNumber: number | null;
  title: string;
  difficulty: PrepDifficulty | null;
  topicTags: string[];
  problemHtml: string | null;
  paidOnly: boolean;
}

const DROPPED_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "noscript",
  "svg",
  "math",
  "template",
  "textarea",
  "input",
  "button",
  "select",
  "option",
  "meta",
  "link",
  "base",
  "head",
]);

const ALLOWED_TAGS = new Set([
  "p",
  "pre",
  "code",
  "strong",
  "em",
  "b",
  "i",
  "u",
  "ul",
  "ol",
  "li",
  "br",
  "hr",
  "blockquote",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "sup",
  "sub",
  "span",
  "div",
  "img",
  "a",
]);

const VOID_TAGS = new Set(["br", "hr", "img"]);

function escapeHtmlText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function parseSafeHttpsUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = URL.parse(trimmed);
  if (!parsed || parsed.protocol !== "https:") {
    return null;
  }
  return parsed.href;
}

function parsePositiveIntAttr(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return parsed > 0 ? String(parsed) : null;
}

function serializeSanitizedNode(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) {
    return escapeHtmlText(node.text);
  }
  if (node.nodeType !== NodeType.ELEMENT_NODE) {
    return "";
  }

  const element = node as HTMLElement;
  const tag = (element.rawTagName ?? "").toLowerCase();

  // Document root returned by `parse()` has an empty tag name.
  if (!tag) {
    return element.childNodes.map(serializeSanitizedNode).join("");
  }

  if (DROPPED_TAGS.has(tag)) {
    return "";
  }

  if (!ALLOWED_TAGS.has(tag)) {
    return element.childNodes.map(serializeSanitizedNode).join("");
  }

  const rawAttrs = element.attributes;
  const safeAttrs: string[] = [];

  if (tag === "img") {
    const safeSrc = parseSafeHttpsUrl(rawAttrs.src);
    if (!safeSrc) {
      return "";
    }
    safeAttrs.push(`src="${escapeHtmlAttr(safeSrc)}"`);
    if (typeof rawAttrs.alt === "string" && rawAttrs.alt.trim()) {
      safeAttrs.push(`alt="${escapeHtmlAttr(rawAttrs.alt.trim())}"`);
    }
    const width = parsePositiveIntAttr(rawAttrs.width);
    if (width) safeAttrs.push(`width="${width}"`);
    const height = parsePositiveIntAttr(rawAttrs.height);
    if (height) safeAttrs.push(`height="${height}"`);
    return `<img ${safeAttrs.join(" ")}>`;
  }

  if (tag === "a") {
    const safeHref = parseSafeHttpsUrl(rawAttrs.href);
    const childrenHtml = element.childNodes.map(serializeSanitizedNode).join("");
    if (!safeHref) {
      return childrenHtml;
    }
    safeAttrs.push(`href="${escapeHtmlAttr(safeHref)}"`);
    safeAttrs.push('target="_blank"');
    safeAttrs.push('rel="noopener noreferrer"');
    if (typeof rawAttrs.title === "string" && rawAttrs.title.trim()) {
      safeAttrs.push(`title="${escapeHtmlAttr(rawAttrs.title.trim())}"`);
    }
    return `<a ${safeAttrs.join(" ")}>${childrenHtml}</a>`;
  }

  if (tag === "td" || tag === "th") {
    const colspan = parsePositiveIntAttr(rawAttrs.colspan);
    if (colspan) safeAttrs.push(`colspan="${colspan}"`);
    const rowspan = parsePositiveIntAttr(rawAttrs.rowspan);
    if (rowspan) safeAttrs.push(`rowspan="${rowspan}"`);
  }

  if (VOID_TAGS.has(tag)) {
    return safeAttrs.length > 0 ? `<${tag} ${safeAttrs.join(" ")}>` : `<${tag}>`;
  }

  const childrenHtml = element.childNodes.map(serializeSanitizedNode).join("");
  const openTag = safeAttrs.length > 0 ? `<${tag} ${safeAttrs.join(" ")}>` : `<${tag}>`;
  return `${openTag}${childrenHtml}</${tag}>`;
}

/**
 * Sanitizes problem statement HTML (from LeetCode GraphQL or browser extension DOM capture).
 * Strips active content (`script`, `style`, `iframe`, `object`, `embed`, `form`), event handlers,
 * and non-`https:` links/images while preserving rich problem formatting.
 */
export function sanitizeProblemHtml(html: string): string {
  const trimmed = html.trim();
  if (!trimmed) {
    return "";
  }
  const root = parse(trimmed, {
    comment: false,
    blockTextElements: {
      script: true,
      style: true,
      noscript: true,
    },
  });
  return serializeSanitizedNode(root).trim();
}

function parseQuestionNumber(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseDifficulty(raw: string | null | undefined): PrepDifficulty | null {
  if (!raw) return null;
  const parsed = PrepDifficultySchema.safeParse(raw.trim().toLowerCase());
  return parsed.success ? parsed.data : null;
}

export async function fetchLeetCodeQuestion(
  rawSlug: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LeetCodeQuestion> {
  const slug = normalizePrepSlug(rawSlug);
  if (!slug) {
    throw new PrepNotFoundError("Invalid LeetCode problem slug");
  }

  let response: Response;
  try {
    response = await fetchImpl(LEETCODE_GRAPHQL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Referer: `https://leetcode.com/problems/${slug}/`,
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        query: LEETCODE_QUESTION_QUERY,
        variables: { titleSlug: slug },
      }),
      signal: AbortSignal.timeout(LEETCODE_TIMEOUT_MS),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PrepUpstreamError(`Failed to reach LeetCode GraphQL: ${message}`);
  }

  if (response.status === 403 || response.status === 429) {
    throw new PrepUpstreamError(
      `LeetCode rejected the GraphQL request (HTTP ${response.status})`,
      response.status,
    );
  }
  if (!response.ok) {
    throw new PrepUpstreamError(
      `LeetCode GraphQL returned HTTP ${response.status}`,
      response.status,
    );
  }

  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch {
    throw new PrepUpstreamError("LeetCode GraphQL returned invalid JSON", response.status);
  }

  const parsed = LeetCodeGraphQLResponseSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new PrepUpstreamError("Unexpected response shape from LeetCode GraphQL", response.status);
  }

  const question = parsed.data.data?.question ?? null;
  if (!question) {
    if (parsed.data.errors && parsed.data.errors.length > 0 && parsed.data.data === undefined) {
      const firstError = parsed.data.errors[0]?.message ?? "GraphQL error";
      throw new PrepUpstreamError(`LeetCode GraphQL error: ${firstError}`, response.status);
    }
    throw new PrepNotFoundError(`LeetCode problem "${slug}" was not found`);
  }

  const canonicalSlug = normalizePrepSlug(question.titleSlug) || slug;
  const paidOnly = question.content === null || question.content === undefined;
  const sanitizedHtml = paidOnly ? null : sanitizeProblemHtml(question.content ?? "") || null;

  return {
    slug: canonicalSlug,
    leetcodeNumber: parseQuestionNumber(question.questionFrontendId),
    title: question.title.trim(),
    difficulty: parseDifficulty(question.difficulty),
    topicTags: (question.topicTags ?? []).map((tag) => tag.name.trim()).filter(Boolean),
    problemHtml: sanitizedHtml,
    paidOnly,
  };
}
