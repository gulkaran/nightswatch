import { DiscoveryFilterRulesSchema } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { insertPostingWithDescription } from "../db/posting-storage.js";
import { candidateProfiles } from "../db/schema.js";
import { openTestDatabase } from "../db/test-db.js";
import { auditExperience, formatExperienceAudit, profileCeiling } from "./experience-audit.js";

function addPosting(
  handle: ReturnType<typeof openTestDatabase>,
  id: string,
  description: string,
  verdict: { filterVerdict: "passed" | "skipped"; filterReason: string | null },
  closedAt: string | null = null,
): void {
  insertPostingWithDescription(
    handle.db,
    {
      id,
      source: "greenhouse",
      boardId: null,
      externalId: id,
      company: `Company ${id}`,
      companyLogoUrl: null,
      title: "Software Engineer",
      location: "Remote",
      remotePolicy: "Remote",
      salaryRange: null,
      url: `https://example.com/${id}`,
      keywordSpansJson: "[]",
      discoveredAt: "2026-12-01T00:00:00.000Z",
      missingSince: null,
      closedAt,
      closedReason: closedAt === null ? null : "unseen",
      ...verdict,
    },
    description,
  );
}

const PASSED = { filterVerdict: "passed", filterReason: null } as const;

describe("experience audit", () => {
  it("counts postings that clear every other rule, buckets them, and samples evidence", () => {
    const handle = openTestDatabase();
    try {
      addPosting(handle, "a", "- 2+ years of TypeScript", PASSED);
      addPosting(handle, "b", "- 5+ years of Go", PASSED);
      addPosting(handle, "c", "- 6 months of internship experience", PASSED);
      addPosting(handle, "d", "Build things with us.", PASSED);
      addPosting(handle, "e", "- 7+ years of Rust", {
        filterVerdict: "skipped",
        filterReason: "Requires 7+ years of experience; you allow up to 4",
      });
      addPosting(handle, "f", "- 9+ years of Java", {
        filterVerdict: "skipped",
        filterReason: "Title mismatch",
      });
      addPosting(handle, "g", "- 9+ years of Java", PASSED, "2026-12-02T00:00:00.000Z");

      const report = auditExperience(handle.sqlite, { ceiling: 4, samples: 5, seed: 1 });

      expect(report).toMatchObject({ postingCount: 5, gatedCount: 4, skippedAtCeiling: 2 });
      expect(report.buckets.map((bucket) => [bucket.label, bucket.count])).toEqual([
        ["under 1", 1],
        ["2", 1],
        ["5", 1],
        ["7", 1],
      ]);
      expect(report.buckets[1]?.samples).toEqual([
        { company: "Company a", title: "Software Engineer", evidence: "2+ years of TypeScript" },
      ]);
      const printed = formatExperienceAudit(report, "/tmp/db.sqlite");
      expect(printed).toContain("Would be skipped at 4 years: 2 (40.0%)");
      expect(printed).toContain("7+ years of Rust");
      expect(auditExperience(handle.sqlite, { ceiling: 4, samples: 5, seed: 1 })).toEqual(report);
    } finally {
      handle.close();
    }
  });

  it("uses the profile's limit, or its default from years of experience before one is saved", () => {
    const handle = openTestDatabase();
    try {
      expect(profileCeiling(handle.sqlite)).toBeNull();
      const insertProfile = (discoveryRulesJson: string) =>
        handle.db
          .insert(candidateProfiles)
          .values({
            id: "profile-1",
            fullName: "Alex",
            email: "alex@example.com",
            location: "SF",
            summary: "",
            workAuthorization: "Authorized",
            targetRolesJson: "[]",
            discoveryRulesJson,
            detailsJson: JSON.stringify({ yearsExperience: 2 }),
            updatedAt: "2026-12-01T00:00:00.000Z",
          })
          .onConflictDoUpdate({ target: candidateProfiles.id, set: { discoveryRulesJson } })
          .run();

      insertProfile("{}");
      expect(profileCeiling(handle.sqlite)).toBe(4);
      insertProfile(
        JSON.stringify(DiscoveryFilterRulesSchema.parse({ maxRequiredExperienceYears: 7 })),
      );
      expect(profileCeiling(handle.sqlite)).toBe(7);
      insertProfile(JSON.stringify(DiscoveryFilterRulesSchema.parse({})));
      expect(profileCeiling(handle.sqlite)).toBeNull();
    } finally {
      handle.close();
    }
  });
});
