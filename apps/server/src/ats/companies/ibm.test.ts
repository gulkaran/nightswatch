import { readFileSync } from "node:fs";
import type { BoardTarget } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { SOURCE_ADAPTERS, fetchPostingByUrl } from "../registry.js";
import { UnsupportedJobUrlError, parseJobUrl } from "../url-parser.js";

const SEARCH_URL = "https://www-api.ibm.com/search/api/v2";

const BOARD: BoardTarget = {
  source: "ibm",
  boardToken: "ibm",
  company: "IBM",
  companyLogoUrl: "https://www.ibm.com/logo.png",
};

interface SearchHit {
  _source: Record<string, unknown> & { field_text_01: number };
}

interface SearchPage {
  hits: { total: { value: number; relation: string }; hits: SearchHit[] };
}

/** Live search responses in `__fixtures__/ibm`: four US and Canada postings, then one each. */
function fixture(name: string): SearchPage {
  return JSON.parse(readFileSync(new URL(`./__fixtures__/ibm/${name}`, import.meta.url), "utf8"));
}

const NORTH_AMERICA_IDS = ["145293", "139813", "133127", "142609"];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface SearchBody {
  from: number;
  size: number;
  sort: unknown;
  _source: string[];
  post_filter: { bool: { must: Array<Record<string, Record<string, unknown>>> } };
}

/** Answers each search by its `from` offset; an offset with no page gets an empty one. */
function mockSearch(
  pages: Readonly<Record<number, SearchPage | Response>>,
  bodies: SearchBody[] = [],
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url !== SEARCH_URL || init?.method !== "POST" || typeof init.body !== "string") {
      return new Response("Not Found", { status: 404 });
    }
    const body = JSON.parse(init.body) as SearchBody;
    bodies.push(body);
    const page = pages[body.from] ?? { hits: { total: { value: 0, relation: "eq" }, hits: [] } };
    return page instanceof Response ? page : jsonResponse(page);
  }) as typeof fetch;
}

/** A page of `count` copies of a real hit, numbered from `firstId`, stating `total`. */
function syntheticPage(firstId: number, count: number, total: number): SearchPage {
  const template = fixture("search-north-america.json").hits.hits[0] as SearchHit;
  return {
    hits: {
      total: { value: total, relation: "eq" },
      hits: Array.from({ length: count }, (_, index) => ({
        _source: { ...template._source, field_text_01: firstId + index },
      })),
    },
  };
}

function poll(fetchImpl: typeof fetch, seenExternalIds: ReadonlySet<string> = new Set()) {
  return SOURCE_ADAPTERS.ibm.pollBoard(BOARD, { fetchImpl, seenExternalIds });
}

function readsAsNorthAmerica(posting: { location: string; remotePolicy: string }): boolean {
  return isNorthAmericaPosting({
    locations: [posting.location],
    countryCode: null,
    remote: posting.remotePolicy === "Remote",
  });
}

describe("ibm adapter", () => {
  it("lists US and Canada postings with their full text and no facet tail", async () => {
    const bodies: SearchBody[] = [];
    const outcome = await poll(mockSearch({ 0: fixture("search-north-america.json") }, bodies));

    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      from: 0,
      size: 100,
      sort: [{ id: "asc" }],
      post_filter: {
        bool: { must: [{ terms: { field_keyword_05: ["United States", "Canada"] } }] },
      },
    });
    expect(bodies[0]?._source).toEqual(expect.arrayContaining(["body", "field_keyword_21"]));

    expect(outcome.completedCleanly).toBe(true);
    expect(outcome.unreadableExternalIds).toEqual([]);
    const byId = new Map(outcome.postings.map((posting) => [posting.externalId, posting]));
    expect([...byId.keys()].sort()).toEqual([...NORTH_AMERICA_IDS].sort());

    const consultant = byId.get("139813");
    expect(consultant).toMatchObject({
      source: "ibm",
      company: "IBM",
      companyLogoUrl: BOARD.companyLogoUrl,
      title: "Sr. Managing Consultant - Technology Value Management",
      location:
        "Boston, United States; Atlanta, United States; Dallas, United States; Chicago, United States; New York, United States",
      remotePolicy: "Hybrid",
      salaryRange: null,
      url: "https://careers.ibm.com/careers/JobDetail?jobId=139813",
      publishedAt: "2026-11-02T00:00:00.000Z",
    });
    expect(consultant?.description).toMatch(/^A career in IBM Consulting/);
    expect(consultant?.description).toMatch(/change the cost of AI use cases\.$/);

    const remote = byId.get("142609");
    expect(remote).toMatchObject({ location: "United States", remotePolicy: "Remote" });
    expect(remote?.description).not.toContain("â€™");
    expect(remote?.description).toContain("you’ll");
    expect(remote?.description).toMatch(/\n- \S/);
    expect(remote?.description).not.toMatch(/[• ]/);

    expect(byId.get("145293")).toMatchObject({
      title: "CPI - Développement Test",
      location: "Bromont, Canada",
      remotePolicy: "Hybrid",
    });
    // On-site is never stated, so a posting without a work mode stays unknown.
    expect(byId.get("133127")).toMatchObject({
      location: "Yorktown Heights, United States",
      remotePolicy: "Unknown",
    });
    expect(outcome.postings.every(readsAsNorthAmerica)).toBe(true);
  });

  it("pages to the stated total and stops without an empty page", async () => {
    const bodies: SearchBody[] = [];
    const outcome = await poll(
      mockSearch({ 0: syntheticPage(1, 100, 103), 100: syntheticPage(101, 3, 103) }, bodies),
    );
    expect(bodies.map((body) => body.from)).toEqual([0, 100]);
    expect(outcome.postings).toHaveLength(103);
    expect(outcome.completedCleanly).toBe(true);

    const exactBodies: SearchBody[] = [];
    const exact = await poll(mockSearch({ 0: syntheticPage(1, 100, 100) }, exactBodies));
    expect(exactBodies.map((body) => body.from)).toEqual([0]);
    expect(exact.postings).toHaveLength(100);
    expect(exact.completedCleanly).toBe(true);
  });

  it("keeps the postings of a walk that read other than the stated count but proves nothing", async () => {
    // A posting withdrawn mid-walk shifts the offsets, so page two repeats one already read.
    const shifted = await poll(
      mockSearch({ 0: syntheticPage(1, 100, 104), 100: syntheticPage(100, 4, 104) }),
    );
    expect(shifted.postings).toHaveLength(103);
    expect(shifted.completedCleanly).toBe(false);

    const inexact = fixture("search-north-america.json");
    inexact.hits.total.relation = "gte";
    const estimated = await poll(mockSearch({ 0: inexact }));
    expect(estimated.postings).toHaveLength(4);
    expect(estimated.completedCleanly).toBe(false);
  });

  it("fails the poll when any search page fails", async () => {
    await expect(
      poll(
        mockSearch({
          0: syntheticPage(1, 100, 150),
          100: new Response("Service Unavailable", { status: 503 }),
        }),
      ),
    ).rejects.toBeInstanceOf(AtsRequestError);
  });

  it("refreshes stored postings as seen", async () => {
    const outcome = await poll(
      mockSearch({ 0: fixture("search-north-america.json") }),
      new Set(NORTH_AMERICA_IDS),
    );
    expect(outcome.postings).toEqual([]);
    expect(outcome.seenExternalIds.sort()).toEqual([...NORTH_AMERICA_IDS].sort());
    expect(outcome.completedCleanly).toBe(true);
  });

  it("fetches a pasted posting by its job ID wherever it is", async () => {
    const bodies: SearchBody[] = [];
    const byJobId = (url: string, page: SearchPage | Response) =>
      fetchPostingByUrl(url, { fetchImpl: mockSearch({ 0: page }, bodies) });

    const { posting: bangalore } = await byJobId(
      "https://careers.ibm.com/en_US/careers/JobDetail/Data-Engineer-Business-Intelligence/141888",
      fixture("search-141888-bangalore.json"),
    );
    expect(bodies[0]).toMatchObject({
      size: 1,
      post_filter: { bool: { must: [{ term: { field_text_01: "141888" } }] } },
    });
    expect(bangalore).toMatchObject({
      externalId: "141888",
      location: "Bangalore, India",
      url: "https://careers.ibm.com/careers/JobDetail?jobId=141888",
    });

    const { posting: dublin } = await byJobId(
      "https://careers.ibm.com/careers/JobDetail?jobId=138188",
      fixture("search-138188-dublin.json"),
    );
    expect(dublin.location).toBe("Dublin, Ireland");
    expect([bangalore, dublin].map(readsAsNorthAmerica)).toEqual([false, false]);

    await expect(
      byJobId("https://careers.ibm.com/careers/JobDetail?jobId=1", {
        hits: { total: { value: 0, relation: "eq" }, hits: [] },
      }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);
    await expect(
      byJobId(
        "https://careers.ibm.com/careers/JobDetail?jobId=141888",
        new Response("Bad Gateway", { status: 502 }),
      ),
    ).rejects.toBeInstanceOf(AtsRequestError);
  });

  it("parses every posting URL shape to the polled job ID", () => {
    const shapes: Record<string, string> = {
      "https://careers.ibm.com/careers/JobDetail?jobId=139813": "139813",
      "https://careers.ibm.com/en_US/careers/JobDetail?jobId=139813&source=WEB_Search_NA": "139813",
      "https://careers.ibm.com/en_US/careers/JobDetail/Sr-Managing-Consultant/139813": "139813",
      "https://careers.ibm.com/careers/JobDetail/139813": "139813",
    };
    for (const [url, externalId] of Object.entries(shapes)) {
      expect(parseJobUrl(url)).toEqual({ source: "ibm", boardToken: "ibm", externalId });
    }

    for (const url of [
      "https://careers.ibm.com/en_US/careers/SearchJobs",
      "https://careers.ibm.com/careers/JobDetail",
      "https://careers.ibm.com/en_US/careers/JobDetail?jobId=abc",
    ]) {
      expect(() => parseJobUrl(url)).toThrow(UnsupportedJobUrlError);
    }
  });

  it("uses lightweight dcdate desc delta queries and batch-hydrates only Stage-A passing IBM jobs", async () => {
    const bodies: SearchBody[] = [];
    const fullPage = fixture("search-north-america.json");
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as SearchBody;
      bodies.push(body);
      if (!body._source.includes("body")) {
        return jsonResponse({
          hits: {
            total: { value: 1200, relation: "eq" },
            hits: fullPage.hits.hits.map((h) => {
              const { body: _b, ...rest } = h._source;
              return { _source: rest };
            }),
          },
        });
      }
      return jsonResponse({
        hits: {
          total: { value: 1, relation: "eq" },
          hits: [fullPage.hits.hits.find((h) => String(h._source.field_text_01) === "139813")],
        },
      });
    };

    const outcome = await SOURCE_ADAPTERS.ibm.pollBoard(BOARD, {
      fetchImpl,
      mode: "delta",
      seenExternalIds: new Set(["145293", "133127"]),
      shouldHydrate: (stub) => stub.title.includes("Consultant"),
    });
    expect(bodies[0]?.sort).toEqual([{ dcdate: "desc" }]);
    expect(bodies[0]?._source).not.toContain("body");
    expect(bodies.at(-1)?.post_filter.bool.must[0]).toEqual({
      terms: { field_text_01: ["139813"] },
    });
    expect(outcome.provesCoverage).toBe(false);
    expect(outcome.postings.find((p) => p.externalId === "139813")?.description).toMatch(
      /^A career in IBM Consulting/,
    );
    expect(outcome.postings.find((p) => p.externalId === "142609")?.description).toBe("");
  });
});
