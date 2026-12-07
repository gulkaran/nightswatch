import { describe, expect, it } from "vitest";
import { computeLatexDiffHunks, parseAgentTailorOutput } from "./latex-diff.js";
import { buildTailorSystemPrompt, buildTailorUserPrompt } from "./tailor-prompt.js";

describe("tailor-prompt", () => {
  it("embeds both.md sections verbatim and replaces only # Tools with resume_validate and knowledgeDir", () => {
    const prompt = buildTailorSystemPrompt({ knowledgeDir: "/data/knowledge" });

    expect(prompt).toContain(
      "You are a resume tailoring agent. You take a base resume, a keyword list, and a job posting, and produce a one-page tailored resume.",
    );
    expect(prompt).toContain("`resume_validate` (MCP tool)");
    expect(prompt).toContain("/data/knowledge");
    expect(prompt).not.toContain("resume_get_work");
    expect(prompt).not.toContain("resume_select_artifact");

    // Key verbatim clauses from both.md
    expect(prompt).toContain("TIER A: Hard skills. Verified only.");
    expect(prompt).toContain("TIER B: Engineering practices and soft skills. Plausible is enough.");
    expect(prompt).toContain(
      "Typically change 3-5 bullets total. If you're changing more, stop and re-check Step 3.",
    );
    expect(prompt).toContain(
      "- Changes: bullet | KEEP/TAILOR/REPLACE | one-line reason (includes keyword from job posting)",
    );
    expect(prompt).toContain(
      "- Skipped hard skills: keyword | why skipped (no questions, just a log)",
    );
  });

  it("passes categorized keywords sorted by importance and deduplicated by highest importance", () => {
    const userPrompt = buildTailorUserPrompt({
      company: "Stripe",
      title: "Staff Backend Engineer",
      location: "San Francisco, CA",
      remotePolicy: "Hybrid",
      url: "https://boards.greenhouse.io/stripe/jobs/123",
      description: "Build TypeScript and distributed payment systems.",
      keywords: [
        { keyword: "code review", category: "practice", importance: "implied" },
        { keyword: "distributed systems", category: "domain", importance: "preferred" },
        { keyword: "TypeScript", category: "technology", importance: "preferred" },
        { keyword: "typescript", category: "technology", importance: "required" },
      ],
      knowledgeDir: "/data/knowledge",
      knowledgeFiles: [{ relativePath: "stories/payments.md", kind: "story", title: "Payments" }],
    });

    expect(userPrompt).toContain("## Extracted Keywords");
    expect(userPrompt).toContain(
      "- typescript [technology | required]\n- distributed systems [domain | preferred]\n- code review [practice | implied]",
    );
    expect(userPrompt).not.toContain("matched");
    expect(userPrompt).not.toContain("missing");
    expect(userPrompt).toContain("`stories/payments.md`");
  });
});

describe("parseAgentTailorOutput & computeLatexDiffHunks", () => {
  it("parses Changes and Skipped hard skills and pairs reasons with deterministic LaTeX diffs", () => {
    const baseLatex = [
      "\\documentclass[11pt]{article}",
      "\\begin{document}",
      "\\section{Experience}",
      "\\resumeItemListStart",
      "  \\resumeItem{Built internal REST APIs for billing workflows handling 30,000 requests/day.}",
      "  \\resumeItem{Drove significant enhancements across legacy admin dashboards.}",
      "  \\resumeItem{Maintained CI pipelines and unit test suites.}",
      "\\resumeItemListEnd",
      "\\section{Technical Skills}",
      "\\textbf{Languages}{: JavaScript, Python, SQL}",
      "\\end{document}",
    ].join("\n");

    const tailoredLatex = [
      "\\documentclass[11pt]{article}",
      "\\begin{document}",
      "\\section{Experience}",
      "\\resumeItemListStart",
      "  \\resumeItem{Led design and staged rollout of distributed TypeScript REST APIs for billing workflows handling 30,000 requests/day.}",
      "  \\resumeItem{Architected real-time observability dashboards with OpenTelemetry across 12 production services.}",
      "  \\resumeItem{Maintained CI pipelines and unit test suites.}",
      "\\resumeItemListEnd",
      "\\section{Technical Skills}",
      "\\textbf{Languages}{: TypeScript, Python, SQL}",
      "\\end{document}",
    ].join("\n");

    const agentOutput = [
      "# Summary",
      "- Final resume PDF: resume.pdf | 1 page | 97.2% fill",
      "- Changes:",
      "  - Led design and staged rollout of distributed TypeScript REST APIs for billing workflows handling 30,000 requests/day. | TAILOR | Added TypeScript, distributed systems, and staged rollout",
      "  - Architected real-time observability dashboards with OpenTelemetry across 12 production services. | REPLACE | Replaced vague admin dashboard bullet with OpenTelemetry observability project",
      "  - Maintained CI pipelines and unit test suites. | KEEP | Already strong and concise",
      "  - Languages: TypeScript, Python, SQL | TAILOR | Promoted TypeScript ahead of Python per posting",
      "- Skipped hard skills:",
      "  - Rust | No evidence in base resume or knowledge files",
      "  - Kafka | Candidate sources only mention RabbitMQ, not Kafka",
    ].join("\n");

    const parsed = parseAgentTailorOutput(agentOutput);
    expect(parsed.changes).toHaveLength(4);
    expect(parsed.skippedHardSkills).toEqual([
      { keyword: "Rust", reason: "No evidence in base resume or knowledge files" },
      { keyword: "Kafka", reason: "Candidate sources only mention RabbitMQ, not Kafka" },
    ]);

    const hunks = computeLatexDiffHunks({
      baseLatex,
      tailoredLatex,
      agentChanges: parsed.changes,
    });

    expect(hunks).toHaveLength(3);
    expect(hunks[0]?.section).toBe("Experience");
    expect(hunks[0]?.before).toContain("Built internal REST APIs");
    expect(hunks[0]?.after).toContain(
      "Led design and staged rollout of distributed TypeScript REST APIs",
    );
    expect(hunks[0]?.reason).toBe(
      "TAILOR: Added TypeScript, distributed systems, and staged rollout",
    );

    expect(hunks[1]?.section).toBe("Experience");
    expect(hunks[1]?.before).toContain("Drove significant enhancements");
    expect(hunks[1]?.after).toContain("OpenTelemetry");
    expect(hunks[1]?.reason).toBe(
      "REPLACE: Replaced vague admin dashboard bullet with OpenTelemetry observability project",
    );

    expect(hunks[2]?.section).toBe("Technical Skills");
    expect(hunks[2]?.before).toContain("JavaScript, Python, SQL");
    expect(hunks[2]?.after).toContain("TypeScript, Python, SQL");
    expect(hunks[2]?.reason).toBe("TAILOR: Promoted TypeScript ahead of Python per posting");
  });
});
