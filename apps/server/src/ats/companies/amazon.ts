import {
  type BoardTarget,
  type NormalizedAtsPosting,
  NormalizedAtsPostingSchema,
  SOURCE_REGISTRY,
} from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  type BoardPollOutcome,
  type CompanyJobUrl,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  fetchAtsConditionalJson,
  fetchAtsJson,
  formatCurrencyRange,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
  outcomeFromListing,
} from "../client.js";
import { htmlToPlainText } from "../html.js";

const AMAZON_ORIGIN = "https://www.amazon.jobs";
const AMAZON_SEARCH_URL = `${AMAZON_ORIGIN}/en/search.json`;
/** The largest `result_limit` search.json accepts. */
const AMAZON_PAGE_SIZE = 100;
/** search.json refuses any offset past this many results for one query. */
const AMAZON_MAX_RESULTS = 10_000;
/** Postings whose primary location is in the US or Canada. */
const AMAZON_COUNTRY_CODES = ["USA", "CAN"];
const MAX_DELTA_PAGES = 3;

const AmazonLocationSchema = z.object({
  normalizedLocation: z.string().nullish(),
  /** ONSITE or VIRTUAL. */
  type: z.string().nullish(),
});

const AmazonJobSchema = z.object({
  id_icims: z.string().min(1),
  title: z.string().min(1),
  job_path: z.string().startsWith("/"),
  normalized_location: z.string().nullish(),
  /** Each entry is a JSON-encoded location object. */
  locations: z.array(z.string()).nullish(),
  description: z.string().nullish(),
  basic_qualifications: z.string().nullish(),
  preferred_qualifications: z.string().nullish(),
  /** "December 10, 2026". */
  posted_date: z.string().nullish(),
});

const AmazonSearchResponseSchema = z.object({
  /** A refused query answers HTTP 200 with this set and no jobs. */
  error: z.string().nullish(),
  /** Matches for the query, capped at 10,000. */
  hits: z.number().int().nonnegative(),
  jobs: z.array(AmazonJobSchema).nullish(),
  /** Each facet lists `{ value: count }` entries. */
  facets: z.record(z.array(z.record(z.number()))).nullish(),
});

type AmazonJob = z.infer<typeof AmazonJobSchema>;
type AmazonSearchResponse = z.infer<typeof AmazonSearchResponseSchema>;

/** Pay lines, one per location: "USA, WA, Seattle - 143,700.00 - 194,400.00 USD annually". */
const AMAZON_PAY_PATTERN =
  /(\d[\d,]*(?:\.\d+)?)\s*-\s*(\d[\d,]*(?:\.\d+)?)\s+([A-Z]{3})\s+(annually|hourly)/g;

async function searchAmazon(
  query: string[][],
  options: AtsFetchOptions | undefined,
): Promise<AmazonSearchResponse> {
  const url = `${AMAZON_SEARCH_URL}?${new URLSearchParams(query)}`;
  const response = await fetchAtsJson({
    source: "amazon",
    url,
    schema: AmazonSearchResponseSchema,
    options,
  });
  if (response.error) {
    throw new AtsRequestError("amazon", url, 200, response.error);
  }
  return response;
}

function parseAmazonLocations(job: AmazonJob): Array<z.infer<typeof AmazonLocationSchema>> {
  return (job.locations ?? []).flatMap((raw) => {
    try {
      const parsed = AmazonLocationSchema.safeParse(JSON.parse(raw));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
}

/** The lowest and highest pay across the posting's pay lines, in the first line's currency and unit. */
function extractAmazonSalaryRange(job: AmazonJob): string | null {
  const text = [job.description, job.basic_qualifications, job.preferred_qualifications].join(" ");
  const lines = [...text.matchAll(AMAZON_PAY_PATTERN)].map((match) => ({
    min: Number((match[1] ?? "").replaceAll(",", "")),
    max: Number((match[2] ?? "").replaceAll(",", "")),
    currency: match[3] ?? "",
    unit: match[4] ?? "",
  }));
  const first = lines[0];
  if (!first) {
    return null;
  }
  const same = lines.filter((line) => line.currency === first.currency && line.unit === first.unit);
  const min = Math.min(...same.map((line) => line.min));
  const max = Math.max(...same.map((line) => line.max));
  // formatCurrencyRange rounds to whole units, which would misstate an hourly rate.
  return first.unit === "hourly"
    ? `${min.toFixed(2)} - ${max.toFixed(2)} ${first.currency} per hour`
    : formatCurrencyRange({ min, max, currency: first.currency });
}

function normalizeAmazonJob(
  job: AmazonJob,
  context: { company?: string; companyLogoUrl?: string | null },
): NormalizedAtsPosting {
  const locations = parseAmazonLocations(job);
  const locationNames = [
    job.normalized_location,
    ...locations.map((location) => location.normalizedLocation),
  ]
    .map((name) => name?.trim() ?? "")
    .filter((name) => name.length > 0);
  const types = locations.map((location) => location.type);
  const description = [
    job.description ?? "",
    job.basic_qualifications ? `<h3>Basic Qualifications</h3>${job.basic_qualifications}` : "",
    job.preferred_qualifications
      ? `<h3>Preferred Qualifications</h3>${job.preferred_qualifications}`
      : "",
  ].join("");

  return NormalizedAtsPostingSchema.parse({
    source: "amazon",
    externalId: job.id_icims,
    company: context.company?.trim() || SOURCE_REGISTRY.amazon.label,
    companyLogoUrl: context.companyLogoUrl ?? null,
    title: job.title.trim(),
    location: [...new Set(locationNames)].join("; "),
    remotePolicy: normalizeRemotePolicy(types.includes("VIRTUAL") ? "Remote" : null, ...types),
    salaryRange: extractAmazonSalaryRange(job),
    url: `${AMAZON_ORIGIN}${job.job_path}`,
    description: htmlToPlainText(description),
    publishedAt: normalizeIsoTimestamp(job.posted_date ? `${job.posted_date} UTC` : null),
  });
}

async function pollAmazonDelta(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  const countryFilter = AMAZON_COUNTRY_CODES.map((code) => ["normalized_country_code[]", code]);
  const listed = new Map<string, NormalizedAtsPosting>();
  let firstEtag: string | null = null;
  let firstLastModified: string | null = null;
  let pagesFetched = 0;
  let stoppedEarly = false;
  let hits = 0;

  for (let offset = 0; ; offset += AMAZON_PAGE_SIZE) {
    pagesFetched += 1;
    const query = [
      ["result_limit", String(AMAZON_PAGE_SIZE)],
      ["offset", String(offset)],
      ["sort", "recent"],
      ...countryFilter,
    ];
    const url = `${AMAZON_SEARCH_URL}?${new URLSearchParams(query)}`;
    let page: AmazonSearchResponse;
    if (offset === 0) {
      const result = await fetchAtsConditionalJson({
        source: "amazon",
        url,
        schema: AmazonSearchResponseSchema,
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
      if (result.data.error) {
        throw new AtsRequestError("amazon", url, 200, result.data.error);
      }
      firstEtag = result.etag;
      firstLastModified = result.lastModified;
      page = result.data;
    } else {
      page = await searchAmazon(query, context);
    }

    hits = page.hits;
    const jobs = page.jobs ?? [];
    let pageUnseen = 0;
    for (const job of jobs) {
      if (!context.seenExternalIds.has(job.id_icims)) {
        pageUnseen += 1;
      }
      if (!listed.has(job.id_icims)) {
        listed.set(job.id_icims, normalizeAmazonJob(job, board));
      }
    }
    const end = Math.min(page.hits, AMAZON_MAX_RESULTS);
    if (jobs.length === 0 || offset + AMAZON_PAGE_SIZE >= end) {
      break;
    }
    if (pageUnseen === 0 || pagesFetched >= MAX_DELTA_PAGES) {
      stoppedEarly = true;
      break;
    }
  }

  return {
    ...outcomeFromListing([...listed.values()], context.seenExternalIds),
    completedCleanly: true,
    provesCoverage: !stoppedEarly && hits < AMAZON_MAX_RESULTS,
    etag: firstEtag,
    lastModified: firstLastModified,
  };
}

/**
 * search.json serves at most 10,000 results per query and the US alone lists more, so full
 * reconciliation partitions the North America catalog by job category. Delta polls fetch only
 * the newest unpartitioned pages (with HTTP 304 support).
 */
export async function pollAmazonBoard(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  if (context.mode === "delta") {
    return pollAmazonDelta(board, context);
  }
  const countryFilter = AMAZON_COUNTRY_CODES.map((code) => ["normalized_country_code[]", code]);
  const facetQuery = [["result_limit", "1"], ["facets[]", "category"], ...countryFilter];
  const categoryFacet = (await searchAmazon(facetQuery, context)).facets?.category_facet;
  if (!categoryFacet) {
    throw new AtsRequestError("amazon", AMAZON_SEARCH_URL, 200, "category facet missing");
  }
  const categories = categoryFacet.flatMap((entry) => Object.keys(entry));

  const listed = new Map<string, NormalizedAtsPosting>();
  let capped = false;
  for (const category of categories) {
    for (let offset = 0; ; offset += AMAZON_PAGE_SIZE) {
      const page = await searchAmazon(
        [
          ["result_limit", String(AMAZON_PAGE_SIZE)],
          ["offset", String(offset)],
          ["sort", "recent"],
          ["category[]", category],
          ...countryFilter,
        ],
        context,
      );
      capped ||= page.hits >= AMAZON_MAX_RESULTS;
      const jobs = page.jobs ?? [];
      for (const job of jobs) {
        if (!listed.has(job.id_icims)) {
          listed.set(job.id_icims, normalizeAmazonJob(job, board));
        }
      }
      const end = Math.min(page.hits, AMAZON_MAX_RESULTS);
      if (jobs.length === 0 || offset + AMAZON_PAGE_SIZE >= end) {
        break;
      }
    }
  }

  return {
    ...outcomeFromListing([...listed.values()], context.seenExternalIds),
    completedCleanly: !capped,
  };
}

export async function fetchAmazonPosting(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
): Promise<NormalizedAtsPosting> {
  const response = await searchAmazon(
    [
      ["result_limit", "1"],
      ["job_id_icims[]", params.externalId],
    ],
    options,
  );
  const job = response.jobs?.find((candidate) => candidate.id_icims === params.externalId);
  if (!job) {
    throw new AtsJobNotFoundError("amazon", params.boardToken, params.externalId);
  }
  return normalizeAmazonJob(job, params);
}

export const amazonAdapter: SourceAdapter = {
  source: "amazon",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: 0,
  supportsDeltaPoll: true,
  pollBoard: pollAmazonBoard,
  fetchPosting: fetchAmazonPosting,
};

export const amazonJobUrl: CompanyJobUrl = {
  hosts: new Set(["www.amazon.jobs", "amazon.jobs", "account.amazon.jobs", "atoz.amazon"]),
  /**
   * `/en/jobs/<id>/<slug>`, `/jobs/<id>`, other locales such as `/en-gb/`, and the apply
   * page `account.amazon.jobs/jobs/<id>/apply` or `/en-US/applicant/jobs/<id>/apply`.
   */
  externalIdFromUrl: (url) =>
    url.pathname.match(/(?:^|\/)jobs\/(?:job\/)?(\d+)(?:\/|$)/)?.[1] ?? null,
};
