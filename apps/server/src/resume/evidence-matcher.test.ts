import {
  type CandidateProfile,
  CandidateProfileSchema,
  type KnowledgeDoc,
  type ResumeDocument,
} from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { buildCandidateEvidenceBank, matchEvidenceForJob } from "./evidence-matcher.js";

function makeProfile(skills: string[]): CandidateProfile {
  return CandidateProfileSchema.parse({
    id: "profile-1",
    fullName: "Alex Rivera",
    email: "alex@example.com",
    location: "San Francisco, CA",
    skills,
    targetRoles: ["Product Designer"],
    discoveryRules: {},
    updatedAt: "2026-04-15T00:00:00.000Z",
  });
}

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

  it("classifies non-Freehire hard skills from hardKeywords and verifiedHardSkills against baseResume", () => {
    const designResume: ResumeDocument = {
      ...BASE_RESUME,
      experience: [
        {
          id: "exp-1",
          company: "Northstar",
          location: "San Francisco, CA",
          roles: [
            {
              id: "role-1",
              title: "Senior Product Designer",
              dates: "2023 -- Present",
              bullets: [
                {
                  id: "b1",
                  text: "Ran unmoderated usability studies in Maze across 12 onboarding flows.",
                },
              ],
            },
          ],
        },
      ],
      skills: [{ id: "sk-1", category: "Design", items: ["Figma", "Framer"] }],
    };

    const bank = buildCandidateEvidenceBank({
      profile: makeProfile(["Figma", "Framer", "Salesforce CPQ", "Epic EHR"]),
      baseResume: designResume,
      docs: [],
    });

    const matched = matchEvidenceForJob({
      job: {
        company: "Linear",
        title: "Senior Product Designer",
        description:
          "Redesign Salesforce-CPQ quote flows, prototype in Framer, validate in Maze, and synthesize interviews in Dovetail with strong stakeholder alignment.",
        extractedKeywords: ["Framer", "Dovetail", "Maze", "stakeholder alignment"],
        hardKeywords: ["Framer", "Dovetail", "Maze"],
      },
      baseResume: designResume,
      bank,
      maxCards: 8,
    });

    expect(matched.presentSkills).toEqual(expect.arrayContaining(["Framer", "Maze"]));
    expect(matched.missingSkills).toEqual(expect.arrayContaining(["Dovetail", "Salesforce CPQ"]));
    expect(matched.presentSkills).not.toContain("Dovetail");
    expect(matched.presentSkills).not.toContain("Salesforce CPQ");
    expect(matched.missingSkills).not.toContain("Framer");
    expect(matched.missingSkills).not.toContain("Maze");
    expect(matched.missingSkills).not.toContain("Epic EHR");
    expect(matched.presentSkills).not.toContain("Epic EHR");
    expect(matched.missingSkills).not.toContain("stakeholder alignment");
  });

  it("ranks supporting docs matching missing non-Freehire hard skills above unrelated cards", () => {
    const designResume: ResumeDocument = {
      ...BASE_RESUME,
      experience: [
        {
          id: "exp-1",
          company: "Northstar",
          location: "San Francisco, CA",
          roles: [
            {
              id: "role-1",
              title: "Product Designer",
              dates: "2023 -- Present",
              bullets: [{ id: "b1", text: "Maintained core Figma design tokens across web apps." }],
            },
          ],
        },
      ],
      skills: [{ id: "sk-1", category: "Design", items: ["Figma"] }],
    };

    const designDocs: KnowledgeDoc[] = [
      {
        id: "doc-unrelated",
        kind: "story",
        title: "Q3 Hiring Retrospective",
        content:
          "Organized quarterly interview debriefs and updated scorecards for campus interns.",
        sourceUrl: null,
        updatedAt: "2026-04-15T00:00:00.000Z",
      },
      {
        id: "doc-research",
        kind: "story",
        title: "Checkout Discovery Study",
        content: [
          "# Checkout Discovery",
          "- Synthesized 45 customer interviews in Dovetail to prioritize checkout fixes.",
          "- Built interactive Framer prototypes tested with 30 merchants.",
        ].join("\n"),
        sourceUrl: "https://alex.design/checkout",
        updatedAt: "2026-04-15T00:00:00.000Z",
      },
    ];

    const bank = buildCandidateEvidenceBank({
      profile: makeProfile(["Figma", "Framer", "Dovetail"]),
      baseResume: designResume,
      docs: designDocs,
    });

    const matched = matchEvidenceForJob({
      job: {
        company: "Acme",
        title: "Staff Product Designer",
        description:
          "Lead qualitative research synthesis in Dovetail and ship interactive prototypes in Framer.",
        extractedKeywords: ["Dovetail", "Framer"],
        hardKeywords: ["Dovetail", "Framer"],
      },
      baseResume: designResume,
      bank,
      maxCards: 8,
    });

    expect(matched.missingSkills).toEqual(expect.arrayContaining(["Dovetail", "Framer"]));
    expect(matched.topCards[0]?.card.title).toBe("Checkout Discovery Study");
    expect(matched.topCards[0]?.missingMatches).toEqual(
      expect.arrayContaining(["Dovetail", "Framer"]),
    );
    const profileCard = matched.topCards.find((entry) => entry.card.kind === "skill_group");
    expect(profileCard?.missingMatches).toEqual(expect.arrayContaining(["Dovetail", "Framer"]));
    const unrelatedCard = matched.topCards.find(
      (entry) => entry.card.title === "Q3 Hiring Retrospective",
    );
    expect(unrelatedCard?.missingMatches).toEqual([]);
    expect((matched.topCards[0]?.score ?? 0) > (unrelatedCard?.score ?? 0)).toBe(true);
    expect((profileCard?.score ?? 0) > (unrelatedCard?.score ?? 0)).toBe(true);
  });

  it("uses phrase boundaries to avoid substring false positives and excludes the posting company", () => {
    const resumeWithSubstrings: ResumeDocument = {
      ...BASE_RESUME,
      experience: [
        {
          id: "exp-1",
          company: "Northstar",
          location: "San Francisco, CA",
          roles: [
            {
              id: "role-1",
              title: "Systems Engineer",
              dates: "2023 -- Present",
              bullets: [
                {
                  id: "b1",
                  text: "Built a storage Driver that left users Amazed by low memory overhead.",
                },
              ],
            },
          ],
        },
      ],
      skills: [{ id: "sk-1", category: "Languages", items: ["Rust"] }],
    };

    const substringDocs: KnowledgeDoc[] = [
      {
        id: "doc-driver",
        kind: "story",
        title: "Kernel Driver Notes",
        content: "Maintained a Linux Driver and was Amazed by the zero-copy throughput gains.",
        sourceUrl: null,
        updatedAt: "2026-04-15T00:00:00.000Z",
      },
    ];

    const bank = buildCandidateEvidenceBank({
      profile: makeProfile(["Rive", "Maze", "Dovetail"]),
      baseResume: resumeWithSubstrings,
      docs: substringDocs,
    });

    const companyAndSubstringJob = matchEvidenceForJob({
      job: {
        company: "Dovetail",
        title: "Platform Engineer",
        description:
          "Join Dovetail to work on a Linux Driver that keeps customers Amazed every day.",
        extractedKeywords: ["Dovetail"],
        hardKeywords: ["Dovetail"],
      },
      baseResume: resumeWithSubstrings,
      bank,
      maxCards: 8,
    });

    expect(companyAndSubstringJob.presentSkills).not.toContain("Rive");
    expect(companyAndSubstringJob.missingSkills).not.toContain("Rive");
    expect(companyAndSubstringJob.presentSkills).not.toContain("Maze");
    expect(companyAndSubstringJob.missingSkills).not.toContain("Maze");
    expect(companyAndSubstringJob.presentSkills).not.toContain("Dovetail");
    expect(companyAndSubstringJob.missingSkills).not.toContain("Dovetail");

    const explicitToolsJob = matchEvidenceForJob({
      job: {
        company: "Acme",
        title: "Motion Designer",
        description: "Build interactive animations in Rive and run usability studies in Maze.",
        extractedKeywords: ["Rive", "Maze"],
        hardKeywords: ["Rive", "Maze"],
      },
      baseResume: resumeWithSubstrings,
      bank,
      maxCards: 8,
    });

    expect(explicitToolsJob.missingSkills).toEqual(expect.arrayContaining(["Rive", "Maze"]));
    expect(explicitToolsJob.presentSkills).not.toContain("Rive");
    expect(explicitToolsJob.presentSkills).not.toContain("Maze");
    const driverCard = explicitToolsJob.rankedCards.find(
      (entry) => entry.card.title === "Kernel Driver Notes",
    );
    expect(driverCard?.missingMatches).toEqual([]);
  });
});
