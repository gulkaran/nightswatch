/**
 * Regenerates `apps/server/neetcode-catalog.json` from NeetCode's public problem dataset.
 *
 * Run `pnpm --filter @nightswatch/server run prep:import-catalog` from the repository root.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type PrepDifficulty, PrepDifficultySchema, normalizePrepSlug } from "@nightswatch/shared";
import { z } from "zod";

const SOURCE_URL =
  "https://raw.githubusercontent.com/neetcode-gh/leetcode/main/.problemSiteData.json";

const RawNeetCodeEntrySchema = z.object({
  problem: z.string().min(1),
  pattern: z.string().min(1),
  link: z.string().min(1),
  difficulty: z.string().min(1),
  code: z.string().optional(),
  video: z.string().optional(),
  blind75: z.boolean().optional(),
  neetcode150: z.boolean().optional(),
});

export interface CatalogEntryJson {
  slug: string;
  leetcodeNumber: number | null;
  title: string;
  difficulty: PrepDifficulty;
  pattern: string;
  lists: string[];
  videoUrl: string | null;
  companies: string[];
}

/** Curated high-signal company tags for popular Blind 75 / NeetCode 150 problems. */
const CURATED_COMPANIES: Record<string, readonly string[]> = {
  "two-sum": ["Google", "Meta", "Amazon", "Apple", "Microsoft", "Bloomberg"],
  "contains-duplicate": ["Amazon", "Google", "Apple", "Microsoft"],
  "valid-anagram": ["Amazon", "Google", "Meta", "Bloomberg", "Uber"],
  "group-anagrams": ["Amazon", "Meta", "Google", "Bloomberg", "Uber", "Apple"],
  "top-k-frequent-elements": ["Meta", "Amazon", "Google", "Uber", "Apple", "Bloomberg"],
  "product-of-array-except-self": ["Amazon", "Meta", "Google", "Apple", "Microsoft", "Uber"],
  "valid-sudoku": ["Amazon", "Apple", "Google", "Uber", "Bloomberg"],
  "encode-and-decode-strings": ["Google", "Meta", "Amazon", "Databricks"],
  "longest-consecutive-sequence": ["Google", "Amazon", "Meta", "Bloomberg", "Microsoft"],
  "valid-palindrome": ["Meta", "Amazon", "Microsoft", "Apple", "Google"],
  "two-sum-ii-input-array-is-sorted": ["Amazon", "Google", "Meta", "Apple"],
  "3sum": ["Meta", "Amazon", "Google", "Microsoft", "Apple", "Bloomberg"],
  "container-with-most-water": ["Amazon", "Google", "Meta", "Apple", "Bloomberg"],
  "trapping-rain-water": ["Amazon", "Google", "Meta", "Bloomberg", "Apple", "Stripe"],
  "best-time-to-buy-and-sell-stock": ["Amazon", "Meta", "Google", "Microsoft", "Bloomberg"],
  "longest-substring-without-repeating-characters": [
    "Amazon",
    "Google",
    "Meta",
    "Microsoft",
    "Bloomberg",
    "Apple",
  ],
  "longest-repeating-character-replacement": ["Google", "Amazon", "Meta", "Uber"],
  "permutation-in-string": ["Microsoft", "Amazon", "Meta", "Google"],
  "minimum-window-substring": ["Meta", "Amazon", "Google", "Uber", "Airbnb", "Databricks"],
  "sliding-window-maximum": ["Amazon", "Google", "Meta", "Uber", "Databricks"],
  "valid-parentheses": ["Amazon", "Meta", "Google", "Bloomberg", "Microsoft", "Apple"],
  "min-stack": ["Amazon", "Google", "Meta", "Bloomberg", "Microsoft"],
  "evaluate-reverse-polish-notation": ["Amazon", "Google", "Microsoft", "Bloomberg"],
  "generate-parentheses": ["Amazon", "Google", "Meta", "Microsoft", "Uber"],
  "daily-temperatures": ["Meta", "Amazon", "Google", "Bloomberg", "Apple"],
  "car-fleet": ["Google", "Amazon", "Uber"],
  "largest-rectangle-in-histogram": ["Amazon", "Google", "Meta", "Microsoft", "Bloomberg"],
  "binary-search": ["Google", "Amazon", "Meta", "Microsoft", "Apple"],
  "search-a-2d-matrix": ["Amazon", "Microsoft", "Google", "Meta", "Bloomberg"],
  "koko-eating-bananas": ["Google", "Meta", "Amazon", "Uber", "Airbnb"],
  "find-minimum-in-rotated-sorted-array": ["Amazon", "Meta", "Microsoft", "Google", "Bloomberg"],
  "search-in-rotated-sorted-array": ["Meta", "Amazon", "Google", "Microsoft", "Bloomberg", "Uber"],
  "time-based-key-value-store": ["Google", "Stripe", "Databricks", "Snowflake", "Netflix"],
  "median-of-two-sorted-arrays": ["Google", "Amazon", "Meta", "Microsoft", "Apple", "Bloomberg"],
  "reverse-linked-list": ["Amazon", "Google", "Meta", "Microsoft", "Apple"],
  "merge-two-sorted-lists": ["Amazon", "Meta", "Google", "Microsoft", "Apple"],
  "reorder-list": ["Meta", "Amazon", "Google", "Microsoft"],
  "remove-nth-node-from-end-of-list": ["Meta", "Amazon", "Google", "Microsoft", "Apple"],
  "copy-list-with-random-pointer": ["Meta", "Amazon", "Microsoft", "Google", "Bloomberg"],
  "add-two-numbers": ["Amazon", "Google", "Meta", "Microsoft", "Apple", "Bloomberg"],
  "linked-list-cycle": ["Amazon", "Microsoft", "Google", "Meta", "Apple"],
  "find-the-duplicate-number": ["Amazon", "Google", "Meta", "Microsoft", "Bloomberg"],
  "lru-cache": [
    "Meta",
    "Amazon",
    "Google",
    "Microsoft",
    "Uber",
    "Stripe",
    "Netflix",
    "Bloomberg",
    "Databricks",
  ],
  "merge-k-sorted-lists": ["Meta", "Amazon", "Google", "Microsoft", "Uber", "Airbnb"],
  "reverse-nodes-in-k-group": ["Amazon", "Microsoft", "Meta", "Google", "Uber"],
  "invert-binary-tree": ["Google", "Amazon", "Meta", "Apple", "Microsoft"],
  "maximum-depth-of-binary-tree": ["Amazon", "Google", "Meta", "Microsoft"],
  "diameter-of-binary-tree": ["Meta", "Amazon", "Google", "Microsoft", "Apple"],
  "balanced-binary-tree": ["Amazon", "Google", "Meta", "Microsoft"],
  "same-tree": ["Amazon", "Google", "Meta", "Microsoft"],
  "subtree-of-another-tree": ["Amazon", "Meta", "Google", "Microsoft"],
  "lowest-common-ancestor-of-a-binary-search-tree": ["Meta", "Amazon", "Google", "Microsoft"],
  "binary-tree-level-order-traversal": ["Meta", "Amazon", "Google", "Microsoft", "Bloomberg"],
  "binary-tree-right-side-view": ["Meta", "Amazon", "Google", "Bloomberg"],
  "count-good-nodes-in-binary-tree": ["Microsoft", "Amazon", "Meta", "Google"],
  "validate-binary-search-tree": ["Amazon", "Meta", "Google", "Microsoft", "Bloomberg"],
  "kth-smallest-element-in-a-bst": ["Amazon", "Meta", "Google", "Uber", "Microsoft"],
  "construct-binary-tree-from-preorder-and-inorder-traversal": [
    "Amazon",
    "Microsoft",
    "Meta",
    "Google",
    "Bloomberg",
  ],
  "binary-tree-maximum-path-sum": ["Meta", "Google", "Amazon", "Microsoft", "Databricks"],
  "serialize-and-deserialize-binary-tree": [
    "Meta",
    "Amazon",
    "Google",
    "Uber",
    "Microsoft",
    "Snowflake",
  ],
  "implement-trie-prefix-tree": ["Google", "Amazon", "Meta", "Microsoft", "Uber", "Stripe"],
  "design-add-and-search-words-data-structure": ["Meta", "Amazon", "Google", "Microsoft"],
  "word-search-ii": ["Amazon", "Uber", "Google", "Meta", "Airbnb", "Microsoft"],
  "kth-largest-element-in-a-stream": ["Amazon", "Google", "Meta"],
  "last-stone-weight": ["Amazon", "Google", "Meta"],
  "k-closest-points-to-origin": ["Meta", "Amazon", "Google", "Uber", "Apple"],
  "kth-largest-element-in-an-array": ["Meta", "Amazon", "Google", "Microsoft", "Uber"],
  "task-scheduler": ["Meta", "Amazon", "Google", "Uber", "Microsoft"],
  "design-twitter": ["Amazon", "Meta", "Google", "Uber", "Netflix"],
  "find-median-from-data-stream": [
    "Amazon",
    "Google",
    "Meta",
    "Microsoft",
    "Apple",
    "Uber",
    "Databricks",
  ],
  subsets: ["Meta", "Amazon", "Google", "Bloomberg", "Apple"],
  "combination-sum": ["Amazon", "Meta", "Google", "Airbnb", "Microsoft"],
  permutations: ["Amazon", "Meta", "Google", "Microsoft", "Bloomberg"],
  "subsets-ii": ["Amazon", "Meta", "Google", "Bloomberg"],
  "combination-sum-ii": ["Amazon", "Meta", "Google", "Uber"],
  "word-search": ["Amazon", "Meta", "Google", "Microsoft", "Bloomberg", "Uber"],
  "palindrome-partitioning": ["Google", "Meta", "Amazon", "Apple"],
  "letter-combinations-of-a-phone-number": ["Amazon", "Meta", "Google", "Microsoft", "Uber"],
  "n-queens": ["Google", "Amazon", "Meta", "Apple"],
  "number-of-islands": ["Amazon", "Meta", "Google", "Microsoft", "Bloomberg", "Uber", "Apple"],
  "clone-graph": ["Meta", "Google", "Amazon", "Microsoft", "Bloomberg"],
  "max-area-of-island": ["Amazon", "Meta", "Google", "Uber", "DoorDash"],
  "pacific-atlantic-water-flow": ["Google", "Amazon", "Meta", "Uber"],
  "surrounded-regions": ["Google", "Amazon", "Meta", "Microsoft"],
  "rotting-oranges": ["Amazon", "Google", "Meta", "Microsoft", "Uber"],
  "walls-and-gates": ["Meta", "Google", "Amazon", "Uber"],
  "course-schedule": ["Amazon", "Meta", "Google", "Microsoft", "Uber", "Bloomberg", "Snowflake"],
  "course-schedule-ii": ["Amazon", "Google", "Meta", "Uber", "Microsoft", "Databricks"],
  "redundant-connection": ["Google", "Amazon", "Meta"],
  "number-of-connected-components-in-an-undirected-graph": ["Amazon", "Google", "Meta", "Uber"],
  "graph-valid-tree": ["Google", "Meta", "Amazon", "LinkedIn"],
  "word-ladder": ["Amazon", "Meta", "Google", "Uber", "Microsoft", "Bloomberg"],
  "reconstruct-itinerary": ["Google", "Meta", "Amazon", "Uber", "Airbnb", "Netflix"],
  "min-cost-to-connect-all-points": ["Google", "Amazon", "Meta"],
  "network-delay-time": ["Google", "Amazon", "Meta", "Uber"],
  "swim-in-rising-water": ["Google", "Amazon", "Meta"],
  "alien-dictionary": ["Meta", "Google", "Amazon", "Airbnb", "Uber", "Stripe"],
  "cheapest-flights-within-k-stops": ["Airbnb", "Google", "Amazon", "Uber", "Stripe"],
  "climbing-stairs": ["Amazon", "Google", "Meta", "Apple", "Microsoft"],
  "min-cost-climbing-stairs": ["Amazon", "Google", "Bloomberg"],
  "house-robber": ["Amazon", "Google", "Meta", "Apple", "Microsoft", "Airbnb"],
  "house-robber-ii": ["Google", "Amazon", "Meta", "Microsoft"],
  "longest-palindromic-substring": ["Amazon", "Google", "Meta", "Microsoft", "Apple", "Bloomberg"],
  "palindromic-substrings": ["Meta", "Google", "Amazon", "Microsoft"],
  "decode-ways": ["Meta", "Amazon", "Google", "Uber", "Microsoft", "Bloomberg"],
  "coin-change": ["Amazon", "Google", "Meta", "Microsoft", "Apple", "Bloomberg", "Uber"],
  "maximum-product-subarray": ["Amazon", "Google", "Meta", "Microsoft", "Bloomberg"],
  "word-break": ["Meta", "Amazon", "Google", "Apple", "Bloomberg", "Uber"],
  "longest-increasing-subsequence": ["Google", "Amazon", "Meta", "Microsoft", "Apple"],
  "partition-equal-subset-sum": ["Meta", "Amazon", "Google", "Apple"],
  "unique-paths": ["Google", "Amazon", "Meta", "Microsoft", "Bloomberg"],
  "longest-common-subsequence": ["Amazon", "Google", "Meta", "Microsoft"],
  "best-time-to-buy-and-sell-stock-with-cooldown": ["Google", "Amazon", "Meta", "Bloomberg"],
  "coin-change-ii": ["Amazon", "Google", "Meta", "Bloomberg"],
  "target-sum": ["Meta", "Amazon", "Google"],
  "interleaving-string": ["Google", "Amazon", "Meta", "Apple"],
  "longest-increasing-path-in-a-matrix": ["Google", "Meta", "Amazon", "Uber", "Snowflake"],
  "distinct-subsequences": ["Google", "Amazon", "Meta"],
  "edit-distance": ["Google", "Amazon", "Meta", "Microsoft", "Bloomberg", "Databricks"],
  "burst-balloons": ["Google", "Amazon", "Meta", "Uber"],
  "regular-expression-matching": ["Meta", "Google", "Amazon", "Airbnb", "Uber"],
  "maximum-subarray": ["Amazon", "Google", "Meta", "Microsoft", "Apple", "Bloomberg"],
  "jump-game": ["Amazon", "Google", "Meta", "Microsoft", "Apple"],
  "jump-game-ii": ["Amazon", "Google", "Meta", "Bloomberg", "Apple"],
  "gas-station": ["Amazon", "Google", "Meta", "Microsoft", "Bloomberg"],
  "hand-of-straights": ["Google", "Amazon"],
  "merge-triplets-to-form-target-triplet": ["Google", "Amazon"],
  "partition-labels": ["Amazon", "Meta", "Google"],
  "valid-parenthesis-string": ["Meta", "Amazon", "Google"],
  "insert-interval": ["Google", "Meta", "Amazon", "Microsoft", "Stripe"],
  "merge-intervals": [
    "Meta",
    "Google",
    "Amazon",
    "Microsoft",
    "Apple",
    "Bloomberg",
    "Uber",
    "Stripe",
    "Databricks",
  ],
  "non-overlapping-intervals": ["Meta", "Amazon", "Google", "Microsoft", "Stripe"],
  "meeting-rooms": ["Meta", "Amazon", "Google", "Microsoft"],
  "meeting-rooms-ii": ["Meta", "Amazon", "Google", "Microsoft", "Bloomberg", "Uber", "Stripe"],
  "minimum-interval-to-include-each-query": ["Google", "Amazon", "Stripe"],
  "rotate-image": ["Amazon", "Google", "Meta", "Microsoft", "Apple", "Bloomberg"],
  "spiral-matrix": ["Amazon", "Google", "Meta", "Microsoft", "Apple", "Bloomberg"],
  "set-matrix-zeroes": ["Amazon", "Meta", "Microsoft", "Google", "Apple"],
  "happy-number": ["Google", "Amazon", "Meta", "Apple"],
  "plus-one": ["Google", "Meta", "Amazon", "Microsoft"],
  "powx-n": ["Meta", "Amazon", "Google", "Microsoft", "Bloomberg"],
  "multiply-strings": ["Meta", "Google", "Amazon", "Microsoft"],
  "detect-squares": ["Google", "Amazon"],
  "single-number": ["Amazon", "Google", "Meta", "Apple", "Microsoft"],
  "number-of-1-bits": ["Amazon", "Apple", "Google", "Microsoft"],
  "counting-bits": ["Amazon", "Google", "Meta", "Apple"],
  "reverse-bits": ["Apple", "Amazon", "Google", "Meta"],
  "missing-number": ["Amazon", "Google", "Meta", "Microsoft", "Apple"],
  "sum-of-two-integers": ["Meta", "Amazon", "Google", "Microsoft"],
  "reverse-integer": ["Amazon", "Apple", "Google", "Meta", "Bloomberg"],
};

function parseLeetCodeNumber(code: string | undefined): number | null {
  if (!code) return null;
  const match = /^0*(\d+)-/.exec(code.trim());
  if (!match?.[1]) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function buildVideoUrl(videoId: string | undefined): string | null {
  const cleaned = videoId?.trim();
  if (!cleaned) return null;
  if (cleaned.startsWith("https://") || cleaned.startsWith("http://")) {
    return cleaned;
  }
  return `https://www.youtube.com/watch?v=${encodeURIComponent(cleaned)}`;
}

async function main() {
  const response = await fetch(SOURCE_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch NeetCode dataset: HTTP ${response.status}`);
  }
  const rawJson: unknown = await response.json();
  const parsed = z.array(RawNeetCodeEntrySchema).parse(rawJson);

  const seen = new Set<string>();
  const catalog: CatalogEntryJson[] = [];

  for (const item of parsed) {
    const slug = normalizePrepSlug(item.link.replace(/^\/+|\/+$/g, ""));
    if (!slug || seen.has(slug)) {
      continue;
    }
    seen.add(slug);

    const difficulty = PrepDifficultySchema.parse(item.difficulty.trim().toLowerCase());
    const lists: string[] = [];
    if (item.blind75) lists.push("Blind 75");
    if (item.neetcode150) lists.push("NeetCode 150");
    lists.push("NeetCode All");

    catalog.push({
      slug,
      leetcodeNumber: parseLeetCodeNumber(item.code),
      title: item.problem.trim(),
      difficulty,
      pattern: item.pattern.trim(),
      lists,
      videoUrl: buildVideoUrl(item.video),
      companies: [...(CURATED_COMPANIES[slug] ?? [])],
    });
  }

  const outPath = fileURLToPath(new URL("../../neetcode-catalog.json", import.meta.url));
  writeFileSync(outPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");

  console.log(
    JSON.stringify({
      outPath,
      total: catalog.length,
      blind75: catalog.filter((entry) => entry.lists.includes("Blind 75")).length,
      neetcode150: catalog.filter((entry) => entry.lists.includes("NeetCode 150")).length,
      withCompanies: catalog.filter((entry) => entry.companies.length > 0).length,
    }),
  );
}

await main();
