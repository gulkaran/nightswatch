import { readFileSync } from "node:fs";
import type { BoardTarget, NormalizedAtsPosting } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { fetchPostingByUrl } from "../registry.js";
import { UnsupportedJobUrlError, parseJobUrl } from "../url-parser.js";
import { amazonAdapter } from "./amazon.js";

const BOARD: BoardTarget = {
  source: "amazon",
  boardToken: "amazon",
  company: "Amazon",
  companyLogoUrl: "https://logo.example/amazon.png",
};

function fixture(name: string): unknown {
  return JSON.parse(
    readFileSync(new URL(`./__fixtures__/amazon/${name}`, import.meta.url), "utf8"),
  ) as unknown;
}

type Route = string | Record<string, unknown> | (() => Response);

/**
 * Serves search.json by what the request asks for: `facets`, `<category>@<offset>`, or
 * `id:<id>`. A route is a fixture name, a JSON body, or a response factory.
 */
function amazonFetch(routes: Record<string, Route>, requested: URL[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    requested.push(url);
    const params = url.searchParams;
    const key = params.has("facets[]")
      ? "facets"
      : params.has("job_id_icims[]")
        ? `id:${params.get("job_id_icims[]")}`
        : `${params.get("category[]")}@${params.get("offset")}`;
    const route = routes[key];
    if (route === undefined) {
      return new Response(`no route for ${key}`, { status: 500 });
    }
    if (typeof route === "function") {
      return route();
    }
    return Response.json(typeof route === "string" ? fixture(route) : route);
  }) as typeof fetch;
}

const LISTING_ROUTES: Record<string, Route> = {
  facets: "facets.json",
  "Software Development@0": "software-development-0.json",
  "Software Development@100": "software-development-100.json",
  "Fulfillment & Operations Management@0": "fulfillment-0.json",
};

function isNorthAmerica(posting: NormalizedAtsPosting): boolean {
  return isNorthAmericaPosting({
    locations: [posting.location],
    countryCode: null,
    remote: posting.remotePolicy === "Remote",
  });
}

describe("amazon adapter", () => {
  it("lists every North America category page by page and normalizes each posting", async () => {
    const requested: URL[] = [];
    const outcome = await amazonAdapter.pollBoard(BOARD, {
      fetchImpl: amazonFetch(LISTING_ROUTES, requested),
      seenExternalIds: new Set(),
    });

    expect(requested.map((url) => url.searchParams.getAll("normalized_country_code[]"))).toEqual(
      Array(4).fill(["USA", "CAN"]),
    );
    expect(
      requested.map((url) => [url.searchParams.get("category[]"), url.searchParams.get("offset")]),
    ).toEqual([
      [null, null],
      ["Software Development", "0"],
      ["Software Development", "100"],
      ["Fulfillment & Operations Management", "0"],
    ]);
    expect(outcome.completedCleanly).toBe(true);
    expect(outcome.seenExternalIds).toEqual([]);
    expect(outcome.unreadableExternalIds).toEqual([]);
    expect(outcome.postings.map((posting) => posting.externalId)).toEqual([
      "10626059",
      "10623364",
      "10622674",
      "10621457",
    ]);

    const [multiCity, vancouver, virtual, hourly] = outcome.postings;
    expect(multiCity).toEqual({
      source: "amazon",
      externalId: "10626059",
      company: "Amazon",
      companyLogoUrl: "https://logo.example/amazon.png",
      title: "Sr. Software Development Engineer, Amazon Leo Government, ALG Software",
      location:
        "Sunnyvale, California, USA; Austin, Texas, USA; Redmond, Washington, USA; Irvine, California, USA; El Segundo, California, USA; Northridge, California, USA",
      remotePolicy: "Onsite",
      salaryRange: "$168,100 - $261,500",
      url: "https://www.amazon.jobs/en/jobs/10626059/sr-software-development-engineer-amazon-leo-government-alg-software",
      description: expect.stringMatching(/Basic Qualifications[\s\S]+Preferred Qualifications/),
      publishedAt: "2026-12-10T00:00:00.000Z",
    });
    expect(multiCity?.description).not.toMatch(/<[a-z/]/i);
    expect(vancouver).toMatchObject({
      location: "Vancouver, British Columbia, CAN",
      salaryRange: "CAD 150,700 - 251,700",
      publishedAt: "2026-12-08T00:00:00.000Z",
    });
    expect(virtual).toMatchObject({ location: "USA", remotePolicy: "Remote" });
    expect(hourly).toMatchObject({
      location: "Uxbridge, Massachusetts, USA",
      salaryRange: "25.50 - 28.50 USD per hour",
    });
    expect(outcome.postings.every(isNorthAmerica)).toBe(true);
  });

  it("reports stored postings as seen instead of returning them again", async () => {
    const outcome = await amazonAdapter.pollBoard(BOARD, {
      fetchImpl: amazonFetch(LISTING_ROUTES),
      seenExternalIds: new Set(["10626059", "10621457"]),
    });

    expect(outcome.postings.map((posting) => posting.externalId)).toEqual(["10623364", "10622674"]);
    expect(outcome.seenExternalIds).toEqual(["10626059", "10621457"]);
  });

  it("stops a category at an empty page even when its hits promise more", async () => {
    const requested: URL[] = [];
    const outcome = await amazonAdapter.pollBoard(BOARD, {
      fetchImpl: amazonFetch(
        {
          ...LISTING_ROUTES,
          "Software Development@100": "posting-missing.json",
        },
        requested,
      ),
      seenExternalIds: new Set(),
    });

    expect(requested).toHaveLength(4);
    expect(outcome.completedCleanly).toBe(true);
    expect(outcome.postings.map((posting) => posting.externalId)).toEqual([
      "10626059",
      "10623364",
      "10621457",
    ]);
  });

  it("marks the listing incomplete when a category reaches the 10,000 result cap", async () => {
    const firstPage = fixture("software-development-0.json") as Record<string, unknown>;
    const outcome = await amazonAdapter.pollBoard(BOARD, {
      fetchImpl: amazonFetch({
        ...LISTING_ROUTES,
        "Software Development@0": { ...firstPage, hits: 10_000 },
        "Software Development@100": "posting-missing.json",
      }),
      seenExternalIds: new Set(),
    });

    expect(outcome.completedCleanly).toBe(false);
    expect(outcome.postings).toHaveLength(3);
  });

  it("fails the poll when a listing page fails or is refused", async () => {
    const unavailable = amazonAdapter.pollBoard(BOARD, {
      fetchImpl: amazonFetch({
        ...LISTING_ROUTES,
        "Software Development@100": () => new Response("busy", { status: 503 }),
      }),
      seenExternalIds: new Set(),
    });
    await expect(unavailable).rejects.toBeInstanceOf(AtsRequestError);
    await expect(unavailable).rejects.toMatchObject({ statusCode: 503 });

    // search.json refuses a query with HTTP 200, an `error`, and no jobs.
    const refused = amazonAdapter.pollBoard(BOARD, {
      fetchImpl: amazonFetch({ ...LISTING_ROUTES, "Software Development@100": "refused.json" }),
      seenExternalIds: new Set(),
    });
    await expect(refused).rejects.toBeInstanceOf(AtsRequestError);
  });

  it("fetches a pasted posting by its ID and reads a Dublin posting as outside North America", async () => {
    const requested: URL[] = [];
    const { posting } = await fetchPostingByUrl(
      "https://www.amazon.jobs/en/jobs/10626445/software-development-engineer-amazon-foundational-security-services",
      { fetchImpl: amazonFetch({ "id:10626445": "posting-dublin.json" }, requested) },
    );

    expect(requested.map((url) => url.searchParams.getAll("job_id_icims[]"))).toEqual([
      ["10626445"],
    ]);
    expect(posting).toMatchObject({
      source: "amazon",
      externalId: "10626445",
      company: "Amazon",
      title: "Software Development Engineer, Amazon Foundational Security Services",
      location: "Dublin, IRL",
      url: "https://www.amazon.jobs/en/jobs/10626445/software-development-engineer-amazon-foundational-security-services",
    });
    expect(isNorthAmerica(posting)).toBe(false);
  });

  it("throws AtsJobNotFoundError when no posting has the pasted ID", async () => {
    await expect(
      fetchPostingByUrl("https://www.amazon.jobs/en/jobs/99999999/gone", {
        fetchImpl: amazonFetch({ "id:99999999": "posting-missing.json" }),
      }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);
  });

  it("parses every Amazon posting URL shape and rejects other Amazon pages", () => {
    const expected = { source: "amazon", boardToken: "amazon", externalId: "10626059" };
    for (const url of [
      "https://www.amazon.jobs/en/jobs/10626059/sr-software-development-engineer-amazon-leo-government-alg-software",
      "https://www.amazon.jobs/jobs/10626059",
      "https://www.amazon.jobs/en-gb/jobs/10626059/sr-software-development-engineer?cmpid=SPLICX0248M",
      "https://amazon.jobs/en/jobs/10626059",
      "https://atoz.amazon/en-us/jobs/job/10626059#origurl=ignored",
      "https://atoz.amazon/jobs/job/10626059",
      "https://account.amazon.jobs/jobs/10626059/apply",
      "https://account.amazon.jobs/en-US/applicant/jobs/10626059/apply",
    ]) {
      expect(parseJobUrl(url)).toEqual(expected);
    }

    for (const url of [
      "https://www.amazon.jobs/en/search?base_query=software",
      "https://www.amazon.jobs/en/teams/aws",
      "https://www.amazon.jobs/en/",
    ]) {
      expect(() => parseJobUrl(url)).toThrow(UnsupportedJobUrlError);
    }
  });

  it("uses unpartitioned recent delta polling with HTTP 304 support", async () => {
    const requested: URL[] = [];
    const firstPage = fixture("software-development-0.json") as Record<string, unknown>;
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      requested.push(url);
      if (new Headers(init?.headers).get("if-none-match") === '"amz-1"') {
        return new Response(null, { status: 304, headers: { ETag: '"amz-1"' } });
      }
      return new Response(JSON.stringify({ ...firstPage, hits: 5000 }), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: '"amz-1"' },
      });
    };

    const delta1 = await amazonAdapter.pollBoard(BOARD, {
      fetchImpl,
      mode: "delta",
      seenExternalIds: new Set(["10626059", "10623364"]),
    });
    expect(requested).toHaveLength(1);
    expect(requested[0]?.searchParams.get("category[]")).toBeNull();
    expect(requested[0]?.searchParams.get("sort")).toBe("recent");
    expect(delta1.provesCoverage).toBe(false);
    expect(delta1.etag).toBe('"amz-1"');

    const delta2 = await amazonAdapter.pollBoard(BOARD, {
      fetchImpl,
      mode: "delta",
      seenExternalIds: new Set(["10626059", "10623364"]),
      conditional: { etag: delta1.etag },
    });
    expect(delta2.notModified).toBe(true);
    expect(delta2.etag).toBe('"amz-1"');
  });
});
