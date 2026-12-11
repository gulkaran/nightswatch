import { expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { createFakeWeb } from "../harvest/test-web.js";
import { jazzhrAdapter, jobviteAdapter } from "./linked.js";

const ld = `<script type="application/ld+json">${JSON.stringify({
  "@type": "JobPosting",
  title: "Developer",
  description: "<p>Build &amp; test</p>",
  jobLocation: [
    { address: { addressLocality: "Toronto", addressRegion: "ON", addressCountry: "CA" } },
  ],
})}</script>`;

it.each([
  {
    adapter: jobviteAdapter,
    listing: "https://jobs.jobvite.com/acme/jobs",
    path: "/acme/job/a1",
    prefix: "https://jobs.jobvite.com",
    html: '<tr><td><a href="/acme/job/a1">Job</a></td><td class="jv-job-list-location">Toronto</td></tr>',
  },
  {
    adapter: jazzhrAdapter,
    listing: "https://acme.applytojob.com/apply",
    path: "/apply/a1",
    prefix: "https://acme.applytojob.com",
    html: '<li class="list-group-item"><a href="/apply/a1">Job</a><span><i class="fa-map-marker"></i>Toronto</span></li>',
  },
])(
  "$adapter.source probes locations and fetches only new jobs on the board",
  async ({ adapter, listing, path, prefix, html }) => {
    const url = prefix + path;
    const board = {
      source: adapter.source,
      boardToken: "acme",
      company: "Acme",
      companyLogoUrl: null,
    };
    const web = createFakeWeb({
      routes: {
        [listing]: () =>
          new Response(`<html>${html}<a href="${path}">duplicate</a><a href="https://example.com${path}">foreign</a>
      <a href="${path}2">Broken</a><a href="${path}3">Removed</a></html>`),
        [url]: () => new Response(ld),
        [`${url}2`]: () => new Response("<html>Unable to load</html>"),
        [`${url}3`]: () => new Response(null, { status: 410 }),
      },
    });
    const opts = { fetchImpl: web.fetch };
    expect((await adapter.probeListing("acme", opts)).postings.some(isNorthAmericaPosting)).toBe(
      true,
    );
    expect(web.requests).toEqual([listing]);
    const result = await adapter.pollBoard(board, { ...opts, seenExternalIds: new Set() });
    expect(result.postings).toMatchObject([
      {
        title: "Developer",
        externalId: "a1",
        url,
        description: "Build & test",
        location: "Toronto, ON, Canada",
      },
    ]);
    expect(result.unreadableExternalIds).toEqual(["a12"]);
    expect(adapter.parseUrl(new URL(url))).toEqual({ boardToken: "acme", externalId: "a1" });
    expect(await adapter.fetchPosting({ ...board, externalId: "a1" }, opts)).toEqual(
      result.postings[0],
    );
    web.requests.length = 0;
    const repeat = await adapter.pollBoard(board, { ...opts, seenExternalIds: new Set(["a1"]) });
    expect(repeat.seenExternalIds).toEqual(["a1"]);
    expect(web.requests).toEqual([listing, `${url}2`, `${url}3`]);
  },
);

it("reads JazzHR's rendered job only when the page belongs to the requested job", async () => {
  const fetchImpl: typeof fetch = async () =>
    new Response(`<body class="job-code">
    <div class="job-header"><h2>Analyst</h2><span title="Location">Boston</span></div>
    <div id="job-description"><div>Write SQL.</div><p>Review queries.</p></div></body>`);
  const paste = (externalId: string) =>
    jazzhrAdapter.fetchPosting({ boardToken: "acme", externalId }, { fetchImpl });
  await expect(paste("code")).resolves.toMatchObject({
    title: "Analyst",
    description: "Write SQL.\n\nReview queries.",
    location: "Boston",
  });
  await expect(paste("other")).rejects.toThrow();
});
