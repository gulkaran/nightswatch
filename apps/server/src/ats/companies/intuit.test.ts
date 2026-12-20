import { describe, expect, it } from "vitest";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { intuitAdapter, intuitJobUrl } from "./intuit.js";

const board = {
  source: "intuit",
  boardToken: "intuit",
  company: "Intuit",
  companyLogoUrl: null,
} as const;
const origin = "https://jobs.intuit.com";
const jobPath = (id: string) => `/job/toronto/software-developer-1/27595/${id}`;
const externalId = "104435986688";
const canada = "6251999";
const america = "6252001";

function listing(path: string, ids: string[], total = ids.length, page = 1, pages = 1) {
  return Response.json({
    results: `<section id="search-results" data-location-path="${path}" data-total-job-results="${total}" data-total-pages="${pages}" data-current-page="${page}">
      <section id="search-results-list">
        ${ids.map((id) => `<a class="sr-item" data-job-id="25541" href="${jobPath(id)}">Developer</a>`).join("")}
      </section></section>`,
  });
}

function detail(fields: object = {}) {
  const job = {
    "@type": "JobPosting",
    identifier: { value: "25541" },
    title: "Software Developer &amp; Engineer",
    url: origin + jobPath(externalId),
    description:
      "<p>Develop &amp; test.</p>The expected base pay range for this position is: <br> Toronto $94,000 - $127,000 <br>",
    datePosted: "2026-12-10",
    jobLocation: [
      {
        address: { addressLocality: "Toronto", addressRegion: "Ontario", addressCountry: "Canada" },
      },
    ],
    ...fields,
  };
  return new Response(`<script type="application/ld+json">${JSON.stringify(job)}</script>`);
}

describe("Intuit public jobs", () => {
  it("parses only posting links for Intuit's organization and keeps the public identifier", () => {
    expect([...intuitJobUrl.hosts]).toEqual(["jobs.intuit.com"]);
    const id = (path: string) => intuitJobUrl.externalIdFromUrl(new URL(path, origin));
    expect(id(`${jobPath(externalId)}/?utm_source=jobs`)).toBe(externalId);
    expect(id("/job/-/-/27595/123")).toBe("123");
    expect(id("/job/city/role/123/234")).toBeNull();
    expect(id("/job/city/role/27595/not-a-number")).toBeNull();
    expect(id("/search-jobs")).toBeNull();
  });

  it("paginates each country, skips seen details and deduplicates cross-border listings", async () => {
    const requested: string[] = [];
    const result = await intuitAdapter.pollBoard(board, {
      seenExternalIds: new Set(["11", "12"]),
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname !== "/search-jobs/results") {
          requested.push(url.href);
          return detail();
        }
        const page = Number(url.searchParams.get("CurrentPage"));
        const path = url.searchParams.get("LocationPath");
        requested.push(`${path}:${page}`);
        return path === canada
          ? listing(canada, [externalId])
          : listing(america, page === 1 ? ["11", "12"] : [externalId], 3, page, 2);
      },
    });
    expect(requested).toEqual([
      `${america}:1`,
      `${america}:2`,
      `${canada}:1`,
      `${origin}/job/-/-/27595/${externalId}`,
    ]);
    expect(result).toMatchObject({
      completedCleanly: true,
      seenExternalIds: ["11", "12"],
      unreadableExternalIds: [],
      postings: [
        {
          externalId,
          source: "intuit",
          title: "Software Developer & Engineer",
          location: "Toronto, Ontario, Canada",
          salaryRange: "CAD 94,000 - 127,000",
          url: origin + jobPath(externalId),
          publishedAt: "2026-12-10T00:00:00.000Z",
          description: expect.stringContaining("Develop & test."),
        },
      ],
    });
  });

  it.each([
    { ids: ["11"], total: 2 },
    { ids: ["11", "11"], total: 2 },
    { ids: [], total: 0 },
  ])(
    "does not infer closures from a partial or empty country search ($ids)",
    async ({ ids, total }) => {
      const result = await intuitAdapter.pollBoard(board, {
        seenExternalIds: new Set(["11", "12"]),
        fetchImpl: async (input) =>
          String(input).includes(canada) ? listing(canada, ["12"]) : listing(america, ids, total),
      });
      expect(result.completedCleanly).toBe(false);
      expect(result.seenExternalIds).toContain("12");
    },
  );

  it("rejects the wrong country and malformed results", async () => {
    for (const response of [
      listing(canada, ["12"]),
      Response.json({ results: "<html>Error</html>" }),
      listing(america, ["invalid"]),
    ]) {
      await expect(
        intuitAdapter.pollBoard(board, {
          seenExternalIds: new Set(),
          fetchImpl: async () => response,
        }),
      ).rejects.toThrow(AtsRequestError);
    }
  });

  it("recognizes telecommuting and multiple US salary ranges", async () => {
    const job = await intuitAdapter.fetchPosting(
      { ...board, externalId },
      {
        fetchImpl: async () =>
          detail({
            jobLocationType: "TELECOMMUTE",
            jobLocation: [
              { address: { addressLocality: "Austin", addressCountry: "US" } },
              { address: { addressLocality: "New York", addressCountry: "USA" } },
            ],
            description:
              "Award of $1,200 - $2,500. The expected base pay range for this position is: Austin $94,000 - $127,000<br>New York $110,000 – $140,000",
          }),
      },
    );
    expect(job).toMatchObject({
      remotePolicy: "Remote",
      salaryRange: "$94,000 - $140,000",
      location: "Austin, United States; New York, USA",
    });
  });

  it("keeps mismatched, empty and failed details unreadable while dropping confirmed 404s", async () => {
    const result = await intuitAdapter.pollBoard(board, {
      seenExternalIds: new Set(["9"]),
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("/search-jobs/"))
          return url.includes(canada)
            ? listing(canada, ["9"])
            : listing(america, ["1", "2", "3", "4"]);
        if (url.endsWith("/1")) return detail();
        if (url.endsWith("/2"))
          return detail({ url: origin + jobPath("2"), description: "<div></div>" });
        return new Response(null, { status: url.endsWith("/3") ? 503 : 404 });
      },
    });
    expect(result.postings).toEqual([]);
    expect(result.unreadableExternalIds.sort()).toEqual(["1", "2", "3"]);
    await expect(
      intuitAdapter.fetchPosting(
        { ...board, externalId },
        { fetchImpl: async () => new Response(null, { status: 410 }) },
      ),
    ).rejects.toThrow(AtsJobNotFoundError);
  });
});
