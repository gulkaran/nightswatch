import { readFileSync } from "node:fs";
import type { BoardTarget } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { SOURCE_ADAPTERS, fetchPostingByUrl } from "../registry.js";
import { UnsupportedJobUrlError, parseJobUrl } from "../url-parser.js";

const SITEMAP_URL = "https://www.metacareers.com/jobsearch/sitemap.xml";

const BOARD: BoardTarget = {
  source: "meta",
  boardToken: "meta",
  company: "Meta",
  companyLogoUrl: "https://static.xx.fbcdn.net/meta-logo.png",
};

/** Job IDs of the trimmed live pages in `__fixtures__/meta`, as listed by the sitemap fixture. */
const PAGES: ReadonlyArray<readonly [externalId: string, page: string]> = [
  ["1831885231359058", "sunnyvale"],
  ["1414687763929828", "remote-us"],
  ["1441954677358266", "sturgeon-county"],
  ["1922221991934275", "bangalore"],
  ["1886061252565030", "dublin"],
  ["1062032900196411", "intern-monthly-pay"],
  ["1064155186370895", "no-location"],
];
const LISTED_IDS = PAGES.map(([externalId]) => externalId);

function fixture(name: string): string {
  return readFileSync(new URL(`./__fixtures__/meta/${name}`, import.meta.url), "utf8");
}

function detailUrl(externalId: string): string {
  return `https://www.metacareers.com/profile/job_details/${externalId}/`;
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/html" } });
}

type Routes = Record<string, () => Response>;

function liveSiteRoutes(): Routes {
  const routes: Routes = { [SITEMAP_URL]: () => htmlResponse(fixture("sitemap.xml")) };
  for (const [externalId, page] of PAGES) {
    routes[detailUrl(externalId)] = () => htmlResponse(fixture(`${page}.html`));
  }
  return routes;
}

function mockFetch(routes: Routes, requested: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requested.push(url);
    return routes[url]?.() ?? htmlResponse("Not Found", 404);
  }) as typeof fetch;
}

function poll(fetchImpl: typeof fetch, seenExternalIds: ReadonlySet<string> = new Set()) {
  return SOURCE_ADAPTERS.meta.pollBoard(BOARD, { fetchImpl, seenExternalIds });
}

describe("meta adapter", () => {
  it("lists the sitemap and hydrates each new posting from its JobPosting", async () => {
    const requested: string[] = [];
    const outcome = await poll(mockFetch(liveSiteRoutes(), requested));

    expect(requested.sort()).toEqual([SITEMAP_URL, ...LISTED_IDS.map(detailUrl)].sort());
    expect(outcome.completedCleanly).toBe(true);
    expect(outcome.seenExternalIds).toEqual([]);
    // Meta renders no JobPosting for a job without a location, so it stays unreadable.
    expect(outcome.unreadableExternalIds).toEqual(["1064155186370895"]);
    expect(outcome.postings).toHaveLength(6);

    const audio = outcome.postings.find((posting) => posting.externalId === "1831885231359058");
    expect(audio).toMatchObject({
      source: "meta",
      company: "Meta",
      companyLogoUrl: "https://static.xx.fbcdn.net/meta-logo.png",
      title: "Audio Electrical Engineer",
      location: "Sunnyvale, California, United States",
      remotePolicy: "Unknown",
      salaryRange: "$173,000/year - $245,000/year",
      url: "https://www.metacareers.com/profile/job_details/1831885231359058/",
      publishedAt: "2026-12-07T22:44:46.000Z",
    });
    expect(audio?.description).toMatch(
      /^Meta Reality Labs is seeking an Audio Electrical Engineer/,
    );
    expect(audio?.description).toContain(
      "Responsibilities\n\n- Define and own the electrical architecture of audio subsystems",
    );
    expect(audio?.description).toContain("Qualifications\n\n- 8+ years of experience");
    expect(audio?.description).not.toContain("&nbsp;");
  });

  it("refreshes stored postings without any detail request", async () => {
    const requested: string[] = [];
    const outcome = await poll(mockFetch(liveSiteRoutes(), requested), new Set(LISTED_IDS));

    expect(requested).toEqual([SITEMAP_URL]);
    expect(outcome.postings).toEqual([]);
    expect(outcome.seenExternalIds.sort()).toEqual([...LISTED_IDS].sort());
    expect(outcome.unreadableExternalIds).toEqual([]);
  });

  it("reads US and Canada postings as North America and Bangalore or Dublin as not", async () => {
    const outcome = await poll(mockFetch(liveSiteRoutes()));
    const byId = new Map(outcome.postings.map((posting) => [posting.externalId, posting]));
    const isNorthAmerica = (externalId: string) => {
      const posting = byId.get(externalId);
      if (!posting) {
        throw new Error(`missing posting ${externalId}`);
      }
      return isNorthAmericaPosting({
        locations: [posting.location],
        countryCode: null,
        remote: posting.remotePolicy === "Remote",
      });
    };

    expect(byId.get("1414687763929828")).toMatchObject({
      location: "Menlo Park, California, United States; Remote, United States",
      remotePolicy: "Remote",
      salaryRange: "$238,630/year - $297,550/year",
    });
    expect(byId.get("1441954677358266")).toMatchObject({
      location: "Sturgeon County, Canada",
      salaryRange: "CA$115,000/year - CA$156,000/year",
    });
    expect(byId.get("1922221991934275")).toMatchObject({
      location: "Bangalore, India",
      salaryRange: null,
    });
    expect(byId.get("1886061252565030")?.location).toBe("Dublin, Ireland");
    // Intern pay keeps its period, so the salary filter never reads it as annual.
    expect(byId.get("1062032900196411")?.salaryRange).toBe("$7,650/month - $12,667/month");

    expect(isNorthAmerica("1831885231359058")).toBe(true);
    expect(isNorthAmerica("1414687763929828")).toBe(true);
    expect(isNorthAmerica("1441954677358266")).toBe(true);
    expect(isNorthAmerica("1922221991934275")).toBe(false);
    expect(isNorthAmerica("1886061252565030")).toBe(false);
  });

  it("drops gone postings and keeps throttled or unparseable ones unreadable", async () => {
    const routes: Routes = {
      [SITEMAP_URL]: () => htmlResponse(fixture("sitemap.xml")),
      [detailUrl("1831885231359058")]: () => htmlResponse(fixture("sunnyvale.html")),
      // A closed job renders an empty query result on a 200 page.
      [detailUrl("1414687763929828")]: () => htmlResponse(fixture("missing-job.html")),
      [detailUrl("1441954677358266")]: () => htmlResponse("Gone", 410),
      [detailUrl("1922221991934275")]: () => htmlResponse("Too Many Requests", 429),
      [detailUrl("1886061252565030")]: () => htmlResponse("Forbidden", 403),
      [detailUrl("1062032900196411")]: () =>
        htmlResponse("<html>You're Temporarily Blocked</html>"),
      // 1064155186370895 is unrouted, so it answers 404.
    };
    const outcome = await poll(mockFetch(routes));

    expect(outcome.postings.map((posting) => posting.externalId)).toEqual(["1831885231359058"]);
    expect(outcome.unreadableExternalIds.sort()).toEqual(
      ["1062032900196411", "1886061252565030", "1922221991934275"].sort(),
    );
    expect(outcome.completedCleanly).toBe(true);
  });

  it("fails the poll when the sitemap cannot be read", async () => {
    const challenge = mockFetch({
      [SITEMAP_URL]: () => htmlResponse("<!DOCTYPE html><title>Just a moment...</title>"),
    });
    await expect(poll(challenge)).rejects.toBeInstanceOf(AtsRequestError);

    const rejected = mockFetch({ [SITEMAP_URL]: () => htmlResponse("Bad Request", 400) });
    await expect(poll(rejected)).rejects.toMatchObject({ statusCode: 400 });
  });

  it("fetches a pasted posting URL and reports a closed one as not found", async () => {
    const fetchImpl = mockFetch({
      ...liveSiteRoutes(),
      [detailUrl("1111111111111111")]: () => htmlResponse(fixture("missing-job.html")),
    });

    const { posting } = await fetchPostingByUrl(
      "https://www.metacareers.com/jobs/1831885231359058/?rx_campaign=Linkedin1&rx_source=share",
      { fetchImpl },
    );
    expect(posting).toMatchObject({
      externalId: "1831885231359058",
      company: "Meta",
      title: "Audio Electrical Engineer",
      url: "https://www.metacareers.com/profile/job_details/1831885231359058/",
    });

    await expect(
      fetchPostingByUrl("https://www.metacareers.com/profile/job_details/1111111111111111/", {
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);
    await expect(
      fetchPostingByUrl("https://www.metacareers.com/profile/job_details/1064155186370895/", {
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(AtsRequestError);
  });

  it("parses every live posting URL shape to the polled job ID", () => {
    const urls = [
      "https://www.metacareers.com/profile/job_details/1831885231359058/",
      "https://www.metacareers.com/profile/job_details/1831885231359058",
      "https://www.metacareers.com/jobs/1831885231359058/",
      "https://www.metacareers.com/v2/jobs/1831885231359058/",
      "https://metacareers.com/jobs/1831885231359058/",
      "https://www.facebookcareers.com/jobs/1831885231359058/",
      "https://www.metacareers.com/profile/job_details/1831885231359058/?rx_campaign=Linkedin1&rx_source=share",
    ];
    for (const url of urls) {
      expect(parseJobUrl(url)).toEqual({
        source: "meta",
        boardToken: "meta",
        externalId: "1831885231359058",
      });
    }

    for (const url of [
      "https://www.metacareers.com/jobsearch/",
      "https://www.metacareers.com/jobsearch/sitemap.xml",
      "https://www.metacareers.com/profile/job_details/",
      "https://www.metacareers.com/teams/engineering/",
    ]) {
      expect(() => parseJobUrl(url)).toThrow(UnsupportedJobUrlError);
    }
  });
});
