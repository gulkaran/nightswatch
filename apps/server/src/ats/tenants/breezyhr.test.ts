import { expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { createFakeWeb, cutResponse, json } from "../harvest/test-web.js";
import { breezyhrAdapter as adapter } from "./breezyhr.js";

const board = {
  source: adapter.source,
  boardToken: "acme-inc",
  company: "Acme",
  companyLogoUrl: null,
};
const root = "https://acme-inc.breezy.hr";
const list = `${root}/json`;
const location = { name: "Berlin, DE", country: { id: "DE" }, is_remote: true };
function job(id: string) {
  return {
    id,
    name: "Engineer",
    url: `${root}/p/${id}-engineer`,
    company: { name: "Acme", friendly_id: "acme-inc" },
    location,
    locations: [
      location,
      {
        name: "Toronto, ON",
        country: { id: "CA" },
        is_remote: true,
        remote_details: { value: "hybrid" },
      },
    ],
    salary: "$90,000 / year",
    published_date: "2026-06-01T12:34:00Z",
  };
}
const first = job("1234ab56cd78");
const second = job("22222222222201");
function page(url: string, body = "<p>Build &amp; test</p>") {
  return new Response(
    `<link rel="canonical" href="${url}"><div class="position-description"><div class="description">${body}</div></div>`,
  );
}

it("matches bare IDs, slugs and apply URLs to the same Breezy HR job", () => {
  expect(adapter.parseUrl(new URL(root))).toEqual({
    boardToken: board.boardToken,
    externalId: null,
  });
  expect(adapter.parseUrl(new URL(second.url))?.externalId).toBe(second.id);
  expect(adapter.parseUrl(new URL("https://assets-cdn.breezy.hr/"))).toBeNull();
  for (const suffix of ["", "-old-name", "-engineer/apply/?src=ref"])
    expect(adapter.parseUrl(new URL(`${root}/p/${first.id}${suffix}`))).toEqual({
      boardToken: board.boardToken,
      externalId: first.id,
    });
  for (const path of ["/json", "/p/1234", "/p/aaaaaaaaaaaaaaa", `/p/${first.id}/admin`])
    expect(adapter.parseUrl(new URL(root + path))).toBeNull();
});

it("probes all locations, skips known jobs, and returns matching poll and paste results", async () => {
  const web = createFakeWeb({
    routes: {
      [list]: () => json([first, second]),
      [first.url]: () => page(first.url),
    },
  });
  const options = { fetchImpl: web.fetch };
  const probe = await adapter.probeListing(board.boardToken, options);
  expect(probe.listedCompany).toBe("Acme");
  expect(probe.postings.map(isNorthAmericaPosting)).toEqual([false, true, false, true]);
  const result = await adapter.pollBoard(board, {
    ...options,
    seenExternalIds: new Set([second.id]),
  });
  expect(web.requests).toEqual([list, list, first.url]);
  expect(result.seenExternalIds).toEqual([second.id]);
  expect(result.seenPublishedAt.get(second.id)).toBe("2026-06-01T12:34:00.000Z");
  const pasted = await adapter.fetchPosting(
    {
      boardToken: board.boardToken,
      externalId: first.id,
      postingUrl: new URL(`${first.url}/apply`),
    },
    options,
  );
  expect(pasted).toMatchObject({
    externalId: first.id,
    company: "Acme",
    url: first.url,
    description: "Build & test",
    location: "Berlin, DE; Toronto, ON",
    remotePolicy: "Hybrid",
    salaryRange: first.salary,
    publishedAt: "2026-06-01T12:34:00.000Z",
  });
  expect(result.postings).toEqual([pasted]);
  await expect(
    adapter.fetchPosting({ ...board, externalId: "bbbbbbbbbbbb" }, options),
  ).rejects.toBeInstanceOf(AtsJobNotFoundError);
});

it.each([
  () => json([first], 206),
  () => Response.json([first], { headers: { "x-total-count": "2" } }),
  () => Response.json([first], { headers: { link: '</json?page=2>; rel="next"' } }),
  () => cutResponse("["),
  () => json([first, first]),
  () => json([first, { ...second, url: first.url }]),
  () => json([first, { ...second, url: second.url.replace("acme-inc", "other") }]),
  () => json([first, { ...second, id: "bad" }]),
  () => json({ jobs: [first] }),
])("rejects partial and invalid Breezy HR feeds before hydration", async (route) => {
  const web = createFakeWeb({ routes: { [list]: route } });
  await expect(
    adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds: new Set() }),
  ).rejects.toBeInstanceOf(AtsRequestError);
  expect(web.requests).toEqual([list]);
});

it("keeps empty and mismatched details unreadable while dropping 404s", async () => {
  const web = createFakeWeb({
    routes: {
      [list]: () => json([first, second, job("cccccccccccc")]),
      [first.url]: () => page(second.url),
      [second.url]: () => page(second.url, "<br>"),
    },
  });
  const result = await adapter.pollBoard(board, {
    fetchImpl: web.fetch,
    seenExternalIds: new Set(),
  });
  expect(result.postings).toEqual([]);
  expect(result.unreadableExternalIds.sort()).toEqual([first.id, second.id]);
});

it("rejects malformed Breezy HR hosts and tokens before requests", async () => {
  const web = createFakeWeb({});
  for (const boardToken of [
    "app",
    "api",
    "acme.",
    "bad-",
    "-bad",
    "acme.test",
    "acme@other",
    "example.com/",
  ]) {
    await expect(adapter.probeListing(boardToken, { fetchImpl: web.fetch })).rejects.toThrow();
    await expect(
      adapter.fetchPosting({ boardToken, externalId: first.id }, { fetchImpl: web.fetch }),
    ).rejects.toThrow();
  }
  for (const url of [
    "ftp://acme.breezy.hr",
    "https://user@acme.breezy.hr",
    "https://www.breezy.hr",
    "https://acme.breezy.hr:123",
  ])
    expect(adapter.parseUrl(new URL(url))).toBeNull();
  expect(web.requests).toEqual([]);
});

it("honors HTTP 304 Not Modified on Breezy HR feeds", async () => {
  const fetchImpl: typeof fetch = async (_input, init) => {
    const etag = new Headers(init?.headers).get("if-none-match");
    if (etag === '"breezy-1"') {
      return new Response(null, { status: 304, headers: { ETag: '"breezy-1"' } });
    }
    return new Response(JSON.stringify([first]), {
      status: 200,
      headers: { "Content-Type": "application/json", ETag: '"breezy-1"' },
    });
  };
  const firstPoll = await adapter.pollBoard(board, {
    fetchImpl,
    seenExternalIds: new Set([first.id]),
  });
  expect(firstPoll.etag).toBe('"breezy-1"');
  const secondPoll = await adapter.pollBoard(board, {
    fetchImpl,
    seenExternalIds: new Set([first.id]),
    conditional: { etag: firstPoll.etag },
  });
  expect(secondPoll.notModified).toBe(true);
});
