import { expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { createFakeWeb, json } from "../harvest/test-web.js";
import { bamboohrAdapter as adapter } from "./bamboohr.js";

const board = { source: adapter.source, boardToken: "acme", company: "Acme", companyLogoUrl: null };
const root = "https://acme.bamboohr.com";
const careers = `${root}/careers`;
const list = `${careers}/list`;
const opening = {
  id: "42",
  jobOpeningName: "Designer",
  locationType: "1",
  atsLocation: { city: "Toronto", state: "Ontario", country: "Canada" },
  location: { city: null, state: null },
};
const job = {
  ...opening,
  jobOpeningShareUrl: "https://Acme.bamboohr.com/careers/42",
  jobOpeningStatus: "Open",
  description: "<p>Plan &amp; design.</p>",
  datePosted: "2026-07-10",
  compensation: "$100k",
};

it("parses BambooHR board and posting links while excluding internal routes", () => {
  for (const path of ["/", "/careers/", "/jobs"])
    expect(adapter.parseUrl(new URL(root + path))).toEqual({
      boardToken: "acme",
      externalId: null,
    });
  for (const path of ["/careers/42/?source=job", "/jobs/view.php?id=42"])
    expect(adapter.parseUrl(new URL(root + path))).toEqual({
      boardToken: "acme",
      externalId: "42",
    });
  for (const path of [
    "/login",
    "/careers/list",
    "/careers/42/detail",
    "/careers/00",
    "/jobs/view.php?id=../",
  ])
    expect(adapter.parseUrl(new URL(root + path))).toBeNull();
});

it("probes without details, resolves the storefront name and hydrates only new IDs", async () => {
  const web = createFakeWeb({
    routes: {
      [list]: () =>
        json({
          meta: { totalCount: 2 },
          result: [
            opening,
            {
              id: "43",
              jobOpeningName: "Analyst",
              location: { city: "Tacoma", state: "Washington" },
            },
          ],
        }),
      [careers]: () => new Response('<meta property="og:site_name" content="Acme"/>'),
      [`${careers}/42/detail`]: () => json({ result: { jobOpening: job } }),
    },
  });
  const options = { fetchImpl: web.fetch };
  const probe = await adapter.probeListing("acme", options);
  expect(probe.postings.map(isNorthAmericaPosting)).toEqual([true, true]);
  expect(probe.postings[0]?.remote).toBe(true);
  const result = await adapter.pollBoard(board, { ...options, seenExternalIds: new Set(["43"]) });
  expect(web.requests).toEqual([list, list, `${careers}/42/detail`]);
  expect(result.seenExternalIds).toEqual(["43"]);
  const pasted = await adapter.fetchPosting({ boardToken: "acme", externalId: "42" }, options);
  expect(web.requests.at(-1)).toBe(careers);
  expect(pasted).toMatchObject({
    externalId: "42",
    company: "Acme",
    url: `${careers}/42`,
    description: "Plan & design.",
    location: "Toronto, Ontario, Canada",
    remotePolicy: "Remote",
    salaryRange: "$100k",
    publishedAt: "2026-07-10T00:00:00.000Z",
  });
  expect(result.postings).toEqual([pasted]);
});

it.each([
  { meta: { totalCount: 2 }, result: [opening] },
  { meta: { totalCount: 2 }, result: [opening, opening] },
  { meta: { totalCount: 2 }, result: [opening, { ...opening, id: "../" }] },
  { result: [] },
])("refuses incomplete or unrecognizable BambooHR listings", async (payload) => {
  const web = createFakeWeb({ routes: { [list]: () => json(payload) } });
  await expect(
    adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds: new Set() }),
  ).rejects.toBeInstanceOf(AtsRequestError);
  expect(web.requests).toEqual([list]);
});

it("rejects a partial BambooHR response even when the page count matches", async () => {
  const web = createFakeWeb({
    routes: { [list]: () => json({ meta: { totalCount: 1 }, result: [opening] }, 206) },
  });
  await expect(
    adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds: new Set() }),
  ).rejects.toBeInstanceOf(AtsRequestError);
});

it("distinguishes closed jobs from malformed details and wrong identities", async () => {
  const jobs = ["42", "43", "44", "45"].map((id) => ({ ...opening, id }));
  const web = createFakeWeb({
    routes: {
      [list]: () => json({ meta: { totalCount: jobs.length }, result: jobs }),
      [`${careers}/42/detail`]: () =>
        json({ result: { jobOpening: { ...job, jobOpeningStatus: "Closed" } } }),
      [`${careers}/43/detail`]: () => json({ result: { jobOpening: job } }),
      [`${careers}/44/detail`]: () =>
        json({
          result: {
            jobOpening: { ...job, jobOpeningShareUrl: `${careers}/44`, description: "<br>" },
          },
        }),
    },
  });
  const options = { fetchImpl: web.fetch };
  const result = await adapter.pollBoard(board, { ...options, seenExternalIds: new Set() });
  expect(result.postings).toEqual([]);
  expect(result.unreadableExternalIds.sort()).toEqual(["43", "44"]);
  await expect(
    adapter.fetchPosting({ ...board, externalId: "42" }, options),
  ).rejects.toBeInstanceOf(AtsJobNotFoundError);
});

it("rejects malformed BambooHR hosts and tokens before requests", async () => {
  const web = createFakeWeb({});
  for (const boardToken of [
    "www",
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
      adapter.fetchPosting({ boardToken, externalId: "42" }, { fetchImpl: web.fetch }),
    ).rejects.toThrow();
  }
  for (const url of [
    "ftp://acme.bamboohr.com/careers",
    "https://user@acme.bamboohr.com/careers",
    "https://www.bamboohr.com/careers",
    "https://acme.bamboohr.com:123/careers",
  ])
    expect(adapter.parseUrl(new URL(url))).toBeNull();
  expect(web.requests).toEqual([]);
});
