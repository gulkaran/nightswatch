import { expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { createFakeWeb, json } from "../harvest/test-web.js";
import { doverAdapter as adapter } from "./dover.js";

const id = "d85746bf-d893-44cb-be1d-e08d610be78b";
const other = "8868ddb8-bbfc-46a4-8f61-8d8e21d46179";
const client = {
  slug: "goodday",
  id: "24463c76-fcea-4e2d-af7c-72ecfe65adbe",
  name: "GoodDay Software",
};
const board = {
  boardToken: client.slug,
  company: client.name,
  companyLogoUrl: null,
  source: adapter.source,
};
const params = { boardToken: board.boardToken, externalId: id };
const api = "https://jobs.dover.com/api/v1";
const company = `${api}/careers-page-slug/goodday`;
const jobs = `${api}/careers-page/${client.id}/jobs?limit=100&offset=`;
const detail = `${api}/inbound/application-portal-job/${id}`;
const url = `https://jobs.dover.com/goodday/${id}`;
const summary = {
  id,
  title: "Software Engineer",
  is_published: true,
  is_sample: false,
  workplace_type: "REMOTE",
  locations: [
    { name: "Paris", location_option: { country: "FR" } },
    { name: "Toronto", location_option: { country: "CA" } },
  ],
};
const job = {
  ...summary,
  client_id: client.id,
  active: true,
  is_private: false,
  created: "2026-12-04T15:59:59.855676Z",
  user_provided_description: "<p>Design &amp; test</p>",
  compensation: {
    lower_bound: 70000,
    upper_bound: 160000,
    currency_code: "USD",
    open_to_sharing_comp: true,
  },
};
const first = {
  count: 2,
  next: "https://other.invalid/next",
  results: [{ ...summary, id: other }],
};
const last = { count: 2, next: null, results: [summary] };
function webFor(page: unknown, read = () => json(job)) {
  return createFakeWeb({
    routes: {
      [company]: () => json(client),
      [`${jobs}0`]: () => json(first),
      [`${jobs}1`]: () => json(page),
      [detail]: read,
    },
  });
}
const seenExternalIds = new Set([other]);

it("recognizes both Dover hosts, pages by unique IDs and hydrates only unseen jobs", async () => {
  expect(adapter.parseUrl(new URL("https://jobs.dover.com/GoodDay/"))).toEqual({
    ...params,
    externalId: null,
  });
  expect(adapter.parseUrl(new URL("https://app.dover.com/jobs/goodday"))).toEqual({
    ...params,
    externalId: null,
  });
  expect(adapter.parseUrl(new URL(`https://app.dover.com/apply/goodday/${id}?src=site`))).toEqual(
    params,
  );
  expect(adapter.parseUrl(new URL(url))).toEqual(params);
  const web = webFor(last);
  const options = { fetchImpl: web.fetch };
  const result = await adapter.pollBoard(board, { ...options, seenExternalIds });
  expect(web.requests).toEqual([company, `${jobs}0`, `${jobs}1`, detail]);
  expect(result).toMatchObject({
    completedCleanly: true,
    seenExternalIds: [other],
    unreadableExternalIds: [],
    postings: [
      {
        url,
        externalId: id,
        title: summary.title,
        company: client.name,
        location: "Paris; Toronto",
        remotePolicy: "Remote",
        salaryRange: "$70,000 - $160,000",
        description: "Design & test",
        publishedAt: "2026-12-04T15:59:59.855Z",
      },
    ],
  });
  expect(await adapter.fetchPosting(params, options)).toEqual(result.postings[0]);
  const probe = await adapter.probeListing(client.slug, options);
  expect(probe.listedCompany).toBe(client.name);
  expect(probe.postings.map(isNorthAmericaPosting)).toEqual([false, true, false, true]);
});

it.each([
  { ...last, count: 3 },
  { ...last, results: [] },
  { ...last, results: first.results },
  { ...last, next: "more" },
  { ...last, results: [{ ...summary, id: "bad" }] },
])("rejects an inconsistent second page before it could prove absence", async (page) => {
  const web = webFor(page);
  await expect(adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds })).rejects.toThrow(
    AtsRequestError,
  );
  expect(web.requests).not.toContain(detail);
});

it("keeps transient errors, mismatched details and blank bodies unreadable", async () => {
  for (const read of [
    () => json({}, 503),
    () => json({ ...job, client_id: other }),
    () => json({ ...job, id: other }),
    () => json({ ...job, user_provided_description: "<br>" }),
  ]) {
    const web = webFor(last, read);
    const result = await adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds });
    expect(result).toMatchObject({ postings: [], unreadableExternalIds: [id] });
    await expect(adapter.fetchPosting(params, { fetchImpl: web.fetch })).rejects.toThrow(
      AtsRequestError,
    );
  }
});

it("excludes inactive, private and sample roles and respects withheld compensation", async () => {
  for (const flags of [{ active: false }, { is_private: true }, { is_sample: true }]) {
    const web = webFor(last, () => json({ ...job, ...flags }));
    await expect(adapter.fetchPosting(params, { fetchImpl: web.fetch })).rejects.toThrow(
      AtsJobNotFoundError,
    );
  }
  const web = webFor(last, () =>
    json({ ...job, compensation: { ...job.compensation, open_to_sharing_comp: false } }),
  );
  expect((await adapter.fetchPosting(params, { fetchImpl: web.fetch })).salaryRange).toBeNull();
});

it("blocks service paths and rejects unsafe tokens and IDs before making requests", async () => {
  for (const value of [
    "https://jobs.dover.com/api",
    "https://jobs.dover.com/a%2Fb",
    "https://jobs.dover.com/acme/not-a-uuid",
    "https://app.dover.com/apply/acme",
    "https://user@jobs.dover.com/acme",
    "https://jobs.dover.com.evil.test/acme",
    "https://jobs.dover.com:8080/acme",
  ]) {
    expect(adapter.parseUrl(new URL(value))).toBeNull();
  }
  const web = webFor(last);
  const options = { fetchImpl: web.fetch };
  await expect(adapter.probeListing("../bad", options)).rejects.toThrow();
  await expect(
    adapter.fetchPosting({ ...params, externalId: "../bad" }, options),
  ).rejects.toThrow();
  expect(web.requests).toEqual([]);
});

it("rejects a partial HTTP response even if its body reports zero jobs", async () => {
  const web = createFakeWeb({
    routes: {
      [company]: () => json(client),
      [`${jobs}0`]: () => json({ count: 0, next: null, results: [] }, 206),
    },
  });
  await expect(adapter.pollBoard(board, { fetchImpl: web.fetch, seenExternalIds })).rejects.toThrow(
    AtsRequestError,
  );
});

it("caches slug lookups and returns notModified on HTTP 304 for single-page Dover boards", async () => {
  let companyCalls = 0;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === company) {
      companyCalls += 1;
      return json(client);
    }
    if (url === `${jobs}0`) {
      if (new Headers(init?.headers).get("if-none-match") === '"dover-1"') {
        return new Response(null, { status: 304, headers: { ETag: '"dover-1"' } });
      }
      return new Response(JSON.stringify({ count: 1, next: null, results: [summary] }), {
        status: 200,
        headers: { "Content-Type": "application/json", ETag: '"dover-1"' },
      });
    }
    return new Response("Not Found", { status: 404 });
  };
  const firstPoll = await adapter.pollBoard(board, {
    fetchImpl,
    seenExternalIds: new Set([id]),
  });
  expect(firstPoll.etag).toBe('"dover-1"');
  const secondPoll = await adapter.pollBoard(board, {
    fetchImpl,
    seenExternalIds: new Set([id]),
    conditional: { etag: firstPoll.etag },
  });
  expect(secondPoll.notModified).toBe(true);
  expect(companyCalls).toBe(1);
});
