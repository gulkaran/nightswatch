import { readFileSync } from "node:fs";
import type { BoardTarget, NormalizedAtsPosting } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { fetchPostingByUrl } from "../registry.js";
import { UnsupportedJobUrlError, parseJobUrl } from "../url-parser.js";
import { googleAdapter } from "./google.js";

const BOARD: BoardTarget = {
  source: "google",
  boardToken: "google",
  company: "Google",
  companyLogoUrl: null,
};

const RESULTS_PATH = "/about/careers/applications/jobs/results";

function fixture(name: string): string {
  return readFileSync(new URL(`./__fixtures__/google/${name}`, import.meta.url), "utf8");
}

type Route = string | (() => Response);

/**
 * Serves results pages as `<sort>@<page>` and posting pages as `job:<id>`. A route is a
 * fixture name or a response factory.
 */
function googleFetch(routes: Record<string, Route>, requested: URL[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    requested.push(url);
    const key =
      url.pathname === RESULTS_PATH
        ? `${url.searchParams.get("sort_by")}@${url.searchParams.get("page")}`
        : `job:${url.pathname.slice(RESULTS_PATH.length + 1)}`;
    const route = routes[key];
    if (route === undefined) {
      return new Response(`no route for ${key}`, { status: 500 });
    }
    return typeof route === "function"
      ? route()
      : new Response(fixture(route), { headers: { "Content-Type": "text/html; charset=utf-8" } });
  }) as typeof fetch;
}

// Relevance order repeats the Waterloo posting on page 2 and never shows the remote one.
const LISTING_ROUTES: Record<string, Route> = {
  "relevance@1": "results-relevance-1.html",
  "relevance@2": "results-relevance-2.html",
  "date@1": "results-date-1.html",
  "date@2": "results-date-2.html",
};

function isNorthAmerica(posting: NormalizedAtsPosting): boolean {
  return isNorthAmericaPosting({
    locations: [posting.location],
    countryCode: null,
    remote: posting.remotePolicy === "Remote",
  });
}

describe("google adapter", () => {
  it("walks two sort orders of the North America results and keeps their union", async () => {
    const requested: URL[] = [];
    const outcome = await googleAdapter.pollBoard(BOARD, {
      fetchImpl: googleFetch(LISTING_ROUTES, requested),
      seenExternalIds: new Set(),
    });

    expect(requested.map((url) => url.searchParams.getAll("location"))).toEqual(
      Array(4).fill(["United States", "Canada"]),
    );
    expect(
      requested.map((url) => `${url.searchParams.get("sort_by")}@${url.searchParams.get("page")}`),
    ).toEqual(["relevance@1", "relevance@2", "date@1", "date@2"]);
    expect(outcome.completedCleanly).toBe(true);
    expect(outcome.seenExternalIds).toEqual([]);
    expect(outcome.unreadableExternalIds).toEqual([]);
    expect(outcome.postings.map((posting) => posting.externalId)).toEqual([
      "127551845663941318",
      "79193640647172806",
      "94905151780725446",
    ]);

    const [bayArea, waterloo, remote] = outcome.postings;
    expect(bayArea).toEqual({
      source: "google",
      externalId: "127551845663941318",
      company: "Google",
      companyLogoUrl: null,
      title: "Senior Scaled Abuse Analyst, YouTube Trust and Safety",
      location: "San Bruno, CA, USA; Mountain View, CA, USA",
      remotePolicy: "Unknown",
      salaryRange: "$159,000 - $230,000",
      url: "https://www.google.com/about/careers/applications/jobs/results/127551845663941318",
      description: expect.stringMatching(/Minimum qualifications:[\s\S]+Responsibilities:/),
      publishedAt: "2026-12-10T13:08:30.000Z",
    });
    expect(bayArea?.description).not.toMatch(/<[a-z/]/i);
    expect(waterloo).toMatchObject({
      location: "Waterloo, ON, Canada",
      salaryRange: "CAD 216,000 - 221,000",
    });
    expect(remote).toMatchObject({ location: "Virginia, USA", remotePolicy: "Remote" });
    expect(outcome.postings.every(isNorthAmerica)).toBe(true);
  });

  it("reports stored postings as seen instead of returning them again", async () => {
    const outcome = await googleAdapter.pollBoard(BOARD, {
      fetchImpl: googleFetch(LISTING_ROUTES),
      seenExternalIds: new Set(["127551845663941318"]),
    });

    expect(outcome.postings.map((posting) => posting.externalId)).toEqual([
      "79193640647172806",
      "94905151780725446",
    ]);
    expect(outcome.seenExternalIds).toEqual(["127551845663941318"]);
  });

  it("stops an order at a page past the end", async () => {
    const requested: URL[] = [];
    const outcome = await googleAdapter.pollBoard(BOARD, {
      fetchImpl: googleFetch(
        {
          ...LISTING_ROUTES,
          "relevance@2": "results-past-end.html",
          "date@2": "results-past-end.html",
        },
        requested,
      ),
      seenExternalIds: new Set(),
    });

    expect(requested).toHaveLength(4);
    expect(outcome.completedCleanly).toBe(true);
    expect(outcome.postings).toHaveLength(3);
  });

  it("fails the poll when a results page fails or carries no job payload", async () => {
    const limited = googleAdapter.pollBoard(BOARD, {
      fetchImpl: googleFetch({
        ...LISTING_ROUTES,
        "date@2": () =>
          new Response("slow down", { status: 429, headers: { "Retry-After": "120" } }),
      }),
      seenExternalIds: new Set(),
    });
    await expect(limited).rejects.toBeInstanceOf(AtsRequestError);
    await expect(limited).rejects.toMatchObject({ statusCode: 429, retryAfterMs: 120_000 });

    const interstitial = googleAdapter.pollBoard(BOARD, {
      fetchImpl: googleFetch({
        ...LISTING_ROUTES,
        "relevance@2": () =>
          new Response("<html><body>Our systems have detected unusual traffic</body></html>"),
      }),
      seenExternalIds: new Set(),
    });
    await expect(interstitial).rejects.toBeInstanceOf(AtsRequestError);
  });

  it("fetches a pasted posting from its page and reads a Bengaluru posting as outside North America", async () => {
    const requested: URL[] = [];
    const { posting } = await fetchPostingByUrl(
      "https://www.google.com/about/careers/applications/jobs/results/102559582366114502-software-engineer?page=1",
      { fetchImpl: googleFetch({ "job:102559582366114502": "posting-bangalore.html" }, requested) },
    );

    expect(requested.map((url) => url.pathname)).toEqual([`${RESULTS_PATH}/102559582366114502`]);
    expect(posting).toMatchObject({
      source: "google",
      externalId: "102559582366114502",
      company: "Google",
      location: "Bengaluru, Karnataka, India",
      url: "https://www.google.com/about/careers/applications/jobs/results/102559582366114502",
    });
    expect(posting.description.length).toBeGreaterThan(0);
    expect(isNorthAmerica(posting)).toBe(false);
  });

  it("throws AtsJobNotFoundError when the posting page names no posting or answers 404", async () => {
    await expect(
      fetchPostingByUrl(`https://www.google.com${RESULTS_PATH}/1`, {
        fetchImpl: googleFetch({ "job:1": "posting-missing.html" }),
      }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);
    await expect(
      fetchPostingByUrl(`https://www.google.com${RESULTS_PATH}/2`, {
        fetchImpl: googleFetch({ "job:2": () => new Response("Not Found", { status: 404 }) }),
      }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);
  });

  it("parses every Google posting URL shape and rejects other Google pages", () => {
    const expected = { source: "google", boardToken: "google", externalId: "127551845663941318" };
    for (const url of [
      "https://www.google.com/about/careers/applications/jobs/results/127551845663941318-senior-scaled-abuse-analyst-youtube-trust-and-safety?page=1",
      "https://www.google.com/about/careers/applications/jobs/results/127551845663941318",
      "https://www.google.com/about/careers/applications/jobs/results/127551845663941318?hl=en_US&location=Canada",
      "https://www.google.com/about/careers/applications/u/0/jobs/results/127551845663941318",
      "https://careers.google.com/jobs/results/127551845663941318-senior-scaled-abuse-analyst/",
    ]) {
      expect(parseJobUrl(url)).toEqual(expected);
    }

    for (const url of [
      "https://www.google.com/about/careers/applications/jobs/results?location=Canada",
      "https://www.google.com/about/careers/applications/signin?jobId=CiUAL2FckVq8",
      "https://www.google.com/search?q=software+engineer+jobs",
    ]) {
      expect(() => parseJobUrl(url)).toThrow(UnsupportedJobUrlError);
    }
  });

  it("polls only sort_by=date page 1 in delta mode when all jobs are seen", async () => {
    const requested: URL[] = [];
    const outcome = await googleAdapter.pollBoard(BOARD, {
      mode: "delta",
      fetchImpl: googleFetch(LISTING_ROUTES, requested),
      seenExternalIds: new Set(["127551845663941318", "79193640647172806", "94905151780725446"]),
    });
    expect(
      requested.map((url) => `${url.searchParams.get("sort_by")}@${url.searchParams.get("page")}`),
    ).toEqual(["date@1"]);
    expect(outcome.provesCoverage).toBe(false);
  });
});
