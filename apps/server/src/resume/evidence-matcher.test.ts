import type { KnowledgeDoc, ResumeDocument } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { buildCandidateEvidenceBank, matchEvidenceForJob } from "./evidence-matcher.js";

const BASE_RESUME: ResumeDocument = {
  header: {
    name: "Alex Rivera",
    phone: "415-555-0192",
    email: "alex@example.com",
  },
  experience: [
    {
      id: "exp-1",
      company: "Northstar",
      location: "San Francisco, CA",
      roles: [
        {
          id: "role-1",
          title: "Staff Frontend Engineer",
          dates: "2023 -- Present",
          bullets: [
            { id: "b1", text: "Built TypeScript and React dashboards serving 450K engineers." },
          ],
        },
      ],
    },
  ],
  projects: [],
  education: [],
  skills: [{ id: "sk-1", category: "Languages", items: ["TypeScript", "JavaScript", "SQL"] }],
};

const DOCS: KnowledgeDoc[] = [
  {
    id: "doc-go-auth",
    kind: "portfolio_snapshot",
    title: "AuthVault — Go OAuth2 Service",
    content: [
      "# AuthVault",
      "- Built a high-throughput OAuth2 authentication service in Golang and PostgreSQL.",
      "- Sustains 5,000 req/s with Redis token caching and OpenTelemetry tracing.",
    ].join("\n"),
    sourceUrl: "https://github.com/alex/authvault",
    updatedAt: "2026-04-15T00:00:00.000Z",
  },
  {
    id: "doc-mobile",
    kind: "story",
    title: "iOS Weather App",
    content: "Built a SwiftUI weather widget for personal use with CoreLocation.",
    sourceUrl: null,
    updatedAt: "2026-04-15T00:00:00.000Z",
  },
];

describe("evidence-matcher", () => {
  it("distills knowledge docs into verifiedHardSkills and cards, then ranks missing-skill matches first", () => {
    const bank = buildCandidateEvidenceBank({
      profile: null,
      baseResume: BASE_RESUME,
      docs: DOCS,
    });

    expect(bank.verifiedHardSkills).toContain("Go");
    expect(bank.verifiedHardSkills).toContain("PostgreSQL");
    expect(bank.verifiedHardSkills).toContain("TypeScript");
    expect(bank.cards).toHaveLength(2);

    const matched = matchEvidenceForJob({
      job: {
        company: "Supabase",
        title: "Senior Backend Engineer (Go)",
        description:
          "We need a backend engineer experienced with Golang, PostgreSQL, Redis, and TypeScript to build authentication services.",
        extractedKeywords: ["Golang", "PostgreSQL", "Redis", "OAuth2"],
      },
      baseResume: BASE_RESUME,
      bank,
      maxCards: 8,
    });

    expect(matched.presentSkills).toContain("TypeScript");
    expect(matched.missingSkills).toContain("Go");
    expect(matched.missingSkills).toContain("PostgreSQL");
    expect(matched.topCards[0]?.card.title).toBe("AuthVault — Go OAuth2 Service");
    expect(matched.topCards[0]?.missingMatches).toEqual(
      expect.arrayContaining(["Go", "PostgreSQL", "Redis"]),
    );
  });
});
