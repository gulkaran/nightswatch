import { describe, expect, it } from "vitest";
import { markdownToHtml } from "./markdown-dom";

describe("markdownToHtml", () => {
  it("renders headings, nested lists, inline formatting, and unfenced JSON blocks", () => {
    const sample = `# Role
Keep **exact** metrics and _slot_ checks for \`resume_validate\`.

## Rules
- Escape \`\\_\` and \`\\&\`
  - Nested bullet item

{
  "keywords": []
}`;

    const html = markdownToHtml(sample);
    expect(html).toContain("<h1>Role</h1>");
    expect(html).toContain("<strong>exact</strong>");
    expect(html).toContain("<em>slot</em>");
    expect(html).toContain("<code>resume_validate</code>");
    expect(html).toContain("<code>\\_</code>");
    expect(html).toContain("<code>\\&amp;</code>");
    expect(html).toContain("<ul><li>Nested bullet item</li></ul>");
    const preMatch = /<pre\b([^>]*)><code>([\s\S]*?)<\/code><\/pre>/.exec(html);
    expect(preMatch).not.toBeNull();
    expect(preMatch?.[1]).toContain('data-lang="json"');
    expect(preMatch?.[1]).toContain('data-unfenced="true"');
    expect(preMatch?.[2]).toContain("&quot;keywords&quot;: []");
  });

  it("escapes raw HTML tags to prevent injection", () => {
    const html = markdownToHtml("Do not run <script>alert(1)</script> tags.");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("returns an editable empty paragraph for empty input", () => {
    expect(markdownToHtml("")).toBe("<p><br></p>");
  });
});
