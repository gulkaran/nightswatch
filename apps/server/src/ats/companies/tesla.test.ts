import { describe, expect, it } from "vitest";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { teslaAdapter, teslaJobUrl } from "./tesla.js";

const board = {
  source: "tesla",
  boardToken: "tesla",
  company: "Tesla",
  companyLogoUrl: null,
} as const;
const params = { ...board, externalId: "224501" };
const stateUrl = "https://www.tesla.com/cua-api/apps/careers/state";
const jobUrl = "https://www.tesla.com/cua-api/careers/job/224501";
const lookup = {
  locations: {
    "1020": "Palo Alto, California",
    "10494": "Toronto, Ontario",
    "25186": "St. Gallen",
  },
};
const detail = {
  id: "224501",
  title: "SI Engineer, Manipulation, Optimus",
  location: "Palo Alto, California",
  country: "US",
  jobDescription: "<p>Design &amp; test robots.</p>",
  jobResponsibilities: "<ul><li>Implement controls</li></ul>",
  jobRequirements: "C++",
  jobCompensationAndBenefits:
    "<div>Expected Compensation</div><div>$216,000 - $528,000/annual salary + cash and stock awards</div>",
  url: "/careers/search/job/si-engineer-manipulation-optimus-224501",
  applyUrl: "https://tesla.avature.net/Careers/ApplicationMethods?jobId=224501",
  postUntilDate: "2027-01-01",
};

describe("Tesla Careers", () => {
  it("recognizes localized, tracked, numeric and Avature URLs for the same job", () => {
    const parse = (url: string) => teslaJobUrl.externalIdFromUrl(new URL(url));
    expect(parse(`https://www.tesla.com/en_CA${detail.url}?source=test`)).toBe(params.externalId);
    expect(parse("https://tesla.com/careers/search/job/224501/")).toBe(params.externalId);
    expect(parse(detail.applyUrl)).toBe(params.externalId);
    expect(parse("https://www.tesla.com/careers/search/?jobId=224501")).toBeNull();
    expect(parse("https://www.tesla.com/careers/search/job/engineer-224501/foo")).toBeNull();
    expect(
      parse("https://tesla.avature.net.example/Careers/ApplicationMethods?jobId=224501"),
    ).toBeNull();
  });

  it("joins locations, skips seen and overseas roles, and matches paste", async () => {
    const listings = [
      { id: "7", l: "10494" },
      { id: "8", l: "25186" },
      { id: detail.id, l: "1020" },
    ];
    const requests: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      requests.push(String(input));
      return Response.json(String(input) === stateUrl ? { lookup, listings } : detail);
    };
    const result = await teslaAdapter.pollBoard(board, {
      seenExternalIds: new Set(["7"]),
      fetchImpl,
    });
    expect(requests).toEqual([stateUrl, jobUrl]);
    expect(result.completedCleanly).toBe(true);
    expect(result.seenExternalIds).toEqual(["7"]);
    expect(result.unreadableExternalIds).toEqual([]);
    const paste = await teslaAdapter.fetchPosting(params, { fetchImpl });
    expect(requests).toEqual([stateUrl, jobUrl, jobUrl]);
    expect(result.postings).toEqual([paste]);
    expect(paste).toMatchObject({
      externalId: detail.id,
      title: detail.title,
      location: "Palo Alto, California, United States",
      salaryRange: "$216,000 - $528,000/annual salary",
      publishedAt: null,
      url: `https://www.tesla.com${detail.url}`,
    });
    expect(paste.description).toContain("Design & test robots.");
    expect(paste.description).toContain("- Implement controls");
    expect(paste.description).toContain("C++");
    expect(paste.description).toContain("cash and stock awards");
  });

  it.each([
    { lookup, listings: [] },
    { lookup, listings: [{ id: "1", l: "unknown" }] },
    { lookup, listings: [{ id: "1", l: "25186" }] },
    { lookup, listings: [{ id: "bad", l: "1020" }] },
  ])("rejects a malformed or incomplete state response %j", async (data) => {
    await expect(
      teslaAdapter.pollBoard(board, {
        seenExternalIds: new Set(),
        fetchImpl: async () => Response.json(data),
      }),
    ).rejects.toBeInstanceOf(AtsRequestError);
  });

  it.each([
    { id: "1", l: "1020" },
    { id: "2", l: "unknown" },
    { id: "3", l: null },
  ])("keeps usable rows but flags partial state with row %j", async (row) => {
    const result = await teslaAdapter.pollBoard(board, {
      seenExternalIds: new Set(["1"]),
      fetchImpl: async () => Response.json({ lookup, listings: [{ id: "1", l: "1020" }, row] }),
    });
    expect(result.seenExternalIds).toEqual(["1"]);
    expect(result.completedCleanly).toBe(false);
  });

  it.each([
    { ...detail, id: "123" },
    { ...detail, url: "/careers/search/job/other-123" },
    { ...detail, url: "https://example.org/careers/search/job/224501" },
    { ...detail, jobDescription: null, jobResponsibilities: "<p></p>", jobRequirements: "" },
  ])("rejects a mismatched or empty detail %#", async (data) => {
    await expect(
      teslaAdapter.fetchPosting(params, { fetchImpl: async () => Response.json(data) }),
    ).rejects.toBeInstanceOf(AtsRequestError);
  });

  it("distinguishes an expired detail from an unreadable one", async () => {
    await expect(
      teslaAdapter.fetchPosting(params, {
        fetchImpl: async () => new Response(null, { status: 410 }),
      }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);
    const result = await teslaAdapter.pollBoard(board, {
      seenExternalIds: new Set(),
      fetchImpl: async (input) => {
        if (String(input) === stateUrl)
          return Response.json({
            lookup,
            listings: [
              { id: "1", l: "1020" },
              { id: "2", l: "10494" },
            ],
          });
        return new Response(null, { status: String(input).endsWith("/1") ? 404 : 500 });
      },
    });
    expect(result.unreadableExternalIds).toEqual(["2"]);
  });

  it.each([403, 429])(
    "stops scheduling details on HTTP %i while preserving every listed ID",
    async (status) => {
      const listings = Array.from({ length: 20 }, (_, i) => ({ id: String(i + 1), l: "1020" }));
      let attempts = 0;
      const result = await teslaAdapter.pollBoard(board, {
        seenExternalIds: new Set(),
        fetchImpl: async (input) => {
          if (String(input) === stateUrl) return Response.json({ lookup, listings });
          if (String(input).startsWith("https://www.tesla.com/")) attempts++;
          return new Response(null, { status, headers: { "Retry-After": "60" } });
        },
      });
      expect(attempts).toBeLessThanOrEqual(3);
      expect(result.completedCleanly).toBe(false);
      expect(new Set(result.unreadableExternalIds)).toEqual(new Set(listings.map((i) => i.id)));
    },
  );
});
