import { readFileSync } from "node:fs";
import type { BoardTarget } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { SOURCE_ADAPTERS, fetchPostingByUrl } from "../registry.js";
import { UnsupportedJobUrlError, parseJobUrl } from "../url-parser.js";

const SEARCH_URL = "https://jobs.apple.com/api/v1/search";

const BOARD: BoardTarget = {
  source: "apple",
  boardToken: "apple",
  company: "Apple",
  companyLogoUrl: "https://www.apple.com/ac/structured-data/images/knowledge_graph_logo.png",
};

/** Positions the two search page fixtures list, the first one twice for two locations. */
const LISTED_IDS = ["200662899", "200698818", "200697048"];

/** Trimmed live jobDetails responses in `__fixtures__/apple`. */
const DETAIL_IDS = new Set([...LISTED_IDS, "200693245", "200697622", "200698433"]);

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./__fixtures__/apple/${name}`, import.meta.url), "utf8"));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function detailUrl(externalId: string): string {
  return `https://jobs.apple.com/api/v1/jobDetails/${externalId}?locale=en-us`;
}

interface SentRequest {
  readonly url: string;
  readonly method: string;
  readonly body: { page?: number; filters?: unknown; format?: unknown } | null;
}

type Override = (request: SentRequest) => Response | undefined;

function liveSite(request: SentRequest): Response {
  if (request.url === SEARCH_URL) {
    const page = request.body?.page ?? 0;
    return page <= 2
      ? jsonResponse(fixture(`search-page-${page}.json`))
      : jsonResponse({ res: { searchResults: [], totalRecords: 4 } });
  }
  const externalId = /jobDetails\/(\d+)\?/.exec(request.url)?.[1] ?? "";
  return DETAIL_IDS.has(externalId)
    ? jsonResponse(fixture(`detail-${externalId}.json`))
    : jsonResponse({ error: "jobsite.general.serviceError" }, 404);
}

function mockFetch(requests: SentRequest[] = [], override?: Override): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const request: SentRequest = {
      url,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    };
    requests.push(request);
    return override?.(request) ?? liveSite(request);
  }) as typeof fetch;
}

function poll(fetchImpl: typeof fetch, seenExternalIds: ReadonlySet<string> = new Set()) {
  return SOURCE_ADAPTERS.apple.pollBoard(BOARD, { fetchImpl, seenExternalIds });
}

function readsAsNorthAmerica(posting: { location: string; remotePolicy: string }): boolean {
  return isNorthAmericaPosting({
    locations: [posting.location],
    countryCode: null,
    remote: posting.remotePolicy === "Remote",
  });
}

describe("apple adapter", () => {
  it("pages the North America search and hydrates each listed position once", async () => {
    const requests: SentRequest[] = [];
    const outcome = await poll(mockFetch(requests));

    const searches = requests.filter((request) => request.url === SEARCH_URL);
    expect(searches.map((request) => [request.method, request.body?.page])).toEqual([
      ["POST", 1],
      ["POST", 2],
    ]);
    // The API lists nothing without `format` and answers 436 without `filters`.
    expect(searches[0]?.body).toMatchObject({
      filters: { locations: ["postLocation-USA", "postLocation-CANC"] },
      format: { longDate: "MMMM D, YYYY", mediumDate: "MMM D, YYYY" },
    });
    expect(
      requests
        .filter((request) => request.url !== SEARCH_URL)
        .map((request) => request.url)
        .sort(),
    ).toEqual(LISTED_IDS.map(detailUrl).sort());

    expect(outcome.completedCleanly).toBe(true);
    expect(outcome.seenExternalIds).toEqual([]);
    expect(outcome.unreadableExternalIds).toEqual([]);
    const byId = new Map(outcome.postings.map((posting) => [posting.externalId, posting]));
    expect([...byId.keys()].sort()).toEqual([...LISTED_IDS].sort());

    const circuit = byId.get("200662899");
    expect(circuit).toMatchObject({
      source: "apple",
      company: "Apple",
      companyLogoUrl: BOARD.companyLogoUrl,
      title: "DDR Mixed-Signal Circuit Design Engineer",
      location:
        "San Francisco Bay Area, California, United States; Austin, Texas, United States; Beaverton, Oregon, United States; Melbourne, Florida, United States; San Diego, California, United States; Waltham, Massachusetts, United States",
      remotePolicy: "Unknown",
      // The widest of the per-location ranges.
      salaryRange: "$165,800 - $324,800",
      url: "https://jobs.apple.com/en-us/details/200662899/ddr-mixed-signal-circuit-design-engineer",
      publishedAt: "2026-12-10T23:28:58.880Z",
    });
    expect(circuit?.description).toMatch(/^Summary\nAt Apple, we work every single day/);
    expect(circuit?.description).toContain(
      "Responsibilities\n- Created detailed specifications for analog / mixed signal IP\n- Design analog",
    );
    expect(circuit?.description).toContain(
      "Minimum Qualifications\n- BS and a minimum of 10 years relevant industry experience",
    );

    expect(byId.get("200698818")).toMatchObject({
      location: "Vancouver, British Columbia, Canada",
      salaryRange: "CAD 153,700 - 290,700",
    });
    // Hourly pay keeps its period, so the salary filter never reads it as annual.
    expect(byId.get("200697048")).toMatchObject({
      title: "US-Expert",
      location: "Maine Mall, South Portland, Maine, United States",
      salaryRange: "$25 - $33/hr",
    });
  });

  it("refreshes stored positions without any detail request", async () => {
    const requests: SentRequest[] = [];
    const outcome = await poll(mockFetch(requests), new Set(LISTED_IDS));

    expect(requests.map((request) => request.url)).toEqual([SEARCH_URL, SEARCH_URL]);
    expect(outcome.postings).toEqual([]);
    expect(outcome.seenExternalIds.sort()).toEqual([...LISTED_IDS].sort());
    expect(outcome.unreadableExternalIds).toEqual([]);
    expect(outcome.completedCleanly).toBe(true);
  });

  it("drops a gone position and marks throttled or empty details unreadable", async () => {
    const emptyDetail = fixture("detail-200697048.json") as { res: Record<string, unknown> };
    for (const field of [
      "jobSummary",
      "description",
      "responsibilities",
      "minimumQualifications",
      "preferredQualifications",
    ]) {
      emptyDetail.res[field] = "";
    }
    const outcome = await poll(
      mockFetch([], (request) => {
        if (request.url === detailUrl("200662899")) {
          return jsonResponse({ error: "jobsite.general.serviceError" }, 404);
        }
        if (request.url === detailUrl("200698818")) {
          return new Response("Too Many Requests", { status: 429 });
        }
        if (request.url === detailUrl("200697048")) {
          return jsonResponse(emptyDetail);
        }
        return undefined;
      }),
    );

    expect(outcome.postings).toEqual([]);
    expect(outcome.unreadableExternalIds.sort()).toEqual(["200697048", "200698818"]);
    expect(outcome.completedCleanly).toBe(true);
  });

  it("fails the poll when a search page fails, before any detail request", async () => {
    const requests: SentRequest[] = [];
    const failing = mockFetch(requests, (request) =>
      request.body?.page === 2 ? new Response("Service Unavailable", { status: 503 }) : undefined,
    );

    await expect(poll(failing)).rejects.toBeInstanceOf(AtsRequestError);
    expect(requests.every((request) => request.url === SEARCH_URL)).toBe(true);
  });

  it("ends the listing on an empty page when the stated total overshoots", async () => {
    const requests: SentRequest[] = [];
    const overshooting = mockFetch(requests, (request) => {
      if (request.body?.page === 1) {
        const page = fixture("search-page-1.json") as { res: { totalRecords: number } };
        page.res.totalRecords = 99;
        return jsonResponse(page);
      }
      return request.body?.page === 2
        ? jsonResponse({ res: { searchResults: [], totalRecords: 99 } })
        : undefined;
    });
    const outcome = await poll(overshooting);

    expect(requests.filter((request) => request.url === SEARCH_URL)).toHaveLength(2);
    expect(outcome.postings.map((posting) => posting.externalId).sort()).toEqual([
      "200662899",
      "200698818",
    ]);
  });

  it("fetches a pasted posting and reads only US and Canada locations as North America", async () => {
    const fetchImpl = mockFetch();
    const fetchByUrl = async (url: string) => (await fetchPostingByUrl(url, { fetchImpl })).posting;

    const circuit = await fetchByUrl(
      "https://jobs.apple.com/en-us/details/200662899-3543/ddr-mixed-signal-circuit-design-engineer?team=HRDWR",
    );
    const vancouver = await fetchByUrl(
      "https://jobs.apple.com/en-ca/details/200698818/swift-software-engineer-productivity-apps",
    );
    const homeOffice = await fetchByUrl(
      "https://jobs.apple.com/en-us/details/200693245/home-energy-software-engineer?team=SFTWR",
    );
    const bengaluru = await fetchByUrl(
      "https://jobs.apple.com/en-in/details/200697622/finance-operations-transformation-program-analyst",
    );
    const dublin = await fetchByUrl(
      "https://jobs.apple.com/en-gb/details/200698433/site-reliabilitly-engineer-ase-security?team=SFTWR",
    );

    expect(circuit.externalId).toBe("200662899");
    expect(homeOffice).toMatchObject({
      location: "Cupertino, California, United States",
      remotePolicy: "Remote",
    });
    expect(bengaluru).toMatchObject({
      location: "Bengaluru, Karnataka, India",
      salaryRange: null,
    });
    expect(dublin).toMatchObject({
      location: "Dublin, County Dublin, Ireland",
      url: "https://jobs.apple.com/en-us/details/200698433/site-reliabilitly-engineer-ase-security",
    });

    expect([circuit, vancouver, homeOffice].map(readsAsNorthAmerica)).toEqual([true, true, true]);
    expect([bengaluru, dublin].map(readsAsNorthAmerica)).toEqual([false, false]);
  });

  it("reports a missing pasted posting as not found and a failing one as a request error", async () => {
    await expect(
      fetchPostingByUrl("https://jobs.apple.com/en-us/details/999999999/retired-role", {
        fetchImpl: mockFetch(),
      }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);

    await expect(
      fetchPostingByUrl("https://jobs.apple.com/en-us/details/200662899/x", {
        fetchImpl: mockFetch([], () => new Response("Bad Gateway", { status: 502 })),
      }),
    ).rejects.toBeInstanceOf(AtsRequestError);
  });

  it("parses every live posting URL shape to the polled position ID", () => {
    const shapes: Record<string, string> = {
      "https://jobs.apple.com/en-us/details/200699209-0836/engineering-program-manager-epm-siri-programs-release?team=SFTWR":
        "200699209",
      "https://jobs.apple.com/en-us/details/114438158/us-specialist?team=APPST": "114438158",
      "https://jobs.apple.com/en-us/details/114438158/us-specialist/locationPicker": "114438158",
      "https://jobs.apple.com/en-us/details/PIPE-114438158/us-specialist": "114438158",
      "https://jobs.apple.com/en-us/details/REQ-200699209/x": "200699209",
      "https://jobs.apple.com/fr-ca/details/200698818-3350/swift-software-engineer-productivity-apps":
        "200698818",
      "https://jobs.apple.com/app/en-us/details/200699209-0836/x": "200699209",
      "https://jobs.apple.com/en-us/details/200699209": "200699209",
    };
    for (const [url, externalId] of Object.entries(shapes)) {
      expect(parseJobUrl(url)).toEqual({ source: "apple", boardToken: "apple", externalId });
    }

    for (const url of [
      "https://jobs.apple.com/en-us/search?location=united-states-USA",
      "https://jobs.apple.com/en-us/details",
      "https://jobs.apple.com/en-us/details/software-engineer",
    ]) {
      expect(() => parseJobUrl(url)).toThrow(UnsupportedJobUrlError);
    }
  });

  it("stops on page 1 in delta mode and skips Stage-A rejected Apple details", async () => {
    const requests: SentRequest[] = [];
    const outcome = await SOURCE_ADAPTERS.apple.pollBoard(BOARD, {
      mode: "delta",
      seenExternalIds: new Set(["200662899", "200698818"]),
      shouldHydrate: (stub) => stub.title.includes("Engineer"),
      fetchImpl: mockFetch(requests, (request) => {
        if (request.url === SEARCH_URL) {
          return jsonResponse({
            res: {
              totalRecords: 4000,
              searchResults: [
                {
                  positionId: "200662899",
                  postingTitle: "Software Engineer",
                  locations: [
                    { city: "Cupertino", stateProvince: "CA", countryName: "United States" },
                  ],
                },
                {
                  positionId: "999001",
                  postingTitle: "CA - Specialist",
                  locations: [{ countryName: "Canada" }],
                },
              ],
            },
          });
        }
        return undefined;
      }),
    });
    expect(outcome.provesCoverage).toBe(false);
    expect(outcome.postings).toMatchObject([
      { externalId: "999001", title: "CA - Specialist", description: "" },
    ]);
    expect(requests.some((r) => r.url.includes("jobDetails"))).toBe(false);
  });
});
