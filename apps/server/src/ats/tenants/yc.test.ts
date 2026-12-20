import { describe, expect, it } from "vitest";
import { boardFromRequest } from "../../boards/manual.js";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { cdxUrlPattern, sweepCommonCrawl } from "../harvest/commoncrawl.js";
import { BOARD_PROBERS } from "../harvest/probers.js";
import { TEST_SNAPSHOTS, cdxLines, createFakeWeb } from "../harvest/test-web.js";
import { SOURCE_ADAPTERS, fetchPostingByUrl } from "../registry.js";
import { ycAdapter as adapter, resolveYcJobUrl } from "./yc.js";

const board = { source: "yc", boardToken: "acme", company: "Acme", companyLogoUrl: null } as const;
const company = { name: "Acme & Co.", slug: "acme" };
const origin = "https://www.ycombinator.com";
const root = `${origin}/companies/acme/jobs`;
const short = "https://www.workatastartup.com/jobs/128717";
const job = {
  id: 128717,
  url: "/companies/acme/jobs/KyvNaIJ-growth-marketer",
  title: "Growth Marketer",
  location: "Remote (US)",
  salaryRange: "$100K - $150K",
  createdAt: "10 days",
  description: "## The role\n\nBuild & test",
};
const url = origin + job.url;
const other = {
  ...job,
  id: 42,
  url: "/companies/acme/jobs/kfcD8ptiE-engineer",
  location: "Remote (GB)",
};

function page(component: string, props: unknown) {
  const data = JSON.stringify({ component, props })
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;");
  return `<div data-page="${data}"></div>`;
}
function listing(jobPostings: unknown[]) {
  return page("WaasShowJobsPage", { company, jobPostings, relatedJobs: [other] });
}
const detail = `${page("WaasShowJobPage", { company, job })}<script type="application/ld+json">${JSON.stringify(
  {
    "@type": "JobPosting",
    title: job.title,
    datePosted: "2026-12-08T15:16:38Z",
    description: "<h2>The role</h2><p>Build &amp; test</p>",
  },
)}</script>`;
const startup = page("jobs/public/pages/JobDetailV2Page", { job, company });

describe("YC Work at a Startup", () => {
  it("discovers company pages on both hosts and keeps the case-sensitive job code across title edits", () => {
    expect(adapter.crawlPatterns.map(cdxUrlPattern)).toEqual(
      expect.arrayContaining(["ycombinator.com/*", "workatastartup.com/*"]),
    );
    for (const href of [
      root,
      "https://workatastartup.com/companies/acme/",
      "https://ycombinator.com/companies/acme",
    ]) {
      expect(adapter.parseUrl(new URL(href))).toEqual({ boardToken: "acme", externalId: null });
    }
    for (const href of [url, `${root}/KyvNaIJ`, `${root}/KyvNaIJ-old-title/?ref=home`]) {
      expect(adapter.parseUrl(new URL(href))).toEqual({
        boardToken: "acme",
        externalId: "KyvNaIJ",
      });
    }
    expect(adapter.parseUrl(new URL(origin + other.url))?.externalId).toBe("kfcD8ptiE");
    for (const href of [
      short,
      `${origin}/companies`,
      `${origin}/companies/acme/news`,
      `${origin}/companies/123`,
      `${origin}/jobs/engineering`,
      `${root}/KyvNaIJ/apply`,
      "https://www.ycombinator.com.invalid/companies/acme",
      "https://me@workatastartup.com/companies/acme",
    ]) {
      expect(adapter.parseUrl(new URL(href))).toBeNull();
    }
  });

  it("discovers company tokens from Common Crawl and ignores tenantless job links", async () => {
    const prober = BOARD_PROBERS.yc;
    const web = createFakeWeb({
      cdx: {
        [TEST_SNAPSHOTS[0]]: {
          "ycombinator.com/*": [cdxLines([url, root, `${origin}/jobs/engineering`])],
          "workatastartup.com/*": [
            cdxLines([short, "https://www.workatastartup.com/companies/tools"]),
          ],
        },
      },
    });
    const tokens = new Set<string>();
    for (const pattern of prober.crawlPatterns) {
      const result = await sweepCommonCrawl(pattern, prober.boardTokenFromUrl, {
        fetchImpl: web.fetch,
        snapshotCount: 1,
        retryDelaysMs: [],
      });
      for (const token of result.tokens) tokens.add(token);
    }
    expect(tokens).toEqual(new Set(["acme", "tools"]));
  });

  it("adds a board from a numeric Work at a Startup link without loading every posting", async () => {
    const web = createFakeWeb({ routes: { [short]: () => new Response(startup) } });
    expect(await boardFromRequest({ url: short }, { fetchImpl: web.fetch })).toEqual({
      source: "yc",
      boardToken: "acme",
    });
    expect(web.requests).toEqual([short]);
  });

  it("resolves a numeric posting by tenant and ID before paste, with the same result as polling", async () => {
    const web = createFakeWeb({
      routes: {
        [short]: () => new Response(startup),
        [root]: () => new Response(listing([other, job, job])),
        [url]: () => new Response(detail),
      },
    });
    const options = {
      fetchImpl: (async (input, init) => {
        expect(new Headers(init?.headers).get("accept")).toBe("text/html");
        return web.fetch(input, init);
      }) satisfies typeof fetch,
    };
    const { posting: pasted, board: found } = await fetchPostingByUrl(`${short}?source=yc`, {
      ...options,
      findBoard: (source, token) => (source === "yc" && token === "acme" ? board : null),
    });
    expect(found).toEqual(board);
    expect(web.requests).toEqual([short, root, url]);
    expect(pasted).toMatchObject({
      source: "yc",
      company: company.name,
      title: job.title,
      url,
      externalId: "acme:KyvNaIJ",
      location: "Remote (US)",
      remotePolicy: "Remote",
      salaryRange: "$100K - $150K",
      description: "The role\n\nBuild & test",
      publishedAt: "2026-12-08T15:16:38.000Z",
    });
    web.requests.length = 0;
    const poll = await SOURCE_ADAPTERS.yc.pollBoard(board, {
      ...options,
      seenExternalIds: new Set(["acme:kfcD8ptiE"]),
    });
    expect(poll).toMatchObject({
      completedCleanly: true,
      postings: [pasted],
      seenExternalIds: ["acme:kfcD8ptiE"],
      unreadableExternalIds: [],
    });
    expect(web.requests).toEqual([root, url]);
  });

  it("only resolves trusted numeric links and refuses a missing or mismatched job", async () => {
    const web = createFakeWeb({
      routes: {
        [short]: () => new Response(startup),
        [root]: () => new Response(listing([other])),
      },
    });
    const options = { fetchImpl: web.fetch };
    for (const href of [
      url,
      "https://workatastartup.com.invalid/jobs/128717",
      "https://workatastartup.com/jobs/128717/other",
    ]) {
      expect((await resolveYcJobUrl(new URL(href), options)).href).toBe(href);
    }
    expect(web.requests).toEqual([]);
    await expect(resolveYcJobUrl(new URL(short), options)).rejects.toThrow(AtsJobNotFoundError);
    await expect(
      resolveYcJobUrl(new URL(short), {
        fetchImpl: async () =>
          new Response(page("jobs/public/pages/JobDetailV2Page", { company, job: other })),
      }),
    ).rejects.toThrow(AtsRequestError);
  });

  it("probes listing locations without treating country-restricted remote jobs as worldwide", async () => {
    const rows = [
      "Remote",
      "Remote (US)",
      "Remote (CA)",
      "Toronto, ON, CA",
      "DE / GB / Remote (DE; GB)",
      "Remote (AU)",
      "Hybrid (UK)",
    ];
    const web = createFakeWeb({
      routes: {
        [root]: () => new Response(listing(rows.map((location) => ({ ...job, location })))),
      },
    });
    const result = await adapter.probeListing("acme", { fetchImpl: web.fetch });
    expect(result.listedCompany).toBe(company.name);
    expect(result.postings.map(isNorthAmericaPosting)).toEqual([
      true,
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(web.requests).toEqual([root]);
  });

  it("accepts an explicitly empty listing and ignores related jobs", async () => {
    expect(
      await adapter.pollBoard(board, {
        fetchImpl: async () => new Response(listing([])),
        seenExternalIds: new Set(),
      }),
    ).toMatchObject({ completedCleanly: true, postings: [], unreadableExternalIds: [] });
  });

  it("rejects partial or foreign listings before they can establish coverage", async () => {
    for (const html of [
      "<html>Sign in</html>",
      '<div data-page="{broken}">',
      page("WaasShowJobsPage", { company }),
      page("WaasShowJobsPage", { company: { ...company, slug: "other" }, jobPostings: [] }),
      listing([job, {}]),
      listing([job, { ...other, url: other.url.replace("acme", "elsewhere") }]),
    ]) {
      await expect(
        adapter.pollBoard(board, {
          fetchImpl: async () => new Response(html),
          seenExternalIds: new Set(),
        }),
      ).rejects.toThrow(AtsRequestError);
    }
  });

  it("protects unreadable IDs on wrong or empty details, dropping only confirmed gone jobs", async () => {
    for (const response of [
      new Response(page("WaasShowJobPage", { company, job: other })),
      new Response(page("WaasShowJobPage", { company, job: { ...job, description: " " } })),
      new Response(null, { status: 503 }),
    ]) {
      const web = createFakeWeb({
        routes: {
          [root]: () => new Response(listing([job, other])),
          [url]: () => response,
          [origin + other.url]: () => new Response(null, { status: 410 }),
        },
      });
      expect(
        await adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds: new Set() }),
      ).toMatchObject({ postings: [], unreadableExternalIds: ["KyvNaIJ"] });
    }
  });
});
