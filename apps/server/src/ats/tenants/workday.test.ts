import type { BoardTarget } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsRequestError } from "../client.js";
import { cdxUrlPattern } from "../harvest/commoncrawl.js";
import { workdayAdapter as adapter } from "./workday.js";

const host = "acme.wd503.myworkdayjobs.com";
const boardToken = `${host}/External_Careers`;
const base = `https://${host}/wday/cxs/acme/External_Careers`;
const board: BoardTarget = { source: "workday", boardToken, company: "ACME", companyLogoUrl: null };
const path = (id: number) => `/job/Toronto/Senior-Engineer_JR${id}`;
const job = (id: number) => ({ externalPath: path(id), locationsText: "Toronto, ON" });
const info = {
  title: "Senior Engineer",
  jobDescription: "<p>Design &amp; build</p>",
  startDate: "2026-10-01",
  remoteType: "Hybrid",
};

function poll(fetchImpl: typeof fetch, seenExternalIds = new Set<string>()) {
  return adapter.pollBoard(board, { fetchImpl, seenExternalIds });
}

describe("Workday", () => {
  it("discovers each site on a tenant and ignores locale and service paths", async () => {
    expect(adapter.crawlPatterns.map(cdxUrlPattern)).toEqual(["*.myworkdayjobs.com"]);
    const parse = (path: string) => adapter.parseUrl(new URL(`https://${host}/${path}`));
    expect(parse("en-US/External_Careers/")).toEqual({ boardToken, externalId: null });
    expect(parse("fr-CA/OtherSite")).toEqual({ boardToken: `${host}/OtherSite`, externalId: null });
    expect(parse(`en-US/External_Careers${path(1)}/apply?source=foo`)).toEqual({
      boardToken,
      externalId: path(1),
    });
    for (const route of [
      "",
      "en-US",
      "robots.txt",
      "en-CA/sitemap_1.xml",
      "api",
      "wday/cxs",
      "assets",
      "static",
    ]) {
      expect(parse(route)).toBeNull();
    }
    expect(adapter.parseUrl(new URL("https://acme.myworkdayjobs.com/Careers"))).toBeNull();
    expect(adapter.parseUrl(new URL(`https://${host}.invalid/Careers`))).toBeNull();
    await expect(
      adapter.probeListing(`${host}.invalid/Careers`, {
        fetchImpl: async () => {
          throw new Error("unexpected request");
        },
      }),
    ).rejects.toThrow("Invalid Workday board");
  });

  it("uses a country facet to find North American jobs beyond the first page", async () => {
    const probe = await adapter.probeListing(boardToken, {
      fetchImpl: async (url, init) => {
        expect(url).toBe(`${base}/jobs`);
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toEqual({
          offset: 0,
          limit: 20,
          appliedFacets: {},
          searchText: "",
        });
        return Response.json({
          total: 300,
          jobPostings: [{ ...job(1), locationsText: "London, UK" }],
          facets: [
            {
              facetParameter: "locationMainGroup",
              values: [
                {
                  facetParameter: "locationCountry",
                  values: [{ id: "ca", count: 100, descriptor: "Canada" }],
                },
              ],
            },
          ],
        });
      },
    });
    expect(probe.listedCompany).toBe("Acme");
    expect(probe.postings.some(isNorthAmericaPosting)).toBe(true);
  });

  it("keeps paste and poll IDs aligned and distinguishes unreadable, seen and gone details", async () => {
    const details: string[] = [];
    const fetchImpl: typeof fetch = async (url) => {
      if (url === `${base}/jobs`)
        return Response.json({ total: 5, jobPostings: [1, 2, 3, 4, 5].map(job) });
      details.push(String(url));
      if (url === base + path(2)) return Response.json({ jobPostingInfo: info });
      if (url === base + path(3))
        return Response.json({ jobPostingInfo: { ...info, jobDescription: "<p></p>" } });
      if (url === base + path(4)) return new Response(null, { status: 503 });
      return new Response(null, { status: 410 });
    };
    const result = await poll(fetchImpl, new Set([path(1)]));
    expect(details).toHaveLength(4);
    expect(details).not.toContain(base + path(1));
    expect(result.seenExternalIds).toEqual([path(1)]);
    expect(result.unreadableExternalIds.sort()).toEqual([path(3), path(4)]);
    expect(result.postings).toMatchObject([
      {
        company: "ACME",
        title: "Senior Engineer",
        description: "Design & build",
        location: "Toronto, ON",
        publishedAt: "2026-10-01T00:00:00.000Z",
        remotePolicy: "Hybrid",
        url: `https://${boardToken}${path(2)}`,
      },
    ]);
    const pasted = await adapter.fetchPosting({ boardToken, externalId: path(2) }, { fetchImpl });
    expect(adapter.parseUrl(new URL(pasted.url))).toEqual({
      boardToken,
      externalId: result.postings[0]?.externalId,
    });
  });

  it("walks nested facets above and at 2000, deduplicates overlapping slices and skips seen details", async () => {
    const paths = new Set(Array.from({ length: 2100 }, (_, i) => path(i)));
    let inflight = 0;
    let peak = 0;
    const result = await poll(async (url, init) => {
      expect(url).toBe(`${base}/jobs`);
      const { appliedFacets, offset, limit } = JSON.parse(String(init?.body));
      inflight++;
      peak = Math.max(peak, inflight);
      await Promise.resolve();
      inflight--;
      if (!appliedFacets.family) {
        expect(offset).toBe(0);
        return Response.json({
          total: 2100,
          jobPostings: [job(0)],
          facets: [
            { facetParameter: "distance", values: [{ id: "near", count: 2 }] },
            {
              facetParameter: "family",
              values: [
                { id: "eng", count: 2000 },
                { id: "sales", count: 101 },
              ],
            },
          ],
        });
      }
      const sales = appliedFacets.family[0] === "sales";
      if (!sales && !appliedFacets.locations) {
        expect(offset).toBe(0);
        return Response.json({
          total: 2000,
          jobPostings: [job(0)],
          facets: [
            {
              facetParameter: "locationMainGroup",
              values: [
                {
                  facetParameter: "locations",
                  values: [
                    { id: "CA", count: 1000 },
                    { id: "US", count: 1000 },
                  ],
                },
              ],
            },
          ],
        });
      }
      const start = sales ? 1999 : appliedFacets.locations[0] === "CA" ? 0 : 1000;
      const total = sales ? 101 : 1000;
      return Response.json({
        total: offset === 0 ? total : 0,
        jobPostings: Array.from({ length: Math.min(limit, total - offset) }, (_, i) =>
          job(start + offset + i),
        ),
      });
    }, paths);
    expect(peak).toBeLessThanOrEqual(3);
    expect(result.completedCleanly).toBe(true);
    expect(new Set(result.seenExternalIds)).toEqual(paths);
    expect(result.unreadableExternalIds).toEqual([]);
  });

  it("retries 403 and 429 responses while bounding persistent throttling", async () => {
    const statuses = [403, 429, 200, 429, 429, 429];
    const fetchImpl: typeof fetch = async () => {
      const status = statuses.shift();
      return Response.json(
        { total: 0, jobPostings: [] },
        { status, headers: { "Retry-After": "0" } },
      );
    };
    await expect(poll(fetchImpl)).resolves.toMatchObject({ completedCleanly: true });
    await expect(poll(fetchImpl)).rejects.toMatchObject({ statusCode: 429 });
    expect(statuses).toEqual([]);
  });

  it("fails on an incomplete listing or a fourth capped level", async () => {
    for (const page of [
      { total: 0 },
      { total: 3, jobPostings: [] },
      { total: 2, jobPostings: [job(1)] },
      { total: 2000, jobPostings: [] },
    ]) {
      await expect(poll(async () => Response.json(page))).rejects.toBeInstanceOf(AtsRequestError);
    }
    const depths: number[] = [];
    await expect(
      poll(async (_, init) => {
        const depth = Object.keys(JSON.parse(String(init?.body)).appliedFacets).length;
        depths.push(depth);
        return Response.json({
          total: 2000,
          jobPostings: [job(1)],
          facets: [{ facetParameter: `level${depth}`, values: [{ id: "all", count: 2000 }] }],
        });
      }),
    ).rejects.toBeInstanceOf(AtsRequestError);
    expect(depths).toEqual([0, 1, 2, 3]);
  });
});
