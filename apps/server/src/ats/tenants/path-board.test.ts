import { describe, expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsRequestError } from "../client.js";
import { createFakeWeb, json } from "../harvest/test-web.js";
import { GEM_BATCH_SIZE, gemAdapter, pollGemBoardsBatch } from "./gem.js";
import { ripplingAdapter } from "./rippling.js";
import { smartrecruitersAdapter } from "./smartrecruiters.js";
import { resolveWorkableShortUrl, workableAdapter } from "./workable.js";

const board = { boardToken: "Acme", company: "Acme", companyLogoUrl: null };
const job = { name: "Data Engineer", location: { city: "Toronto", country: "ca", hybrid: true } };
const smartBase = "https://api.smartrecruiters.com/v1/companies/Acme/postings";

it.each([
  [workableAdapter, "apply.workable.com"],
  [ripplingAdapter, "ats.rippling.com"],
  [gemAdapter, "jobs.gem.com"],
  [smartrecruitersAdapter, "jobs.smartrecruiters.com"],
] as const)(
  "keeps service files and host lookalikes out of $0.source discovery",
  (adapter, host) => {
    const board = new URL(`https://${host}/Acme/`);
    expect(adapter.parseUrl(board)).toEqual({ boardToken: "Acme", externalId: null });
    for (const path of ["/robots.txt", "/sitemap.xml", "/api", "/bad%2Ftoken"]) {
      expect(adapter.parseUrl(new URL(path, board))).toBeNull();
    }
    expect(adapter.parseUrl(new URL(`https://${host}.invalid/Acme`))).toBeNull();
  },
);

describe("Workable", () => {
  const v3 = "https://apply.workable.com/api/v3/accounts/Acme/jobs";
  const v2 = "https://apply.workable.com/api/v2/accounts/Acme/jobs/ABC";

  it("paginates v3 listings, hydrates via v2 detail, and skips seen/rejected postings", async () => {
    const entry = {
      shortcode: "ABC",
      title: "Data Engineer",
      remote: true,
      workplace: "remote",
      published: "2026-09-05T00:00:00.000Z",
      locations: [
        { city: "Paris", country: "France", countryCode: "FR" },
        { city: "Toronto", country: "Canada", countryCode: "CA" },
      ],
    };
    const detailBody = {
      ...entry,
      description: "<p>Clean &amp; join</p>",
      requirements: "<p>SQL &amp; TypeScript</p>",
    };
    const requests: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      requests.push(url);
      if (url === v3) {
        expect(init?.method).toBe("POST");
        const body = JSON.parse(String(init?.body));
        if (!body.token) {
          return json({ total: 2, nextPage: "page2", results: [entry] });
        }
        return json({
          total: 2,
          nextPage: null,
          results: [{ ...entry, shortcode: "DEF", title: "Sales Associate" }],
        });
      }
      if (url === v2) return json(detailBody);
      if (url === "https://apply.workable.com/api/v2/accounts/Acme/jobs/DEF") {
        return json({
          ...entry,
          shortcode: "DEF",
          title: "Sales Associate",
          description: "<p>Sell</p>",
        });
      }
      return new Response("Not Found", { status: 404 });
    };
    const opts = { fetchImpl };
    const target = { ...board, source: workableAdapter.source };
    const outcome = await workableAdapter.pollBoard(target, {
      ...opts,
      seenExternalIds: new Set(),
      shouldHydrate: (stub) => stub.title.includes("Engineer"),
    });
    // Sales Associate was rejected by Stage-A metadata and never fetched via v2.
    expect(requests).toEqual([v3, v3, v2]);
    expect(outcome.provesCoverage).toBe(true);
    const hydrated = outcome.postings.find((p) => p.externalId === "ABC");
    const skipped = outcome.postings.find((p) => p.externalId === "DEF");
    expect(hydrated).toMatchObject({
      externalId: "ABC",
      description: "Clean & join\n\nSQL & TypeScript",
      location: "Paris, France; Toronto, Canada",
      url: "https://apply.workable.com/Acme/j/ABC/",
      remotePolicy: "Remote",
      publishedAt: "2026-09-05T00:00:00.000Z",
    });
    expect(skipped).toMatchObject({
      externalId: "DEF",
      title: "Sales Associate",
      description: "",
    });

    requests.length = 0;
    const delta = await workableAdapter.pollBoard(target, {
      ...opts,
      mode: "delta",
      seenExternalIds: new Set(["ABC"]),
    });
    // Delta stopped after page 1 had zero unseen shortcodes and marked coverage false.
    expect(requests).toEqual([v3]);
    expect(delta.seenExternalIds).toEqual(["ABC"]);
    expect(delta.provesCoverage).toBe(false);

    const probe = await workableAdapter.probeListing("Acme", opts);
    expect(probe.listedCompany).toBeNull();
    expect(probe.postings.map(isNorthAmericaPosting)).toEqual([false, true]);
    const params = { boardToken: "Acme", externalId: "ABC" };
    expect(
      workableAdapter.parseUrl(new URL("https://apply.workable.com/Acme/j/ABC/apply/?from=site")),
    ).toEqual(params);
    expect(await workableAdapter.fetchPosting(params, opts)).toMatchObject({
      ...hydrated,
      company: "Acme",
    });
  });

  it("only resolves short links through a Workable redirect for the same job", async () => {
    const short = new URL("http://apply.workable.com/j/ABC/apply?ref=job");
    expect(workableAdapter.parseUrl(short)).toBeNull();
    const resolve = (location: string) =>
      resolveWorkableShortUrl(short, {
        fetchImpl: async (url, init) => {
          expect(url).toBe("https://apply.workable.com/j/ABC");
          expect(init?.redirect).toBe("manual");
          return new Response(null, { status: 301, headers: { location } });
        },
      });
    expect((await resolve("/Acme/j/ABC")).href).toBe("https://apply.workable.com/Acme/j/ABC");
    await expect(resolve("https://example.org/Acme/j/ABC")).rejects.toThrow(AtsRequestError);
    await expect(resolve("/Acme/j/OTHER")).rejects.toThrow(AtsRequestError);
  });
});

describe("Rippling", () => {
  it("fetches one role per UUID, retaining all locations and skipping stored details", async () => {
    const base = "https://ats.rippling.com/api/v1/board/Acme/jobs";
    const url = "https://ats.rippling.com/Acme/jobs/u-1";
    const params = { boardToken: "Acme", externalId: "u-1" };
    expect(ripplingAdapter.parseUrl(new URL(url))).toEqual(params);
    const row = { uuid: "u-1", name: "Software Engineer", url };
    const web = createFakeWeb({
      routes: {
        [base]: () =>
          json(
            ["Vancouver, BC", "Boston, MA"].map((label) => ({ ...row, workLocation: { label } })),
          ),
        [`${base}/u-1`]: () =>
          json({
            ...row,
            description: { company: "About us", role: "<p>Write code</p>" },
            createdOn: "2026-08-12T12:08:39-07:00",
          }),
      },
    });
    const target = { ...board, source: ripplingAdapter.source };
    const poll = (...ids: string[]) =>
      ripplingAdapter.pollBoard(target, { fetchImpl: web.fetch, seenExternalIds: new Set(ids) });
    expect((await poll()).postings).toMatchObject([
      {
        externalId: "u-1",
        url,
        location: "Vancouver, BC; Boston, MA",
        description: "Write code",
        publishedAt: "2026-08-12T19:08:39.000Z",
      },
    ]);
    expect((await poll("u-1")).seenExternalIds).toEqual(["u-1"]);
    expect(web.requests).toEqual([base, `${base}/u-1`, base]);
    expect(
      (await ripplingAdapter.probeListing("Acme", { fetchImpl: web.fetch })).postings.some(
        isNorthAmericaPosting,
      ),
    ).toBe(true);
    expect(await ripplingAdapter.fetchPosting(params, { fetchImpl: web.fetch })).toMatchObject({
      url,
      description: "Write code",
    });
  });

  it("keeps empty and failed details unreadable and drops gone details", async () => {
    const details: Record<string, Response> = {
      blank: json({ description: { role: "<p>&nbsp;</p>" } }),
      missing: new Response(null, { status: 410 }),
      failed: new Response(null, { status: 503 }),
    };
    const result = await ripplingAdapter.pollBoard(
      { ...board, source: "rippling" },
      {
        fetchImpl: async (input) =>
          details[String(input).split("/").at(-1) ?? ""] ??
          json(Object.keys(details).map((uuid) => ({ uuid, name: "Engineer" }))),
        seenExternalIds: new Set(),
      },
    );
    expect(result.unreadableExternalIds.sort()).toEqual(["blank", "failed"]);
    expect(result.postings).toEqual([]);
  });
});

describe("Gem", () => {
  const gemJob = {
    title: "Architect",
    extId: "am9icG9zdDqxzgwCiFICT9Rjx7q7vY_g",
    locations: [{ city: "Toronto", isoCountry: "CAN" }],
    job: { locationType: "HYBRID" },
  };
  const listing = { data: { oatsExternalJobPostings: { jobPostings: [gemJob] } } };
  const target = { ...board, source: gemAdapter.source };
  it("uses the public GraphQL operations and converts epoch seconds and ISO3 location codes", async () => {
    const params = { boardToken: "Acme", externalId: gemJob.extId };
    const url = `https://jobs.gem.com/Acme/${gemJob.extId}`;
    expect(gemAdapter.parseUrl(new URL(url))).toEqual(params);
    const operations: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      expect(input).toBe("https://jobs.gem.com/api/public/graphql");
      expect(init?.method).toBe("POST");
      const request = JSON.parse(String(init?.body));
      operations.push(request.operationName);
      expect(request.variables.boardId).toBe("Acme");
      if (request.operationName === "JobBoardList") return json(listing);
      expect(request.variables.extId).toBe(gemJob.extId);
      return json({
        data: {
          oatsExternalJobPosting: {
            ...gemJob,
            descriptionHtml: "<p>Build</p>",
            firstPublishedTsSec: 1704067200,
          },
        },
      });
    };
    const result = await gemAdapter.pollBoard(target, { fetchImpl, seenExternalIds: new Set() });
    expect(result.postings).toMatchObject([
      {
        url,
        description: "Build",
        location: "Toronto, CA",
        remotePolicy: "Hybrid",
        publishedAt: "2024-01-01T00:00:00.000Z",
      },
    ]);
    await gemAdapter.pollBoard(target, { fetchImpl, seenExternalIds: new Set([gemJob.extId]) });
    expect(operations).toEqual(["JobBoardList", "ExternalJobPostingQuery", "JobBoardList"]);
    expect((await gemAdapter.probeListing("Acme", { fetchImpl })).postings[0]?.countryCode).toBe(
      "CA",
    );
    expect(await gemAdapter.fetchPosting(params, { fetchImpl })).toEqual(result.postings[0]);
  });

  it("rejects partial GraphQL listings and keeps errored details unreadable", async () => {
    const errors = [{ message: "Partial response" }];
    const seenExternalIds = new Set<string>();
    await expect(
      gemAdapter.pollBoard(target, {
        fetchImpl: async () => json({ ...listing, errors }),
        seenExternalIds,
      }),
    ).rejects.toThrow(AtsRequestError);
    const result = await gemAdapter.pollBoard(target, {
      fetchImpl: async (_, init) =>
        json(
          String(init?.body).includes("JobBoardList")
            ? listing
            : { errors, data: { oatsExternalJobPosting: null } },
        ),
      seenExternalIds,
    });
    expect(result.unreadableExternalIds).toEqual([gemJob.extId]);
  });

  it("batches multiple Gem boards in one GraphQL POST while omitting errored aliases for fallback", async () => {
    expect(GEM_BATCH_SIZE).toBeGreaterThanOrEqual(10);
    const boardA = { ...target, boardToken: "Alpha" };
    const boardB = { ...target, boardToken: "Broken" };
    const requests: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const payload = JSON.parse(String(init?.body));
      requests.push(payload.operationName);
      return json({
        data: {
          b0: { jobPostings: [gemJob] },
          b1: null,
        },
        errors: [{ path: ["b1"], message: "Board not found" }],
      });
    };
    const outcomes = await pollGemBoardsBatch(
      [boardA, boardB],
      () => ({ fetchImpl, seenExternalIds: new Set([gemJob.extId]) }),
      { fetchImpl },
    );
    expect(requests).toEqual(["BatchJobBoardList"]);
    expect(outcomes.get(boardA)?.seenExternalIds).toEqual([gemJob.extId]);
    expect(outcomes.has(boardB)).toBe(false);
  });
});

describe("SmartRecruiters", () => {
  const target = { ...board, source: smartrecruitersAdapter.source };
  const first = `${smartBase}?limit=100&offset=0`;
  const next = `${smartBase}?limit=100&offset=100`;
  const page = {
    totalFound: 101,
    content: Array.from({ length: 100 }, (_, i) => ({ ...job, id: String(i + 1) })),
  };
  it.each(["101", "c6cb1b81-4a45-4a51-89b0-ef47adf97efa"])(
    "parses OneClick publication %s for its company",
    (externalId) => {
      const path = `/oneclick-ui/company/Acme/publication/${externalId}?dcr_ci=Acme`;
      expect(
        smartrecruitersAdapter.parseUrl(new URL(path, "https://jobs.smartrecruiters.com")),
      ).toEqual({ boardToken: "Acme", externalId });
      expect(
        smartrecruitersAdapter.parseUrl(new URL(path, "https://careers.smartrecruiters.com")),
      ).toEqual({ boardToken: "Acme", externalId });
      expect(
        smartrecruitersAdapter.parseUrl(
          new URL(
            `/oneclick-ui/company/Acme/publication/${externalId}/confirmation`,
            "https://jobs.smartrecruiters.com",
          ),
        ),
      ).toEqual({ boardToken: "Acme", externalId });
      expect(
        smartrecruitersAdapter.parseUrl(new URL(path, "https://jobs.smartrecruiters.com.invalid")),
      ).toBeNull();
    },
  );

  it("canonicalizes OneClick publication UUIDs to the numeric posting id on fetch", async () => {
    const uuid = "685bc2aa-84b4-489b-9bf1-273954bd45a9";
    const postingUrl = "https://jobs.smartrecruiters.com/Acme/101-data-engineer";
    const detail = {
      ...job,
      id: "101",
      uuid,
      company: { name: "Acme", identifier: "Acme" },
      postingUrl,
      jobAd: {
        sections: {
          jobDescription: { text: "<p>Build</p>" },
          qualifications: { text: "SQL" },
        },
      },
    };
    const web = createFakeWeb({
      routes: {
        [`${smartBase}/${uuid}`]: () => json(detail),
      },
    });
    expect(
      await smartrecruitersAdapter.fetchPosting(
        { boardToken: "Acme", externalId: uuid },
        { fetchImpl: web.fetch },
      ),
    ).toMatchObject({
      source: "smartrecruiters",
      externalId: "101",
      url: postingUrl,
    });

    await expect(
      smartrecruitersAdapter.fetchPosting(
        { boardToken: "Acme", externalId: uuid },
        {
          fetchImpl: async () => json({ ...detail, uuid: "00000000-0000-0000-0000-000000000000" }),
        },
      ),
    ).rejects.toThrow(AtsRequestError);

    await expect(
      smartrecruitersAdapter.fetchPosting(
        { boardToken: "Acme", externalId: uuid },
        {
          fetchImpl: async () =>
            json({ ...detail, company: { name: "Other", identifier: "Other" } }),
        },
      ),
    ).rejects.toThrow(AtsRequestError);
  });

  it("walks listing pages before hydrating, joining role sections and accepting job slugs", async () => {
    const postingUrl = "https://jobs.smartrecruiters.com/Acme/101-data-engineer";
    const params = { boardToken: "Acme", externalId: "101" };
    expect(smartrecruitersAdapter.parseUrl(new URL(postingUrl))).toEqual(params);
    expect(
      smartrecruitersAdapter.parseUrl(new URL("https://careers.smartrecruiters.com/Acme/")),
    ).toEqual({ boardToken: "Acme", externalId: null });
    const web = createFakeWeb({
      routes: {
        [first]: () => json(page),
        [next]: () => json({ totalFound: 101, content: [{ ...job, id: "101" }] }),
        [`${smartBase}/101`]: () =>
          json({
            ...job,
            postingUrl,
            jobAd: {
              sections: {
                companyDescription: { text: "About us" },
                jobDescription: { text: "<p>Build</p>" },
                qualifications: { text: "SQL" },
              },
            },
          }),
      },
    });
    const opts = { fetchImpl: web.fetch };
    const seenExternalIds = new Set(page.content.map((job) => job.id));
    const result = await smartrecruitersAdapter.pollBoard(target, { ...opts, seenExternalIds });
    expect(result.postings).toMatchObject([
      {
        externalId: "101",
        url: postingUrl,
        description: "Build\n\nSQL",
        location: "Toronto, CA",
        remotePolicy: "Hybrid",
      },
    ]);
    seenExternalIds.add("101");
    await smartrecruitersAdapter.pollBoard(target, { ...opts, seenExternalIds });
    expect(web.requests).toEqual([first, next, `${smartBase}/101`, first, next]);
    expect(
      (await smartrecruitersAdapter.probeListing("Acme", opts)).postings.some(
        isNorthAmericaPosting,
      ),
    ).toBe(true);
    expect(await smartrecruitersAdapter.fetchPosting(params, opts)).toEqual(result.postings[0]);
  });

  it("withholds coverage on incomplete pages and marks empty details unreadable", async () => {
    const seenExternalIds = new Set<string>();
    const fetchImpl: typeof fetch = async (input) =>
      json(input === first ? page : { totalFound: 101, content: [] });
    await expect(
      smartrecruitersAdapter.pollBoard(target, { fetchImpl, seenExternalIds }),
    ).rejects.toThrow(AtsRequestError);
    const result = await smartrecruitersAdapter.pollBoard(target, {
      seenExternalIds,
      fetchImpl: async (input) =>
        json(input === first ? { totalFound: 1, content: [{ ...job, id: "101" }] } : {}),
    });
    expect(result.unreadableExternalIds).toEqual(["101"]);
  });

  it("stops after page 1 in delta mode when all jobs on page 1 are already seen", async () => {
    const requests: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      requests.push(String(input));
      return json(page);
    };
    const seenExternalIds = new Set(page.content.map((entry) => entry.id));
    const outcome = await smartrecruitersAdapter.pollBoard(target, {
      fetchImpl,
      seenExternalIds,
      mode: "delta",
    });
    expect(requests).toEqual([first]);
    expect(outcome.provesCoverage).toBe(false);
    expect(outcome.seenExternalIds).toHaveLength(100);
  });
});
