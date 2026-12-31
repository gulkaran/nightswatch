import { describe, expect, it } from "vitest";
import {
  insertPostingWithDescription,
  syncPostingFts,
  upsertPostingDescription,
} from "../db/posting-storage.js";
import { candidateProfiles, jobPostings, knowledgeDocs } from "../db/schema.js";
import { openTestDatabase } from "../db/test-db.js";
import {
  type CandidateSignals,
  getCachedScoringContext,
  optimizePostingFtsIfFragmented,
  readCandidateSignals,
  readRelevancePercentiles,
  scoreFinding,
  scoreResumeComparison,
  tagPendingPostings,
  titleExactness,
} from "./match.js";
import { SKILL_TAGGER_VERSION } from "./tagger.js";

const NOW = Date.parse("2026-12-11T12:00:00.000Z");

function candidate(skills: string[]): CandidateSignals {
  return { skills: new Set(skills), targetRoles: ["Software Engineer"], relevanceQuery: null };
}

function insertPosting(
  handle: ReturnType<typeof openTestDatabase>,
  values: {
    id: string;
    title: string;
    description: string;
    verdict?: "passed" | "skipped";
    baselined?: boolean;
    hasApplication?: boolean;
  },
) {
  insertPostingWithDescription(
    handle.db,
    {
      id: values.id,
      source: "greenhouse",
      externalId: values.id,
      company: "Acme",
      title: values.title,
      location: "Remote",
      remotePolicy: "remote",
      url: `https://example.com/${values.id}`,
      filterVerdict: values.verdict ?? "passed",
      keywordSpansJson: "[]",
      discoveredAt: "2026-12-11T00:00:00.000Z",
      missingSince: null,
      baselined: values.baselined ?? false,
    },
    values.description,
    { hasApplication: values.hasApplication },
  );
}

describe("scoreFinding", () => {
  const base = {
    company: "Acme",
    title: "Software Engineer, Payments",
    relevancePercentile: 1,
    publishedAt: "2026-12-11T12:00:00.000Z",
    discoveredAt: "2026-12-11T12:00:00.000Z",
    nowMs: NOW,
  };

  it("adds up to 100 for a perfect, fresh, exact match", () => {
    const skillTags = ["go", "kubernetes", "postgresql", "python", "typescript"];
    const match = scoreFinding({ ...base, skillTags, candidate: candidate(skillTags) });
    expect(match.score).toBe(100);
    expect(match.breakdown).toEqual({ skills: 40, relevance: 25, title: 20, freshness: 15 });
    expect(match.missingSkills).toEqual([]);
  });

  it("discounts skill credit when a posting names fewer than five skills", () => {
    const match = scoreFinding({
      ...base,
      skillTags: ["go", "rust"],
      candidate: candidate(["go", "rust"]),
    });
    expect(match.breakdown.skills).toBe(16);
  });

  it("lists missing skills without vendors or the company's own name", () => {
    const match = scoreFinding({
      ...base,
      company: "Stripe",
      skillTags: ["go", "openai", "rust", "stripe"],
      candidate: candidate(["go"]),
    });
    expect(match.matchedSkills.map((skill) => skill.slug)).toEqual(["go"]);
    expect(match.missingSkills).toEqual([{ slug: "rust", label: "Rust" }]);
  });

  it("decays freshness along the hourly sniper curve from 0–2h peak to exponential tail", () => {
    const freshness = (publishedAt: string, discoveredAt = publishedAt) =>
      scoreFinding({
        ...base,
        skillTags: [],
        publishedAt,
        discoveredAt,
        candidate: candidate([]),
      }).breakdown.freshness;
    // NOW is 2026-12-11T12:00:00Z
    expect(freshness("2026-12-11T10:30:00.000Z")).toBe(15); // 1.5h -> 1.00
    expect(freshness("2026-12-11T06:00:00.000Z")).toBe(12); // 6h -> 0.80
    expect(freshness("2026-12-10T12:00:00.000Z")).toBe(8.3); // 24h -> 0.55
    expect(freshness("2026-12-09T12:00:00.000Z")).toBe(3.8); // 48h -> 0.25
    expect(freshness("2026-12-08T12:00:00.000Z")).toBe(1.5); // 72h -> 0.10
    expect(freshness("2026-12-07T12:00:00.000Z")).toBe(0.8); // 96h -> 0.05
    expect(freshness("2026-11-27T12:00:00.000Z")).toBe(0); // 14d -> 0
  });

  it("uses discoveredAt when publishedAt is null or a same-day midnight-UTC date-only stamp", () => {
    const unpublished = scoreFinding({
      ...base,
      skillTags: [],
      publishedAt: null,
      discoveredAt: "2026-12-11T06:00:00.000Z",
      candidate: candidate([]),
    });
    expect(unpublished.breakdown.freshness).toBe(12);

    // Date-only midnight UTC posted today, discovered 30 minutes ago -> full 15 points!
    const dateOnlyFresh = scoreFinding({
      ...base,
      skillTags: [],
      publishedAt: "2026-12-11T00:00:00.000Z",
      discoveredAt: "2026-12-11T11:30:00.000Z",
      candidate: candidate([]),
    });
    expect(dateOnlyFresh.breakdown.freshness).toBe(15);

    // Date-only midnight UTC from 4 days ago still ages honestly at 4 days, not from discovery.
    const dateOnlyOld = scoreFinding({
      ...base,
      skillTags: [],
      publishedAt: "2026-12-07T00:00:00.000Z",
      discoveredAt: "2026-12-11T11:30:00.000Z",
      candidate: candidate([]),
    });
    expect(dateOnlyOld.breakdown.freshness).toBeLessThan(1);
  });
});

describe("titleExactness", () => {
  it("is 1 for a contained role and partial for shared words", () => {
    expect(titleExactness("Senior Software Engineer, Backend", ["Software Engineer"])).toBe(1);
    expect(titleExactness("Full Stack Engineer", ["Full-Stack Engineer"])).toBe(1);
    expect(titleExactness("Machine Learning Engineer", ["Software Engineer"])).toBe(0.5);
  });
});

describe("tagging and relevance", () => {
  it("tags pending passed postings once and skips skipped ones", () => {
    const handle = openTestDatabase();
    try {
      insertPosting(handle, {
        id: "job-a",
        title: "Engineer",
        description: "Golang and Kubernetes",
      });
      insertPosting(handle, {
        id: "job-b",
        title: "Engineer",
        description: "Go and Kubernetes",
        verdict: "skipped",
      });
      expect(tagPendingPostings(handle.db)).toBe(1);
      expect(tagPendingPostings(handle.db)).toBe(0);
      const rows = handle.db.select().from(jobPostings).all();
      const tagged = rows.find((row) => row.id === "job-a");
      expect(tagged?.skillTagsVersion).toBe(SKILL_TAGGER_VERSION);
      expect(JSON.parse(tagged?.skillTagsJson ?? "[]")).toEqual(["go", "kubernetes"]);
      expect(rows.find((row) => row.id === "job-b")?.skillTagsJson).toBeNull();
    } finally {
      handle.close();
    }
  });

  it("ranks the posting that shares the candidate's words highest, title first", () => {
    const handle = openTestDatabase();
    try {
      insertPosting(handle, {
        id: "job-title",
        title: "Payments Engineer",
        description: "Ledgers",
      });
      insertPosting(handle, { id: "job-body", title: "Engineer", description: "payments work" });
      insertPosting(handle, { id: "job-none", title: "Designer", description: "Figma" });
      const relevance = readRelevancePercentiles(handle.db, '"payments" OR "ledgers"');
      expect(relevance.get("job-title")).toBe(1);
      expect(relevance.get("job-body")).toBe(0);
      expect(relevance.has("job-none")).toBe(false);

      // Updating the description and syncing FTS re-indexes the posting.
      upsertPostingDescription(handle.db, "job-none", "Figma and payments");
      syncPostingFts(handle.db, {
        postingId: "job-none",
        title: "Designer",
        description: "Figma and payments",
        filterVerdict: "passed",
        baselined: false,
      });
      expect(readRelevancePercentiles(handle.db, '"payments"').has("job-none")).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("keeps baselined passed postings without an application out of FTS while indexing non-baselined ones", () => {
    const handle = openTestDatabase();
    try {
      insertPosting(handle, {
        id: "job-active",
        title: "Payments Engineer",
        description: "Distributed ledgers",
        baselined: false,
      });
      insertPosting(handle, {
        id: "job-baselined",
        title: "Payments Engineer",
        description: "Distributed ledgers",
        baselined: true,
      });
      const relevance = readRelevancePercentiles(handle.db, '"payments"');
      expect(relevance.has("job-active")).toBe(true);
      expect(relevance.has("job-baselined")).toBe(false);
    } finally {
      handle.close();
    }
  });

  it("reads the candidate's listed skills, résumé terms and target roles", () => {
    const handle = openTestDatabase();
    try {
      handle.db
        .insert(candidateProfiles)
        .values({
          id: "profile-1",
          fullName: "Test Candidate",
          email: "test@example.com",
          location: "Remote",
          summary: "",
          workAuthorization: "yes",
          targetRolesJson: JSON.stringify(["Software Engineer"]),
          detailsJson: JSON.stringify({ skills: ["Go", "Apache Kafka"] }),
          updatedAt: "2026-12-11T00:00:00.000Z",
        })
        .run();
      handle.db
        .insert(knowledgeDocs)
        .values({
          id: "doc-resume-1",
          kind: "base_resume",
          title: "Base Resume",
          content: "Built distributed storage engines with PostgreSQL.",
          sourceUrl: null,
          updatedAt: "2026-12-11T00:00:00.000Z",
        })
        .run();
      const signals = readCandidateSignals(handle.db);
      expect([...signals.skills].sort()).toEqual(["go", "kafka", "postgresql"]);
      expect(signals.targetRoles).toEqual(["Software Engineer"]);
      expect(signals.relevanceQuery).toContain('"kafka"');
      expect(signals.relevanceQuery).toContain('"postgresql"');
    } finally {
      handle.close();
    }
  });

  it("caches scoring context until profile, knowledge docs, or FTS changes", () => {
    const handle = openTestDatabase();
    try {
      handle.db
        .insert(candidateProfiles)
        .values({
          id: "profile-1",
          fullName: "Test Candidate",
          email: "test@example.com",
          location: "Remote",
          summary: "",
          workAuthorization: "yes",
          targetRolesJson: JSON.stringify(["Software Engineer"]),
          detailsJson: JSON.stringify({ skills: ["Go"] }),
          updatedAt: "2026-12-11T00:00:00.000Z",
        })
        .run();
      handle.db
        .insert(knowledgeDocs)
        .values({
          id: "doc-resume-1",
          kind: "base_resume",
          title: "Base Resume",
          content: "Built distributed ledger services with Go and payments.",
          sourceUrl: null,
          updatedAt: "2026-12-11T00:00:00.000Z",
        })
        .run();
      insertPosting(handle, {
        id: "job-1",
        title: "Graphic Designer",
        description: "Typography and brand illustration",
      });

      const first = getCachedScoringContext(handle.db);
      const second = getCachedScoringContext(handle.db);
      expect(second).toBe(first);
      expect(first.relevance.has("job-1")).toBe(false);

      syncPostingFts(handle.db, {
        postingId: "job-1",
        title: "Graphic Designer",
        description: "Distributed ledger payments",
        filterVerdict: "passed",
        baselined: false,
      });
      const afterFts = getCachedScoringContext(handle.db);
      expect(afterFts).not.toBe(first);
      expect(afterFts.relevance.has("job-1")).toBe(true);

      handle.sqlite
        .prepare("UPDATE candidate_profiles SET updated_at = ?, details_json = ? WHERE id = ?")
        .run("2026-12-11T01:00:00.000Z", JSON.stringify({ skills: ["Go", "Rust"] }), "profile-1");
      const afterProfile = getCachedScoringContext(handle.db);
      expect(afterProfile).not.toBe(afterFts);
      expect(afterProfile.candidate.skills.has("rust")).toBe(true);

      handle.sqlite
        .prepare("UPDATE knowledge_docs SET updated_at = ?, content = ? WHERE id = ?")
        .run(
          "2026-12-11T02:00:00.000Z",
          "Built distributed ledger services with Go, payments, and Kubernetes.",
          "doc-resume-1",
        );
      const afterDoc = getCachedScoringContext(handle.db);
      expect(afterDoc).not.toBe(afterProfile);
      expect(afterDoc.candidate.skills.has("kubernetes")).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("optimizes fragmented FTS5 indexes and skips already compact ones", () => {
    const handle = openTestDatabase();
    try {
      expect(optimizePostingFtsIfFragmented(handle.sqlite)).toBe(false);

      for (let i = 0; i < 8; i++) {
        insertPosting(handle, {
          id: `job-frag-${i}`,
          title: `Engineer ${i}`,
          description: `Distributed systems token${i} kubernetes postgres`,
        });
      }
      const segmentsBefore = (
        handle.sqlite
          .prepare("SELECT COUNT(DISTINCT segid) AS cnt FROM job_postings_fts_idx")
          .get() as { cnt: number }
      ).cnt;
      expect(segmentsBefore).toBeGreaterThan(4);

      const ran = optimizePostingFtsIfFragmented(handle.sqlite);
      const segmentsAfter = (
        handle.sqlite
          .prepare("SELECT COUNT(DISTINCT segid) AS cnt FROM job_postings_fts_idx")
          .get() as { cnt: number }
      ).cnt;
      expect(ran).toBe(true);
      expect(segmentsAfter).toBe(1);
      expect(optimizePostingFtsIfFragmented(handle.sqlite)).toBe(false);
    } finally {
      handle.close();
    }
  });
});

describe("scoreResumeComparison", () => {
  it("computes higher programmatic score after tailored resume adds required posting skills", () => {
    const handle = openTestDatabase();
    try {
      insertPosting(handle, {
        id: "job-compare",
        title: "Backend Software Engineer",
        description:
          "Build distributed systems with Go, PostgreSQL, Kubernetes, Kafka, and Terraform on AWS.",
      });
      const baseResumeDoc = {
        header: { name: "Alex", phone: "555-0100", email: "a@example.com" },
        experience: [
          {
            id: "exp-1",
            company: "Acme",
            location: "Toronto",
            roles: [
              {
                id: "role-1",
                title: "Software Engineer",
                dates: "2023 - Present",
                bullets: [{ id: "b-1", text: "Built backend APIs in Go." }],
              },
            ],
          },
        ],
        projects: [],
        education: [],
        skills: [{ id: "sk-1", category: "Languages", items: ["Go"] }],
      };
      const tailoredResumeDoc = {
        ...baseResumeDoc,
        experience: [
          {
            id: "exp-1",
            company: "Acme",
            location: "Toronto",
            roles: [
              {
                id: "role-1",
                title: "Software Engineer",
                dates: "2023 - Present",
                bullets: [
                  {
                    id: "b-1",
                    text: "Built distributed systems in Go with PostgreSQL, Kafka, Kubernetes, and Terraform on AWS.",
                  },
                ],
              },
            ],
          },
        ],
        skills: [
          {
            id: "sk-1",
            category: "Backend & Infra",
            items: ["Go", "PostgreSQL", "Kafka", "Kubernetes", "Terraform", "AWS"],
          },
        ],
      };

      const comparison = scoreResumeComparison(handle.db, {
        postingId: "job-compare",
        company: "Acme",
        title: "Backend Software Engineer",
        skillTags: [
          "go",
          "postgresql",
          "kubernetes",
          "kafka",
          "terraform",
          "aws",
          "distributed-systems",
        ],
        publishedAt: "2026-12-10T00:00:00.000Z",
        discoveredAt: "2026-12-10T00:00:00.000Z",
        targetRoles: ["Software Engineer"],
        baseResumeDoc,
        tailoredResumeDoc,
        tailoredLatexSource: "",
        nowMs: Date.parse("2026-12-11T00:00:00.000Z"),
      });

      expect(comparison).not.toBeNull();
      expect(comparison?.after).toBeGreaterThan(comparison?.before ?? 0);
      expect(comparison?.afterBreakdown.skills).toBeGreaterThan(
        comparison?.beforeBreakdown.skills ?? 0,
      );
    } finally {
      handle.close();
    }
  });
});
