import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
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

const host = "jobs.gem.com";
const url = `https://${host}/api/public/graphql`;
const fields = "extId title locations { city isoCountry isRemote } job { locationType }";
const listQuery = `query JobBoardList($boardId: String!) {
  oatsExternalJobPostings(boardId: $boardId) {
    jobPostings { ${fields} }
  }
}`;
const detailQuery = `query ExternalJobPostingQuery($boardId: String!, $extId: String!) {
  oatsExternalJobPosting(boardId: $boardId, extId: $extId) {
    ${fields} descriptionHtml firstPublishedTsSec
  }
}`;

const Job = z.object({
  extId: z.string().regex(/^[\w-]+$/),
  title: z.string().trim().min(1),
  locations: z
    .array(
      z.object({
        city: z.string().nullish(),
        isoCountry: z.string().nullish(),
        isRemote: z.boolean().nullish(),
      }),
    )
    .nullish(),
  job: z.object({ locationType: z.string().nullish() }).nullish(),
});

const noErrors = z.array(z.unknown()).max(0).optional();
const Listing = z.object({
  errors: noErrors,
  data: z.object({ oatsExternalJobPostings: z.object({ jobPostings: z.array(Job) }) }),
});
const Detail = z.object({
  errors: noErrors,
  data: z.object({
    oatsExternalJobPosting: Job.extend({
      descriptionHtml: z.string().transform(htmlToPlainText).pipe(z.string().min(1)),
      firstPublishedTsSec: z.number().nullish(),
    }),
  }),
});

async function list(boardToken: string, options: AtsFetchOptions) {
  const response = await fetchAtsJson({
    source: "gem",
    url,
    schema: Listing,
    body: { operationName: "JobBoardList", query: listQuery, variables: { boardId: boardToken } },
    options,
  });
  return response.data.oatsExternalJobPostings.jobPostings;
}

function places(job: z.infer<typeof Job>) {
  return (job.locations?.length ? job.locations : [{}]).map((place) => {
    const code = place.isoCountry?.toUpperCase();
    const countryCode = code === "USA" ? "US" : code === "CAN" ? "CA" : code || null;
    return {
      locations: [[place.city, countryCode].filter(Boolean).join(", ")],
      countryCode,
      remote: place.isRemote === true || job.job?.locationType === "REMOTE",
    };
  });
}

async function detail(params: FetchPostingParams, options?: AtsFetchOptions) {
  const { boardToken, externalId } = params;
  const response = await fetchAtsJson({
    source: "gem",
    url,
    schema: Detail,
    body: {
      operationName: "ExternalJobPostingQuery",
      query: detailQuery,
      variables: { boardId: boardToken, extId: externalId },
    },
    notFoundContext: params,
    options,
  });
  const job = response.data.oatsExternalJobPosting;
  if (job.extId !== externalId) throw new AtsRequestError("gem", url, 200, "Mismatched posting ID");
  const locations = places(job);
  const location = locations
    .flatMap((p) => p.locations)
    .filter(Boolean)
    .join("; ");
  return NormalizedAtsPostingSchema.parse({
    source: "gem",
    externalId,
    title: job.title,
    company: params.company || humanizeBoardToken(boardToken),
    companyLogoUrl: params.companyLogoUrl ?? null,
    url: `https://${host}/${encodeURIComponent(boardToken)}/${encodeURIComponent(externalId)}`,
    location,
    remotePolicy: normalizeRemotePolicy(
      job.job?.locationType === "IN_OFFICE" ? "Onsite" : job.job?.locationType,
      location,
      locations.some((p) => p.remote),
    ),
    description: job.descriptionHtml,
    salaryRange: null,
    publishedAt: normalizeIsoTimestamp(
      job.firstPublishedTsSec ? job.firstPublishedTsSec * 1000 : null,
    ),
  });
}

export const gemAdapter: TenantAdapter = {
  source: "gem",
  ...pathBoard([host], /^\/([\w-]+)(?:\/apply)?\/?$/),
  maxConcurrentBoards: 2,
  boardTimeoutMs: 5 * 60_000,
  pollIntervalMs: 0,
  async probeListing(boardToken, options) {
    const jobs = await list(boardToken, options);
    return { listedCompany: null, postings: jobs.flatMap(places) };
  },
  async pollBoard(board, context) {
    const jobs = await list(board.boardToken, context);
    return hydrateListing({
      listed: jobs.map((job) => ({ externalId: job.extId })),
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 2,
      fetchDetail: (ref) => detail({ ...board, ...ref }, context),
    });
  },
  fetchPosting: detail,
};
