import { makeApplication } from "@/test/mission-control";
import type { Finding } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  EMPTY_FINDINGS_FILTER,
  EMPTY_SUBMITTED_FILTER,
  type FilterableFinding,
  type RelativeDateWindow,
  type RoleFilterState,
  clearAttribute,
  countActiveFilters,
  extractRoleFacets,
  filterRoles,
  hasAnyActiveFilter,
  normalizeWorkMode,
  parseSalaryBounds,
  sortRoles,
  toFilterableApplication,
  toFilterableFinding,
} from "./findings-filter";

const NOW_MS = Date.parse("2026-12-24T18:00:00.000Z");
const RELATIVE = { mode: "relative", nowMs: NOW_MS } as const;

function makeFinding(overrides: Partial<Finding> = {}): FilterableFinding {
  return toFilterableFinding({
    postingId: "posting-1",
    applicationId: null,
    applicationStatus: null,
    prepareStatus: null,
    company: "Apple",
    companyLogoUrl: null,
    title: "Software Engineer, cloudOS Services",
    location: "Seattle, WA",
    remotePolicy: "On-site",
    salaryRange: "$175,000 - $308,500",
    source: "apple",
    discoveredAt: "2026-04-15T18:00:00.000Z",
    publishedAt: "2026-04-15T17:00:00.000Z",
    match: {
      score: 84,
      breakdown: { skills: 34, relevance: 20, title: 18, freshness: 12 },
      matchedSkills: [],
      missingSkills: [],
    },
    ...overrides,
  });
}

describe("parseSalaryBounds", () => {
  it("parses comma-formatted and k-suffixed salary ranges", () => {
    expect(parseSalaryBounds("$175,000 - $308,500")).toEqual({ min: 175_000, max: 308_500 });
    expect(parseSalaryBounds("$210k - $255k + equity")).toEqual({ min: 210_000, max: 255_000 });
    expect(parseSalaryBounds("$180K")).toEqual({ min: 180_000, max: 180_000 });
    expect(parseSalaryBounds("CA$150,000 - CA$200,000")).toEqual({ min: 150_000, max: 200_000 });
  });

  it("ignores 401k / 401(k) benefit text when parsing salaries", () => {
    expect(parseSalaryBounds("$120k - $150k + 401k")).toEqual({ min: 120_000, max: 150_000 });
    expect(parseSalaryBounds("$120k–$150k + 401(k) match")).toEqual({
      min: 120_000,
      max: 150_000,
    });
  });

  it("returns null for hourly or missing salaries", () => {
    expect(parseSalaryBounds(null)).toBeNull();
    expect(parseSalaryBounds("")).toBeNull();
    expect(parseSalaryBounds("$75/hr")).toBeNull();
    expect(parseSalaryBounds("$80 per hour")).toBeNull();
  });
});

describe("normalizeWorkMode", () => {
  it("normalizes remote policy values and falls back to location", () => {
    expect(normalizeWorkMode("onsite")).toBe("On-site");
    expect(normalizeWorkMode("on-site")).toBe("On-site");
    expect(normalizeWorkMode("hybrid")).toBe("Hybrid");
    expect(normalizeWorkMode("Remote")).toBe("Remote");
    expect(normalizeWorkMode("unknown", "Remote (US)")).toBe("Remote");
    expect(normalizeWorkMode("unknown", "NYC (not remote)")).toBe("On-site");
    expect(normalizeWorkMode("", "Seattle, WA")).toBeNull();
  });
});

describe("filterRoles and extractRoleFacets on findings", () => {
  const sample = [
    makeFinding({
      postingId: "apple-1",
      company: "Apple",
      title: "Software Engineer, cloudOS Services",
      location: "Seattle, WA",
      remotePolicy: "On-site",
      salaryRange: "$175,000 - $308,500",
      match: {
        score: 84,
        breakdown: { skills: 34, relevance: 20, title: 18, freshness: 12 },
        matchedSkills: [],
        missingSkills: [],
      },
    }),
    makeFinding({
      postingId: "apple-2",
      company: "Apple",
      title: "Senior Frontend Engineer",
      location: "Cupertino, CA",
      remotePolicy: "Hybrid",
      salaryRange: "$160,000 - $220,000",
      match: {
        score: 72,
        breakdown: { skills: 28, relevance: 18, title: 16, freshness: 10 },
        matchedSkills: [],
        missingSkills: [],
      },
    }),
    makeFinding({
      postingId: "notion-1",
      company: "Notion",
      title: "Product Engineer, Notion AI",
      location: "New York, NY",
      remotePolicy: "Hybrid",
      salaryRange: null,
      match: {
        score: 64,
        breakdown: { skills: 24, relevance: 15, title: 15, freshness: 10 },
        matchedSkills: [],
        missingSkills: [],
      },
    }),
    makeFinding({
      postingId: "supabase-1",
      company: "Supabase",
      title: "Senior Full-Stack Engineer",
      location: "Remote",
      remotePolicy: "Remote",
      salaryRange: "$180k - $210k",
      match: {
        score: 88,
        breakdown: { skills: 36, relevance: 22, title: 18, freshness: 12 },
        matchedSkills: [],
        missingSkills: [],
      },
    }),
  ];

  it("filters by company, location, workMode, salary, score, and text query", () => {
    expect(filterRoles(sample, EMPTY_FINDINGS_FILTER)).toHaveLength(4);
    expect(
      filterRoles(sample, { ...EMPTY_FINDINGS_FILTER, companies: ["Apple"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["apple-1", "apple-2"]);

    expect(
      filterRoles(sample, { ...EMPTY_FINDINGS_FILTER, locations: ["New York, NY"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["notion-1"]);

    expect(
      filterRoles(sample, { ...EMPTY_FINDINGS_FILTER, workModes: ["Remote"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["supabase-1"]);

    expect(
      filterRoles(sample, { ...EMPTY_FINDINGS_FILTER, salary: "250k" }).map((f) => f.postingId),
    ).toEqual(["apple-1"]);

    expect(
      filterRoles(sample, { ...EMPTY_FINDINGS_FILTER, salary: "listed" }).map((f) => f.postingId),
    ).toEqual(["apple-1", "apple-2", "supabase-1"]);

    expect(
      filterRoles(sample, { ...EMPTY_FINDINGS_FILTER, minScore: "80" }).map((f) => f.postingId),
    ).toEqual(["apple-1", "supabase-1"]);

    expect(
      filterRoles(sample, { ...EMPTY_FINDINGS_FILTER, query: "cloudos" }).map((f) => f.postingId),
    ).toEqual(["apple-1"]);
  });

  it("consolidates country and city location variants and splits multi-location postings", () => {
    const canadaFindings = [
      makeFinding({ postingId: "c1", location: "Vancouver, BC, Canada" }),
      makeFinding({ postingId: "c2", location: "Canada" }),
      makeFinding({ postingId: "c3", location: "Burnaby, BC, Canada" }),
      makeFinding({ postingId: "c4", location: "Bedford, Canada" }),
      makeFinding({ postingId: "c5", location: "Toronto, Canada" }),
      makeFinding({ postingId: "c6", location: "Toronto, Ontario, Canada" }),
      makeFinding({ postingId: "c7", location: "Toronto, ON (Hybrid)" }),
      makeFinding({
        postingId: "c8",
        location: "Austin, Texas, United States; Santa Clara, CA, United States; Toronto, Canada",
      }),
      makeFinding({ postingId: "c9", location: "Calgary, Canada" }),
      makeFinding({ postingId: "u1", location: "San Francisco, California" }),
      makeFinding({ postingId: "u2", location: "SF" }),
    ];

    const facets = extractRoleFacets(canadaFindings, RELATIVE);
    const byLabel = new Map(facets.locations.map((f) => [f.label, f]));

    expect(byLabel.get("Canada")).toMatchObject({ count: 9, kind: "country" });
    expect(byLabel.get("Toronto, ON, Canada")).toMatchObject({ count: 4, kind: "city" });
    expect(byLabel.has("Toronto, Canada")).toBe(false);
    expect(byLabel.has("Toronto, Ontario, Canada")).toBe(false);
    expect(byLabel.get("San Francisco, CA, United States")).toMatchObject({
      count: 2,
      kind: "city",
    });
    expect(facets.locations.some((f) => f.label.includes(";"))).toBe(false);

    expect(
      filterRoles(canadaFindings, { ...EMPTY_FINDINGS_FILTER, locations: ["Canada"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9"]);

    expect(
      filterRoles(canadaFindings, {
        ...EMPTY_FINDINGS_FILTER,
        locations: ["Toronto, ON, Canada"],
      }).map((f) => f.postingId),
    ).toEqual(["c5", "c6", "c7", "c8"]);

    expect(
      filterRoles(canadaFindings, {
        ...EMPTY_FINDINGS_FILTER,
        locations: ["United States"],
      }).map((f) => f.postingId),
    ).toEqual(["c8", "u1", "u2"]);
  });

  it("handles street addresses ending in CA and country-prefixed field regions cleanly", () => {
    const edgeFindings = [
      makeFinding({ postingId: "sd", location: "7540 Metropolitan Dr, San Diego, CA" }),
      makeFinding({
        postingId: "field",
        location:
          "Canada - Ontario Field; Canada - Newfoundland Field; United States - Minnesota Field; United States - Field",
      }),
    ];

    const facets = extractRoleFacets(edgeFindings, RELATIVE);
    const labels = facets.locations.map((f) => f.label);

    expect(labels).toContain("San Diego, CA, United States");
    expect(labels).toContain("Ontario, Canada");
    expect(labels).toContain("Newfoundland and Labrador, Canada");
    expect(labels).toContain("Minnesota, United States");
    expect(labels.some((label) => /^canada,/i.test(label) || /metropolitan/i.test(label))).toBe(
      false,
    );
    expect(
      filterRoles(edgeFindings, { ...EMPTY_FINDINGS_FILTER, locations: ["Canada"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["field"]);
  });

  it("extracts facet counts and counts active filters", () => {
    const facets = extractRoleFacets(sample, RELATIVE);
    expect(facets.companies.map((c) => [c.value, c.count])).toEqual([
      ["Apple", 2],
      ["Notion", 1],
      ["Supabase", 1],
    ]);
    expect(facets.workModes.map((m) => [m.value, m.count])).toEqual([
      ["Remote", 1],
      ["Hybrid", 2],
      ["On-site", 1],
    ]);
    expect(
      countActiveFilters({
        ...EMPTY_FINDINGS_FILTER,
        companies: ["Apple"],
        salary: "200k",
      }),
    ).toBe(2);
  });
});

describe("sortRoles", () => {
  const older = makeFinding({ postingId: "older" });
  const higher = makeFinding({ postingId: "higher", match: { ...older.match, score: 95 } });
  const newer = makeFinding({ postingId: "newer", publishedAt: null });
  const findings = [older, higher, newer];

  it("defaults to newest first, using discovery time for undated roles and score for ties", () => {
    expect(sortRoles(findings, EMPTY_FINDINGS_FILTER.sort)).toEqual([newer, higher, older]);
    expect(sortRoles(findings, { field: "date", direction: "asc" })).toEqual([
      higher,
      older,
      newer,
    ]);
  });

  it("keeps newer roles first for tied scores in both directions", () => {
    expect(sortRoles(findings, { field: "score", direction: "desc" })).toEqual([
      higher,
      newer,
      older,
    ]);
    expect(sortRoles(findings, { field: "score", direction: "asc" })).toEqual([
      newer,
      older,
      higher,
    ]);
    expect(
      countActiveFilters({ ...EMPTY_FINDINGS_FILTER, sort: { field: "score", direction: "asc" } }),
    ).toBe(0);
  });
});

describe("relative Date filter", () => {
  const HOUR = 3_600_000;
  const aged = (postingId: string, hours: number) =>
    makeFinding({ postingId, publishedAt: new Date(NOW_MS - hours * HOUR).toISOString() });
  const findings = [
    aged("1h", 1),
    aged("24h", 24),
    aged("2d", 48),
    aged("6d", 6 * 24),
    aged("10d", 10 * 24),
    aged("29d", 29 * 24),
    aged("31d", 31 * 24),
  ];
  const within = (dateWindow: RelativeDateWindow) =>
    filterRoles(
      findings,
      { ...EMPTY_FINDINGS_FILTER, date: { mode: "relative", dateWindow } },
      NOW_MS,
    ).map((finding) => finding.postingId);

  it("keeps findings no older than each window, counting its edge", () => {
    expect(within("24h")).toEqual(["1h", "24h"]);
    expect(within("3d")).toEqual(["1h", "24h", "2d"]);
    expect(within("7d")).toEqual(["1h", "24h", "2d", "6d"]);
    expect(within("14d")).toEqual(["1h", "24h", "2d", "6d", "10d"]);
    expect(within("30d")).toEqual(["1h", "24h", "2d", "6d", "10d", "29d"]);
  });

  it("falls back to discovery time when the board reports no publish time", () => {
    const undated = makeFinding({
      postingId: "undated",
      publishedAt: null,
      discoveredAt: new Date(NOW_MS - HOUR).toISOString(),
    });
    const filter: RoleFilterState = {
      ...EMPTY_FINDINGS_FILTER,
      date: { mode: "relative", dateWindow: "24h" },
    };
    expect(filterRoles([undated], filter, NOW_MS)).toHaveLength(1);
  });

  it("counts each window and offers no statuses for findings", () => {
    const facets = extractRoleFacets(findings, RELATIVE);
    expect(facets.date).toMatchObject({
      mode: "relative",
      windows: [
        { value: "24h", label: "Last 24 hours", count: 2 },
        { value: "3d", label: "Last 3 days", count: 3 },
        { value: "7d", label: "Last 7 days", count: 4 },
        { value: "14d", label: "Last 14 days", count: 5 },
        { value: "30d", label: "Last 30 days", count: 6 },
      ],
    });
    expect(facets.statuses).toEqual([]);
  });
});

describe("submitted applications", () => {
  const applications = [
    makeApplication({
      id: "late-23",
      company: "Notion",
      submittedAt: "2026-12-24T03:30:00.000Z",
      status: "interviewing",
      matchScore: 60,
    }),
    makeApplication({
      id: "early-24",
      company: "Apple",
      submittedAt: "2026-12-24T05:30:00.000Z",
      status: "submitted",
      matchScore: 90,
    }),
    makeApplication({
      id: "undated",
      company: "Linear",
      submittedAt: null,
      updatedAt: "2026-12-22T15:00:00.000Z",
      status: "rejected",
      matchScore: 75,
    }),
  ];
  const inZone = (timezone: string) =>
    applications.map((application) => toFilterableApplication(application, timezone));
  const toronto = inZone("America/Toronto");
  const ids = (filter: Partial<RoleFilterState>, roles = toronto) =>
    filterRoles(roles, { ...EMPTY_SUBMITTED_FILTER, ...filter }).map((role) => role.id);
  const onDay = (submittedDate: string): Partial<RoleFilterState> => ({
    date: { mode: "calendar", submittedDate },
  });

  it("matches the calendar day in the activity time zone", () => {
    expect(ids(onDay("2026-12-23"))).toEqual(["late-23"]);
    expect(ids(onDay("2026-12-24"))).toEqual(["early-24"]);
    expect(ids(onDay("2026-12-24"), inZone("UTC"))).toEqual(["late-23", "early-24"]);
    expect(ids(onDay("2026-12-22"))).toEqual(["undated"]);
    expect(ids(onDay("2026-12-21"))).toEqual([]);
  });

  it("filters by status, company and score together", () => {
    expect(ids({ statuses: ["interviewing", "rejected"] })).toEqual(["late-23", "undated"]);
    expect(ids({ statuses: ["interviewing", "rejected"], minScore: "70" })).toEqual(["undated"]);
    expect(ids({ companies: ["Apple"], statuses: ["rejected"] })).toEqual([]);
  });

  it("sorts by submission date or score in either direction", () => {
    const order = (sort: RoleFilterState["sort"]) => sortRoles(toronto, sort).map((r) => r.id);
    expect(order({ field: "date", direction: "desc" })).toEqual(["early-24", "late-23", "undated"]);
    expect(order({ field: "date", direction: "asc" })).toEqual(["undated", "late-23", "early-24"]);
    expect(order({ field: "score", direction: "desc" })).toEqual([
      "early-24",
      "undated",
      "late-23",
    ]);
    expect(order({ field: "score", direction: "asc" })).toEqual(["late-23", "undated", "early-24"]);
  });

  it("counts submissions per day and only the statuses present, in funnel order", () => {
    const facets = extractRoleFacets(toronto, { mode: "calendar", today: "2026-12-24" });
    expect(facets.date).toEqual({
      mode: "calendar",
      today: "2026-12-24",
      countByDay: new Map([
        ["2026-12-23", 1],
        ["2026-12-24", 1],
        ["2026-12-22", 1],
      ]),
    });
    expect(facets.statuses.map(({ label, count }) => [label, count])).toEqual([
      ["Submitted", 1],
      ["Interviewing", 1],
      ["Rejected", 1],
    ]);
  });

  it("counts Date and Status as active filters and clears each on its own", () => {
    const filter: RoleFilterState = {
      ...EMPTY_SUBMITTED_FILTER,
      ...onDay("2026-12-24"),
      statuses: ["offer", "rejected"],
    };
    expect(countActiveFilters(filter)).toBe(2);
    const undated = clearAttribute(filter, "date");
    expect(undated.date).toEqual({ mode: "calendar", submittedDate: null });
    expect(undated.statuses).toEqual(["offer", "rejected"]);
    expect(hasAnyActiveFilter(clearAttribute(undated, "status"))).toBe(false);
  });
});
