import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type PrepCatalogProblem,
  PrepCatalogProblemSchema,
  type PrepCatalogResponse,
  PrepCatalogResponseSchema,
  type PrepDifficulty,
  PrepDifficultySchema,
  normalizePrepSlug,
} from "@nightswatch/shared";
import { isNotNull } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { prepDsaMeta } from "../db/schema.js";

const CatalogSnapshotItemSchema = z.object({
  slug: z.string().min(1),
  leetcodeNumber: z.number().int().positive().nullable(),
  title: z.string().min(1),
  difficulty: PrepDifficultySchema,
  pattern: z.string().min(1),
  lists: z.array(z.string().min(1)),
  videoUrl: z.string().url().nullable(),
  companies: z.array(z.string().min(1)),
});

export interface CatalogProblem {
  slug: string;
  leetcodeNumber: number | null;
  title: string;
  difficulty: PrepDifficulty;
  pattern: string;
  lists: readonly string[];
  companies: readonly string[];
  leetcodeUrl: string;
  neetcodeUrl: string;
  videoUrl: string | null;
}

export interface PrepCatalogFilters {
  q?: string;
  pattern?: string;
  list?: string;
  difficulty?: PrepDifficulty;
  company?: string;
  limit?: number;
}

/**
 * Known NeetCode.io problem slugs that differ from LeetCode's canonical `titleSlug`.
 * Maps `neetcode.io/problems/<key>` -> `leetcode.com/problems/<value>/`.
 */
const NEETCODE_TO_LEETCODE_SLUG: Record<string, string> = {
  "duplicate-integer": "contains-duplicate",
  "is-anagram": "valid-anagram",
  "two-integer-sum": "two-sum",
  "anagram-groups": "group-anagrams",
  "top-k-elements-in-list": "top-k-frequent-elements",
  "products-of-array-discluding-self": "product-of-array-except-self",
  "string-encode-and-decode": "encode-and-decode-strings",
  "is-palindrome": "valid-palindrome",
  "two-integer-sum-ii": "two-sum-ii-input-array-is-sorted",
  "three-integer-sum": "3sum",
  "max-water-container": "container-with-most-water",
  "buy-and-sell-crypto": "best-time-to-buy-and-sell-stock",
  "longest-substring-without-duplicates": "longest-substring-without-repeating-characters",
  "longest-repeating-substring-with-replacement": "longest-repeating-character-replacement",
  "permutation-string": "permutation-in-string",
  "minimum-window-with-characters": "minimum-window-substring",
  "validate-parentheses": "valid-parentheses",
  "minimum-stack": "min-stack",
  "search-2d-matrix": "search-a-2d-matrix",
  "eating-bananas": "koko-eating-bananas",
  "find-target-in-rotated-sorted-array": "search-in-rotated-sorted-array",
  "reverse-a-linked-list": "reverse-linked-list",
  "merge-two-sorted-linked-lists": "merge-two-sorted-lists",
  "reorder-linked-list": "reorder-list",
  "remove-node-from-end-of-linked-list": "remove-nth-node-from-end-of-list",
  "copy-linked-list-with-random-pointer": "copy-list-with-random-pointer",
  "linked-list-cycle-detection": "linked-list-cycle",
  "find-duplicate-integer": "find-the-duplicate-number",
  "merge-k-sorted-linked-lists": "merge-k-sorted-lists",
  "invert-a-binary-tree": "invert-binary-tree",
  "depth-of-binary-tree": "maximum-depth-of-binary-tree",
  "binary-tree-diameter": "diameter-of-binary-tree",
  "same-binary-tree": "same-tree",
  "subtree-of-a-binary-tree": "subtree-of-another-tree",
  "lowest-common-ancestor-in-binary-search-tree": "lowest-common-ancestor-of-a-binary-search-tree",
  "level-order-traversal-of-binary-tree": "binary-tree-level-order-traversal",
  "valid-binary-search-tree": "validate-binary-search-tree",
  "kth-smallest-integer-in-bst": "kth-smallest-element-in-a-bst",
  "binary-tree-from-preorder-and-inorder-traversal":
    "construct-binary-tree-from-preorder-and-inorder-traversal",
  "prefix-tree": "implement-trie-prefix-tree",
  "design-word-search-data-structure": "design-add-and-search-words-data-structure",
  "search-for-word-ii": "word-search-ii",
  "kth-largest-integer-in-a-stream": "kth-largest-element-in-a-stream",
  "task-scheduling": "task-scheduler",
  "design-twitter-feed": "design-twitter",
  "find-median-in-a-data-stream": "find-median-from-data-stream",
  "combination-target-sum": "combination-sum",
  "combination-target-sum-ii": "combination-sum-ii",
  "search-for-word": "word-search",
  "combinations-of-a-phone-number": "letter-combinations-of-a-phone-number",
  "count-number-of-islands": "number-of-islands",
  "rotting-fruit": "rotting-oranges",
  "islands-and-treasure": "walls-and-gates",
  "course-schedule-i": "course-schedule",
  "count-connected-components": "number-of-connected-components-in-an-undirected-graph",
  "valid-tree": "graph-valid-tree",
  "reconstruct-flight-path": "reconstruct-itinerary",
  "min-cost-to-connect-points": "min-cost-to-connect-all-points",
  "foreign-dictionary": "alien-dictionary",
  "cheapest-flight-path": "cheapest-flights-within-k-stops",
  "count-paths": "unique-paths",
  "buy-and-sell-crypto-with-cooldown": "best-time-to-buy-and-sell-stock-with-cooldown",
  "longest-increasing-path-in-matrix": "longest-increasing-path-in-a-matrix",
  "count-subsequences": "distinct-subsequences",
  "merge-triplets-to-form-target": "merge-triplets-to-form-target-triplet",
  "insert-new-interval": "insert-interval",
  "meeting-schedule": "meeting-rooms",
  "meeting-schedule-ii": "meeting-rooms-ii",
  "minimum-interval-including-query": "minimum-interval-to-include-each-query",
  "rotate-matrix": "rotate-image",
  "set-zeroes-in-matrix": "set-matrix-zeroes",
  "non-cyclical-number": "happy-number",
  "pow-x-n": "powx-n",
  "count-squares": "detect-squares",
  "number-of-one-bits": "number-of-1-bits",
};

const LEETCODE_TO_NEETCODE_SLUG: Record<string, string> = Object.fromEntries(
  Object.entries(NEETCODE_TO_LEETCODE_SLUG).map(([neetcodeSlug, leetcodeSlug]) => [
    leetcodeSlug,
    neetcodeSlug,
  ]),
);

const LIST_ORDER = ["Blind 75", "NeetCode 150", "NeetCode All"] as const;

export function resolveNeetCodeCatalogPath(): string {
  return fileURLToPath(new URL("../../neetcode-catalog.json", import.meta.url));
}

function loadCatalogSnapshot(
  catalogPath = resolveNeetCodeCatalogPath(),
): readonly CatalogProblem[] {
  const raw: unknown = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const items = z.array(CatalogSnapshotItemSchema).parse(raw);
  return Object.freeze(
    items.map((item) => {
      const neetcodeSlug = LEETCODE_TO_NEETCODE_SLUG[item.slug] ?? item.slug;
      return Object.freeze({
        slug: item.slug,
        leetcodeNumber: item.leetcodeNumber,
        title: item.title,
        difficulty: item.difficulty,
        pattern: item.pattern,
        lists: Object.freeze([...item.lists]),
        companies: Object.freeze([...item.companies]),
        leetcodeUrl: `https://leetcode.com/problems/${item.slug}/`,
        neetcodeUrl: `https://neetcode.io/problems/${neetcodeSlug}`,
        videoUrl: item.videoUrl,
      });
    }),
  );
}

export const ALL_CATALOG_PROBLEMS: readonly CatalogProblem[] = loadCatalogSnapshot();

const CATALOG_BY_SLUG = new Map<string, CatalogProblem>();
const CATALOG_BY_TITLE_SLUG = new Map<string, CatalogProblem>();
const PATTERN_SET = new Set<string>();
const LIST_SET = new Set<string>();
const COMPANY_SET = new Set<string>();

for (const entry of ALL_CATALOG_PROBLEMS) {
  CATALOG_BY_SLUG.set(entry.slug, entry);
  const titleSlug = normalizePrepSlug(entry.title);
  if (titleSlug && !CATALOG_BY_TITLE_SLUG.has(titleSlug)) {
    CATALOG_BY_TITLE_SLUG.set(titleSlug, entry);
  }
  PATTERN_SET.add(entry.pattern);
  for (const list of entry.lists) LIST_SET.add(list);
  for (const company of entry.companies) COMPANY_SET.add(company);
}

export const ALL_CATALOG_PATTERNS: readonly string[] = Object.freeze([...PATTERN_SET]);

export const ALL_CATALOG_LISTS: readonly string[] = Object.freeze([
  ...LIST_ORDER.filter((list) => LIST_SET.has(list)),
  ...[...LIST_SET].filter((list) => !(LIST_ORDER as readonly string[]).includes(list)).sort(),
]);

export const ALL_CATALOG_COMPANIES: readonly string[] = Object.freeze(
  [...COMPANY_SET].sort((a, b) => a.localeCompare(b)),
);

function stripLeadingCodeNumber(slug: string): string {
  return slug.replace(/^\d+-/, "");
}

/**
 * Resolves a LeetCode slug, NeetCode alternate slug (e.g. `duplicate-integer`), or problem title
 * to its canonical catalog entry.
 */
export function lookupCatalogProblem(
  slugOrNeetcodeSlug: string,
  titleFallback?: string,
): CatalogProblem | null {
  const normalized = normalizePrepSlug(slugOrNeetcodeSlug);
  if (normalized) {
    const direct = CATALOG_BY_SLUG.get(normalized);
    if (direct) return direct;

    const mapped = NEETCODE_TO_LEETCODE_SLUG[normalized];
    if (mapped) {
      const hit = CATALOG_BY_SLUG.get(mapped);
      if (hit) return hit;
    }

    const withoutCodePrefix = stripLeadingCodeNumber(normalized);
    if (withoutCodePrefix !== normalized) {
      const byStripped = CATALOG_BY_SLUG.get(withoutCodePrefix);
      if (byStripped) return byStripped;
    }

    const byTitle = CATALOG_BY_TITLE_SLUG.get(normalized);
    if (byTitle) return byTitle;
  }

  if (titleFallback) {
    const normalizedTitle = normalizePrepSlug(titleFallback);
    if (normalizedTitle) {
      const directTitleSlug = CATALOG_BY_SLUG.get(normalizedTitle);
      if (directTitleSlug) return directTitleSlug;

      const mappedTitleSlug = NEETCODE_TO_LEETCODE_SLUG[normalizedTitle];
      if (mappedTitleSlug) {
        const hit = CATALOG_BY_SLUG.get(mappedTitleSlug);
        if (hit) return hit;
      }

      const byTitle = CATALOG_BY_TITLE_SLUG.get(normalizedTitle);
      if (byTitle) return byTitle;
    }
  }

  return null;
}

export function searchCatalog(
  db: AppDatabase,
  filters: PrepCatalogFilters = {},
): PrepCatalogResponse {
  const existingRows = db
    .select({
      externalSlug: prepDsaMeta.externalSlug,
      pageId: prepDsaMeta.pageId,
    })
    .from(prepDsaMeta)
    .where(isNotNull(prepDsaMeta.externalSlug))
    .all();

  const existingBySlug = new Map<string, string>();
  for (const row of existingRows) {
    if (row.externalSlug) {
      existingBySlug.set(row.externalSlug.toLowerCase(), row.pageId);
    }
  }

  const query = filters.q?.trim().toLowerCase() ?? "";
  const querySlug = query ? normalizePrepSlug(query) : "";
  const patternFilter = filters.pattern?.trim().toLowerCase() ?? "";
  const listFilter = filters.list?.trim().toLowerCase() ?? "";
  const companyFilter = filters.company?.trim().toLowerCase() ?? "";
  const difficultyFilter = filters.difficulty ?? null;

  const problems: PrepCatalogProblem[] = [];

  for (const entry of ALL_CATALOG_PROBLEMS) {
    if (difficultyFilter && entry.difficulty !== difficultyFilter) {
      continue;
    }
    if (patternFilter && entry.pattern.toLowerCase() !== patternFilter) {
      continue;
    }
    if (listFilter && !entry.lists.some((list) => list.toLowerCase() === listFilter)) {
      continue;
    }
    if (
      companyFilter &&
      !entry.companies.some((company) => company.toLowerCase() === companyFilter)
    ) {
      continue;
    }
    if (query) {
      const numberMatch = entry.leetcodeNumber !== null && String(entry.leetcodeNumber) === query;
      const haystackMatch =
        entry.title.toLowerCase().includes(query) ||
        entry.slug.includes(querySlug || query) ||
        entry.pattern.toLowerCase().includes(query) ||
        entry.companies.some((company) => company.toLowerCase().includes(query));
      if (!numberMatch && !haystackMatch) {
        continue;
      }
    }

    problems.push(
      PrepCatalogProblemSchema.parse({
        slug: entry.slug,
        leetcodeNumber: entry.leetcodeNumber,
        title: entry.title,
        difficulty: entry.difficulty,
        pattern: entry.pattern,
        lists: [...entry.lists],
        companies: [...entry.companies],
        leetcodeUrl: entry.leetcodeUrl,
        neetcodeUrl: entry.neetcodeUrl,
        videoUrl: entry.videoUrl,
        existingPageId: existingBySlug.get(entry.slug) ?? null,
      }),
    );
    if (filters.limit !== undefined && problems.length >= filters.limit) {
      break;
    }
  }

  return PrepCatalogResponseSchema.parse({
    problems,
    patterns: [...ALL_CATALOG_PATTERNS],
    lists: [...ALL_CATALOG_LISTS],
  });
}
