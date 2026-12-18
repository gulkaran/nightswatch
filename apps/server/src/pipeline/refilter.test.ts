import {
  type DiscoveryFilterRules,
  DiscoveryFilterRulesSchema,
  type SseEvent,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getPostingDescription, insertPostingWithDescription } from "../db/posting-storage.js";
import { applications, candidateProfiles, jobPostings } from "../db/schema.js";
import { openTestDatabase } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { SKILL_TAGGER_VERSION } from "../skills/tagger.js";
import { EXPERIENCE_PARSER_VERSION } from "./experience.js";
import {
  backfillExperienceRequirements,
  refilterActiveOpenPostings,
  selectExperiencePending,
  startBaselinedRefilter,
} from "./refilter.js";

function makeRules(overrides: Partial<DiscoveryFilterRules> = {}): DiscoveryFilterRules {
  return DiscoveryFilterRulesSchema.parse({
    targetRoles: ["Frontend Engineer"],
    excludedTitleKeywords: ["Intern"],
    requiredSeniority: ["Senior", "Staff"],
    allowedRemotePolicies: ["remote", "hybrid"],
    targetLocations: ["San Francisco", "United States"],
    minSalaryUsd: 180_000,
    ...overrides,
  });
}

function ftsPostingIds(
  sqlite: ReturnType<typeof openTestDatabase>["sqlite"],
  query?: string,
): string[] {
  if (query) {
    const rows = sqlite
      .prepare<[string], { posting_id: string }>(
        "SELECT posting_id FROM job_postings_fts WHERE job_postings_fts MATCH ?",
      )
      .all(query);
    return rows.map((row) => row.posting_id);
  }
  const rows = sqlite
    .prepare<[], { posting_id: string }>("SELECT posting_id FROM job_postings_fts")
    .all();
  return rows.map((row) => row.posting_id);
}

describe("refilterActiveOpenPostings", () => {
  it("resurfaces newly passing postings with decompressed description, skill tags, FTS hit, and SSE event", () => {
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    const events: SseEvent[] = [];
    eventBus.subscribe((event) => events.push(event));

    try {
      const now = new Date().toISOString();
      const description = "Build React, TypeScript, and PostgreSQL web applications at scale.";
      insertPostingWithDescription(
        handle.db,
        {
          id: "post-skipped-react",
          source: "greenhouse",
          boardId: null,
          externalId: "ext-1",
          company: "Acme",
          companyLogoUrl: null,
          title: "Senior Full-Stack Engineer",
          location: "San Francisco, CA",
          remotePolicy: "Hybrid",
          salaryRange: "$220k - $260k",
          url: "https://boards.greenhouse.io/acme/jobs/1",
          filterVerdict: "skipped",
          filterReason:
            'Title "Senior Full-Stack Engineer" does not match target roles (Frontend Engineer)',
          keywordSpansJson: "[]",
          skillTagsJson: null,
          skillTagsVersion: null,
          publishedAt: now,
          discoveredAt: now,
          missingSince: null,
          closedAt: null,
          closedReason: null,
          dismissedAt: null,
          baselined: false,
        },
        description,
      );

      expect(ftsPostingIds(handle.sqlite)).toEqual([]);

      const summary = refilterActiveOpenPostings(
        handle.db,
        makeRules({ targetRoles: ["Frontend Engineer", "Full-Stack Engineer"] }),
        eventBus,
      );

      expect(summary).toEqual({
        evaluatedCount: 1,
        newlyPassedCount: 1,
        newlySkippedCount: 0,
      });

      const updated = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.id, "post-skipped-react"))
        .get();
      expect(updated?.filterVerdict).toBe("passed");
      expect(updated?.filterReason).toBeNull();
      expect(updated?.skillTagsVersion).toBe(SKILL_TAGGER_VERSION);
      const parsedSkills = JSON.parse(updated?.skillTagsJson ?? "[]") as string[];
      expect(parsedSkills).toContain("react");
      expect(parsedSkills).toContain("typescript");
      expect(parsedSkills).toContain("postgresql");

      expect(getPostingDescription(handle.db, "post-skipped-react")).toBe(description);
      expect(ftsPostingIds(handle.sqlite, "PostgreSQL")).toEqual(["post-skipped-react"]);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "postings.updated",
        discoveredCount: 1,
        reopenedCount: 0,
        closedCount: 0,
        deletedCount: 0,
      });
    } finally {
      handle.close();
    }
  });

  it("removes newly skipped postings from FTS while keeping worked applications and closed postings intact", () => {
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    const events: SseEvent[] = [];
    eventBus.subscribe((event) => events.push(event));

    try {
      const now = new Date().toISOString();

      insertPostingWithDescription(
        handle.db,
        {
          id: "post-unworked",
          source: "greenhouse",
          boardId: null,
          externalId: "ext-unworked",
          company: "Beta",
          companyLogoUrl: null,
          title: "Senior Frontend Engineer",
          location: "San Francisco, CA",
          remotePolicy: "Hybrid",
          salaryRange: "$190k - $210k",
          url: "https://boards.greenhouse.io/beta/jobs/1",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpansJson: "[]",
          skillTagsJson: "[]",
          skillTagsVersion: SKILL_TAGGER_VERSION,
          publishedAt: now,
          discoveredAt: now,
          missingSince: null,
          closedAt: null,
          closedReason: null,
          dismissedAt: null,
          baselined: false,
        },
        "Frontend role with React and TypeScript.",
      );

      insertPostingWithDescription(
        handle.db,
        {
          id: "post-worked",
          source: "greenhouse",
          boardId: null,
          externalId: "ext-worked",
          company: "Gamma",
          companyLogoUrl: null,
          title: "Senior Frontend Engineer",
          location: "San Francisco, CA",
          remotePolicy: "Hybrid",
          salaryRange: "$190k - $210k",
          url: "https://boards.greenhouse.io/gamma/jobs/2",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpansJson: "[]",
          skillTagsJson: "[]",
          skillTagsVersion: SKILL_TAGGER_VERSION,
          publishedAt: now,
          discoveredAt: now,
          missingSince: null,
          closedAt: null,
          closedReason: null,
          dismissedAt: null,
          baselined: false,
        },
        "Frontend role with GraphQL and TypeScript.",
        { hasApplication: true },
      );

      handle.db
        .insert(applications)
        .values({
          id: "app-worked",
          jobPostingId: "post-worked",
          status: "matched",
          needsInputReason: null,
          submittedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      insertPostingWithDescription(
        handle.db,
        {
          id: "post-closed",
          source: "greenhouse",
          boardId: null,
          externalId: "ext-closed",
          company: "Delta",
          companyLogoUrl: null,
          title: "Senior Frontend Engineer",
          location: "San Francisco, CA",
          remotePolicy: "Hybrid",
          salaryRange: "$190k - $210k",
          url: "https://boards.greenhouse.io/delta/jobs/3",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpansJson: "[]",
          skillTagsJson: "[]",
          skillTagsVersion: SKILL_TAGGER_VERSION,
          publishedAt: now,
          discoveredAt: now,
          missingSince: null,
          closedAt: now,
          closedReason: "unseen",
          dismissedAt: null,
          baselined: false,
        },
        "Closed role.",
      );

      const summary = refilterActiveOpenPostings(
        handle.db,
        makeRules({ minSalaryUsd: 250_000 }),
        eventBus,
      );

      expect(summary).toEqual({
        evaluatedCount: 2,
        newlyPassedCount: 0,
        newlySkippedCount: 2,
      });

      const unworked = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.id, "post-unworked"))
        .get();
      expect(unworked?.filterVerdict).toBe("skipped");
      expect(unworked?.filterReason).toContain("$250,000");

      const worked = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.id, "post-worked"))
        .get();
      expect(worked?.filterVerdict).toBe("skipped");
      const appRow = handle.db
        .select()
        .from(applications)
        .where(eq(applications.id, "app-worked"))
        .get();
      expect(appRow?.id).toBe("app-worked");

      const ftsIds = ftsPostingIds(handle.sqlite);
      expect(ftsIds).not.toContain("post-unworked");
      expect(ftsIds).not.toContain("post-worked");

      const closed = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.id, "post-closed"))
        .get();
      expect(closed?.filterVerdict).toBe("passed");

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "postings.updated",
        discoveredCount: 0,
        closedCount: 2,
      });
    } finally {
      handle.close();
    }
  });

  it("promotes filter-only applications to working when their posting newly passes", () => {
    const handle = openTestDatabase();
    try {
      const now = new Date().toISOString();
      insertPostingWithDescription(
        handle.db,
        {
          id: "post-filtered-app",
          source: "greenhouse",
          boardId: null,
          externalId: "ext-filtered-app",
          company: "Acme",
          companyLogoUrl: null,
          title: "Senior Full-Stack Engineer",
          location: "San Francisco, CA",
          remotePolicy: "Hybrid",
          salaryRange: "$220k - $260k",
          url: "https://boards.greenhouse.io/acme/jobs/77",
          filterVerdict: "skipped",
          filterReason: "old rule",
          keywordSpansJson: "[]",
          skillTagsJson: null,
          skillTagsVersion: null,
          publishedAt: now,
          discoveredAt: now,
          missingSince: null,
          closedAt: null,
          closedReason: null,
          dismissedAt: null,
          baselined: false,
        },
        "Build TypeScript services.",
      );
      handle.db
        .insert(applications)
        .values({
          id: "app-filtered-only",
          jobPostingId: "post-filtered-app",
          status: "filtered",
          needsInputReason: null,
          submittedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const summary = refilterActiveOpenPostings(
        handle.db,
        makeRules({ targetRoles: ["Full-Stack Engineer"] }),
      );
      expect(summary.newlyPassedCount).toBe(1);

      const appRow = handle.db
        .select()
        .from(applications)
        .where(eq(applications.id, "app-filtered-only"))
        .get();
      expect(appRow?.status).toBe("working");
    } finally {
      handle.close();
    }
  });
});

describe("startBaselinedRefilter", () => {
  it("updates open baselined postings in chunks without unbaselining or flooding FTS", async () => {
    const handle = openTestDatabase();
    try {
      const now = new Date().toISOString();
      for (let i = 1; i <= 5; i += 1) {
        insertPostingWithDescription(
          handle.db,
          {
            id: `post-base-${i}`,
            source: "greenhouse",
            boardId: null,
            externalId: `ext-base-${i}`,
            company: "BaseCo",
            companyLogoUrl: null,
            title: "Senior Full-Stack Engineer",
            location: "San Francisco, CA",
            remotePolicy: "Hybrid",
            salaryRange: "$220k - $250k",
            url: `https://boards.greenhouse.io/baseco/jobs/${i}`,
            filterVerdict: "skipped",
            filterReason: "old reason",
            keywordSpansJson: "[]",
            skillTagsJson: null,
            skillTagsVersion: null,
            publishedAt: now,
            discoveredAt: now,
            missingSince: null,
            closedAt: i === 5 ? now : null,
            closedReason: i === 5 ? "unseen" : null,
            dismissedAt: null,
            baselined: true,
          },
          "Full-Stack TypeScript role.",
        );
      }

      const result = await startBaselinedRefilter({
        db: handle.db,
        sqlite: handle.sqlite,
        rules: makeRules({ targetRoles: ["Full-Stack Engineer"] }),
        chunkSize: 2,
      });

      expect(result).toEqual({
        evaluatedCount: 4,
        changedCount: 4,
      });

      for (let i = 1; i <= 4; i += 1) {
        const row = handle.db
          .select()
          .from(jobPostings)
          .where(eq(jobPostings.id, `post-base-${i}`))
          .get();
        expect(row?.filterVerdict).toBe("passed");
        expect(row?.filterReason).toBeNull();
        expect(row?.baselined).toBe(true);
      }

      const closedRow = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.id, "post-base-5"))
        .get();
      expect(closedRow?.filterVerdict).toBe("skipped");

      expect(ftsPostingIds(handle.sqlite)).toEqual([]);
    } finally {
      handle.close();
    }
  });

  it("syncs skill tags, FTS, and application promotion for application-backed baselined postings", async () => {
    const handle = openTestDatabase();
    try {
      const now = new Date().toISOString();
      insertPostingWithDescription(
        handle.db,
        {
          id: "post-base-app",
          source: "greenhouse",
          boardId: null,
          externalId: "ext-base-app",
          company: "BaseCo",
          companyLogoUrl: null,
          title: "Senior Full-Stack Engineer",
          location: "San Francisco, CA",
          remotePolicy: "Hybrid",
          salaryRange: "$220k - $250k",
          url: "https://boards.greenhouse.io/baseco/jobs/99",
          filterVerdict: "skipped",
          filterReason: "old reason",
          keywordSpansJson: "[]",
          skillTagsJson: null,
          skillTagsVersion: null,
          publishedAt: now,
          discoveredAt: now,
          missingSince: null,
          closedAt: null,
          closedReason: null,
          dismissedAt: null,
          baselined: true,
        },
        "Build Kubernetes and TypeScript systems.",
        { hasApplication: true },
      );
      handle.db
        .insert(applications)
        .values({
          id: "app-base-filtered",
          jobPostingId: "post-base-app",
          status: "filtered",
          needsInputReason: null,
          submittedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      await startBaselinedRefilter({
        db: handle.db,
        sqlite: handle.sqlite,
        rules: makeRules({ targetRoles: ["Full-Stack Engineer"] }),
      });

      const updated = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.id, "post-base-app"))
        .get();
      expect(updated?.filterVerdict).toBe("passed");
      expect(updated?.skillTagsVersion).toBe(SKILL_TAGGER_VERSION);
      expect(ftsPostingIds(handle.sqlite, "Kubernetes")).toEqual(["post-base-app"]);
      expect(
        handle.db
          .select({ status: applications.status })
          .from(applications)
          .where(eq(applications.id, "app-base-filtered"))
          .get()?.status,
      ).toBe("working");

      await startBaselinedRefilter({
        db: handle.db,
        sqlite: handle.sqlite,
        rules: makeRules({ targetRoles: ["Designer"] }),
      });
      expect(ftsPostingIds(handle.sqlite)).toEqual([]);
    } finally {
      handle.close();
    }
  });

  it("picks up applications created mid-sweep between yielded chunks", async () => {
    const handle = openTestDatabase();
    try {
      const now = new Date().toISOString();
      for (const id of ["post-mid-1", "post-mid-2"]) {
        insertPostingWithDescription(
          handle.db,
          {
            id,
            source: "greenhouse",
            boardId: null,
            externalId: `ext-${id}`,
            company: "MidCo",
            companyLogoUrl: null,
            title: "Senior Full-Stack Engineer",
            location: "San Francisco, CA",
            remotePolicy: "Hybrid",
            salaryRange: "$220k - $250k",
            url: `https://boards.greenhouse.io/midco/jobs/${id}`,
            filterVerdict: "skipped",
            filterReason: "old reason",
            keywordSpansJson: "[]",
            skillTagsJson: null,
            skillTagsVersion: null,
            publishedAt: now,
            discoveredAt: now,
            missingSince: null,
            closedAt: null,
            closedReason: null,
            dismissedAt: null,
            baselined: true,
          },
          "Build Rust and TypeScript backends.",
        );
      }

      const sweepPromise = startBaselinedRefilter({
        db: handle.db,
        sqlite: handle.sqlite,
        rules: makeRules({ targetRoles: ["Full-Stack Engineer"] }),
        chunkSize: 1,
      });

      // Runs before the second chunk starts after setImmediate yield.
      handle.db
        .insert(applications)
        .values({
          id: "app-mid-2",
          jobPostingId: "post-mid-2",
          status: "filtered",
          needsInputReason: null,
          submittedAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      await sweepPromise;

      const updated = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.id, "post-mid-2"))
        .get();
      expect(updated?.filterVerdict).toBe("passed");
      expect(updated?.skillTagsVersion).toBe(SKILL_TAGGER_VERSION);
      expect(ftsPostingIds(handle.sqlite, "Rust")).toEqual(["post-mid-2"]);
      expect(
        handle.db
          .select({ status: applications.status })
          .from(applications)
          .where(eq(applications.id, "app-mid-2"))
          .get()?.status,
      ).toBe("working");
    } finally {
      handle.close();
    }
  });

  it("stops cleanly when AbortSignal is aborted", async () => {
    const handle = openTestDatabase();
    try {
      const now = new Date().toISOString();
      for (let i = 1; i <= 6; i += 1) {
        insertPostingWithDescription(
          handle.db,
          {
            id: `post-abort-${i}`,
            source: "greenhouse",
            boardId: null,
            externalId: `ext-abort-${i}`,
            company: "AbortCo",
            companyLogoUrl: null,
            title: "Senior Full-Stack Engineer",
            location: "San Francisco, CA",
            remotePolicy: "Hybrid",
            salaryRange: "$220k - $250k",
            url: `https://boards.greenhouse.io/abortco/jobs/${i}`,
            filterVerdict: "skipped",
            filterReason: "old reason",
            keywordSpansJson: "[]",
            skillTagsJson: null,
            skillTagsVersion: null,
            publishedAt: now,
            discoveredAt: now,
            missingSince: null,
            closedAt: null,
            closedReason: null,
            dismissedAt: null,
            baselined: true,
          },
          "Full-Stack TypeScript role.",
        );
      }

      const controller = new AbortController();
      controller.abort();
      const preAborted = await startBaselinedRefilter({
        db: handle.db,
        sqlite: handle.sqlite,
        rules: makeRules({ targetRoles: ["Full-Stack Engineer"] }),
        signal: controller.signal,
        chunkSize: 2,
      });
      expect(preAborted).toEqual({ evaluatedCount: 0, changedCount: 0 });

      // Abort mid-sweep after the first chunk yields.
      const midController = new AbortController();
      const promise = startBaselinedRefilter({
        db: handle.db,
        sqlite: handle.sqlite,
        rules: makeRules({ targetRoles: ["Full-Stack Engineer"] }),
        signal: midController.signal,
        chunkSize: 2,
      });
      midController.abort();
      const midResult = await promise;
      expect(midResult.evaluatedCount).toBe(2);
      expect(midResult.changedCount).toBe(2);
    } finally {
      handle.close();
    }
  });
});

function insertPosting(
  handle: ReturnType<typeof openTestDatabase>,
  overrides: Partial<typeof jobPostings.$inferInsert> & { id: string },
  description: string,
  options?: { hasApplication?: boolean },
): void {
  const now = new Date().toISOString();
  insertPostingWithDescription(
    handle.db,
    {
      source: "greenhouse",
      boardId: null,
      externalId: `ext-${overrides.id}`,
      company: "Acme",
      companyLogoUrl: null,
      title: "Senior Frontend Engineer",
      location: "San Francisco, CA",
      remotePolicy: "Hybrid",
      salaryRange: "$220k - $260k",
      url: `https://boards.greenhouse.io/acme/jobs/${overrides.id}`,
      filterVerdict: "passed",
      filterReason: null,
      keywordSpansJson: "[]",
      skillTagsJson: null,
      skillTagsVersion: null,
      publishedAt: now,
      discoveredAt: now,
      missingSince: null,
      closedAt: null,
      closedReason: null,
      dismissedAt: null,
      baselined: false,
      ...overrides,
    },
    description,
    options,
  );
}

function readPosting(handle: ReturnType<typeof openTestDatabase>, id: string) {
  return handle.db.select().from(jobPostings).where(eq(jobPostings.id, id)).get();
}

function insertProfile(
  handle: ReturnType<typeof openTestDatabase>,
  rules: DiscoveryFilterRules,
): void {
  handle.db
    .insert(candidateProfiles)
    .values({
      id: "profile-1",
      fullName: "Alex Rivera",
      email: "alex@example.com",
      location: "San Francisco, CA",
      summary: "",
      workAuthorization: "Authorized",
      targetRolesJson: "[]",
      discoveryRulesJson: JSON.stringify(rules),
      detailsJson: "{}",
      updatedAt: new Date().toISOString(),
    })
    .run();
}

describe("experience limit refilter", () => {
  it("skips a posting when the limit drops below its requirement and passes it when it rises", () => {
    const handle = openTestDatabase();
    try {
      insertPosting(
        handle,
        {
          id: "post-five-years",
          requiredExperienceYears: 5,
          requiredExperienceEvidence: "5+ years of React experience",
          experienceParserVersion: EXPERIENCE_PARSER_VERSION,
        },
        "Ship React and GraphQL interfaces.\n- 5+ years of React experience",
      );

      const lowered = refilterActiveOpenPostings(
        handle.db,
        makeRules({ maxRequiredExperienceYears: 4 }),
      );
      expect(lowered).toMatchObject({ newlyPassedCount: 0, newlySkippedCount: 1 });
      expect(readPosting(handle, "post-five-years")).toMatchObject({
        filterVerdict: "skipped",
        filterReason: "Requires 5+ years of experience; you allow up to 4",
      });
      expect(ftsPostingIds(handle.sqlite)).toEqual([]);

      const raised = refilterActiveOpenPostings(
        handle.db,
        makeRules({ maxRequiredExperienceYears: 7 }),
      );
      expect(raised).toMatchObject({ newlyPassedCount: 1, newlySkippedCount: 0 });
      expect(readPosting(handle, "post-five-years")).toMatchObject({
        filterVerdict: "passed",
        filterReason: null,
      });
      expect(ftsPostingIds(handle.sqlite, "GraphQL")).toEqual(["post-five-years"]);
    } finally {
      handle.close();
    }
  });

  it("parses a never-parsed posting before letting it newly pass", () => {
    const handle = openTestDatabase();
    try {
      insertPosting(
        handle,
        {
          id: "post-unparsed",
          title: "Senior Full-Stack Engineer",
          filterVerdict: "skipped",
          filterReason: "old rule",
        },
        "Own billing systems end to end.\n\nRequirements\n- 8+ years of professional software experience",
      );
      const widened = makeRules({
        targetRoles: ["Full-Stack Engineer"],
        maxRequiredExperienceYears: 4,
      });

      expect(refilterActiveOpenPostings(handle.db, widened).newlyPassedCount).toBe(0);
      expect(readPosting(handle, "post-unparsed")).toMatchObject({
        filterVerdict: "skipped",
        filterReason: "Requires 8+ years of experience; you allow up to 4",
        requiredExperienceYears: 8,
        requiredExperienceEvidence: "8+ years of professional software experience",
        experienceParserVersion: EXPERIENCE_PARSER_VERSION,
      });
      expect(ftsPostingIds(handle.sqlite)).toEqual([]);

      const unlimited = refilterActiveOpenPostings(handle.db, {
        ...widened,
        maxRequiredExperienceYears: null,
      });
      expect(unlimited.newlyPassedCount).toBe(1);
      expect(ftsPostingIds(handle.sqlite, "billing")).toEqual(["post-unparsed"]);
    } finally {
      handle.close();
    }
  });

  it("parses stale baselined postings in the background sweep too", async () => {
    const handle = openTestDatabase();
    try {
      insertPosting(
        handle,
        {
          id: "post-baselined",
          title: "Senior Full-Stack Engineer",
          filterVerdict: "skipped",
          filterReason: "old rule",
          baselined: true,
        },
        "- 6+ years building web applications",
      );

      await startBaselinedRefilter({
        db: handle.db,
        sqlite: handle.sqlite,
        rules: makeRules({ targetRoles: ["Full-Stack Engineer"], maxRequiredExperienceYears: 4 }),
      });

      expect(readPosting(handle, "post-baselined")).toMatchObject({
        filterVerdict: "skipped",
        filterReason: "Requires 6+ years of experience; you allow up to 4",
        experienceParserVersion: EXPERIENCE_PARSER_VERSION,
        baselined: true,
      });
    } finally {
      handle.close();
    }
  });
});

describe("backfillExperienceRequirements", () => {
  it("re-decides passed and experience-skipped postings parsed by another version", () => {
    const handle = openTestDatabase();
    try {
      insertProfile(handle, makeRules({ maxRequiredExperienceYears: 4 }));
      insertPosting(
        handle,
        { id: "post-passed-unparsed", skillTagsJson: "[]", skillTagsVersion: SKILL_TAGGER_VERSION },
        "Build Svelte dashboards.\n- 6+ years of frontend experience",
      );
      insertPosting(
        handle,
        {
          id: "post-skipped-old-parser",
          filterVerdict: "skipped",
          filterReason: "Requires 9+ years of experience; you allow up to 4",
          requiredExperienceYears: 9,
          experienceParserVersion: "0",
        },
        "Build Kubernetes services.\n- 3+ years of frontend experience",
      );
      insertPosting(
        handle,
        { id: "post-title-skipped", filterVerdict: "skipped", filterReason: "Title mismatch" },
        "- 12+ years of experience",
      );
      insertPosting(
        handle,
        { id: "post-closed", closedAt: new Date().toISOString(), closedReason: "unseen" },
        "- 12+ years of experience",
      );

      expect(backfillExperienceRequirements(handle.db)).toBe(2);

      expect(readPosting(handle, "post-passed-unparsed")).toMatchObject({
        filterVerdict: "skipped",
        filterReason: "Requires 6+ years of experience; you allow up to 4",
        requiredExperienceYears: 6,
        experienceParserVersion: EXPERIENCE_PARSER_VERSION,
      });
      const repassed = readPosting(handle, "post-skipped-old-parser");
      expect(repassed).toMatchObject({
        filterVerdict: "passed",
        filterReason: null,
        requiredExperienceYears: 3,
        experienceParserVersion: EXPERIENCE_PARSER_VERSION,
        skillTagsVersion: SKILL_TAGGER_VERSION,
      });
      expect(JSON.parse(repassed?.skillTagsJson ?? "[]")).toContain("kubernetes");
      expect(ftsPostingIds(handle.sqlite, "Kubernetes")).toEqual(["post-skipped-old-parser"]);
      expect(ftsPostingIds(handle.sqlite, "Svelte")).toEqual([]);
      expect(readPosting(handle, "post-title-skipped")?.experienceParserVersion).toBeNull();
      expect(readPosting(handle, "post-closed")?.experienceParserVersion).toBeNull();
    } finally {
      handle.close();
    }
  });

  it("does nothing on a second run", () => {
    const handle = openTestDatabase();
    try {
      insertProfile(handle, makeRules({ maxRequiredExperienceYears: 4 }));
      insertPosting(handle, { id: "post-a" }, "- 2+ years of TypeScript");
      insertPosting(handle, { id: "post-b" }, "- 10+ years of TypeScript");

      expect(backfillExperienceRequirements(handle.db)).toBe(2);
      const after = handle.db.select().from(jobPostings).all();
      const changesBefore = handle.sqlite.prepare("SELECT total_changes() AS n").get();

      expect(backfillExperienceRequirements(handle.db)).toBe(0);
      expect(handle.db.select().from(jobPostings).all()).toEqual(after);
      expect(handle.sqlite.prepare("SELECT total_changes() AS n").get()).toEqual(changesBefore);
    } finally {
      handle.close();
    }
  });

  it("finds pending postings through the partial index instead of a table scan", () => {
    const handle = openTestDatabase();
    try {
      const query = selectExperiencePending(handle.db).toSQL();
      const plan = handle.sqlite
        .prepare(`EXPLAIN QUERY PLAN ${query.sql}`)
        .all(...query.params)
        .map((row) => (row as { detail: string }).detail)
        .join("\n");

      expect(plan).toContain("idx_job_postings_experience_pending");
    } finally {
      handle.close();
    }
  });
});
