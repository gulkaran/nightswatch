import { readFileSync } from "node:fs";
import type { BoardTarget } from "@nightswatch/shared";
import { describe, expect, it, vi } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { SOURCE_ADAPTERS, fetchPostingByUrl } from "../registry.js";
import { UnsupportedJobUrlError, parseJobUrl } from "../url-parser.js";

const API = "https://iaziqy.fa.ocs.oraclecloud.com/hcmRestApi/resources/latest";

const BOARD: BoardTarget = {
  source: "uber",
  boardToken: "uber",
  company: "Uber",
  companyLogoUrl: "https://jobs.uber.com/images/logo.png",
};

/** Requisitions in `__fixtures__/uber/listing.json` with a US or Canada location, in listing order. */
const NORTH_AMERICA_IDS = ["303784", "301984", "305639"];

interface Requisition {
  Id: string;
  Title?: string;
  PrimaryLocation?: string;
  PrimaryLocationCountry?: string;
  secondaryLocations?: Array<{ CountryCode?: string; Name?: string }>;
}
interface ListingPage {
  items: [{ TotalJobsCount: number; requisitionList: Requisition[] }];
}

function fixture(name: string): string {
  return readFileSync(new URL(`./__fixtures__/uber/${name}`, import.meta.url), "utf8");
}

function listingUrl(offset: number): string {
  const finder = `findReqs;siteNumber=UberCareers,limit=200,offset=${offset}`;
  return `${API}/recruitingCEJobRequisitions?${new URLSearchParams({
    onlyData: "true",
    expand: "requisitionList.secondaryLocations",
    finder,
  })}`;
}

function detailUrl(externalId: string): string {
  return `${API}/recruitingCEJobRequisitionDetails?${new URLSearchParams({
    expand: "all",
    onlyData: "true",
    finder: `ById;Id="${externalId}",siteNumber=UberCareers`,
  })}`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** The live listing fixture as one page, reporting `total` jobs across all pages. */
function listingPage(requisitions: Requisition[], total: number): ListingPage {
  const page = JSON.parse(fixture("listing.json")) as ListingPage;
  page.items[0].requisitionList = requisitions;
  page.items[0].TotalJobsCount = total;
  return page;
}

function liveRequisitions(): Requisition[] {
  return (JSON.parse(fixture("listing.json")) as ListingPage).items[0].requisitionList;
}

type Routes = Record<string, () => Response>;

/** The six live requisitions split over two pages: four at offset 0, two at offset 200. */
function liveSiteRoutes(): Routes {
  const requisitions = liveRequisitions();
  const total = 202;
  const routes: Routes = {
    [listingUrl(0)]: () => jsonResponse(listingPage(requisitions.slice(0, 4), total)),
    [listingUrl(200)]: () => jsonResponse(listingPage(requisitions.slice(4), total)),
  };
  for (const externalId of [...NORTH_AMERICA_IDS, "303943", "303734"]) {
    routes[detailUrl(externalId)] = () => jsonResponse(fixture(`detail-${externalId}.json`));
  }
  return routes;
}

function mockFetch(routes: Routes, requested: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requested.push(url);
    return routes[url]?.() ?? jsonResponse(fixture("detail-missing.json"));
  }) as typeof fetch;
}

function poll(fetchImpl: typeof fetch, seenExternalIds: ReadonlySet<string> = new Set()) {
  return SOURCE_ADAPTERS.uber.pollBoard(BOARD, { fetchImpl, seenExternalIds });
}

describe("uber adapter", () => {
  it("pages the listing to its total and hydrates only US and Canada requisitions", async () => {
    const requested: string[] = [];
    const outcome = await poll(mockFetch(liveSiteRoutes(), requested));

    expect(requested).toEqual([
      listingUrl(0),
      listingUrl(200),
      ...NORTH_AMERICA_IDS.map(detailUrl),
    ]);
    expect(outcome.completedCleanly).toBe(true);
    expect(outcome.seenExternalIds).toEqual([]);
    expect(outcome.unreadableExternalIds).toEqual([]);
    expect(outcome.postings.map((posting) => posting.externalId)).toEqual(NORTH_AMERICA_IDS);

    const engineer = outcome.postings[0];
    expect(engineer).toMatchObject({
      source: "uber",
      externalId: "303784",
      company: "Uber",
      companyLogoUrl: "https://jobs.uber.com/images/logo.png",
      title: "Software Engineer II",
      location:
        "San Francisco, CA, United States; New York City, NY, United States; Toronto, ON, Canada",
      remotePolicy: "Unknown",
      salaryRange: "$171,000 - $190,000",
      url: "https://jobs.uber.com/en/jobs/303784/",
      publishedAt: "2026-11-10T23:34:34.000Z",
    });
    expect(engineer?.description).toMatch(/^About the role:/);
    expect(engineer?.description).toContain(
      "For Canada-based roles: The base salary range for this role is CAD $144,000 per year",
    );
    expect(engineer?.description).not.toMatch(/<[a-z]/i);

    expect(outcome.postings.find((posting) => posting.externalId === "305639")?.location).toBe(
      "Montreal, QC, Canada",
    );
    for (const posting of outcome.postings) {
      expect(
        isNorthAmericaPosting({ locations: [posting.location], countryCode: null, remote: false }),
      ).toBe(true);
    }
  });

  it("refreshes stored postings and their listed dates without any detail request", async () => {
    const requested: string[] = [];
    const outcome = await poll(mockFetch(liveSiteRoutes(), requested), new Set(NORTH_AMERICA_IDS));

    expect(requested).toEqual([listingUrl(0), listingUrl(200)]);
    expect(outcome.postings).toEqual([]);
    expect(outcome.seenExternalIds).toEqual(NORTH_AMERICA_IDS);
    expect(outcome.seenPublishedAt.get("301984")).toBe("2026-09-09T00:00:00.000Z");
    expect(outcome.seenPublishedAt.get("305639")).toBe("2026-12-10T00:00:00.000Z");
    expect(outcome.unreadableExternalIds).toEqual([]);
    expect(outcome.completedCleanly).toBe(true);
  });

  it("drops gone requisitions and keeps throttled, failed, or mismatched ones unreadable", async () => {
    vi.useFakeTimers();
    try {
      const ids = ["301984", "404404", "404405", "403403", "429429", "500500", "777777"];
      const routes: Routes = {
        [listingUrl(0)]: () =>
          jsonResponse(
            listingPage(
              ids.map((Id) => ({ Id, PrimaryLocationCountry: "US", secondaryLocations: [] })),
              ids.length,
            ),
          ),
        [detailUrl("301984")]: () => jsonResponse(fixture("detail-301984.json")),
        // 404404 is unrouted, so it answers the live empty-items body for a missing ID.
        [detailUrl("404405")]: () => jsonResponse("Gone", 404),
        [detailUrl("403403")]: () => jsonResponse("Forbidden", 403),
        [detailUrl("429429")]: () => jsonResponse("Too Many Requests", 429),
        [detailUrl("500500")]: () => jsonResponse("Internal Server Error", 500),
        [detailUrl("777777")]: () => jsonResponse(fixture("detail-305639.json")),
      };
      const pending = poll(mockFetch(routes));
      await vi.runAllTimersAsync();
      const outcome = await pending;

      expect(outcome.postings.map((posting) => posting.externalId)).toEqual(["301984"]);
      expect(outcome.unreadableExternalIds.sort()).toEqual([
        "403403",
        "429429",
        "500500",
        "777777",
      ]);
      expect(outcome.completedCleanly).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails the poll when a listing page cannot be read", async () => {
    const routes = liveSiteRoutes();
    routes[listingUrl(200)] = () => jsonResponse("Service Unavailable", 503);
    await expect(poll(mockFetch(routes))).rejects.toMatchObject({ statusCode: 503 });

    routes[listingUrl(200)] = () => jsonResponse({ items: [] });
    await expect(poll(mockFetch(routes))).rejects.toBeInstanceOf(AtsRequestError);
  });

  it("fetches a pasted posting URL and reports a missing requisition as not found", async () => {
    const fetchImpl = mockFetch(liveSiteRoutes());

    const { posting } = await fetchPostingByUrl(
      "https://www.uber.com/global/en/careers/list/301984/",
      { fetchImpl },
    );
    expect(posting).toMatchObject({
      externalId: "301984",
      company: "Uber",
      title: "Sr Scientist, Tech - Science",
      location:
        "Seattle, WA, United States; New York City, NY, United States; Sunnyvale, CA, United States",
      salaryRange: "$190,000 - $211,000",
      url: "https://jobs.uber.com/en/jobs/301984/",
    });

    // 303734 states its ranges in the description as "USD $137,000 - $147,000 per year".
    const { posting: payInDescription } = await fetchPostingByUrl(
      "https://jobs.uber.com/en/jobs/303734/",
      { fetchImpl },
    );
    expect(payInDescription.salaryRange).toBe("$137,000 - $164,000");

    const { posting: bengaluru } = await fetchPostingByUrl(
      "https://jobs.uber.com/en/jobs/303943/",
      { fetchImpl },
    );
    expect(bengaluru.location).toBe("Bengaluru, Karnataka, India");
    expect(
      isNorthAmericaPosting({ locations: [bengaluru.location], countryCode: null, remote: false }),
    ).toBe(false);

    await expect(
      fetchPostingByUrl("https://jobs.uber.com/en/jobs/999999/", { fetchImpl }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);
  });

  it("parses every live posting URL shape to the polled job ID", () => {
    const urls = [
      "https://jobs.uber.com/en/jobs/301984/",
      "https://jobs.uber.com/en/jobs/301984",
      "https://jobs.uber.com/jobs/301984",
      "https://jobs.uber.com/en/jobs/301984/?uclick_id=d56eb634-bfb9-455e-a50d-901b3de0490c",
      "https://www.uber.com/global/en/careers/list/301984/",
      "https://www.uber.com/us/en/careers/list/301984/",
    ];
    for (const url of urls) {
      expect(parseJobUrl(url)).toEqual({
        source: "uber",
        boardToken: "uber",
        externalId: "301984",
      });
    }

    for (const url of [
      "https://jobs.uber.com/en/",
      "https://jobs.uber.com/en/jobs/",
      "https://jobs.uber.com/en/jobs/sitemap.xml",
      "https://jobs.uber.com/pt/jobs/301984/",
      "https://www.uber.com/us/en/careers/",
      "https://www.uber.com/us/en/ride/",
    ]) {
      expect(() => parseJobUrl(url)).toThrow(UnsupportedJobUrlError);
    }
  });

  it("stops after page 1 in delta mode using POSTING_DATES_DESC and skips Stage-A rejects", async () => {
    const requested: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      return jsonResponse(
        listingPage(
          [
            {
              Id: "301984",
              PrimaryLocationCountry: "US",
              secondaryLocations: [],
            },
            {
              Id: "309999",
              Title: "Operations Associate",
              PrimaryLocation: "Toronto, ON, Canada",
              PrimaryLocationCountry: "CA",
              secondaryLocations: [],
            } as Requisition,
          ],
          900,
        ),
      );
    };
    const outcome = await SOURCE_ADAPTERS.uber.pollBoard(BOARD, {
      fetchImpl,
      mode: "delta",
      seenExternalIds: new Set(["301984"]),
      shouldHydrate: (stub) => stub.title.includes("Engineer"),
    });
    expect(requested[0]).toContain("POSTING_DATES_DESC");
    expect(requested.some((u) => u.includes("Details"))).toBe(false);
    expect(outcome.provesCoverage).toBe(false);
    expect(outcome.postings).toMatchObject([
      { externalId: "309999", title: "Operations Associate", description: "" },
    ]);
  });
});
