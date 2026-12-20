import { expect, it } from "vitest";
import { boardFromRequest } from "../../boards/manual.js";
import { cdxUrlPattern } from "../harvest/commoncrawl.js";
import { BOARD_PROBERS, parseBoardUrl } from "../harvest/probers.js";
import { SOURCE_ADAPTERS } from "../registry.js";
import { parseJobUrl } from "../url-parser.js";

it.each([
  ["bamboohr", "*.bamboohr.com", "amii.bamboohr.com/careers/251", "amii"],
  ["breezyhr", "*.breezy.hr", "acme.breezy.hr/p/b3601a63cde6-engineer/apply", "acme"],
  [
    "pinpoint",
    "*.pinpointhq.com",
    "acme.pinpointhq.com/en/postings/5709f6dc-0c75-4a91-9234-0b7d73735fe6",
    "acme",
  ],
  ["dover", "jobs.dover.com/*", "jobs.dover.com/acme/f22aa50e-ef2a-43dd-9b6b-a6a1b221e1e4", "acme"],
  [
    "dover",
    "app.dover.com/*",
    "app.dover.com/apply/acme/f22aa50e-ef2a-43dd-9b6b-a6a1b221e1e4",
    "acme",
  ],
  ["yc", "ycombinator.com/*", "www.ycombinator.com/companies/acme/jobs/1dDz2Be-engineer", "acme"],
  ["workable", "apply.workable.com/*", "apply.workable.com/acme/j/ABC", "acme"],
  ["rippling", "ats.rippling.com/*", "ats.rippling.com/acme/jobs/ABC", "acme"],
  ["gem", "jobs.gem.com/*", "jobs.gem.com/-joinforage/ABC", "-joinforage"],
  [
    "smartrecruiters",
    "jobs.smartrecruiters.com/*",
    "jobs.smartrecruiters.com/Acme/744000166240314-engineer",
    "Acme",
  ],
  [
    "smartrecruiters",
    "careers.smartrecruiters.com/*",
    "careers.smartrecruiters.com/Acme/744000166240314",
    "Acme",
  ],
  [
    "workday",
    "*.myworkdayjobs.com",
    "acme.wd5.myworkdayjobs.com/en-US/Careers/job/Seattle/Engineer_JR123",
    "acme.wd5.myworkdayjobs.com/Careers",
  ],
  [
    "oracle",
    "*.oraclecloud.com",
    "acme.fa.us6.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/300",
    "acme.fa.us6.oraclecloud.com/CX_1",
  ],
  ["icims", "*.icims.com", "careers-acme.icims.com/jobs/123/engineer/job", "acme"],
  ["jobvite", "jobs.jobvite.com/*", "jobs.jobvite.com/acme/job/ABC", "acme"],
  ["jazzhr", "*.applytojob.com", "acme.applytojob.com/apply/ABC/Developer", "acme"],
] as const)(
  "%s uses the same board for Common Crawl, manual add and paste on %s",
  async (source, pattern, path, boardToken) => {
    const url = `https://${path}?ref=abc`;
    expect(SOURCE_ADAPTERS[source].source).toBe(source);
    expect(BOARD_PROBERS[source].crawlPatterns.map(cdxUrlPattern)).toContain(pattern);
    expect(parseBoardUrl(url)).toEqual({ source, boardToken });
    expect(await boardFromRequest({ source, boardToken })).toEqual({ source, boardToken });
    expect(parseJobUrl(url)).toMatchObject({ source, boardToken, externalId: expect.any(String) });
  },
);

it.each([
  ["bamboohr", "example.com"],
  ["breezyhr", "api"],
  ["pinpoint", "www"],
  ["dover", "jobs"],
  ["yc", "example.com"],
  ["workday", "example.com/Careers"],
  ["oracle", "example.com/CX_1"],
  ["icims", "example.com"],
  ["jazzhr", "example.com"],
  ["workday", "acme.wd2.myworkdayjobs.com/en-US"],
  ["oracle", "a.oraclecloud.com/CX_1/extra"],
] as const)("rejects invalid %s tokens before fetching", async (source, boardToken) => {
  expect(await boardFromRequest({ source, boardToken })).toBeNull();
});
