import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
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

const host = "ats.rippling.com";

function jobsUrl(boardToken: string) {
  return `https://${host}/api/v1/board/${encodeURIComponent(boardToken)}/jobs`;
}

const Job = z.object({
  uuid: z.string().regex(/^[\w-]+$/),
  name: z.string().trim().min(1),
  workLocation: z.object({ label: z.string().nullish() }).nullish(),
});

function list(boardToken: string, options: AtsFetchOptions) {
  return fetchAtsJson({
    source: "rippling",
    url: jobsUrl(boardToken),
    schema: z.array(Job),
    options,
  });
}

const Detail = z.object({
  name: z.string().nullish(),
  companyName: z.string().nullish(),
  workLocations: z.array(z.string()).nullish(),
  description: z.object({ role: z.string().transform(htmlToPlainText).pipe(z.string().min(1)) }),
  createdOn: z.string().nullish(),
});

async function detail(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
  listed?: { title: string; locations: string[] },
) {
  const { boardToken, externalId } = params;
  const job = await fetchAtsJson({
    source: "rippling",
    url: `${jobsUrl(boardToken)}/${encodeURIComponent(externalId)}`,
    schema: Detail,
    notFoundContext: params,
    options,
  });
  const places = job.workLocations?.length ? job.workLocations : listed?.locations;
  const location = [...new Set(places)].join("; ");
  return NormalizedAtsPostingSchema.parse({
    source: "rippling",
    externalId,
    company: job.companyName?.trim() || params.company || humanizeBoardToken(boardToken),
    companyLogoUrl: params.companyLogoUrl ?? null,
    title: job.name?.trim() || listed?.title,
    url: `https://${host}/${encodeURIComponent(boardToken)}/jobs/${encodeURIComponent(externalId)}`,
    location,
    remotePolicy: normalizeRemotePolicy(location),
    salaryRange: null,
    description: job.description.role,
    publishedAt: normalizeIsoTimestamp(job.createdOn),
  });
}

export const ripplingAdapter: TenantAdapter = {
  source: "rippling",
  ...pathBoard([host], /^\/jobs(?:\/([\w-]+)(?:\/apply)?)?\/?$/),
  maxConcurrentBoards: 2,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: 0,
  async probeListing(boardToken, options) {
    const jobs = await list(boardToken, options);
    return {
      listedCompany: null,
      postings: jobs.map((job) => ({
        locations: [job.workLocation?.label ?? ""],
        countryCode: null,
        remote: false,
      })),
    };
  },
  async pollBoard(board, context) {
    const jobs = await list(board.boardToken, context);
    const listed = new Map<string, { externalId: string; title: string; locations: string[] }>();
    for (const job of jobs) {
      let posting = listed.get(job.uuid);
      if (!posting) {
        posting = { externalId: job.uuid, title: job.name, locations: [] };
        listed.set(job.uuid, posting);
      }
      if (job.workLocation?.label) posting.locations.push(job.workLocation.label);
    }
    return hydrateListing({
      listed: [...listed.values()],
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 2,
      fetchDetail: (ref) => detail({ ...board, externalId: ref.externalId }, context, ref),
    });
  },
  fetchPosting: detail,
};
