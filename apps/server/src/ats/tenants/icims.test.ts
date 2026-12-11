import { describe, expect, it } from "vitest";
import { classifyPollError } from "../../boards/health.js";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { createFakeWeb } from "../harvest/test-web.js";
import { icimsAdapter as adapter } from "./icims.js";

const board = {
  source: "icims",
  boardToken: "acme",
  company: "Acme",
  companyLogoUrl: null,
} as const;
const origin = "https://careers-acme.icims.com";
const root = `${origin}/sitemap.xml`;
const link = `${origin}/jobs/123/engineer/job`;
const iframe = `${link}?in_iframe=1`;
const sitemap = (...urls: string[]) =>
  `<urlset>${urls.map((url) => `<url><loc>${url}</loc></url>`).join("")}</urlset>`;
const index = (...urls: string[]) =>
  `<sitemapindex>${urls.map((url) => `<sitemap><loc>${url}</loc></sitemap>`).join("")}</sitemapindex>`;
const detail = `<script type="application/ld+json">${JSON.stringify({
  "@type": "JobPosting",
  title: "Engineer",
  description: "&lt;p&gt;Build &amp; test&lt;/p&gt;",
  hiringOrganization: { name: "Acme Inc." },
  jobLocation: [
    { address: { addressLocality: "Toronto", addressRegion: "ON", addressCountry: "CA" } },
  ],
})}</script>`;

describe("iCIMS", () => {
  it("uses a slug on classic hosts and preserves other tenant hosts", () => {
    expect(adapter.parseUrl(new URL(link))).toEqual({ boardToken: "acme", externalId: "123" });
    expect(adapter.parseUrl(new URL(`${origin}/jobs/search`))).toEqual({
      boardToken: "acme",
      externalId: null,
    });
    expect(
      adapter.parseUrl(new URL("https://jobs-acme.icims.com/careers-home/jobs/456?lang=en")),
    ).toEqual({ boardToken: "jobs-acme.icims.com", externalId: "456" });
    expect(
      adapter.parseUrl(new URL("https://careers-acme.icims.com.example.com/jobs/123")),
    ).toBeNull();
  });

  it("probes a sitemap via its first NA detail, pastes the same job, then skips seen IDs", async () => {
    const web = createFakeWeb({
      routes: {
        [root]: () =>
          new Response(sitemap(`${origin}/jobs/search`, link, link, `${origin}/jobs/124/job`)),
        [iframe]: () => new Response(detail),
      },
    });
    const options = { fetchImpl: web.fetch };
    const probe = await adapter.probeListing("acme", options);
    expect(probe.listedCompany).toBe("Acme Inc.");
    expect(probe.postings.some(isNorthAmericaPosting)).toBe(true);
    expect(web.requests).toEqual([root, iframe]);
    const posting = await adapter.fetchPosting(
      { boardToken: "acme", externalId: "123", postingUrl: new URL(`${link}?source=site`) },
      options,
    );
    expect(posting).toMatchObject({
      externalId: "123",
      url: link,
      company: "Acme Inc.",
      title: "Engineer",
      description: "Build & test",
      location: "Toronto, ON, Canada",
    });
    web.requests.length = 0;
    const outcome = await adapter.pollBoard(board, {
      ...options,
      seenExternalIds: new Set(["123", "124"]),
    });
    expect(outcome.seenExternalIds).toEqual(["123", "124"]);
    expect(web.requests).toEqual([root]);
  });

  it("merges child sitemaps, hydrates the two URL forms, and keeps unreadable IDs", async () => {
    const home = `${origin}/jobs/456?lang=en`;
    const web = createFakeWeb({
      routes: {
        [root]: () => new Response(index(`${origin}/one.xml`, `${origin}/two.xml`)),
        [`${origin}/one.xml`]: () => new Response(sitemap(link, home)),
        [`${origin}/two.xml`]: () =>
          new Response(
            sitemap(home, `${origin}/jobs/1/job`, `${origin}/jobs/2/job`, `${origin}/jobs/3/job`),
          ),
        [iframe]: () => new Response(detail),
        [`${origin}/careers-home/jobs/456?in_iframe=1`]: () => new Response(detail),
        [`${origin}/jobs/1/job?in_iframe=1`]: () => new Response(""),
        [`${origin}/jobs/2/job?in_iframe=1`]: () => new Response(null, { status: 503 }),
        [`${origin}/jobs/3/job?in_iframe=1`]: () => new Response(null, { status: 410 }),
      },
    });
    const outcome = await adapter.pollBoard(board, {
      fetchImpl: web.fetch,
      seenExternalIds: new Set(),
    });
    expect(outcome.postings.map((job) => job.url).sort()).toEqual([link, home]);
    expect(outcome.unreadableExternalIds.sort()).toEqual(["1", "2"]);
    expect(web.requests).toHaveLength(8);
  });

  it.each([
    new Response(null, { status: 503 }),
    new Response(null, { status: 404 }),
    new Response("<urlset><url>"),
    new Response("<urlset><url></url></urlset>"),
  ])("rejects an incomplete child sitemap", async (res) => {
    const web = createFakeWeb({
      routes: {
        [root]: () => new Response(index(`${origin}/one.xml`, `${origin}/two.xml`)),
        [`${origin}/one.xml`]: () => new Response(sitemap(link)),
        [`${origin}/two.xml`]: () => res,
      },
    });
    const poll = adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds: new Set() });
    await expect(poll.catch(classifyPollError)).resolves.toMatchObject({ kind: "transient" });
    expect(web.requests).not.toContain(iframe);
  });

  it("never requests a manually supplied foreign host or an off-board sitemap URL", async () => {
    const web = createFakeWeb({
      routes: { [root]: () => new Response(index("https://example.com/page.xml")) },
    });
    const options = { fetchImpl: web.fetch };
    await expect(adapter.probeListing("example.com", options)).rejects.toThrow();
    await expect(adapter.probeListing("acme", options)).rejects.toThrow();
    expect(web.requests).toEqual([root]);
  });
});
