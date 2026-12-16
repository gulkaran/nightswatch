import { type ResumeDocument, diffResumeDocuments } from "@nightswatch/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ResumeDiffSheet } from "./ResumeDiffSheet";

function resume(text: string): ResumeDocument {
  return {
    header: { name: "Alex", phone: "555", email: "alex@example.org" },
    experience: [],
    education: [{ id: "e", school: "College", degree: "BA", dates: "2020", location: "" }],
    projects: [
      {
        id: "p",
        name: "Editor",
        stack: "TS",
        bullets: [
          { id: "b1", text },
          { id: "b2", text: "Added tests" },
        ],
      },
      { id: "p2", name: "Unchanged project", stack: "JS", bullets: [] },
    ],
    skills: [{ id: "s", category: "Languages", items: ["TypeScript"] }],
  };
}
const base = resume("Built the editor");

it("keeps context in a changed project and makes only the edited bullet focusable", () => {
  const tailored = resume("Built the collaborative editor");
  const hunks = diffResumeDocuments(base, tailored);
  const html = renderToStaticMarkup(
    <ResumeDiffSheet
      baseResume={base}
      tailoredResume={tailored}
      diffHunks={[...hunks, ...hunks.map((hunk) => ({ ...hunk, targetId: "b2" }))]}
    />,
  );
  const items = Array.from(html.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/g), (match) => match[0]);
  const editedItem = items.find((item) => item.includes("collaborative"));
  const unchangedItem = items.find((item) => item.includes("Added tests"));

  expect(editedItem).toBeDefined();
  expect(editedItem).toMatch(/tabindex="0"/i);
  expect(unchangedItem).toBeDefined();
  expect(unchangedItem).not.toMatch(/tabindex/i);
  expect(html.match(/tabindex="0"/gi)).toHaveLength(1);
  expect(html).not.toMatch(/Alex|555|alex@example|College|Unchanged project|Languages|Why/);
});

it("omits formatting-only edits even when a rationale exists", () => {
  const tailored = resume("Built the **editor**");
  const html = renderToStaticMarkup(
    <ResumeDiffSheet
      baseResume={base}
      tailoredResume={tailored}
      diffHunks={[
        {
          id: "h1",
          section: "Projects",
          targetId: "b1",
          before: "Built the editor",
          after: "Built the **editor**",
          reason: "Bold keyword for emphasis",
        },
      ]}
    />,
  );
  expect(html).toContain("No changes to show");
  expect(html).not.toMatch(/tabindex/i);
});

it("shows deletions even when all projects and skills are gone", () => {
  const tailored = { ...base, projects: [], skills: [] };
  const html = renderToStaticMarkup(
    <ResumeDiffSheet baseResume={base} tailoredResume={tailored} diffHunks={[]} />,
  );
  expect(html).toContain("Built the editor");
  expect(html).toContain("TypeScript");
  expect(html).not.toMatch(/tabindex/i);
});
