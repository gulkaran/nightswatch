import { formatPostingBlocks } from "@/lib/format-posting";
import type { KeywordSpan } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";

describe("formatPostingBlocks", () => {
  it("parses headings, paragraphs, and bullet lists while preserving keyword highlights", () => {
    const description = [
      "This role is for applicants actively looking to start before December 1, 2026.",
      "",
      "Who we are",
      "",
      "Stripe builds programmable financial infrastructure for the internet.",
      "",
      "What you'll do",
      "- Design resilient distributed systems in Go and TypeScript",
      "- Collaborate with product engineers across teams",
    ].join("\n");

    const infraStart = description.indexOf("infrastructure");
    const goStart = description.indexOf("Go");
    const spans: KeywordSpan[] = [
      {
        id: "k1",
        text: "infrastructure",
        kind: "extracted",
        category: "domain",
        importance: "implied",
        startOffset: infraStart,
        endOffset: infraStart + "infrastructure".length,
      },
      {
        id: "k2",
        text: "Go",
        kind: "programmatic",
        category: "technology",
        importance: "required",
        startOffset: goStart,
        endOffset: goStart + "Go".length,
      },
    ];

    const blocks = formatPostingBlocks(description, spans);

    expect(blocks.map((b) => b.kind)).toEqual([
      "paragraph",
      "heading",
      "paragraph",
      "heading",
      "list",
    ]);

    const heading1 = blocks[1];
    expect(heading1?.kind === "heading" && heading1.content.text).toBe("Who we are");

    const para2 = blocks[2];
    expect(para2?.kind).toBe("paragraph");
    if (para2?.kind === "paragraph") {
      const keywordSeg = para2.content.segments.find((s) => s.kind === "keyword");
      expect(keywordSeg?.text).toBe("infrastructure");
    }

    const listBlock = blocks[4];
    expect(listBlock?.kind).toBe("list");
    if (listBlock?.kind === "list") {
      expect(listBlock.items).toHaveLength(2);
      expect(listBlock.items[0]?.text).toBe(
        "Design resilient distributed systems in Go and TypeScript",
      );
      const goSeg = listBlock.items[0]?.segments.find((s) => s.kind === "keyword");
      expect(goSeg?.text).toBe("Go");
    }
  });

  it("strips explicit markdown heading markers", () => {
    const description = "### Minimum Qualifications\n\n- 3+ years of React experience";
    const blocks = formatPostingBlocks(description, []);
    expect(blocks[0]?.kind).toBe("heading");
    if (blocks[0]?.kind === "heading") {
      expect(blocks[0].content.text).toBe("Minimum Qualifications");
    }
  });
});
