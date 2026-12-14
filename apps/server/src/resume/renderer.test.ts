import fs from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ResumeDocument } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { validateResumePdf } from "./pdf-validator.js";
import { escapeLatex, renderInlineMarkdownLatex, renderResumeTex } from "./renderer.js";
import { compileLatexWithTectonic, resolveTectonicBinary } from "./tectonic.js";

const SAMPLE_RESUME: ResumeDocument = {
  header: {
    name: "Gulkaran Singh",
    phone: "555-010-9999",
    email: "gulkaran@example.com",
    linkedin: "linkedin.com/in/gulkaran",
    github: "https://github.com/gulkaran",
  },
  experience: [
    {
      id: "exp-shopify",
      company: "Shopify",
      location: "Toronto, ON",
      roles: [
        {
          id: "role-se2",
          title: "Software Engineer II",
          dates: "May 2024 -- Present",
          bullets: [
            {
              id: "b1",
              text: "Cut p95 checkout latency by **38%** across $2.4M/hr GMV & 100% of regions.",
            },
            {
              id: "b2",
              text: "Migrated C# / Node_v20 workers to Go (~4x throughput, <10ms overhead).",
            },
          ],
        },
        {
          id: "role-intern",
          title: "Software Engineering Intern",
          dates: "May 2023 -- Aug 2023",
          bullets: [
            {
              id: "b3",
              text: "Shipped GraphQL billing hooks supporting **50k+** merchants.",
            },
          ],
        },
      ],
    },
  ],
  projects: [
    {
      id: "p1",
      name: "Nightswatch",
      stack: "TypeScript, SQLite, React",
      link: "https://github.com/gulkaran/nightswatch",
      bullets: [
        { id: "b4", text: "Built local-first job pipeline with **67%** lower token burn." },
      ],
    },
  ],
  education: [
    {
      id: "edu-1",
      school: "University of Waterloo",
      location: "Waterloo, ON",
      degree: "B.S. in Computer Science",
      dates: "Sep 2020 -- Apr 2024",
      gpa: "3.9/4.0",
    },
  ],
  skills: [
    { id: "sk-1", category: "Languages", items: ["Go", "TypeScript", "SQL", "C#"] },
    { id: "sk-2", category: "Infrastructure", items: ["PostgreSQL", "Redis", "Docker"] },
  ],
};

describe("renderResumeTex", () => {
  it("escapes LaTeX special characters and converts Markdown bold to \\textbf{}", () => {
    expect(escapeLatex("100% & $50 #1_test {a} ~ ^ < > | \\")).toBe(
      String.raw`100\% \& \$50 \#1\_test \{a\} \textasciitilde{} \textasciicircum{} \textless{} \textgreater{} \textbar{} \textbackslash{}`,
    );
    expect(renderInlineMarkdownLatex("Cut latency by **38%** & saved **$10k**")).toBe(
      String.raw`Cut latency by \textbf{38\%} \& saved \textbf{\$10k}`,
    );
  });

  it("renders multi-role employers with \\resumeSubSubheading, omits absent optional links, and has zero negative \\vspace", () => {
    const tex = renderResumeTex(SAMPLE_RESUME);
    expect(tex).toContain("\\resumeSubheading{Shopify}{May 2024 -- Present}{Software Engineer II}");
    expect(tex).toContain(
      "\\resumeSubSubheading{Software Engineering Intern}{May 2023 -- Aug 2023}",
    );
    expect(tex).toContain(
      "\\href{https://linkedin.com/in/gulkaran}{\\underline{linkedin.com/in/gulkaran}}",
    );
    expect(tex).toContain("\\href{https://github.com/gulkaran}{\\underline{github.com/gulkaran}}");
    expect(tex).toContain("\\textbf{38\\%}");
    expect(tex).not.toMatch(/\\vspace\{-\d+pt\}/);
  });

  it("compiles cleanly with Tectonic to 1 page with zero overlaps when tectonic is installed", async () => {
    const dataDir = path.resolve(import.meta.dirname, "../../data");
    const tectonicBin = await resolveTectonicBinary({ dataDir, autoInstall: false }).catch(
      () => null,
    );
    if (!tectonicBin || !fs.existsSync(tectonicBin)) {
      return;
    }

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "nw-renderer-test-"));
    try {
      const texPath = path.join(tmpDir, "resume.tex");
      await writeFile(texPath, renderResumeTex(SAMPLE_RESUME), "utf8");
      const compiled = await compileLatexWithTectonic({
        texPath,
        outDir: tmpDir,
        cacheDir: path.join(dataDir, "cache"),
        tectonicBin,
      });
      expect(compiled.ok).toBe(true);
      expect(compiled.pdfPath).toBeTruthy();
      if (!compiled.pdfPath) {
        return;
      }

      const metrics = await validateResumePdf({
        pdf: await readFile(compiled.pdfPath),
        log: compiled.log,
        compileErrors: compiled.errors,
        conversion: true,
      });
      expect(metrics.ok).toBe(true);
      expect(metrics.pageCount).toBe(1);
      expect(metrics.overlappingText).toBe(false);
      expect(metrics.marginIssues).toEqual([]);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
