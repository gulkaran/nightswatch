import { describe, expect, it } from "vitest";
import { openDatabase } from "./client.js";
import { seedScenario } from "./fixtures/scenarios.js";
import {
  buildCandidateContext,
  getBaseResumeDoc,
  getCandidateProfile,
  listKnowledgeDocs,
} from "./knowledge-repo.js";
import { candidateProfiles, knowledgeDocs } from "./schema.js";

describe("knowledge-repo", () => {
  it("returns null and empty collections for the fresh scenario", () => {
    const handle = openDatabase(":memory:");
    try {
      seedScenario(handle.db, handle.sqlite, "fresh");

      expect(getCandidateProfile(handle.db)).toBeNull();
      expect(listKnowledgeDocs(handle.db)).toEqual([]);
      expect(getBaseResumeDoc(handle.db)).toBeNull();

      const context = buildCandidateContext(handle.db, handle.sqlite, "TypeScript");
      expect(context).toEqual({
        profile: null,
        baseResume: null,
        relevantDocs: [],
        renderedSummary: "",
      });
    } finally {
      handle.close();
    }
  });

  it("reads profile, ordered docs, base resume, and FTS5 context for onboarded", () => {
    const handle = openDatabase(":memory:");
    try {
      seedScenario(handle.db, handle.sqlite, "onboarded");

      const profile = getCandidateProfile(handle.db);
      expect(profile).not.toBeNull();
      expect(profile?.fullName).toBe("Alex Rivera");
      expect(profile?.targetRoles).toContain("Staff Frontend Engineer");
      expect(profile?.discoveryRules.minSalaryUsd).toBe(180_000);
      expect(profile?.discoveryRules.allowedRemotePolicies).toEqual(["remote", "hybrid"]);

      const allDocs = listKnowledgeDocs(handle.db);
      expect(allDocs.map((doc) => doc.id)).toEqual([
        "doc-portfolio-systems",
        "doc-story-latency",
        "doc-base-resume",
      ]);

      const stories = listKnowledgeDocs(handle.db, "story");
      expect(stories).toHaveLength(1);
      expect(stories[0]?.id).toBe("doc-story-latency");

      const uploaded = listKnowledgeDocs(handle.db, "uploaded_doc");
      expect(uploaded).toEqual([]);

      const baseResume = getBaseResumeDoc(handle.db);
      expect(baseResume?.id).toBe("doc-base-resume");
      expect(baseResume?.kind).toBe("base_resume");

      const contextWithoutQuery = buildCandidateContext(handle.db, handle.sqlite);
      expect(contextWithoutQuery.profile?.id).toBe("profile-alex-rivera");
      expect(contextWithoutQuery.baseResume?.id).toBe("doc-base-resume");
      expect(contextWithoutQuery.relevantDocs).toEqual([]);
      expect(contextWithoutQuery.renderedSummary).toContain("Candidate: Alex Rivera");
      expect(contextWithoutQuery.renderedSummary).toContain("Base Resume (");
      expect(contextWithoutQuery.renderedSummary).not.toContain("Relevant Knowledge:");

      const contextWithQuery = buildCandidateContext(handle.db, handle.sqlite, "TypeScript", 5);
      expect(contextWithQuery.baseResume?.id).toBe("doc-base-resume");
      expect(contextWithQuery.relevantDocs.some((doc) => doc.id === "doc-base-resume")).toBe(false);
      expect(contextWithQuery.relevantDocs.map((doc) => doc.id)).toContain("doc-story-latency");
      expect(contextWithQuery.renderedSummary).toContain("Relevant Knowledge:");
      expect(contextWithQuery.renderedSummary).toContain("Checkout Latency and Observability");

      const secondRun = buildCandidateContext(handle.db, handle.sqlite, "TypeScript", 5);
      expect(secondRun.renderedSummary).toBe(contextWithQuery.renderedSummary);
    } finally {
      handle.close();
    }
  });

  it("returns the latest base_resume and respects relevantDocs limit after deduplicating baseResume", () => {
    const handle = openDatabase(":memory:");
    try {
      seedScenario(handle.db, handle.sqlite, "active-autopilot");

      handle.db
        .insert(knowledgeDocs)
        .values([
          {
            id: "doc-base-resume-v2",
            kind: "base_resume",
            title: "Alex Rivera — Updated Resume v2",
            content: "TypeScript React architecture and distributed systems leadership.",
            sourceUrl: null,
            updatedAt: "2026-04-20T12:00:00.000Z",
          },
          {
            id: "doc-uploaded-ts",
            kind: "uploaded_doc",
            title: "TypeScript Migration Notes",
            content: "Migrated 400k lines of JavaScript to strict TypeScript with zero downtime.",
            sourceUrl: null,
            updatedAt: "2026-04-19T10:00:00.000Z",
          },
        ])
        .run();

      const latestResume = getBaseResumeDoc(handle.db);
      expect(latestResume?.id).toBe("doc-base-resume-v2");

      const context = buildCandidateContext(handle.db, handle.sqlite, "TypeScript", 1);
      expect(context.baseResume?.id).toBe("doc-base-resume-v2");
      expect(context.relevantDocs).toHaveLength(1);
      expect(context.relevantDocs[0]?.id).not.toBe("doc-base-resume-v2");
    } finally {
      handle.close();
    }
  });

  it("applies DiscoveryFilterRulesSchema defaults when discoveryRulesJson is empty", () => {
    const handle = openDatabase(":memory:");
    try {
      handle.db
        .insert(candidateProfiles)
        .values({
          id: "profile-minimal",
          fullName: "Jordan Lee",
          email: "jordan@example.com",
          location: "Seattle, WA",
          summary: "Full-stack engineer focused on TypeScript systems.",
          workAuthorization: "US Citizen",
          targetRolesJson: JSON.stringify(["Full-Stack Engineer"]),
          discoveryRulesJson: "{}",
          updatedAt: "2026-04-16T00:00:00.000Z",
        })
        .run();

      const profile = getCandidateProfile(handle.db);
      expect(profile?.discoveryRules).toEqual({
        targetRoles: [],
        excludedTitleKeywords: [],
        requiredSeniority: [],
        allowedRemotePolicies: [],
        targetLocations: [],
        minSalaryUsd: null,
      });
    } finally {
      handle.close();
    }
  });
});
