import { expect, it } from "vitest";
import { AtsJobNotFoundError, AtsRequestError } from "./client.js";
import { parseBoardUrl } from "./harvest/probers.js";
import { createFakeWeb, json } from "./harvest/test-web.js";
import { fetchPostingByUrl } from "./registry.js";
import { parseJobUrl, parsePostingRef } from "./url-parser.js";

it.each([
  ["stripe.com/jobs/search?gh_jid=8144196", "stripe", "8144196"],
  ["stripe.com/careers/listing/ai-engineer/8144196", "stripe", "8144196"],
  ["stripe.com/careers/apply/ai-engineer/8144196?gh_jid=100", "stripe", "8144196"],
  ["www.anthropic.com/careers/jobs/4461450008", "anthropic", "4461450008"],
  ["anthropic.com/careers/jobs?gh_jid=4461450008", "anthropic", "4461450008"],
])("maps %s to the seeded Greenhouse board and posting", (path, boardToken, externalId) => {
  const url = `https://${path}`;
  const board = { source: "greenhouse", boardToken };
  expect(parseBoardUrl(url)).toEqual(board);
  expect(parseJobUrl(url)).toEqual({ ...board, externalId });
  expect(parsePostingRef(url)).toEqual({ ...board, externalId });
});

it.each([
  ["stripe.com/careers/search", "greenhouse", "stripe"],
  ["www.anthropic.com/careers/jobs", "greenhouse", "anthropic"],
  ["openai.com/careers/search/", "ashby", "openai"],
])("recognizes %s as a board only", (path, source, boardToken) => {
  const url = `https://${path}`;
  expect(parseBoardUrl(url)).toEqual({ source, boardToken });
  expect(parsePostingRef(url)).toBeNull();
});

const id = "240d459b-696d-43eb-8497-fab3e56ecd9b";
const page = "https://openai.com/careers/research-engineer/";
const posting = `https://jobs.ashbyhq.com/openai/${id}`;
const apply = `<a href="${posting}/application?utm_source=careers">Apply</a>`;

it("resolves a localized OpenAI slug via its Apply links and fetches the canonical job", async () => {
  const board = {
    source: "ashby",
    boardToken: "openai",
    company: "OpenAI",
    companyLogoUrl: null,
  } as const;
  const web = createFakeWeb({
    routes: {
      [page]: () =>
        new Response(
          `${apply}<a href="https://jobs.ashbyhq.com/other/1/application">Other</a>${apply}`,
        ),
      "https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true": () =>
        json({
          jobs: [
            { id, title: "Research Engineer", jobUrl: posting, descriptionPlain: "Build models." },
          ],
        }),
    },
  });
  const result = await fetchPostingByUrl(
    "https://openai.com/en-US/careers/research-engineer/?ref=x",
    {
      fetchImpl: web.fetch,
      findBoard: (source, token) => (source === "ashby" && token === "openai" ? board : null),
    },
  );
  expect(result.board).toEqual(board);
  expect(result.posting).toMatchObject({
    source: "ashby",
    externalId: id,
    url: posting,
    company: "OpenAI",
    description: "Build models.",
  });
});

it.each([
  '<a href="https://jobs.ashbyhq.com.example.com/openai/abc/application">Fake</a>',
  apply + apply.replace(id, "12345678-1234-1234-1234-1234567890ab"),
])("rejects missing or conflicting OpenAI application links", async (html) => {
  const web = createFakeWeb({ routes: { [page]: () => new Response(html) } });
  await expect(fetchPostingByUrl(page, { fetchImpl: web.fetch })).rejects.toThrow(AtsRequestError);
  expect(web.requests).toEqual([page]);
});

it("rejects off-site OpenAI lookalikes before fetching and recognizes closed roles", async () => {
  const web = createFakeWeb({});
  await expect(
    fetchPostingByUrl(page.replace(".com", ".com.example.org"), { fetchImpl: web.fetch }),
  ).rejects.toThrow("Unsupported job URL");
  expect(web.requests).toEqual([]);
  await expect(fetchPostingByUrl(page, { fetchImpl: web.fetch })).rejects.toThrow(
    AtsJobNotFoundError,
  );
});
