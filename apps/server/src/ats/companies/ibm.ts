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
  type BoardPollOutcome,
  COMPANY_POLL_INTERVAL_MS,
  type CompanyJobUrl,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  fetchAtsJson,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
  outcomeFromListing,
} from "../client.js";

/**
 * IBM's site-search API, the Elasticsearch front door ibm.com/careers/search calls. Its
 * careers index holds every open posting with its full text, so no posting page is fetched.
 * The postings' own site, careers.ibm.com, answers every request with an AWS WAF challenge.
 */
const SEARCH_URL = "https://www-api.ibm.com/search/api/v2";

/** The API's ceiling: size 101 is a 400. */
const PAGE_SIZE = 100;

/** The API serves no hits from offset 9,990 on, so a longer listing cannot be read whole. */
const MAX_FROM = 9_990;

/** Every posting names exactly one country, so this drops only postings outside the US and Canada. */
const NORTH_AMERICA_FILTER = { terms: { field_keyword_05: ["United States", "Canada"] } };

/**
 * One hit's `_source`. The `field_*` names are the index's generic facet slots, read off the
 * live index. The API returns only the `_source` fields a request names.
 */
const IbmSourceSchema = z.object({
  /** The job ID. */
  field_text_01: z.number().int().positive(),
  title: z.string().min(1),
  /** The posting text flattened to one line, with the facet values below appended. */
  body: z.string(),
  /** YYYY-MM-DD. */
  dcdate: z.string().nullish(),
  /** Country name, "United States". */
  field_keyword_05: z.string().nullish(),
  /** Area of work, "Consulting". */
  field_keyword_08: z.string().nullish(),
  /** "Hybrid", "Remote", or empty. On-site is never stated. */
  field_keyword_17: z.string().nullish(),
  /** "Professional", "Entry Level", or "Internship". */
  field_keyword_18: z.string().nullish(),
  /** "Dallas, US", "Multiple Cities", or "No City, US". */
  field_keyword_19: z.string().nullish(),
  /** Hiring legal entity, "(0147) International Business Machines Corporation". */
  field_keyword_20: z.string().nullish(),
  /** Each city by name, or the single placeholder "No City". */
  field_keyword_21: z.array(z.string()).nullish(),
  /** Skills. */
  field_keyword_23: z.array(z.string()).nullish(),
});

const SOURCE_FIELDS = Object.keys(IbmSourceSchema.shape);

const IbmPostingSchema = IbmSourceSchema.transform((source) => ({
  jobId: String(source.field_text_01),
  title: source.title,
  body: source.body,
  postedOn: source.dcdate ?? null,
  country: source.field_keyword_05?.trim() ?? "",
  workMode: source.field_keyword_17 ?? "",
  cities: source.field_keyword_21 ?? [],
  /** What the index appends to `body`: the non-empty facets, space-separated, in this order. */
  bodySuffix: [
    source.field_keyword_05,
    source.field_keyword_08,
    source.field_keyword_17,
    source.field_keyword_18,
    source.field_keyword_19,
    ...(source.field_keyword_21 ?? []),
    source.field_keyword_20,
    ...(source.field_keyword_23 ?? []),
  ]
    .map((facet) => facet?.trim() ?? "")
    .filter((facet) => facet !== "")
    .join(" "),
}));

type IbmPosting = z.infer<typeof IbmPostingSchema>;

const SearchResponseSchema = z.object({
  hits: z.object({
    total: z.object({ value: z.number().int().nonnegative(), relation: z.string() }),
    hits: z.array(z.object({ _source: IbmPostingSchema })),
  }),
});

/** `fetchAtsJson` sends a GET; this fetch sends its request as a JSON POST of `body` instead. */
function searchIbm(
  params: { from: number; size: number; filter: object },
  options: AtsFetchOptions | undefined,
) {
  const body = {
    appId: "careers",
    scopes: ["careers2"],
    query: { bool: { must: [] } },
    post_filter: { bool: { must: [params.filter] } },
    from: params.from,
    size: params.size,
    // An empty query scores every posting alike, so only a sort on the unique `id` keeps
    // offset paging from skipping and repeating postings.
    sort: [{ id: "asc" }],
    _source: SOURCE_FIELDS,
  };
  return fetchAtsJson({
    source: "ibm",
    url: SEARCH_URL,
    schema: SearchResponseSchema,
    body,
    options,
  });
}

/**
 * Walks the North America listing to its end. A posting published or withdrawn mid-walk
 * shifts the offsets, so the walk is whole only when it read exactly the stated count.
 */
async function listIbmPostings(
  context: PollBoardContext,
): Promise<{ postings: IbmPosting[]; whole: boolean }> {
  const byId = new Map<string, IbmPosting>();
  for (let from = 0; from < MAX_FROM; from += PAGE_SIZE) {
    const { hits } = await searchIbm(
      { from, size: PAGE_SIZE, filter: NORTH_AMERICA_FILTER },
      context,
    );
    for (const hit of hits.hits) {
      if (!byId.has(hit._source.jobId)) {
        byId.set(hit._source.jobId, hit._source);
      }
    }
    if (hits.hits.length < PAGE_SIZE || from + PAGE_SIZE >= hits.total.value) {
      const whole = hits.total.relation === "eq" && byId.size === hits.total.value;
      return { postings: [...byId.values()], whole };
    }
  }
  return { postings: [...byId.values()], whole: false };
}

/** "POUGHKEEPSIE" reads as "Poughkeepsie"; a city typed in mixed case is kept as typed. */
function readableCity(city: string): string {
  const trimmed = city.trim();
  if (trimmed !== trimmed.toUpperCase()) {
    return trimmed;
  }
  return trimmed.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, lead, letter) => {
    return `${lead}${letter.toUpperCase()}`;
  });
}

/** Each city with its country, or the country alone when the posting names no city. */
function ibmLocation(posting: IbmPosting): string {
  const cities = posting.cities
    .map(readableCity)
    .filter((city) => city !== "" && city.toLowerCase() !== "no city");
  if (cities.length === 0) {
    return posting.country;
  }
  return cities
    .map((city) => (posting.country === "" ? city : `${city}, ${posting.country}`))
    .join("; ");
}

/** An inline bullet, between runs of spaces that are as often no-break spaces as ASCII ones. */
const INLINE_BULLET_PATTERN = /\s+[•·*●○▪]\s+/g;

function ibmDescription(posting: IbmPosting): string {
  const body = posting.body.trim();
  const text = body.endsWith(posting.bodySuffix)
    ? body.slice(0, body.length - posting.bodySuffix.length)
    : body;
  return (
    text
      // The one mojibake the index carries: a UTF-8 right single quote read as Windows-1252.
      .replaceAll("â€™", "’")
      .replace(INLINE_BULLET_PATTERN, "\n- ")
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .join("\n")
      .trim()
  );
}

function normalizeIbmPosting(
  posting: IbmPosting,
  context: { company?: string; companyLogoUrl?: string | null },
): NormalizedAtsPosting {
  const location = ibmLocation(posting);
  return NormalizedAtsPostingSchema.parse({
    source: "ibm",
    externalId: posting.jobId,
    company: context.company?.trim() || SOURCE_REGISTRY.ibm.label,
    companyLogoUrl: context.companyLogoUrl ?? null,
    title: posting.title.replace(/\s+/g, " ").trim(),
    location,
    remotePolicy: normalizeRemotePolicy(posting.workMode, location),
    salaryRange: null,
    url: `https://careers.ibm.com/careers/JobDetail?jobId=${posting.jobId}`,
    description: ibmDescription(posting),
    publishedAt: normalizeIsoTimestamp(posting.postedOn),
  });
}

export async function pollIbmBoard(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  const { postings, whole } = await listIbmPostings(context);
  const listed = postings.map((posting) => normalizeIbmPosting(posting, board));
  return { ...outcomeFromListing(listed, context.seenExternalIds), completedCleanly: whole };
}

export async function fetchIbmPosting(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
): Promise<NormalizedAtsPosting> {
  const { hits } = await searchIbm(
    { from: 0, size: 1, filter: { term: { field_text_01: params.externalId } } },
    options,
  );
  const posting = hits.hits[0]?._source;
  if (posting === undefined) {
    throw new AtsJobNotFoundError("ibm", params.boardToken, params.externalId);
  }
  return normalizeIbmPosting(posting, params);
}

export const ibmAdapter: SourceAdapter = {
  source: "ibm",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
  pollBoard: pollIbmBoard,
  fetchPosting: fetchIbmPosting,
};

export const ibmJobUrl: CompanyJobUrl = {
  hosts: new Set(["careers.ibm.com"]),
  // `/[<locale>/]careers/JobDetail?jobId=<id>` or `/[<locale>/]careers/JobDetail/<slug>/<id>`.
  externalIdFromUrl: (url) => {
    const segments = url.pathname
      .split("/")
      .filter((segment) => segment.length > 0)
      .map((segment) => segment.toLowerCase());
    const at = segments.indexOf("jobdetail");
    if (at < 1 || segments[at - 1] !== "careers") {
      return null;
    }
    const id = url.searchParams.get("jobId") ?? segments[segments.length - 1] ?? "";
    return /^\d+$/.test(id) ? id : null;
  },
};
