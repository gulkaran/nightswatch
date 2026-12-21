import { describe, expect, it } from "vitest";
import { SEED_BASE_RESUME_DOC } from "../db/fixtures/scenarios.js";
import { parseAgentTailorOutput } from "./latex-diff.js";
import { buildTailorSystemPrompt, buildTailorUserPrompt } from "./tailor-prompt.js";

describe("tailor-prompt", () => {
  it("preserves verbatim both.md rules with surgical C1 tool, bolding, and stop-rule edits", () => {
    const prompt = buildTailorSystemPrompt();
    expect(prompt).toContain("# Role");
    expect(prompt).toContain("# Tools");
    expect(prompt).toContain("apply_resume_edits");
    expect(prompt).toContain("# Rules");
    expect(prompt).toContain("## Claim Rules");
    expect(prompt).toContain("TIER A: Hard skills. Verified only.");
    expect(prompt).toContain(
      "- Languages, frameworks, libraries, databases, cloud services, software, tools, platforms, certifications, and specialized domain skills.",
    );
    expect(prompt).toContain(
      "- Only include if on the base resume, profile, or candidate's sources (supporting docs, stories, portfolio).",
    );
    expect(prompt).toContain(
      "- If the posting wants one the candidate lacks, skip it. Do not invent it. Do not swap in a similar one (Kafka does not become Pulsar; Sketch does not become Figma).",
    );
    expect(prompt).toContain("TIER B: Engineering practices and soft skills. Plausible is enough.");
    expect(prompt).toContain(
      "Reorder skills to lead with the posting's priority skills and focus areas.",
    );
    expect(prompt).toContain("Once `apply_resume_edits` returns `ok: true`, stop immediately");
    expect(prompt).toContain("Markdown `**...**`");
    expect(prompt).not.toContain("resume_validate");
  });

  it("injects baseResume JSON, skill coverage, and matched evidence cards into user prompt", () => {
    const userPrompt = buildTailorUserPrompt({
      company: "Stripe",
      title: "Staff Frontend Engineer",
      location: "San Francisco, CA",
      remotePolicy: "Hybrid",
      url: "https://boards.greenhouse.io/stripe/jobs/1",
      description: "Build fast TypeScript and React payment UIs with OpenTelemetry.",
      keywords: [
        { keyword: "TypeScript", category: "technology", importance: "required" },
        { keyword: "OpenTelemetry", category: "technology", importance: "preferred" },
      ],
      baseResume: SEED_BASE_RESUME_DOC,
      verifiedHardSkills: ["TypeScript", "React", "OpenTelemetry"],
      missingSkills: ["Rust"],
      presentSkills: ["TypeScript", "React"],
      matchedCards: [
        {
          card: {
            id: "story-1",
            kind: "story",
            title: "Telemetry Overhaul",
            skills: ["OpenTelemetry"],
            facts: ["Reduced checkout latency to 190ms with OpenTelemetry."],
            link: null,
          },
          score: 20,
          missingMatches: [],
          hits: ["opentelemetry"],
        },
      ],
    });

    expect(userPrompt).toContain("Stripe");
    expect(userPrompt).toContain("Telemetry Overhaul");
    expect(userPrompt).toContain('"Alex Rivera"');
    expect(userPrompt).toContain("apply_resume_edits");
    expect(userPrompt).toContain("Rust");
    expect(userPrompt).toContain("TypeScript");
    expect(userPrompt).toContain("React");
  });
});

describe("parseAgentTailorOutput", () => {
  it("parses Changes table and Skipped hard skills from agent final output", () => {
    const output = [
      "- Final resume PDF + 1 page + 97.4% fill",
      "- Changes:",
      "  - b1 | TAILOR | Added distributed systems terminology from posting",
      "  - b2 | KEEP | Already matches design systems requirement",
      "  - p1 | REPLACE | Swapped in TraceLens for observability alignment",
      "- Skipped hard skills:",
      "  - Rust | Not present in candidate sources",
      "  - WebAssembly | No verified evidence in candidate bank",
    ].join("\n");

    const parsed = parseAgentTailorOutput(output);
    expect(parsed.changes).toEqual([
      {
        bullet: "b1",
        action: "TAILOR",
        reason: "Added distributed systems terminology from posting",
      },
      {
        bullet: "b2",
        action: "KEEP",
        reason: "Already matches design systems requirement",
      },
      {
        bullet: "p1",
        action: "REPLACE",
        reason: "Swapped in TraceLens for observability alignment",
      },
    ]);
    expect(parsed.skippedHardSkills).toEqual([
      { keyword: "Rust", reason: "Not present in candidate sources" },
      { keyword: "WebAssembly", reason: "No verified evidence in candidate bank" },
    ]);
  });
});
