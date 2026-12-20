import { expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { createFakeWeb, json } from "../harvest/test-web.js";
import { pinpointAdapter as adapter } from "./pinpoint.js";

const board = {
  source: adapter.source,
  boardToken: "acme",
  company: "Acme & Co",
  companyLogoUrl: null,
};
const id = "1a979aed-0158-4d98-9470-18edf0bce6e7";
const other = "0b5947f1-9384-4fde-a7f2-095b46b66be6";
const params = { boardToken: board.boardToken, externalId: id };
const base = "https://acme.pinpointhq.com";
const feed = `${base}/postings.json`;
const rss = `${base}/jobs.rss`;
const url = `${base}/en/postings/${id}`;
const row = {
  job: { id: "12" },
  title: "Engineer",
  url,
  location: { name: "Toronto, ON" },
  workplace_type: "hybrid",
  compensation: "$90,000 / year",
  compensation_visible: true,
  description: "<div>Code &amp; test</div>",
  key_responsibilities_header: "Tasks",
  key_responsibilities: "<p>Write code.</p>",
  skills_knowledge_expertise_header: "Required",
  skills_knowledge_expertise: "TypeScript",
  benefits: "Vacation",
};
const second = { ...row, url: `${base}/postings/${other}`, location: { name: "Paris, France" } };
const xml = `<rss><channel><title>Careers at Acme &amp; Co</title>
  <item><guid>${base}/jobs/12</guid><pubDate>Sat, 16 May 2026 01:09:31 +0100</pubDate></item></channel></rss>`;

it("preserves separate posting UUIDs for one job, including localized application links", async () => {
  for (const path of ["/", "/en", "/fr-CA/jobs/", "/postings"]) {
    expect(adapter.parseUrl(new URL(path, base))).toEqual({ ...params, externalId: null });
  }
  for (const path of [
    url,
    `/postings/${id}`,
    `/fr-CA/postings/${id}/applications/new?utm_source=mail`,
  ]) {
    expect(adapter.parseUrl(new URL(path, base))).toEqual(params);
  }
  const web = createFakeWeb({
    routes: { [feed]: () => json({ data: [row, second] }), [rss]: () => new Response(xml) },
  });
  const opts = { fetchImpl: web.fetch };
  const probe = await adapter.probeListing(board.boardToken, opts);
  expect(probe.postings.map(isNorthAmericaPosting)).toEqual([true, false]);
  expect(web.requests).toEqual([feed]);
  expect(await adapter.resolveCompany?.(board.boardToken, opts)).toBe(board.company);
  const outcome = await adapter.pollBoard(board, { ...opts, seenExternalIds: new Set([other]) });
  expect(outcome).toMatchObject({
    completedCleanly: true,
    seenExternalIds: [other],
    unreadableExternalIds: [],
    postings: [
      {
        url,
        externalId: id,
        title: row.title,
        company: board.company,
        location: "Toronto, ON",
        remotePolicy: "Hybrid",
        description: "Code & test\n\nTasks\n\nWrite code.\n\nRequired\n\nTypeScript\n\nVacation",
        salaryRange: row.compensation,
        publishedAt: "2026-05-16T00:09:31.000Z",
      },
    ],
  });
  expect(await adapter.fetchPosting(params, opts)).toEqual(outcome.postings[0]);
  web.requests.length = 0;
  const seen = await adapter.pollBoard(board, { ...opts, seenExternalIds: new Set([id, other]) });
  expect(seen.seenExternalIds).toEqual([id, other]);
  expect(web.requests).toEqual([feed]);
});

it("keeps a missing RSS feed separate from the authoritative listing and retries empty bodies", async () => {
  const web = createFakeWeb({
    routes: {
      [feed]: () =>
        json({
          data: [
            { ...row, compensation_visible: false },
            { title: "Empty", url: second.url, description: "<div></div>" },
          ],
        }),
    },
  });
  const outcome = await adapter.pollBoard(board, {
    fetchImpl: web.fetch,
    seenExternalIds: new Set(),
  });
  expect(outcome).toMatchObject({
    completedCleanly: true,
    postings: [{ externalId: id, salaryRange: null, publishedAt: null }],
    unreadableExternalIds: [other],
  });
});

it.each([
  { data: [row, {}] },
  { data: [row, row] },
  { data: [row], next: "page2" },
  { data: [row, { ...second, url: second.url.replace("acme", "another") }] },
])("rejects a broken or partial feed instead of inferring closures", async (payload) => {
  const web = createFakeWeb({ routes: { [feed]: () => json(payload) } });
  await expect(
    adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds: new Set() }),
  ).rejects.toThrow(AtsRequestError);
});

it("accepts a proven empty board and reports missing postings", async () => {
  const web = createFakeWeb({ routes: { [feed]: () => json({ data: [] }) } });
  const opts = { fetchImpl: web.fetch };
  expect(await adapter.pollBoard(board, { ...opts, seenExternalIds: new Set() })).toMatchObject({
    completedCleanly: true,
    postings: [],
  });
  await expect(adapter.fetchPosting(params, opts)).rejects.toThrow(AtsJobNotFoundError);
});

it("rejects invalid hosts, IDs and paths before requesting the tenant", async () => {
  for (const value of [
    "https://developers.pinpointhq.com",
    "https://a.b.pinpointhq.com",
    `${base}.test`,
    `${base}:9000`,
    `${base}/robots.txt`,
    `${base}/postings/not-a-uuid`,
    `${url}/other`,
    "https://user@acme.pinpointhq.com",
  ]) {
    expect(adapter.parseUrl(new URL(value))).toBeNull();
  }
  const web = createFakeWeb({});
  const opts = { fetchImpl: web.fetch };
  for (const name of ["a.b", "@evil.test/", "-acme", "a".repeat(64), "foo%2fbar", "acme#"]) {
    await expect(adapter.probeListing(name, opts)).rejects.toThrow();
  }
  await expect(adapter.fetchPosting({ ...params, externalId: "../wrong" }, opts)).rejects.toThrow();
  expect(web.requests).toEqual([]);
});

it("rejects partial HTTP responses even when they contain a valid feed", async () => {
  const partialResponses: ResponseInit[] = [
    { status: 206 },
    { headers: { "Content-Range": "items 0-0/2" } },
    { headers: { Link: '<page2>; rel="next"' } },
    { headers: { "X-Total-Count": "2" } },
  ];
  for (const init of partialResponses) {
    const web = createFakeWeb({ routes: { [feed]: () => Response.json({ data: [row] }, init) } });
    await expect(
      adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds: new Set() }),
    ).rejects.toThrow(AtsRequestError);
  }
});

it("uses structured location restrictions when the remote label omits the country", async () => {
  const remote = {
    ...row,
    workplace_type: "remote",
    location: { name: "Home based", city: "Reading", province: "United Kingdom" },
  };
  const probe = await adapter.probeListing("acme", {
    fetchImpl: async () => json({ data: [remote] }),
  });
  expect(probe.postings.map(isNorthAmericaPosting)).toEqual([false]);
});
