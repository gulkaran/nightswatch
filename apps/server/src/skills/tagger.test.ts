import { describe, expect, it } from "vitest";
import {
  canonicalizeSkill,
  isCompetency,
  locateProgrammaticSkillSpans,
  parseSkills,
  skillLabel,
  stripMarkup,
} from "./tagger.js";

describe("parseSkills", () => {
  it("resolves aliases to one canonical", () => {
    expect(parseSkills("We run k8s, Postgres, and TS on Node.js.")).toEqual(
      expect.arrayContaining(["kubernetes", "nodejs", "postgresql", "typescript"]),
    );
  });

  it("treats hyphens, underscores and spaces alike inside a phrase", () => {
    for (const text of ["distributed systems", "distributed-systems", "distributed_systems"]) {
      expect(parseSkills(`Build ${text} in Go and Kubernetes.`)).toContain("distributed-systems");
    }
  });

  it("keeps a trailing letter after a hyphen from tagging on its own", () => {
    expect(parseSkills("Objective-C and Swift on iOS")).not.toContain("c");
  });

  it("drops an ambiguous word that nothing technical corroborates", () => {
    expect(parseSkills("You will React quickly to customer escalations.")).toEqual([]);
    expect(parseSkills("Build UIs in React and TypeScript.")).toEqual(
      expect.arrayContaining(["react", "typescript"]),
    );
  });

  it("needs a capital for a proper-noun word outside a skill list", () => {
    expect(parseSkills("Our TypeScript team must react fast.")).not.toContain("react");
    expect(parseSkills("typescript, react", { skillList: true })).toContain("react");
  });

  it("matches uppercase acronyms only", () => {
    expect(parseSkills("Experience with ML and Python")).toContain("machine-learning");
    expect(parseSkills("Pour 5 ml of water")).not.toContain("machine-learning");
  });

  it("reads résumé acronyms only when asked", () => {
    expect(parseSkills("Built RAG pipelines in Python")).not.toContain("rag");
    expect(parseSkills("Built RAG pipelines in Python", { resumeAcronyms: true })).toContain("rag");
  });

  it("ignores markup and URLs", () => {
    expect(stripMarkup("<li>Go</li><b>Rust</b>")).toBe("\nGo\n Rust ");
    expect(parseSkills("See https://example.com/kubernetes for details")).toEqual([]);
  });
});

describe("canonicalizeSkill", () => {
  it("resolves whole asserted skills, including ones prose never tags", () => {
    expect(canonicalizeSkill("Go")).toBe("go");
    expect(canonicalizeSkill("Apache Kafka")).toBe("kafka");
    expect(canonicalizeSkill("Python 3")).toBe("python");
    expect(canonicalizeSkill("Smoothed Particle Hydrodynamics")).toBeNull();
  });
});

describe("labels and competencies", () => {
  it("uses curated names and title-cases the rest", () => {
    expect(skillLabel("postgresql")).toBe("PostgreSQL");
    expect(skillLabel("distributed-systems")).toBe("Distributed Systems");
  });

  it("excludes vendors from competencies", () => {
    expect(isCompetency("openai")).toBe(false);
    expect(isCompetency("python")).toBe(true);
  });
});

describe("locateProgrammaticSkillSpans", () => {
  it("highlights programmatic skill matches with verbatim offsets and skips URLs and lowercase proper nouns", () => {
    const description =
      "We react fast while building TypeScript, Postgres, and k8s services. See https://example.com/kubernetes for more.";
    const spans = locateProgrammaticSkillSpans(description);
    expect(spans.map((s) => s.text)).toEqual(["TypeScript", "Postgres", "k8s"]);
    expect(spans.every((s) => s.kind === "programmatic")).toBe(true);
    for (const span of spans) {
      expect(description.slice(span.startOffset, span.endOffset)).toBe(span.text);
    }
  });
});
