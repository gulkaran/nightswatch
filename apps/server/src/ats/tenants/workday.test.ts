import type { BoardTarget } from "@nightswatch/shared";
import { describe, expect, it, vi } from "vitest";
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
    vi.useFakeTimers();
    try {
      const statuses = [403, 429, 200, 429, 429, 429];
      const fetchImpl: typeof fetch = async () => {
        const status = statuses.shift();
        return Response.json(
          { total: 0, jobPostings: [] },
          { status, headers: { "Retry-After": "0" } },
        );
      };
      const first = poll(fetchImpl);
      await vi.runAllTimersAsync();
      await expect(first).resolves.toMatchObject({ completedCleanly: true });
      const second = poll(fetchImpl);
      const rejection = expect(second).rejects.toMatchObject({ statusCode: 429 });
      await vi.runAllTimersAsync();
      await rejection;
      expect(statuses).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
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

  it("skips stub jobPostings missing externalPath and tolerates minor mid-poll pagination overlap", async () => {
    const offsets: number[] = [];
    const seen = new Set([path(1), path(2), path(3), path(4)]);
    const result = await poll(async (url, init) => {
      expect(url).toBe(`${base}/jobs`);
      const { offset } = JSON.parse(String(init?.body));
      offsets.push(offset);
      if (offset === 0) {
        return Response.json({
          total: 5,
          jobPostings: [job(1), { bulletFields: ["R00368106"] }, job(2)],
        });
      }
      // Simulates one job shifting onto page 2 while still making forward progress.
      return Response.json({
        total: 0,
        jobPostings: [job(2), job(3), job(4)],
      });
    }, seen);
    expect(offsets).toEqual([0, 3]);
    expect(result.completedCleanly).toBe(true);
    expect(result.seenExternalIds.sort()).toEqual([path(1), path(2), path(3), path(4)]);
  });

  it("still rejects a completely repeated Workday page or heavy overlap that misses coverage", async () => {
    await expect(
      poll(async () => Response.json({ total: 4, jobPostings: [job(1), job(2)] })),
    ).rejects.toThrow("Workday repeated a listing page");

    await expect(
      poll(async (_, init) => {
        const { offset } = JSON.parse(String(init?.body));
        if (offset === 0) {
          return Response.json({
            total: 40,
            jobPostings: Array.from({ length: 20 }, (_, i) => job(i)),
          });
        }
        // Only 1 new job out of 20 on page 2 -> raw offset hits 40, but unique coverage is 21/40.
        return Response.json({
          total: 0,
          jobPostings: [...Array.from({ length: 19 }, (_, i) => job(i)), job(20)],
        });
      }),
    ).rejects.toThrow("Incomplete Workday listing");
  });

  it("prefers the dimension with the smallest max bucket when all candidates remain capped", async () => {
    const chosen: string[] = [];
    const seen = new Set(Array.from({ length: 2000 }, (_, i) => path(i)));
    const result = await poll(async (_, init) => {
      const { appliedFacets, offset, limit } = JSON.parse(String(init?.body));
      if (!Object.keys(appliedFacets).length) {
        return Response.json({
          total: 2000,
          jobPostings: [job(0)],
          facets: [
            {
              // Smaller sum (38100), larger max bucket (38000): old comparator picked this.
              facetParameter: "timeType",
              values: [
                { id: "ft", count: 38000 },
                { id: "pt", count: 100 },
              ],
            },
            {
              // Larger sum (45100), smaller max bucket (2100): new comparator must pick this.
              facetParameter: "workerSubType",
              values: [
                { id: "a", count: 2100 },
                ...Array.from({ length: 22 }, (_, i) => ({ id: `b${i}`, count: 1955 })),
              ],
            },
          ],
        });
      }
      if (appliedFacets.workerSubType && !appliedFacets.locations) {
        chosen.push(appliedFacets.workerSubType[0]);
        if (appliedFacets.workerSubType[0] === "a") {
          return Response.json({
            total: 2000,
            jobPostings: [job(0)],
            facets: [
              {
                facetParameter: "locations",
                values: [
                  { id: "us", count: 1000 },
                  { id: "ca", count: 1000 },
                ],
              },
            ],
          });
        }
        return Response.json({ total: 0, jobPostings: [] });
      }
      const start = appliedFacets.locations[0] === "us" ? 0 : 1000;
      return Response.json({
        total: offset === 0 ? 1000 : 0,
        jobPostings: Array.from({ length: Math.min(limit, 1000 - offset) }, (_, i) =>
          job(start + offset + i),
        ),
      });
    }, seen);
    expect(chosen).toContain("a");
    expect(chosen).toHaveLength(23);
    expect(result.completedCleanly).toBe(true);
  });

  it("stops early in delta mode without facet splitting and skips detail fetches for Stage-A rejects", async () => {
    const calls: string[] = [];
    const offsets: number[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push(String(url));
      if (url === `${base}/jobs`) {
        const { offset, appliedFacets } = JSON.parse(String(init?.body));
        expect(appliedFacets).toEqual({});
        offsets.push(offset);
        if (offset === 0) {
          return Response.json({
            total: 2500,
            jobPostings: [
              { externalPath: path(1), title: "Senior Engineer", locationsText: "Toronto, ON" },
              { externalPath: path(2), title: "Account Executive", locationsText: "Toronto, ON" },
            ],
          });
        }
        return Response.json({
          total: 0,
          jobPostings: [
            { externalPath: path(1), title: "Senior Engineer", locationsText: "Toronto, ON" },
          ],
        });
      }
      return Response.json({ jobPostingInfo: info });
    };
    const delta = await adapter.pollBoard(board, {
      fetchImpl,
      mode: "delta",
      seenExternalIds: new Set([path(1)]),
      shouldHydrate: (stub) => stub.title.includes("Engineer"),
    });
    expect(offsets).toEqual([0, 2]);
    expect(delta.provesCoverage).toBe(false);
    expect(delta.postings).toMatchObject([
      { externalId: path(2), title: "Account Executive", description: "" },
    ]);
    expect(calls.some((u) => u.endsWith(path(2)))).toBe(false);
  });
});
