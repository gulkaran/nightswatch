import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { smartRecruitersOneClick } from "@nightswatch/shared/submission-url";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type FetchPostingParams,
  fetchAtsJson,
  humanizeBoardToken,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import type { TenantAdapter } from "./contract.js";
import { pathBoard } from "./path-board.js";

const hosts = ["jobs.smartrecruiters.com", "careers.smartrecruiters.com"];
const text = z.string().nullish();
const Job = z.object({
  id: z.string().regex(/^\d+$/),
  name: z.string().trim().min(1),
  releasedDate: text,
  company: z.object({ name: text }).nullish(),
  location: z
    .object({
      city: text,
      region: text,
      country: text,
      fullLocation: text,
      remote: z.boolean().nullish(),
      hybrid: z.boolean().nullish(),
    })
    .nullish(),
});
type Job = z.infer<typeof Job>;
const Page = z.object({
  totalFound: z.number().int().nonnegative(),
  content: z.array(Job),
});
const Section = z.object({ text }).nullish();
const Detail = Job.partial().extend({
  postingUrl: z
    .string()
    .url()
    .regex(/^https?:\/\//i),
  jobAd: z.object({
    sections: z.object({
      companyDescription: Section,
      jobDescription: Section,
      qualifications: Section,
      additionalInformation: Section,
    }),
  }),
});

function postingsUrl(boardToken: string) {
  return `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(boardToken)}/postings`;
}

function listPage(boardToken: string, offset: number, options: AtsFetchOptions) {
  return fetchAtsJson({
    source: "smartrecruiters",
    url: `${postingsUrl(boardToken)}?limit=100&offset=${offset}`,
    schema: Page,
    options,
  });
}

function locationLabel(location: Job["location"]) {
  return (
    location?.fullLocation ||
    [location?.city, location?.region, location?.country?.toUpperCase()].filter(Boolean).join(", ")
  );
}

async function detail(params: FetchPostingParams, options?: AtsFetchOptions, listed?: Job) {
  const { boardToken, externalId } = params;
  const url = `${postingsUrl(boardToken)}/${encodeURIComponent(externalId)}`;
  const job = await fetchAtsJson({
    source: "smartrecruiters",
    url,
    schema: Detail,
    notFoundContext: params,
    options,
  });
  if (job.id && job.id !== externalId) {
    throw new AtsRequestError("smartrecruiters", url, 200, "Mismatched posting ID");
  }
  const sections = job.jobAd.sections;
  const description =
    [sections.jobDescription, sections.qualifications, sections.additionalInformation]
      .map((section) => htmlToPlainText(section?.text ?? ""))
      .filter(Boolean)
      .join("\n\n") || htmlToPlainText(sections.companyDescription?.text ?? "");
  if (!description) throw new AtsRequestError("smartrecruiters", url, 200, "Empty job ad");
  const place = job.location ?? listed?.location;
  const location = locationLabel(place);
  return NormalizedAtsPostingSchema.parse({
    source: "smartrecruiters",
    externalId,
    company: job.company?.name?.trim() || params.company || humanizeBoardToken(boardToken),
    companyLogoUrl: params.companyLogoUrl ?? null,
    title: job.name ?? listed?.name,
    url: job.postingUrl,
    location,
    remotePolicy: normalizeRemotePolicy(place?.hybrid ? "Hybrid" : null, place?.remote, location),
    salaryRange: null,
    description,
    publishedAt: normalizeIsoTimestamp(job.releasedDate ?? listed?.releasedDate),
  });
}

const board = pathBoard(hosts, /^\/(\d+)(?:-[^/]+)?(?:\/apply)?\/?$/);

export const smartrecruitersAdapter: TenantAdapter = {
  source: "smartrecruiters",
  crawlPatterns: board.crawlPatterns,
  parseUrl(url) {
    return smartRecruitersOneClick(url) ?? board.parseUrl(url);
  },
  maxConcurrentBoards: 1,
  boardTimeoutMs: 60 * 60_000,
  pollIntervalMs: 60 * 60_000,
  async probeListing(boardToken, options) {
    const { content } = await listPage(boardToken, 0, options);
    return {
      listedCompany: content[0]?.company?.name?.trim() || null,
      postings: content.map(({ location }) => ({
        locations: [locationLabel(location)],
        countryCode: location?.country ?? null,
        remote: location?.remote === true,
      })),
    };
  },
  async pollBoard(board, context) {
    const { boardToken } = board;
    const jobs = new Map<string, Job>();
    const first = await listPage(boardToken, 0, context);
    let page = first;
    for (;;) {
      const expected = jobs.size + page.content.length;
      for (const job of page.content) jobs.set(job.id, job);
      if (
        page.totalFound !== first.totalFound ||
        jobs.size !== expected ||
        jobs.size > first.totalFound ||
        (!page.content.length && jobs.size < first.totalFound)
      ) {
        throw new AtsRequestError(
          "smartrecruiters",
          postingsUrl(boardToken),
          200,
          "Incomplete listing",
        );
      }
      if (jobs.size === first.totalFound) break;
      page = await listPage(boardToken, jobs.size, context);
    }
    return hydrateListing({
      listed: [...jobs.values()].map((job) => ({ externalId: job.id, job })),
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 2,
      fetchDetail: (ref) => detail({ ...board, externalId: ref.externalId }, context, ref.job),
    });
  },
  fetchPosting: detail,
};
