import { describe, expect, it } from "vitest";
import {
  ResumeDiffHunkSchema,
  type ResumeDocument,
  ResumeDocumentSchema,
  applyResumeOps,
  diffResumeDocuments,
  extractResumePlainText,
  parseResumeDateRange,
  stripResumeFormatting,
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
    expect(ResumeDocumentSchema.safeParse(duplicate).success).toBe(false);
  });

  it("allows optional header links to be omitted", () => {
    const minimal = structuredClone(SAMPLE_DOC);
    minimal.header.linkedin = undefined;
    minimal.header.website = undefined;
    expect(ResumeDocumentSchema.parse(minimal).header.linkedin).toBeUndefined();
  });

  it("applies all 9 edit ops deterministically without mutating input or header", () => {
    const snapshot = structuredClone(SAMPLE_DOC);
    const addedBulletText = "Authored RFCs and led staged rollouts across 4 services.";
    const afterAdds = applyResumeOps(SAMPLE_DOC, [
      {
        op: "add_bullet",
        parentId: "role-1",
        text: addedBulletText,
        index: 1,
      },
      {
        op: "add_project",
        id: "p-new",
        name: "QueryLens",
        stack: "TypeScript, SQLite",
        bullets: ["Built SQLite query plan visualizer."],
      },
    ]);

    const role1AfterAdd = afterAdds.experience[0]?.roles[0]?.bullets ?? [];
    expect(role1AfterAdd.map((b) => b.text)).toEqual([
      SAMPLE_DOC.experience[0]?.roles[0]?.bullets[0]?.text,
      addedBulletText,
      SAMPLE_DOC.experience[0]?.roles[0]?.bullets[1]?.text,
    ]);
    const addedBulletId = role1AfterAdd[1]?.id ?? "";
    expect(addedBulletId).not.toBe("");
    expect(afterAdds.projects.map((p) => p.name)).toEqual(["TraceFlow", "QueryLens"]);

    const updated = applyResumeOps(afterAdds, [
      {
        op: "update_bullet",
        bulletId: "b1",
        text: "Architected checkout services handling **10k RPS** in Go, Kafka, and PostgreSQL.",
      },
      {
        op: "remove_bullet",
        bulletId: "b3",
      },
      {
        op: "reorder_bullets",
        parentId: "role-1",
        bulletIds: ["b2", addedBulletId, "b1"],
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
    expect(updated.experience[0]?.roles[0]?.bullets.map((b) => b.id)).toEqual([
      "b2",
      addedBulletId,
      "b1",
    ]);
    expect(updated.experience[0]?.roles[0]?.bullets[2]?.text).toContain("Kafka");
    expect(updated.experience[0]?.roles[1]?.bullets).toEqual([]);
    expect(updated.experience).toHaveLength(2);
    expect(updated.projects).toHaveLength(1);
    expect(updated.projects[0]?.name).toBe("AuthVault");
    expect(updated.skills[0]?.items[1]).toBe("SQL");
  });

  it("rejects unknown IDs and invalid bullet reorders", () => {
    expect(() =>
      applyResumeOps(SAMPLE_DOC, [{ op: "update_bullet", bulletId: "nope", text: "x" }]),
    ).toThrow(/nope/);

    expect(() =>
      applyResumeOps(SAMPLE_DOC, [
        { op: "reorder_bullets", parentId: "role-1", bulletIds: ["b1"] },
      ]),
    ).toThrow();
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

  it("ignores bold-only Markdown changes on experience and project bullets while reporting wording edits", () => {
    const boldOnly = applyResumeOps(SAMPLE_DOC, [
      {
        op: "update_bullet",
        bulletId: "b1",
        text: "Built **checkout services** handling 10k RPS in **Go** and PostgreSQL.",
      },
      {
        op: "update_bullet",
        bulletId: "b2",
        text: "Reduced p95 latency by 32% using Redis caching.",
      },
      {
        op: "update_bullet",
        bulletId: "b4",
        text: "Ingested 1M spans/day with **sub-second trace lookup**.",
      },
    ]);

    expect(diffResumeDocuments(SAMPLE_DOC, boldOnly)).toEqual([]);

    const mixedEdits = applyResumeOps(boldOnly, [
      {
        op: "update_bullet",
        bulletId: "b3",
        text: "Implemented **GraphQL** mutations and schema checks for merchant settings.",
      },
      {
        op: "update_bullet",
        bulletId: "b4",
        text: "Ingested **1M spans/day** with sub-second distributed trace lookup.",
      },
    ]);

    const hunks = diffResumeDocuments(SAMPLE_DOC, mixedEdits);
    expect(hunks).toHaveLength(2);
    expect(hunks).toEqual([
      expect.objectContaining({
        targetId: "b3",
        targetKind: "bullet",
        changeKind: "modified",
        before: "Implemented GraphQL mutations for merchant settings.",
        after: "Implemented GraphQL mutations and schema checks for merchant settings.",
      }),
      expect.objectContaining({
        targetId: "b4",
        targetKind: "bullet",
        changeKind: "modified",
        before: "Ingested 1M spans/day with sub-second trace lookup.",
        after: "Ingested 1M spans/day with sub-second distributed trace lookup.",
      }),
    ]);
  });

  it("accepts diff hunks with omitted optional target metadata", () => {
    const hunk = ResumeDiffHunkSchema.parse({
      id: "hunk-1",
      section: "Experience",
      before: "Built backend APIs",
      after: "Built TypeScript services",
      reason: "Highlights TypeScript",
    });
    expect(hunk.targetId).toBeUndefined();
    expect(hunk.targetKind).toBeUndefined();
    expect(hunk.changeKind).toBeUndefined();
  });

  it("extracts plain text without Markdown bold markers", () => {
    const text = extractResumePlainText(SAMPLE_DOC);
    expect(text).toContain("Alex Rivera");
    expect(text).toContain("10k RPS");
    expect(text).not.toContain("**");
  });
});

describe("parseResumeDateRange and stripResumeFormatting", () => {
  it("parses standard, en-dash, LaTeX double-hyphen, and numeric date ranges", () => {
    expect(parseResumeDateRange("Apr 2021 - Aug 2022")).toEqual({
      start: "Apr 2021",
      end: "Aug 2022",
      startMonth: "April",
      startYear: "2021",
      endMonth: "August",
      endYear: "2022",
      current: false,
    });
    expect(parseResumeDateRange("May 2023 -- Present")).toEqual({
      start: "May 2023",
      end: "Present",
      startMonth: "May",
      startYear: "2023",
      endMonth: null,
      endYear: null,
      current: true,
    });
    expect(parseResumeDateRange("09/2020 – 04/2024")).toEqual({
      start: "09/2020",
      end: "04/2024",
      startMonth: "September",
      startYear: "2020",
      endMonth: "April",
      endYear: "2024",
      current: false,
    });
    expect(parseResumeDateRange("2021-2023")).toEqual({
      start: "2021",
      end: "2023",
      startMonth: null,
      startYear: "2021",
      endMonth: null,
      endYear: "2023",
      current: false,
    });
  });

  it("strips markdown bold markers from resume bullets", () => {
    expect(stripResumeFormatting("Built **10k RPS** checkout in **Go**.")).toBe(
      "Built 10k RPS checkout in Go.",
    );
  });
});
