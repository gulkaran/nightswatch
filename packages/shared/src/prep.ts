import { z } from "zod";

const TimestampSchema = z.string().datetime({ offset: true });

export const PREP_ROOT_PAGE_IDS = {
  dsa: "prep-root-dsa",
  system_design: "prep-root-system-design",
} as const;

export const PREP_NODE_TYPES = {
  childPage: "prepChildPage",
  problemCard: "prepProblemCard",
  solutionBlock: "prepSolutionBlock",
  diagram: "prepDiagram",
  callout: "prepCallout",
} as const;

export const PrepTrackSchema = z.enum(["dsa", "system_design"]);
export type PrepTrack = z.infer<typeof PrepTrackSchema>;

export const PrepStatusSchema = z.enum(["todo", "in_progress", "solved", "revisit"]);
export type PrepStatus = z.infer<typeof PrepStatusSchema>;

export const PrepDifficultySchema = z.enum(["easy", "medium", "hard"]);
export type PrepDifficulty = z.infer<typeof PrepDifficultySchema>;

export const PrepProblemSourceSchema = z.enum(["leetcode", "neetcode", "custom"]);
export type PrepProblemSource = z.infer<typeof PrepProblemSourceSchema>;

export const PrepDocNodeSchema: z.ZodType<PrepDocNode> = z.lazy(() =>
  z
    .object({
      type: z.string().min(1),
      attrs: z.record(z.string(), z.unknown()).optional(),
      text: z.string().optional(),
      marks: z.array(z.record(z.string(), z.unknown())).optional(),
      content: z.array(PrepDocNodeSchema).optional(),
    })
    .passthrough(),
);

export interface PrepDocNode {
  type: string;
  attrs?: Record<string, unknown>;
  text?: string;
  marks?: Record<string, unknown>[];
  content?: PrepDocNode[];
  [key: string]: unknown;
}

export const PrepDocJsonSchema = z
  .object({
    type: z.literal("doc"),
    content: z.array(PrepDocNodeSchema).default([]),
  })
  .passthrough();
export type PrepDocJson = z.infer<typeof PrepDocJsonSchema>;

export const PrepDsaMetaSchema = z.object({
  source: PrepProblemSourceSchema,
  externalSlug: z.string().min(1).max(200).nullable(),
  leetcodeNumber: z.number().int().positive().nullable(),
  difficulty: PrepDifficultySchema.nullable(),
  url: z.string().url().max(2048).nullable(),
  lists: z.array(z.string().min(1).max(64)).default([]),
  timeComplexity: z.string().max(64).nullable(),
  spaceComplexity: z.string().max(64).nullable(),
  language: z.string().max(32).nullable(),
  problemHtml: z.string().max(200_000).nullable(),
  solutionCode: z.string().max(200_000).nullable(),
  videoUrl: z.string().url().max(2048).nullable(),
});
export type PrepDsaMeta = z.infer<typeof PrepDsaMetaSchema>;

export const PrepDsaMetaInputSchema = z.object({
  source: PrepProblemSourceSchema.optional(),
  externalSlug: z.string().trim().min(1).max(200).nullable().optional(),
  leetcodeNumber: z.number().int().positive().nullable().optional(),
  difficulty: PrepDifficultySchema.nullable().optional(),
  url: z.string().trim().url().max(2048).nullable().optional(),
  lists: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  timeComplexity: z.string().trim().max(64).nullable().optional(),
  spaceComplexity: z.string().trim().max(64).nullable().optional(),
  language: z.string().trim().max(32).nullable().optional(),
  problemHtml: z.string().max(200_000).nullable().optional(),
  solutionCode: z.string().max(200_000).nullable().optional(),
  videoUrl: z.string().trim().url().max(2048).nullable().optional(),
});
export type PrepDsaMetaInput = z.infer<typeof PrepDsaMetaInputSchema>;

export const PrepPageSummarySchema = z.object({
  id: z.string().min(1),
  parentId: z.string().min(1).nullable(),
  track: PrepTrackSchema,
  isRoot: z.boolean(),
  title: z.string().min(1),
  icon: z.string().trim().min(1).max(16).nullable(),
  status: PrepStatusSchema.nullable(),
  patterns: z.array(z.string().min(1)),
  companies: z.array(z.string().min(1)),
  difficulty: PrepDifficultySchema.nullable(),
  leetcodeNumber: z.number().int().positive().nullable(),
  source: PrepProblemSourceSchema.nullable(),
  externalSlug: z.string().min(1).nullable(),
  lists: z.array(z.string().min(1)),
  childCount: z.number().int().nonnegative(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type PrepPageSummary = z.infer<typeof PrepPageSummarySchema>;

export const PrepAncestorSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  icon: z.string().trim().min(1).max(16).nullable(),
  track: PrepTrackSchema,
  isRoot: z.boolean(),
});
export type PrepAncestor = z.infer<typeof PrepAncestorSchema>;

export const PrepDiagramSchema = z.object({
  id: z.string().min(1),
  pageId: z.string().min(1),
  title: z.string().min(1),
  sceneJson: z.string(),
  svgPreview: z.string().nullable(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type PrepDiagram = z.infer<typeof PrepDiagramSchema>;

export const PrepPageDetailSchema = z.object({
  page: PrepPageSummarySchema,
  doc: PrepDocJsonSchema,
  dsaMeta: PrepDsaMetaSchema.nullable(),
  ancestors: z.array(PrepAncestorSchema),
  children: z.array(PrepPageSummarySchema),
  diagrams: z.array(PrepDiagramSchema),
});
export type PrepPageDetail = z.infer<typeof PrepPageDetailSchema>;

export const PrepTrackFacetsSchema = z.object({
  patterns: z.array(z.string().min(1)),
  companies: z.array(z.string().min(1)),
  lists: z.array(z.string().min(1)),
});
export type PrepTrackFacets = z.infer<typeof PrepTrackFacetsSchema>;

export const PrepTrackIndexResponseSchema = z.object({
  root: PrepPageDetailSchema,
  pages: z.array(PrepPageSummarySchema),
  facets: PrepTrackFacetsSchema,
});
export type PrepTrackIndexResponse = z.infer<typeof PrepTrackIndexResponseSchema>;

export const CreatePrepPageRequestSchema = z.object({
  parentId: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  icon: z.string().trim().min(1).max(16).nullable().optional(),
  status: PrepStatusSchema.nullable().optional(),
  patterns: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  companies: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  dsaMeta: PrepDsaMetaInputSchema.optional(),
  doc: PrepDocJsonSchema.optional(),
  /** Append a `prepChildPage` row to the parent document when true (default true). */
  linkInParent: z.boolean().optional(),
  /** Seed a System Design starter template + blank diagram when true. */
  withStarterTemplate: z.boolean().optional(),
});
export type CreatePrepPageRequest = z.infer<typeof CreatePrepPageRequestSchema>;

export const UpdatePrepPageRequestSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  icon: z.string().trim().min(1).max(16).nullable().optional(),
  doc: PrepDocJsonSchema.optional(),
  status: PrepStatusSchema.nullable().optional(),
  patterns: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
  companies: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  dsaMeta: PrepDsaMetaInputSchema.optional(),
});
export type UpdatePrepPageRequest = z.infer<typeof UpdatePrepPageRequestSchema>;

export const PrepCatalogProblemSchema = z.object({
  slug: z.string().min(1),
  leetcodeNumber: z.number().int().positive().nullable(),
  title: z.string().min(1),
  difficulty: PrepDifficultySchema,
  pattern: z.string().min(1),
  lists: z.array(z.string().min(1)),
  companies: z.array(z.string().min(1)),
  leetcodeUrl: z.string().url(),
  neetcodeUrl: z.string().url(),
  videoUrl: z.string().url().nullable(),
  existingPageId: z.string().min(1).nullable(),
});
export type PrepCatalogProblem = z.infer<typeof PrepCatalogProblemSchema>;

export const PrepCatalogResponseSchema = z.object({
  problems: z.array(PrepCatalogProblemSchema),
  patterns: z.array(z.string().min(1)),
  lists: z.array(z.string().min(1)),
});
export type PrepCatalogResponse = z.infer<typeof PrepCatalogResponseSchema>;

export const ImportLeetCodeRequestSchema = z.object({
  urlOrSlug: z.string().trim().min(1).max(2048),
  parentId: z.string().min(1).optional(),
});
export type ImportLeetCodeRequest = z.infer<typeof ImportLeetCodeRequestSchema>;

export const ImportLeetCodeResponseSchema = z.object({
  page: PrepPageDetailSchema,
  created: z.boolean(),
});
export type ImportLeetCodeResponse = z.infer<typeof ImportLeetCodeResponseSchema>;

export const CreatePrepDiagramRequestSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  sceneJson: z.string().max(5_000_000).optional(),
  svgPreview: z.string().max(2_000_000).nullable().optional(),
});
export type CreatePrepDiagramRequest = z.infer<typeof CreatePrepDiagramRequestSchema>;

export const UpdatePrepDiagramRequestSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  sceneJson: z.string().max(5_000_000).optional(),
  svgPreview: z.string().max(2_000_000).nullable().optional(),
});
export type UpdatePrepDiagramRequest = z.infer<typeof UpdatePrepDiagramRequestSchema>;

export const PrepDiagramResponseSchema = z.object({
  diagram: PrepDiagramSchema,
});
export type PrepDiagramResponse = z.infer<typeof PrepDiagramResponseSchema>;

export const ExtensionPrepSourceSchema = z.enum(["leetcode", "neetcode"]);
export type ExtensionPrepSource = z.infer<typeof ExtensionPrepSourceSchema>;

export const ExtensionPrepLookupRequestSchema = z.object({
  source: ExtensionPrepSourceSchema,
  slug: z.string().trim().min(1).max(200),
  url: z.string().trim().url().max(2048),
  title: z.string().trim().min(1).max(200).optional(),
  difficulty: PrepDifficultySchema.optional(),
});
export type ExtensionPrepLookupRequest = z.infer<typeof ExtensionPrepLookupRequestSchema>;

export const ExtensionPrepLookupResponseSchema = z.object({
  existingPageId: z.string().min(1).nullable(),
  existingTitle: z.string().min(1).nullable(),
  existingPatterns: z.array(z.string().min(1)),
  existingCompanies: z.array(z.string().min(1)),
  existingTimeComplexity: z.string().nullable(),
  existingSpaceComplexity: z.string().nullable(),
  suggestedTitle: z.string().min(1),
  suggestedDifficulty: PrepDifficultySchema.nullable(),
  suggestedPatterns: z.array(z.string().min(1)),
  suggestedCompanies: z.array(z.string().min(1)),
  suggestedLists: z.array(z.string().min(1)),
  leetcodeNumber: z.number().int().positive().nullable(),
  videoUrl: z.string().url().nullable(),
  knownPatterns: z.array(z.string().min(1)),
  knownCompanies: z.array(z.string().min(1)),
});
export type ExtensionPrepLookupResponse = z.infer<typeof ExtensionPrepLookupResponseSchema>;

export const ExtensionPrepCaptureRequestSchema = z.object({
  source: ExtensionPrepSourceSchema,
  slug: z.string().trim().min(1).max(200),
  url: z.string().trim().url().max(2048),
  title: z.string().trim().min(1).max(200),
  difficulty: PrepDifficultySchema.nullable().optional(),
  leetcodeNumber: z.number().int().positive().nullable().optional(),
  problemHtml: z.string().max(200_000).nullable().optional(),
  solutionCode: z.string().max(200_000).nullable().optional(),
  language: z.string().trim().max(32).nullable().optional(),
  runtime: z.string().trim().max(64).nullable().optional(),
  memory: z.string().trim().max(64).nullable().optional(),
  notesMarkdown: z.string().max(100_000).default(""),
  patterns: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  companies: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  timeComplexity: z.string().trim().max(64).nullable().optional(),
  spaceComplexity: z.string().trim().max(64).nullable().optional(),
  status: PrepStatusSchema.optional(),
});
export type ExtensionPrepCaptureRequest = z.infer<typeof ExtensionPrepCaptureRequestSchema>;

export const ExtensionPrepCaptureResponseSchema = z.object({
  pageId: z.string().min(1),
  title: z.string().min(1),
  created: z.boolean(),
  pagePath: z.string().min(1),
});
export type ExtensionPrepCaptureResponse = z.infer<typeof ExtensionPrepCaptureResponseSchema>;

export interface ParsedPrepProblemUrl {
  source: ExtensionPrepSource;
  slug: string;
  canonicalUrl: string;
}

export function prepRootPageId(track: PrepTrack): string {
  return PREP_ROOT_PAGE_IDS[track];
}

export function normalizePrepSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^\/+|\/+$/g, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Parses a LeetCode or NeetCode problem URL into its canonical source and slug.
 * Returns null for non-problem pages (home, lists, profiles, etc.).
 */
export function parsePrepProblemUrl(rawUrl: string): ParsedPrepProblemUrl | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const parsed = URL.parse(trimmed);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const segments = parsed.pathname.split("/").filter(Boolean);

  if (host === "leetcode.com" || host === "leetcode.cn") {
    if (segments[0]?.toLowerCase() !== "problems" || !segments[1]) {
      return null;
    }
    const slug = normalizePrepSlug(segments[1]);
    if (!slug) return null;
    return {
      source: "leetcode",
      slug,
      canonicalUrl: `https://leetcode.com/problems/${slug}/`,
    };
  }

  if (host === "neetcode.io") {
    if (segments[0]?.toLowerCase() !== "problems" || !segments[1]) {
      return null;
    }
    const slug = normalizePrepSlug(segments[1]);
    if (!slug) return null;
    return {
      source: "neetcode",
      slug,
      canonicalUrl: `https://neetcode.io/problems/${slug}`,
    };
  }

  return null;
}

export function normalizePrepTag(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function dedupePrepTags(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const cleaned = normalizePrepTag(raw);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

export function createEmptyPrepDoc(): PrepDocJson {
  return {
    type: "doc",
    content: [{ type: "paragraph" }],
  };
}

/** Converts simple user markdown notes (headings, bullets, paragraphs, fenced code) into ProseMirror nodes. */
export function markdownNotesToPrepNodes(markdown: string): PrepDocNode[] {
  const normalized = markdown.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [{ type: "paragraph" }];
  }

  const lines = normalized.split("\n");
  const nodes: PrepDocNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) i += 1;
      nodes.push({
        type: "codeBlock",
        attrs: lang ? { language: lang } : {},
        content: codeLines.length > 0 ? [{ type: "text", text: codeLines.join("\n") }] : [],
      });
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]?.length ?? 2;
      const text = headingMatch[2]?.trim() ?? "";
      nodes.push({
        type: "heading",
        attrs: { level },
        content: text ? [{ type: "text", text }] : [],
      });
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: PrepDocNode[] = [];
      while (i < lines.length && /^[-*]\s+/.test((lines[i] ?? "").trim())) {
        const text = (lines[i] ?? "").trim().replace(/^[-*]\s+/, "");
        items.push({
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: text ? [{ type: "text", text }] : [],
            },
          ],
        });
        i += 1;
      }
      nodes.push({ type: "bulletList", content: items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (i < lines.length) {
      const current = (lines[i] ?? "").trim();
      if (
        !current ||
        current.startsWith("```") ||
        /^#{1,3}\s+/.test(current) ||
        /^[-*]\s+/.test(current)
      ) {
        break;
      }
      paragraphLines.push(current);
      i += 1;
    }
    const text = paragraphLines.join(" ");
    nodes.push({
      type: "paragraph",
      content: text ? [{ type: "text", text }] : [],
    });
  }

  return nodes.length > 0 ? nodes : [{ type: "paragraph" }];
}

export interface BuildDsaProblemDocInput {
  title: string;
  source: PrepProblemSource;
  url: string | null;
  leetcodeNumber: number | null;
  difficulty: PrepDifficulty | null;
  problemHtml: string | null;
  notesMarkdown?: string;
  solutionCode?: string | null;
  language?: string | null;
  timeComplexity?: string | null;
  spaceComplexity?: string | null;
  runtime?: string | null;
  memory?: string | null;
  videoUrl?: string | null;
}

export function buildDsaProblemDoc(input: BuildDsaProblemDocInput): PrepDocJson {
  const content: PrepDocNode[] = [
    {
      type: PREP_NODE_TYPES.problemCard,
      attrs: {
        title: input.title,
        source: input.source,
        url: input.url,
        leetcodeNumber: input.leetcodeNumber,
        difficulty: input.difficulty,
        problemHtml: input.problemHtml ?? "",
        videoUrl: input.videoUrl ?? null,
        collapsed: false,
      },
    },
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Intuition & Takeaways" }],
    },
    ...markdownNotesToPrepNodes(input.notesMarkdown ?? ""),
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Solution" }],
    },
    {
      type: PREP_NODE_TYPES.solutionBlock,
      attrs: {
        language: input.language ?? "python",
        timeComplexity: input.timeComplexity ?? "",
        spaceComplexity: input.spaceComplexity ?? "",
        runtime: input.runtime ?? "",
        memory: input.memory ?? "",
        code: input.solutionCode ?? "",
      },
    },
    { type: "paragraph" },
  ];

  return { type: "doc", content };
}

export interface AppendCaptureNotesInput {
  notesMarkdown: string;
  solutionCode?: string | null;
  language?: string | null;
  timeComplexity?: string | null;
  spaceComplexity?: string | null;
  runtime?: string | null;
  memory?: string | null;
  dateLabel?: string;
}

/** Appends a fresh solve session's notes and updates or appends the solution block without losing prior notes. */
export function appendCaptureNotesToPrepDoc(
  doc: PrepDocJson,
  input: AppendCaptureNotesInput,
): PrepDocJson {
  const existingContent = [...(doc.content ?? [])];
  const updated: PrepDocNode[] = [];
  let updatedSolution = false;

  for (const node of existingContent) {
    if (node.type === PREP_NODE_TYPES.solutionBlock && input.solutionCode && !updatedSolution) {
      updatedSolution = true;
      updated.push({
        ...node,
        attrs: {
          ...(node.attrs ?? {}),
          language: input.language ?? node.attrs?.language ?? "python",
          timeComplexity:
            input.timeComplexity !== undefined
              ? (input.timeComplexity ?? "")
              : (node.attrs?.timeComplexity ?? ""),
          spaceComplexity:
            input.spaceComplexity !== undefined
              ? (input.spaceComplexity ?? "")
              : (node.attrs?.spaceComplexity ?? ""),
          runtime: input.runtime ?? node.attrs?.runtime ?? "",
          memory: input.memory ?? node.attrs?.memory ?? "",
          code: input.solutionCode,
        },
      });
    } else {
      updated.push(node);
    }
  }

  const trimmedNotes = input.notesMarkdown.trim();
  if (trimmedNotes) {
    const heading = input.dateLabel ? `Revisit Notes (${input.dateLabel})` : "Revisit Notes";
    updated.push(
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: heading }],
      },
      ...markdownNotesToPrepNodes(trimmedNotes),
    );
  }

  if (input.solutionCode && !updatedSolution) {
    updated.push({
      type: PREP_NODE_TYPES.solutionBlock,
      attrs: {
        language: input.language ?? "python",
        timeComplexity: input.timeComplexity ?? "",
        spaceComplexity: input.spaceComplexity ?? "",
        runtime: input.runtime ?? "",
        memory: input.memory ?? "",
        code: input.solutionCode,
      },
    });
  }

  return { ...doc, type: "doc", content: updated };
}

export function buildSystemDesignStarterDoc(diagramId?: string): PrepDocJson {
  const content: PrepDocNode[] = [
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Requirements" }],
    },
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Functional: " }] }],
        },
        {
          type: "listItem",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Non-functional: " }] }],
        },
      ],
    },
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "High-Level Architecture" }],
    },
  ];

  if (diagramId) {
    content.push({
      type: PREP_NODE_TYPES.diagram,
      attrs: {
        diagramId,
        title: "High-Level Architecture",
      },
    });
  } else {
    content.push({ type: "paragraph" });
  }

  content.push(
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "API & Data Model" }],
    },
    { type: "paragraph" },
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Deep Dives & Trade-offs" }],
    },
    { type: "paragraph" },
  );

  return { type: "doc", content };
}

function containsChildPageNode(nodes: readonly PrepDocNode[] | undefined, pageId: string): boolean {
  if (!nodes) return false;
  for (const node of nodes) {
    if (node.type === PREP_NODE_TYPES.childPage && node.attrs?.pageId === pageId) {
      return true;
    }
    if (containsChildPageNode(node.content, pageId)) {
      return true;
    }
  }
  return false;
}

/** Idempotently appends a `prepChildPage` row to a parent document if it is not already referenced. */
export function appendChildPageNode(doc: PrepDocJson, pageId: string): PrepDocJson {
  const content = [...(doc.content ?? [])];
  if (containsChildPageNode(content, pageId)) {
    return doc;
  }
  const childNode: PrepDocNode = {
    type: PREP_NODE_TYPES.childPage,
    attrs: { pageId },
  };
  // Trim trailing empty paragraph before inserting so the list stays tight, then leave a cursor paragraph below.
  while (
    content.length > 0 &&
    content[content.length - 1]?.type === "paragraph" &&
    (!content[content.length - 1]?.content || content[content.length - 1]?.content?.length === 0)
  ) {
    content.pop();
  }
  content.push(childNode, { type: "paragraph" });
  return { ...doc, type: "doc", content };
}

function stripChildPageNodes(nodes: readonly PrepDocNode[], pageId: string): PrepDocNode[] {
  const result: PrepDocNode[] = [];
  for (const node of nodes) {
    if (node.type === PREP_NODE_TYPES.childPage && node.attrs?.pageId === pageId) {
      continue;
    }
    if (node.content) {
      result.push({ ...node, content: stripChildPageNodes(node.content, pageId) });
    } else {
      result.push(node);
    }
  }
  return result;
}

export function removeChildPageNode(doc: PrepDocJson, pageId: string): PrepDocJson {
  const next = stripChildPageNodes(doc.content ?? [], pageId);
  return {
    ...doc,
    type: "doc",
    content: next.length > 0 ? next : [{ type: "paragraph" }],
  };
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extracts searchable plain text from a ProseMirror document, including problem statements and solution code. */
export function extractPlainTextFromPrepDoc(doc: PrepDocJson): string {
  const chunks: string[] = [];

  const walk = (node: PrepDocNode) => {
    if (typeof node.text === "string" && node.text.trim()) {
      chunks.push(node.text.trim());
    }
    if (node.type === PREP_NODE_TYPES.problemCard && node.attrs) {
      if (typeof node.attrs.title === "string" && node.attrs.title.trim()) {
        chunks.push(node.attrs.title.trim());
      }
      if (typeof node.attrs.problemHtml === "string" && node.attrs.problemHtml.trim()) {
        const plain = stripHtmlTags(node.attrs.problemHtml);
        if (plain) chunks.push(plain);
      }
    }
    if (node.type === PREP_NODE_TYPES.solutionBlock && node.attrs) {
      for (const key of ["language", "timeComplexity", "spaceComplexity", "code"] as const) {
        const val = node.attrs[key];
        if (typeof val === "string" && val.trim()) {
          chunks.push(val.trim());
        }
      }
    }
    if (node.type === PREP_NODE_TYPES.diagram && node.attrs) {
      if (typeof node.attrs.title === "string" && node.attrs.title.trim()) {
        chunks.push(node.attrs.title.trim());
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  };

  for (const child of doc.content ?? []) {
    walk(child);
  }
  return chunks.join("\n").trim();
}
