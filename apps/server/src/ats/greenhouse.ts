import {
  type BoardTarget,
  type NormalizedAtsPosting,
  NormalizedAtsPostingSchema,
} from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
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
import { decodeHtmlEntities, htmlToPlainText } from "./html.js";
import { hydrateListing } from "./hydrate.js";

const GREENHOUSE_API_BASE = "https://boards-api.greenhouse.io/v1/boards";

const GreenhouseMetadataItemSchema = z.object({
  name: z.string().nullable().optional(),
  value: z.unknown().optional(),
});

const GreenhousePayRangeSchema = z.object({
  min_cents: z.number().nullable().optional(),
  max_cents: z.number().nullable().optional(),
  currency_type: z.string().nullable().optional(),
});

const GreenhouseJobSchema = z.object({
  id: z.union([z.number(), z.string()]),
  title: z.string().min(1),
  absolute_url: z.string().url(),
  location: z
    .object({
      name: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  content: z.string().nullable().optional(),
  company_name: z.string().nullable().optional(),
  first_published: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
  metadata: z.array(GreenhouseMetadataItemSchema).nullable().optional(),
  offices: z
    .array(
      z.object({
        name: z.string().nullable().optional(),
        location: z.string().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
  pay_input_ranges: z.array(GreenhousePayRangeSchema).nullable().optional(),
});

const GreenhouseBoardResponseSchema = z.object({
  jobs: z.array(GreenhouseJobSchema),
});

type GreenhouseJob = z.infer<typeof GreenhouseJobSchema>;

function normalizeGreenhouseContent(rawContent: string | null | undefined): string {
  if (!rawContent) {
    return "";
  }

  // Greenhouse's public board API often returns entity-encoded HTML (e.g. &lt;p&gt;...&lt;/p&gt;).
  const hasRawTags = /<[a-z!/]/i.test(rawContent);
  const hasEncodedTags = /&lt;[a-z!/]/i.test(rawContent);
  const html = !hasRawTags && hasEncodedTags ? decodeHtmlEntities(rawContent) : rawContent;
  return htmlToPlainText(html);
}

function extractGreenhouseWorkplaceSignals(job: GreenhouseJob): Array<string | null | undefined> {
  const signals: Array<string | null | undefined> = [];

  for (const item of job.metadata ?? []) {
    const name = item.name?.toLowerCase() ?? "";
    if (!/(remote|workplace|location\s*type|work\s*arrangement)/i.test(name)) {
      continue;
    }

    if (typeof item.value === "string") {
      signals.push(item.value);
    } else if (Array.isArray(item.value)) {
      for (const entry of item.value) {
        if (typeof entry === "string") {
          signals.push(entry);
        }
      }
    }
  }

  signals.push(job.location?.name);
  for (const office of job.offices ?? []) {
    signals.push(office.name, office.location);
  }

  return signals;
}

function extractGreenhouseSalaryRange(job: GreenhouseJob): string | null {
  for (const range of job.pay_input_ranges ?? []) {
    const min =
      typeof range.min_cents === "number" && range.min_cents > 0
        ? Math.round(range.min_cents / 100)
        : null;
    const max =
      typeof range.max_cents === "number" && range.max_cents > 0
        ? Math.round(range.max_cents / 100)
        : null;
    const formatted = formatCurrencyRange({
      min,
      max,
      currency: range.currency_type,
    });
    if (formatted) {
      return formatted;
    }
  }
  return null;
}

function normalizeGreenhouseJob(
  job: GreenhouseJob,
  context: { boardToken: string; company?: string; companyLogoUrl?: string | null },
): NormalizedAtsPosting {
  const company =
    context.company?.trim() || job.company_name?.trim() || humanizeBoardToken(context.boardToken);
  const location = job.location?.name?.trim() ?? "";
  const remotePolicy = normalizeRemotePolicy(...extractGreenhouseWorkplaceSignals(job));

  return NormalizedAtsPostingSchema.parse({
    source: "greenhouse",
    externalId: String(job.id),
    company,
    companyLogoUrl: context.companyLogoUrl ?? null,
    title: job.title.trim(),
    location,
    remotePolicy,
    salaryRange: extractGreenhouseSalaryRange(job),
    url: job.absolute_url,
    description: normalizeGreenhouseContent(job.content),
    publishedAt: normalizeIsoTimestamp(job.first_published ?? job.updated_at),
  });
}

export async function pollGreenhouseBoard(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  const url = `${GREENHOUSE_API_BASE}/${encodeURIComponent(board.boardToken)}/jobs`;
  const result = await fetchAtsConditionalJson({
    source: "greenhouse",
    url,
    schema: GreenhouseBoardResponseSchema,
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

  const boardMeta = {
    boardToken: board.boardToken,
    company: board.company,
    companyLogoUrl: board.companyLogoUrl,
  };
  return hydrateListing({
    listed: result.data.jobs.map((job) => ({
      externalId: String(job.id),
      publishedAt: normalizeIsoTimestamp(job.first_published ?? job.updated_at),
      job,
    })),
    seenExternalIds: context.seenExternalIds,
    concurrency: 2,
    signal: context.signal,
    etag: result.etag,
    lastModified: result.lastModified,
    shouldHydrate: context.shouldHydrate,
    skippedPosting: ({ job }) => normalizeGreenhouseJob(job, boardMeta),
    fetchDetail: async ({ externalId, job }) => {
      if (job.content !== undefined && job.content !== null) {
        return normalizeGreenhouseJob(job, boardMeta);
      }
      return fetchGreenhousePosting({ ...board, externalId }, context);
    },
  });
}

export async function fetchGreenhousePosting(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
): Promise<NormalizedAtsPosting> {
  const url = `${GREENHOUSE_API_BASE}/${encodeURIComponent(params.boardToken)}/jobs/${encodeURIComponent(params.externalId)}?content=true`;
  const job = await fetchAtsJson({
    source: "greenhouse",
    url,
    schema: GreenhouseJobSchema,
    options,
    notFoundContext: {
      boardToken: params.boardToken,
      externalId: params.externalId,
    },
  });

  return normalizeGreenhouseJob(job, {
    boardToken: params.boardToken,
    company: params.company,
    companyLogoUrl: params.companyLogoUrl,
  });
}

export const greenhouseAdapter: SourceAdapter = {
  source: "greenhouse",
  maxConcurrentBoards: 4,
  boardTimeoutMs: 60_000,
  pollIntervalMs: 0,
  pollBoard: pollGreenhouseBoard,
  fetchPosting: fetchGreenhousePosting,
};
