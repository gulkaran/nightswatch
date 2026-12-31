import {
  type BoardTarget,
  type NormalizedAtsPosting,
  NormalizedAtsPostingSchema,
} from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  type BoardPollOutcome,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  fetchAtsConditionalJson,
  fetchAtsJson,
  formatCurrencyRange,
  humanizeBoardToken,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "./client.js";
import { htmlToPlainText } from "./html.js";

export { AtsJobNotFoundError };

const ASHBY_API_BASE = "https://api.ashbyhq.com/posting-api/job-board";

const AshbyCompensationComponentSchema = z.object({
  compensationType: z.string().nullable().optional(),
  minValue: z.number().nullable().optional(),
  maxValue: z.number().nullable().optional(),
  currencyCode: z.string().nullable().optional(),
});

const AshbyCompensationSchema = z.object({
  compensationTierSummary: z.string().nullable().optional(),
  scrapeableCompensationSalarySummary: z.string().nullable().optional(),
  summaryComponents: z.array(AshbyCompensationComponentSchema).nullable().optional(),
});

const AshbyJobSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  location: z.string().nullable().optional(),
  secondaryLocations: z
    .array(
      z.object({
        location: z.string().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  publishedAt: z.string().nullable().optional(),
  isListed: z.boolean().nullable().optional(),
  isRemote: z.boolean().nullable().optional(),
  workplaceType: z.string().nullable().optional(),
  jobUrl: z.string().url().nullable().optional(),
  applyUrl: z.string().url().nullable().optional(),
  descriptionHtml: z.string().nullable().optional(),
  descriptionPlain: z.string().nullable().optional(),
  compensation: AshbyCompensationSchema.nullable().optional(),
});

const AshbyBoardResponseSchema = z.object({
  jobs: z.array(AshbyJobSchema),
});

type AshbyJob = z.infer<typeof AshbyJobSchema>;

function extractAshbySalaryRange(compensation: AshbyJob["compensation"]): string | null {
  if (!compensation) {
    return null;
  }

  const tierSummary = compensation.compensationTierSummary?.trim();
  if (tierSummary) {
    return tierSummary;
  }

  const scrapeableSummary = compensation.scrapeableCompensationSalarySummary?.trim();
  if (scrapeableSummary) {
    return scrapeableSummary;
  }

  for (const component of compensation.summaryComponents ?? []) {
    const formatted = formatCurrencyRange({
      min: component.minValue,
      max: component.maxValue,
      currency: component.currencyCode,
    });
    if (formatted) {
      return formatted;
    }
  }

  return null;
}

function extractAshbyLocation(job: AshbyJob): string {
  const primary = job.location?.trim();
  if (primary) {
    return primary;
  }

  const secondary = (job.secondaryLocations ?? [])
    .map((item) => item.location?.trim() ?? "")
    .filter((value) => value.length > 0);
  return secondary.join(", ");
}

function normalizeAshbyDescription(job: AshbyJob): string {
  if (job.descriptionHtml && job.descriptionHtml.trim().length > 0) {
    return htmlToPlainText(job.descriptionHtml);
  }
  if (job.descriptionPlain) {
    return job.descriptionPlain
      .replace(/\r\n?/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  return "";
}

function normalizeAshbyJob(
  job: AshbyJob,
  context: { boardToken: string; company?: string; companyLogoUrl?: string | null },
): NormalizedAtsPosting {
  const company = context.company?.trim() || humanizeBoardToken(context.boardToken);
  const location = extractAshbyLocation(job);
  const url =
    job.jobUrl ??
    job.applyUrl ??
    `https://jobs.ashbyhq.com/${encodeURIComponent(context.boardToken)}/${encodeURIComponent(job.id)}`;

  return NormalizedAtsPostingSchema.parse({
    source: "ashby",
    externalId: job.id,
    company,
    companyLogoUrl: context.companyLogoUrl ?? null,
    title: job.title.trim(),
    location,
    remotePolicy: normalizeRemotePolicy(job.workplaceType, job.isRemote, location),
    salaryRange: extractAshbySalaryRange(job.compensation),
    url,
    description: normalizeAshbyDescription(job),
    publishedAt: normalizeIsoTimestamp(job.publishedAt),
  });
}

async function fetchAshbyBoardJobs(
  boardToken: string,
  options?: AtsFetchOptions,
  notFoundExternalId?: string,
): Promise<AshbyJob[]> {
  const url = `${ASHBY_API_BASE}/${encodeURIComponent(boardToken)}?includeCompensation=true`;
  const payload = await fetchAtsJson({
    source: "ashby",
    url,
    schema: AshbyBoardResponseSchema,
    options,
    notFoundContext: notFoundExternalId
      ? { boardToken, externalId: notFoundExternalId }
      : undefined,
  });
  return payload.jobs;
}

export async function pollAshbyBoard(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  const url = `${ASHBY_API_BASE}/${encodeURIComponent(board.boardToken)}?includeCompensation=true`;
  const result = await fetchAtsConditionalJson({
    source: "ashby",
    url,
    schema: AshbyBoardResponseSchema,
    options: context,
    conditional: context.conditional,
  });
  if (result.notModified) {
    return {
      postings: [],
      seenExternalIds: [],
      seenPublishedAt: new Map(),
      unreadableExternalIds: [],
      completedCleanly: true,
      notModified: true,
      etag: result.etag,
      lastModified: result.lastModified,
    };
  }
  const postings: NormalizedAtsPosting[] = [];
  const seenExternalIds: string[] = [];
  const seenPublishedAt = new Map<string, string>();
  for (const job of result.data.jobs) {
    if (job.isListed === false) {
      continue;
    }
    if (context.seenExternalIds.has(job.id)) {
      seenExternalIds.push(job.id);
      const publishedAt = normalizeIsoTimestamp(job.publishedAt);
      if (publishedAt !== null) {
        seenPublishedAt.set(job.id, publishedAt);
      }
      continue;
    }
    postings.push(
      normalizeAshbyJob(job, {
        boardToken: board.boardToken,
        company: board.company,
        companyLogoUrl: board.companyLogoUrl,
      }),
    );
  }
  return {
    postings,
    seenExternalIds,
    seenPublishedAt,
    unreadableExternalIds: [],
    completedCleanly: true,
    etag: result.etag,
    lastModified: result.lastModified,
  };
}

export async function fetchAshbyPosting(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
): Promise<NormalizedAtsPosting> {
  const jobs = await fetchAshbyBoardJobs(params.boardToken, options, params.externalId);
  const match = jobs.find((job) => job.id === params.externalId);

  if (!match) {
    throw new AtsJobNotFoundError("ashby", params.boardToken, params.externalId);
  }

  return normalizeAshbyJob(match, {
    boardToken: params.boardToken,
    company: params.company,
    companyLogoUrl: params.companyLogoUrl,
  });
}

export const ashbyAdapter: SourceAdapter = {
  source: "ashby",
  maxConcurrentBoards: 12,
  boardTimeoutMs: 30_000,
  pollIntervalMs: 0,
  pollBoard: pollAshbyBoard,
  fetchPosting: fetchAshbyPosting,
};
