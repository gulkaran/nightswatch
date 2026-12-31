import { type BoardTarget, NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type BoardPollOutcome,
  type FetchPostingParams,
  type PollBoardContext,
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

export const GEM_BATCH_SIZE = 15;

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
type GemJob = z.infer<typeof Job>;

const noErrors = z.array(z.unknown()).max(0).optional();
const Listing = z.object({
  errors: noErrors,
  data: z.object({ oatsExternalJobPostings: z.object({ jobPostings: z.array(Job) }) }),
});
const BatchListing = z.object({
  errors: z
    .array(
      z.object({
        path: z.array(z.union([z.string(), z.number()])).optional(),
        message: z.string().optional(),
      }),
    )
    .optional(),
  data: z
    .record(
      z.string(),
      z
        .object({ jobPostings: z.array(Job) })
        .nullable()
        .catch(null),
    )
    .optional(),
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

function places(job: GemJob) {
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

function normalizeLocationAndPolicy(job: GemJob) {
  const locations = places(job);
  const location = locations
    .flatMap((p) => p.locations)
    .filter(Boolean)
    .join("; ");
  const remotePolicy = normalizeRemotePolicy(
    job.job?.locationType === "IN_OFFICE" ? "Onsite" : job.job?.locationType,
    location,
    locations.some((p) => p.remote),
  );
  return { location, remotePolicy };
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
  const { location, remotePolicy } = normalizeLocationAndPolicy(job);
  return NormalizedAtsPostingSchema.parse({
    source: "gem",
    externalId,
    title: job.title,
    company: params.company || humanizeBoardToken(boardToken),
    companyLogoUrl: params.companyLogoUrl ?? null,
    url: `https://${host}/${encodeURIComponent(boardToken)}/${encodeURIComponent(externalId)}`,
    location,
    remotePolicy,
    description: job.descriptionHtml,
    salaryRange: null,
    publishedAt: normalizeIsoTimestamp(
      job.firstPublishedTsSec ? job.firstPublishedTsSec * 1000 : null,
    ),
  });
}

function hydrateGemJobs(
  board: BoardTarget,
  jobs: readonly GemJob[],
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  return hydrateListing({
    listed: jobs.map((job) => ({ externalId: job.extId, job })),
    seenExternalIds: context.seenExternalIds,
    signal: context.signal,
    concurrency: 2,
    shouldHydrate: context.shouldHydrate,
    skippedPosting: ({ externalId, job }) => {
      const { location, remotePolicy } = normalizeLocationAndPolicy(job);
      return NormalizedAtsPostingSchema.parse({
        source: "gem",
        externalId,
        title: job.title,
        company: board.company || humanizeBoardToken(board.boardToken),
        companyLogoUrl: board.companyLogoUrl ?? null,
        url: `https://${host}/${encodeURIComponent(board.boardToken)}/${encodeURIComponent(externalId)}`,
        location,
        remotePolicy,
        description: "",
        salaryRange: null,
        publishedAt: null,
      });
    },
    fetchDetail: ({ externalId }) => detail({ ...board, externalId }, context),
  });
}

/**
 * Fetches listings for up to `GEM_BATCH_SIZE` Gem boards in one aliased GraphQL POST, then
 * hydrates each successful board's unseen jobs. Any board whose alias errored is omitted from the
 * returned map so callers fall back to `gemAdapter.pollBoard` for exact per-board error reporting.
 */
export async function pollGemBoardsBatch<TBoard extends BoardTarget>(
  boards: readonly TBoard[],
  contextForBoard: (board: TBoard) => PollBoardContext,
  options: AtsFetchOptions,
): Promise<Map<TBoard, BoardPollOutcome>> {
  const outcomes = new Map<TBoard, BoardPollOutcome>();
  if (boards.length === 0) return outcomes;

  const varDecls = boards.map((_, i) => `$b${i}: String!`).join(", ");
  const selections = boards
    .map((_, i) => `b${i}: oatsExternalJobPostings(boardId: $b${i}) { jobPostings { ${fields} } }`)
    .join("\n  ");
  const variables: Record<string, string> = {};
  for (let i = 0; i < boards.length; i++) {
    const board = boards[i];
    if (board) variables[`b${i}`] = board.boardToken;
  }

  const response = await fetchAtsJson({
    source: "gem",
    url,
    schema: BatchListing,
    body: {
      operationName: "BatchJobBoardList",
      query: `query BatchJobBoardList(${varDecls}) {\n  ${selections}\n}`,
      variables,
    },
    options,
  });

  const erroredAliases = new Set<string>();
  for (const err of response.errors ?? []) {
    const rootAlias = err.path?.[0];
    if (typeof rootAlias === "string") {
      erroredAliases.add(rootAlias);
    } else {
      // Unscoped top-level GraphQL error: abort batch and let caller fall back individually.
      return outcomes;
    }
  }

  for (let i = 0; i < boards.length; i++) {
    const board = boards[i];
    if (!board) continue;
    const alias = `b${i}`;
    if (erroredAliases.has(alias)) continue;
    const payload = response.data?.[alias];
    if (!payload) continue;
    const ctx = contextForBoard(board);
    outcomes.set(board, await hydrateGemJobs(board, payload.jobPostings, ctx));
  }
  return outcomes;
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
    return hydrateGemJobs(board, jobs, context);
  },
  fetchPosting: detail,
};
