import { describe, expect, it } from "vitest";
import {
  CandidateEvidenceBankSchema,
  type ResumeDocument,
  ResumeDocumentSchema,
  applyResumeOps,
  diffResumeDocuments,
  extractResumePlainText,
} from "./resume-document.js";

const SAMPLE_DOC: ResumeDocument = {
  header: {
    name: "Alex Rivera",
    phone: "555-123-4567",
    email: "alex@example.com",
    linkedin: "linkedin.com/in/alexrivera",
    github: "github.com/alexrivera",
    website: "alexrivera.dev",
  },
  experience: [
    {
      id: "exp-1",
      company: "Shopify",
      location: "Toronto, ON",
      roles: [
        {
          id: "role-1",
          title: "Software Engineer II",
          dates: "May 2023 -- Present",
          bullets: [
            {
              id: "b1",
              text: "Built checkout services handling **10k RPS** in Go and PostgreSQL.",
            },
            { id: "b2", text: "Reduced p95 latency by **32%** using Redis caching." },
          ],
        },
        {
          id: "role-2",
          title: "Software Engineering Intern",
          dates: "May 2022 -- Aug 2022",
          bullets: [{ id: "b3", text: "Implemented GraphQL mutations for merchant settings." }],
        },
      ],
    },
  ],
  projects: [
    {
      id: "p1",
      name: "TraceFlow",
      stack: "Go, OpenTelemetry, React",
      link: "https://github.com/alexrivera/traceflow",
      bullets: [{ id: "b4", text: "Ingested **1M spans/day** with sub-second trace lookup." }],
    },
  ],
  education: [
    {
      id: "edu-1",
      school: "University of Waterloo",
      location: "Waterloo, ON",
      degree: "B.S. in Computer Science",
      dates: "Sep 2019 -- Apr 2023",
      gpa: "3.9/4.0",
    },
  ],
  skills: [
    { id: "sk-lang", category: "Languages", items: ["Go", "TypeScript", "SQL", "Python"] },
    { id: "sk-infra", category: "Infrastructure", items: ["PostgreSQL", "Redis", "Docker"] },
  ],
};

describe("ResumeDocumentSchema & applyResumeOps", () => {
  it("validates a multi-role resume and rejects duplicate IDs", () => {
    expect(ResumeDocumentSchema.parse(SAMPLE_DOC)).toEqual(SAMPLE_DOC);

    const duplicate = structuredClone(SAMPLE_DOC);
    const firstProject = duplicate.projects[0];
    if (firstProject) {
      firstProject.id = "b1";
    }
    expect(() => ResumeDocumentSchema.parse(duplicate)).toThrow(/Duplicate resume ID/);
  });

  it("allows optional header links to be omitted", () => {
    const minimal = structuredClone(SAMPLE_DOC);
    minimal.header.linkedin = undefined;
    minimal.header.website = undefined;
    expect(ResumeDocumentSchema.parse(minimal).header.linkedin).toBeUndefined();
  });

  it("applies all 9 edit ops deterministically without mutating input or header", () => {
    const snapshot = structuredClone(SAMPLE_DOC);
    const updated = applyResumeOps(SAMPLE_DOC, [
      {
        op: "update_bullet",
        bulletId: "b1",
        text: "Architected checkout services handling **10k RPS** in Go, Kafka, and PostgreSQL.",
      },
      {
        op: "add_bullet",
        parentId: "role-1",
        text: "Authored RFCs and led staged rollouts across 4 services.",
        index: 1,
      },
      {
        op: "remove_bullet",
        bulletId: "b3",
      },
      {
        op: "reorder_bullets",
        parentId: "role-1",
        bulletIds: ["b2", "b5", "b1"],
      },
      {
        op: "replace_project",
        projectId: "p1",
        name: "AuthVault",
        stack: "Go, PostgreSQL, OAuth2",
        link: "https://github.com/alexrivera/authvault",
        bullets: ["Built OAuth2 token service sustaining **5k req/s**."],
      },
      {
        op: "add_project",
        id: "p-new",
        name: "QueryLens",
        stack: "TypeScript, SQLite",
        bullets: ["Built SQLite query plan visualizer."],
      },
      {
        op: "remove_project",
        projectId: "p-new",
      },
      {
        op: "add_experience",
        company: "Acme Corp",
        location: "Remote",
        title: "Backend Intern",
        dates: "Jan 2021 -- Apr 2021",
        bullets: ["Shipped billing webhook worker in Python."],
      },
      {
        op: "update_skills",
        categoryId: "sk-lang",
        items: ["Go", "SQL", "TypeScript", "Python"],
      },
    ]);

    expect(SAMPLE_DOC).toEqual(snapshot);
    expect(updated.header).toEqual(SAMPLE_DOC.header);
    expect(updated.experience[0]?.roles[0]?.bullets.map((b) => b.id)).toEqual(["b2", "b5", "b1"]);
    expect(updated.experience[0]?.roles[1]?.bullets).toEqual([]);
    expect(updated.experience).toHaveLength(2);
    expect(updated.projects).toHaveLength(1);
    expect(updated.projects[0]?.name).toBe("AuthVault");
    expect(updated.skills[0]?.items[1]).toBe("SQL");
  });

  it("throws descriptive errors on unknown IDs or invalid reorder", () => {
    expect(() =>
      applyResumeOps(SAMPLE_DOC, [{ op: "update_bullet", bulletId: "nope", text: "x" }]),
    ).toThrow(/Unknown bullet ID: nope/);

    expect(() =>
      applyResumeOps(SAMPLE_DOC, [
        { op: "reorder_bullets", parentId: "role-1", bulletIds: ["b1"] },
      ]),
    ).toThrow(/exactly once/);
  });
});

describe("diffResumeDocuments", () => {
  it("produces ID-keyed semantic hunks with zero phantom header diffs and attaches agent rationales", () => {
    const tailored = applyResumeOps(SAMPLE_DOC, [
      {
        op: "update_bullet",
        bulletId: "b1",
        text: "Built distributed checkout services handling **10k RPS** in Go and PostgreSQL.",
      },
      {
        op: "replace_project",
        projectId: "p1",
        name: "AuthVault",
        stack: "Go, PostgreSQL",
        bullets: ["Built OAuth2 service with **99.99%** uptime."],
      },
      {
        op: "update_skills",
        categoryId: "sk-lang",
        items: ["Go", "SQL", "TypeScript", "Python"],
      },
    ]);

    const hunks = diffResumeDocuments(SAMPLE_DOC, tailored, [
      {
        bullet: "b1",
        action: "TAILOR",
        reason: "Added distributed systems keyword from posting",
      },
      {
        bullet: "p1",
        action: "REPLACE",
        reason: "Swapped in AuthVault to match authentication systems requirement",
      },
    ]);

    expect(hunks).toHaveLength(3);
    expect(hunks.some((h) => h.section.toLowerCase().includes("header"))).toBe(false);
    expect(hunks[0]).toMatchObject({
      targetId: "b1",
      targetKind: "bullet",
      changeKind: "modified",
      reason: "TAILOR: Added distributed systems keyword from posting",
    });
    expect(hunks[1]).toMatchObject({
      targetId: "p1",
      targetKind: "project",
      changeKind: "replaced",
      reason: "REPLACE: Swapped in AuthVault to match authentication systems requirement",
    });
    expect(hunks[2]).toMatchObject({
      targetId: "sk-lang",
      targetKind: "skill",
      changeKind: "modified",
    });
  });

  it("validates CandidateEvidenceBankSchema and extracts plain text", () => {
    const bank = CandidateEvidenceBankSchema.parse({
      verifiedHardSkills: ["Go", "PostgreSQL"],
      cards: [
        {
          id: "card-authvault",
          kind: "project",
          title: "AuthVault",
          skills: ["Go", "OAuth2"],
          facts: ["Built OAuth2 token service sustaining 5k req/s."],
          link: "https://github.com/alexrivera/authvault",
        },
      ],
    });
    expect(bank.cards).toHaveLength(1);
    const text = extractResumePlainText(SAMPLE_DOC);
    expect(text).toContain("Alex Rivera");
    expect(text).toContain("10k RPS");
    expect(text).not.toContain("**");
  });
});
