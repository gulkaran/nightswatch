import type { Finding } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  EMPTY_FINDINGS_FILTER,
  countActiveFilters,
  extractFilterFacets,
  filterFindings,
  normalizeWorkMode,
  parseSalaryBounds,
  sortFindings,
} from "./findings-filter";

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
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
  };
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

describe("filterFindings and extractFilterFacets", () => {
  const sample: Finding[] = [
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
    expect(filterFindings(sample, EMPTY_FINDINGS_FILTER)).toHaveLength(4);
    expect(
      filterFindings(sample, { ...EMPTY_FINDINGS_FILTER, companies: ["Apple"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["apple-1", "apple-2"]);

    expect(
      filterFindings(sample, { ...EMPTY_FINDINGS_FILTER, locations: ["New York, NY"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["notion-1"]);

    expect(
      filterFindings(sample, { ...EMPTY_FINDINGS_FILTER, workModes: ["Remote"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["supabase-1"]);

    expect(
      filterFindings(sample, { ...EMPTY_FINDINGS_FILTER, salary: "250k" }).map((f) => f.postingId),
    ).toEqual(["apple-1"]);

    expect(
      filterFindings(sample, { ...EMPTY_FINDINGS_FILTER, salary: "listed" }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["apple-1", "apple-2", "supabase-1"]);

    expect(
      filterFindings(sample, { ...EMPTY_FINDINGS_FILTER, minScore: "80" }).map((f) => f.postingId),
    ).toEqual(["apple-1", "supabase-1"]);

    expect(
      filterFindings(sample, { ...EMPTY_FINDINGS_FILTER, query: "cloudos" }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["apple-1"]);
  });

  it("consolidates country and city location variants and splits multi-location postings", () => {
    const canadaFindings: Finding[] = [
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

    const facets = extractFilterFacets(canadaFindings);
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
      filterFindings(canadaFindings, { ...EMPTY_FINDINGS_FILTER, locations: ["Canada"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9"]);

    expect(
      filterFindings(canadaFindings, {
        ...EMPTY_FINDINGS_FILTER,
        locations: ["Toronto, ON, Canada"],
      }).map((f) => f.postingId),
    ).toEqual(["c5", "c6", "c7", "c8"]);

    expect(
      filterFindings(canadaFindings, {
        ...EMPTY_FINDINGS_FILTER,
        locations: ["United States"],
      }).map((f) => f.postingId),
    ).toEqual(["c8", "u1", "u2"]);
  });

  it("handles street addresses ending in CA and country-prefixed field regions cleanly", () => {
    const edgeFindings: Finding[] = [
      makeFinding({ postingId: "sd", location: "7540 Metropolitan Dr, San Diego, CA" }),
      makeFinding({
        postingId: "field",
        location:
          "Canada - Ontario Field; Canada - Newfoundland Field; United States - Minnesota Field; United States - Field",
      }),
    ];

    const facets = extractFilterFacets(edgeFindings);
    const labels = facets.locations.map((f) => f.label);

    expect(labels).toContain("San Diego, CA, United States");
    expect(labels).toContain("Ontario, Canada");
    expect(labels).toContain("Newfoundland and Labrador, Canada");
    expect(labels).toContain("Minnesota, United States");
    expect(labels.some((label) => /^canada,/i.test(label) || /metropolitan/i.test(label))).toBe(
      false,
    );
    expect(
      filterFindings(edgeFindings, { ...EMPTY_FINDINGS_FILTER, locations: ["Canada"] }).map(
        (f) => f.postingId,
      ),
    ).toEqual(["field"]);
  });

  it("extracts facet counts and counts active filters", () => {
    const facets = extractFilterFacets(sample);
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

describe("sortFindings", () => {
  const older = makeFinding({ postingId: "older" });
  const higher = makeFinding({ postingId: "higher", match: { ...older.match, score: 95 } });
  const newer = makeFinding({ postingId: "newer", publishedAt: null });
  const findings = [older, higher, newer];

  it("defaults to newest first, using discovery time for undated roles and score for ties", () => {
    expect(sortFindings(findings, EMPTY_FINDINGS_FILTER.sort)).toEqual([newer, higher, older]);
    expect(sortFindings(findings, { field: "posted", direction: "asc" })).toEqual([
      higher,
      older,
      newer,
    ]);
  });

  it("keeps newer roles first for tied scores in both directions", () => {
    expect(sortFindings(findings, { field: "score", direction: "desc" })).toEqual([
      higher,
      newer,
      older,
    ]);
    expect(sortFindings(findings, { field: "score", direction: "asc" })).toEqual([
      newer,
      older,
      higher,
    ]);
    expect(
      countActiveFilters({ ...EMPTY_FINDINGS_FILTER, sort: { field: "score", direction: "asc" } }),
    ).toBe(0);
  });
});
