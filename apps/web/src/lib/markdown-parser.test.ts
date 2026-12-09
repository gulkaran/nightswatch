import { describe, expect, it } from "vitest";
import { parseInlineMarkdown, parseMarkdown } from "./markdown-parser";

describe("markdown-parser", () => {
  it("parses headings, paragraphs, nested lists, and unfenced JSON blocks", () => {
    const sample = `# Role
You are a tailoring agent.

## Rules
- Keep **exact** metrics
  - Never invent numbers
  - Escape \`\\_\` and \`\\&\`
- Good _slot_ for \`resume_validate\`

{
  "keywords": [
    { "keyword": "Python" }
  ]
}`;

    const blocks = parseMarkdown(sample);
    expect(blocks.map((block) => block.type)).toEqual([
      "heading",
      "paragraph",
      "heading",
      "list",
      "code_block",
    ]);

    const listBlock = blocks[3];
    expect(listBlock?.type).toBe("list");
    if (listBlock?.type === "list") {
      expect(listBlock.ordered).toBe(false);
      expect(listBlock.items).toHaveLength(2);
      expect(listBlock.items[0]?.children).toHaveLength(1);
      const nested = listBlock.items[0]?.children[0];
      expect(nested?.type).toBe("list");
      if (nested?.type === "list") {
        expect(nested.items).toHaveLength(2);
      }
    }

    const codeBlock = blocks[4];
    expect(codeBlock?.type).toBe("code_block");
    if (codeBlock?.type === "code_block") {
      expect(codeBlock.language).toBe("json");
      expect(codeBlock.code).toContain('"keyword": "Python"');
    }
  });

  it("keeps snake_case identifiers literal and protects LaTeX escapes inside backticks", () => {
    const inlines = parseInlineMarkdown(
      "Use `resume_validate` and keep extract_keywords literal, but _emphasize_ *this* and `\\_`.",
    );

    expect(inlines).toEqual([
      { type: "text", value: "Use " },
      { type: "code", value: "resume_validate" },
      { type: "text", value: " and keep extract_keywords literal, but " },
      { type: "italic", children: [{ type: "text", value: "emphasize" }] },
      { type: "text", value: " " },
      { type: "italic", children: [{ type: "text", value: "this" }] },
      { type: "text", value: " and " },
      { type: "code", value: "\\_" },
      { type: "text", value: "." },
    ]);
  });

  it("rejects unsafe link protocols", () => {
    const inlines = parseInlineMarkdown(
      "Click [bad](javascript:alert(1)) or [ok](https://example.com)",
    );
    expect(inlines).toEqual([
      { type: "text", value: "Click [bad](javascript:alert(1)) or " },
      { type: "link", label: "ok", href: "https://example.com" },
    ]);
  });
});
