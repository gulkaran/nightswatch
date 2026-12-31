import { describe, expect, it } from "vitest";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { microsoftAdapter, microsoftJobUrl } from "./microsoft.js";
import { netflixAdapter, netflixJobUrl } from "./netflix.js";

const microsoft = {
  source: "microsoft",
  company: "Microsoft",
  companyLogoUrl: null,
  boardToken: "microsoft",
} as const;
const netflix = {
  source: "netflix",
  company: "Netflix",
  companyLogoUrl: null,
  boardToken: "netflix",
} as const;
const msId = 1970393557131468;
const nfId = 790320200449;
const msOrigin = "https://apply.careers.microsoft.com";
const nfOrigin = "https://explore.jobs.netflix.net";

const msDetail = {
  id: msId,
  name: "Senior Product Manager",
  locations: [
    "United States, Washington, Redmond",
    "Canada, Multiple Locations, Multiple Locations",
  ],
  workLocationOption: "onsite",
  efcustomTextWorkSite: ["3 days / week in-office"],
  postedTs: 1797632832,
  jobDescription:
    "<b>Overview</b><br>USD $119,800 - $234,700 per year. USD $160,200 - $261,000 per year.",
};
const nfDetail = {
  id: nfId,
  name: "CG Experimental Artist",
  locations: [
    "Los Angeles,California,United States of America",
    "Vancouver,British Columbia,Canada",
  ],
  work_location_option: null,
  t_create: 1721692800,
  custom_JD: { data_fields: { posting_date: ["12-18-2026"], work_type: ["Onsite"] } },
  job_description: "<p>Work &amp; travel</p><p>Market range is $188k - 228k CAD.</p>",
};

describe("Eightfold job URLs", () => {
  it.each([
    [microsoftJobUrl, msOrigin, String(msId)],
    [netflixJobUrl, nfOrigin, String(nfId)],
  ] as const)("extracts the public position ID for %s", (jobUrl, origin, id) => {
    expect([...jobUrl.hosts]).toEqual([new URL(origin).hostname]);
    const parse = (path: string) => jobUrl.externalIdFromUrl(new URL(path, origin));
    expect(parse(`/careers/job/${id}?domain=example`)).toBe(id);
    expect(parse(`/careers/job/${id}-artist-los-angeles/`)).toBe(id);
    expect(parse(`/careers?query=artist&pid=${id}`)).toBe(id);
    expect(parse("/careers?start=10")).toBeNull();
    expect(parse("/careers/job/JR44201")).toBeNull();
    expect(parse("/other?pid=123")).toBeNull();
    expect(parse("/careers/job/123abc")).toBeNull();
  });
});

describe("Microsoft PCSX", () => {
  it("bootstraps a session cookie on /careers, checks both countries, and fetches each new job once", async () => {
    const requests: string[] = [];
    const cookies: (string | null)[] = [];
    const result = await microsoftAdapter.pollBoard(microsoft, {
      seenExternalIds: new Set(["7", "8"]),
      fetchImpl: async (input, init) => {
        const url = new URL(String(input));
        cookies.push(new Headers(init?.headers).get("cookie"));
        if (url.pathname === "/careers") {
          requests.push("careers");
          return new Response("<html></html>", {
            status: 200,
            headers: { "Set-Cookie": "session=one; Secure; HttpOnly; Path=/" },
          });
        }
        if (url.pathname === "/api/pcsx/search") {
          const country = url.searchParams.get("location");
          const offset = url.searchParams.get("start");
          requests.push(`${country}:${offset}`);
          const ids = country === "Canada" ? [msId] : offset === "0" ? [7, msId] : [8];
          return Response.json({
            status: 200,
            data: {
              count: country === "Canada" ? 1 : 3,
              positions: ids.map((id) => ({ id, postedTs: 1797632832 })),
            },
          });
        }
        requests.push(url.href);
        return Response.json({ status: 200, data: msDetail });
      },
    });
    expect(requests).toEqual([
      "careers",
      "United States:0",
      "United States:2",
      "Canada:0",
      `${msOrigin}/api/pcsx/position_details?position_id=${msId}&domain=microsoft.com`,
    ]);
    expect(cookies).toEqual([null, "session=one", "session=one", "session=one", "session=one"]);
    expect(result.completedCleanly).toBe(true);
    expect(result.seenExternalIds).toEqual(["7", "8"]);
    expect(result.seenPublishedAt.get("7")).toBe("2026-12-18T22:27:12.000Z");
    expect(result.postings).toMatchObject([
      {
        source: "microsoft",
        location: "Redmond, Washington, United States; Canada",
        externalId: String(msId),
        remotePolicy: "Hybrid",
        salaryRange: "$119,800 - $261,000",
        publishedAt: "2026-12-18T22:27:12.000Z",
        url: `${msOrigin}/careers/job/${msId}`,
      },
    ]);
  });

  it("stops after page 1 in delta mode and skips Stage-A rejected Microsoft details", async () => {
    const requests: string[] = [];
    const result = await microsoftAdapter.pollBoard(microsoft, {
      mode: "delta",
      seenExternalIds: new Set(["7"]),
      shouldHydrate: (stub) => stub.title.includes("Engineer"),
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        if (url.pathname === "/careers") {
          return new Response("", {
            status: 200,
            headers: { "Set-Cookie": "session=two; Path=/" },
          });
        }
        requests.push(`${url.searchParams.get("location")}:${url.searchParams.get("start")}`);
        return Response.json({
          status: 200,
          data: {
            count: 500,
            positions:
              url.searchParams.get("location") === "Canada"
                ? [{ id: 7, name: "Software Engineer", locations: ["Canada, Ontario, Toronto"] }]
                : [
                    { id: 7, name: "Software Engineer", locations: ["United States, WA, Redmond"] },
                    {
                      id: 99,
                      name: "Partner Success Manager",
                      locations: ["United States, Multiple Locations, Multiple Locations"],
                    },
                  ],
          },
        });
      },
    });
    // US page 1 had 1 unseen (99) so fetched page 2; Canada page 1 had 0 unseen so stopped on page 1.
    // Position 99 was rejected by Stage-A metadata and never triggered position_details.
    expect(result.provesCoverage).toBe(false);
    expect(result.postings).toMatchObject([
      {
        externalId: "99",
        title: "Partner Success Manager",
        location: "United States",
        description: "",
      },
    ]);
    expect(requests.some((r) => r.includes("position_details"))).toBe(false);
  });

  it("uses the remote schedule and keeps Canadian salary in CAD", async () => {
    const posting = await microsoftAdapter.fetchPosting(
      { boardToken: "microsoft", externalId: String(msId) },
      {
        fetchImpl: async () =>
          Response.json({
            status: 200,
            data: {
              ...msDetail,
              efcustomTextWorkSite: ["0 days / week in-office – remote"],
              jobDescription: "CAD $85,800 - CAD $169,300 per year.",
            },
          }),
      },
    );
    expect(posting).toMatchObject({ remotePolicy: "Remote", salaryRange: "CAD 85,800 - 169,300" });
  });

  it("rejects a failed API response even if HTTP succeeded", async () => {
    await expect(
      microsoftAdapter.pollBoard(microsoft, {
        seenExternalIds: new Set(),
        fetchImpl: async () => Response.json({ status: 500, data: { positions: [], count: 0 } }),
      }),
    ).rejects.toBeInstanceOf(AtsRequestError);
  });
});

describe("Netflix Apply", () => {
  it("reads the posting date and work type from the displayed fields", async () => {
    const posting = await netflixAdapter.fetchPosting(
      { boardToken: "netflix", externalId: String(nfId) },
      {
        fetchImpl: async (input) => {
          expect(String(input)).toBe(`${nfOrigin}/api/apply/v2/jobs/${nfId}?domain=netflix.com`);
          return Response.json(nfDetail);
        },
      },
    );
    expect(posting).toMatchObject({
      source: "netflix",
      company: "Netflix",
      externalId: String(nfId),
      title: nfDetail.name,
      location:
        "Los Angeles, California, United States of America; Vancouver, British Columbia, Canada",
      description: "Work & travel\n\nMarket range is $188k - 228k CAD.",
      remotePolicy: "Onsite",
      salaryRange: "CAD 188,000 - 228,000",
      publishedAt: "2026-12-18T00:00:00.000Z",
      url: `${nfOrigin}/careers/job/${nfId}`,
    });
  });

  it("distinguishes a removed posting from a transient or mismatched detail", async () => {
    const outcome = await netflixAdapter.pollBoard(netflix, {
      seenExternalIds: new Set(),
      fetchImpl: async (input) => {
        const id = new URL(String(input)).pathname.split("/").at(-1);
        if (id === "jobs")
          return Response.json({ count: 5, positions: [nfId, 2, 3, 4, 5].map((id) => ({ id })) });
        if (id === "2") return new Response(null, { status: 404 });
        if (id === "3") return new Response(null, { status: 503 });
        if (id === "4")
          return Response.json({ ...nfDetail, id: 4, job_description: "<p>&nbsp;</p>" });
        return Response.json(nfDetail);
      },
    });
    expect(outcome.postings.map((job) => job.externalId)).toEqual([String(nfId)]);
    expect(outcome.unreadableExternalIds.sort()).toEqual(["3", "4", "5"]);
    await expect(
      netflixAdapter.fetchPosting(
        { boardToken: "netflix", externalId: "2" },
        { fetchImpl: async () => new Response(null, { status: 410 }) },
      ),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);
  });

  it.each([
    { count: 2, positions: [] },
    { count: 2, positions: [{ id: 1 }] },
    { count: 3, positions: [{ id: 2 }] },
  ])("does not prove coverage for a truncated, repeating or shifting search %j", async (page) => {
    const outcome = await netflixAdapter.pollBoard(netflix, {
      seenExternalIds: new Set(["1", "2"]),
      fetchImpl: async (input) => {
        const query = new URL(String(input)).searchParams;
        if (query.get("location") === "Canada")
          return Response.json({ count: 1, positions: [{ id: 1 }] });
        return Response.json(
          query.get("start") === "0" ? { count: 2, positions: [{ id: 1 }] } : page,
        );
      },
    });
    expect(outcome.completedCleanly).toBe(false);
    expect(outcome.seenExternalIds).toContain("1");
  });

  it("retries a rate-limited page at the same offset before hydrating", async () => {
    const requests: string[] = [];
    const outcome = await netflixAdapter.pollBoard(netflix, {
      seenExternalIds: new Set([String(nfId)]),
      fetchImpl: async (input) => {
        requests.push(String(input));
        if (requests.length === 1)
          return new Response(null, { status: 429, headers: { "Retry-After": "0" } });
        return Response.json({ count: 1, positions: [{ id: nfId }] });
      },
    });
    expect(requests).toHaveLength(3);
    expect(requests[1]).toBe(requests[0]);
    expect(outcome.completedCleanly).toBe(true);
    expect(outcome.seenExternalIds).toEqual([String(nfId)]);
  });

  it("stops issuing details after persistent throttling and preserves queued IDs", async () => {
    let attempts = 0;
    const outcome = await netflixAdapter.pollBoard(netflix, {
      seenExternalIds: new Set(),
      fetchImpl: async (input) => {
        if (new URL(String(input)).pathname.endsWith("/jobs"))
          return Response.json({ count: 4, positions: [1, 2, 3, 4].map((id) => ({ id })) });
        attempts++;
        return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
      },
    });
    expect(attempts).toBeLessThanOrEqual(2);
    expect(outcome.unreadableExternalIds.sort()).toEqual(["1", "2", "3", "4"]);
    expect(outcome.completedCleanly).toBe(false);
  });
});
