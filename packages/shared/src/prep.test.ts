import { describe, expect, it } from "vitest";
import {
  PREP_NODE_TYPES,
  appendCaptureNotesToPrepDoc,
  appendChildPageNode,
  buildDsaProblemDoc,
  buildSystemDesignStarterDoc,
  createEmptyPrepDoc,
  dedupePrepTags,
  extractPlainTextFromPrepDoc,
  parsePrepProblemUrl,
  removeChildPageNode,
} from "./prep.js";

describe("parsePrepProblemUrl", () => {
  it("parses LeetCode problem URLs across subpaths", () => {
    expect(parsePrepProblemUrl("https://leetcode.com/problems/two-sum/description/")).toEqual({
      source: "leetcode",
      slug: "two-sum",
      canonicalUrl: "https://leetcode.com/problems/two-sum/",
    });
    expect(
      parsePrepProblemUrl("https://www.leetcode.com/problems/lru-cache/submissions/1234567/"),
    ).toEqual({
      source: "leetcode",
      slug: "lru-cache",
      canonicalUrl: "https://leetcode.com/problems/lru-cache/",
    });
  });

  it("parses NeetCode problem URLs", () => {
    expect(parsePrepProblemUrl("https://neetcode.io/problems/duplicate-integer/question")).toEqual({
      source: "neetcode",
      slug: "duplicate-integer",
      canonicalUrl: "https://neetcode.io/problems/duplicate-integer",
    });
  });

  it("rejects non-problem pages and non-HTTP URLs", () => {
    expect(parsePrepProblemUrl("https://leetcode.com/problemset/all/")).toBeNull();
    expect(parsePrepProblemUrl("https://neetcode.io/roadmap")).toBeNull();
    expect(parsePrepProblemUrl("https://example.com/problems/two-sum")).toBeNull();
    expect(parsePrepProblemUrl("not a url")).toBeNull();
  });
});

describe("prep document helpers", () => {
  it("idempotently links and removes child pages in a parent doc", () => {
    const root = createEmptyPrepDoc();
    const once = appendChildPageNode(root, "page-1");
    const twice = appendChildPageNode(once, "page-1");

    expect(twice.content).toEqual(once.content);
    expect(
      once.content.filter(
        (node) => node.type === PREP_NODE_TYPES.childPage && node.attrs?.pageId === "page-1",
      ),
    ).toHaveLength(1);

    const removed = removeChildPageNode(twice, "page-1");
    expect(removed.content.some((node) => node.type === PREP_NODE_TYPES.childPage)).toBe(false);
  });

  it("builds DSA docs and extracts searchable text across prose, HTML statements, and code", () => {
    const doc = buildDsaProblemDoc({
      title: "Two Sum",
      source: "leetcode",
      url: "https://leetcode.com/problems/two-sum/",
      leetcodeNumber: 1,
      difficulty: "easy",
      problemHtml: "<p>Given an array of integers <code>nums</code> and a target.</p>",
      notesMarkdown: "### Hash map pass\n- Store complement index as you iterate.",
      solutionCode: "def twoSum(nums, target): pass",
      language: "python",
      timeComplexity: "O(n)",
      spaceComplexity: "O(n)",
    });

    const text = extractPlainTextFromPrepDoc(doc);
    expect(text).toContain("Two Sum");
    expect(text).toContain("Given an array of integers nums and a target.");
    expect(text).toContain("Store complement index as you iterate.");
    expect(text).toContain("def twoSum(nums, target): pass");

    const updated = appendCaptureNotesToPrepDoc(doc, {
      notesMarkdown: "Remember not to reuse the same index twice.",
      solutionCode: "def twoSum(nums, target): return [0, 1]",
      dateLabel: "2026-12-26",
    });
    const updatedText = extractPlainTextFromPrepDoc(updated);
    expect(updatedText).toContain("Store complement index as you iterate.");
    expect(updatedText).toContain("Remember not to reuse the same index twice.");
    expect(updatedText).toContain("return [0, 1]");
  });

  it("builds a System Design starter doc with an embedded diagram node", () => {
    const doc = buildSystemDesignStarterDoc("diag-1");
    expect(
      doc.content.some(
        (node) => node.type === PREP_NODE_TYPES.diagram && node.attrs?.diagramId === "diag-1",
      ),
    ).toBe(true);
  });

  it("deduplicates prep tags case-insensitively while preserving order", () => {
    expect(dedupePrepTags(["Sliding Window", " sliding  window ", "Two Pointers", ""])).toEqual([
      "Sliding Window",
      "Two Pointers",
    ]);
  });
});
