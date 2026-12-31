import { type NormalizedAtsPosting, NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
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

const host = "apply.workable.com";
const shortPath = /^\/j\/([\w-]+)(?:\/apply)?\/?$/;
const MAX_DELTA_PAGES = 10;

const boardUrls = pathBoard([host], shortPath);

// Workable's short /j/<shortcode> links omit the account. Its redirect names the board.
export async function resolveWorkableShortUrl(url: URL, options: AtsFetchOptions): Promise<URL> {
  const id = shortPath.exec(url.pathname)?.[1];
  if (url.host !== host || !id || !["https:", "http:"].includes(url.protocol)) return url;

  const short = `https://${host}/j/${id}`;
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(short, {
      redirect: "manual",
      signal: options.signal,
    });
  } catch (error) {
    throw new AtsRequestError("workable", short, null, String(error));
  }
  await response.body?.cancel();
  if (response.status === 404 || response.status === 410) {
    throw new AtsJobNotFoundError("workable", "", id);
  }
  const location = response.headers.get("location");
  if (location && response.status >= 300 && response.status < 400) {
    const target = URL.parse(location, short);
    if (target?.protocol === "https:" && boardUrls.parseUrl(target)?.externalId === id)
      return target;
  }
  throw new AtsRequestError("workable", short, response.status, "Missing board redirect");
}

const Location = z.object({
  city: z.string().nullish(),
  state: z.string().nullish(),
  region: z.string().nullish(),
  country: z.string().nullish(),
  countryCode: z.string().nullish(),
});

const ListingJob = z.object({
  shortcode: z.string().regex(/^[\w-]+$/),
  title: z.string().trim().min(1),
  remote: z.boolean().nullish(),
  workplace: z.string().nullish(),
  location: Location.nullish(),
  locations: z.array(Location).nullish(),
  published: z.string().nullish(),
});

const ListingPage = z.object({
  total: z.number().int().nonnegative(),
  nextPage: z.string().min(1).nullish(),
  results: z.array(ListingJob),
});

const DetailJob = ListingJob.partial().extend({
  shortcode: z
    .string()
    .regex(/^[\w-]+$/)
    .optional(),
  title: z.string().trim().min(1).optional(),
  description: z.string().nullish(),
  requirements: z.string().nullish(),
  benefits: z.string().nullish(),
});

type WorkableListingJob = z.infer<typeof ListingJob>;
type WorkablePlace = { label: string; countryCode: string | null; remote: boolean };

function v3Url(boardToken: string) {
  return `https://${host}/api/v3/accounts/${encodeURIComponent(boardToken)}/jobs`;
}

function v2DetailUrl(boardToken: string, shortcode: string) {
  return `https://${host}/api/v2/accounts/${encodeURIComponent(boardToken)}/jobs/${encodeURIComponent(shortcode)}`;
}

function listPage(boardToken: string, nextPage: string | null, options?: AtsFetchOptions) {
  return fetchAtsJson({
    source: "workable",
    url: v3Url(boardToken),
    schema: ListingPage,
    body: {
      query: "",
      location: [],
      department: [],
      worktype: [],
      remote: [],
      ...(nextPage ? { token: nextPage } : {}),
    },
    options,
  });
}

function extractPlaces(job: {
  location?: z.infer<typeof Location> | null;
  locations?: z.infer<typeof Location>[] | null;
  remote?: boolean | null;
  workplace?: string | null;
}): WorkablePlace[] {
  const raw = job.locations?.length ? job.locations : job.location ? [job.location] : [];
  const isRemote = job.remote === true || job.workplace?.toLowerCase() === "remote";
  if (raw.length === 0) {
    return [{ label: "", countryCode: null, remote: isRemote }];
  }
  return raw.map((place) => ({
    label: [place.city, place.region ?? place.state, place.country].filter(Boolean).join(", "),
    countryCode: place.countryCode ?? (place.country?.length === 2 ? place.country : null),
    remote: isRemote,
  }));
}

function formatLocation(places: readonly WorkablePlace[]): string {
  return [...new Set(places.map((p) => p.label).filter(Boolean))].join("; ");
}

function normalizeWorkablePosting(
  board: { boardToken: string; company?: string; companyLogoUrl?: string | null },
  externalId: string,
  meta: {
    title: string;
    places: readonly WorkablePlace[];
    workplace?: string | null;
    published?: string | null;
    description: string;
  },
): NormalizedAtsPosting {
  const location = formatLocation(meta.places);
  const workplaceSignal = meta.workplace?.replaceAll("_", " ") ?? null;
  return NormalizedAtsPostingSchema.parse({
    source: "workable",
    externalId,
    company: board.company || humanizeBoardToken(board.boardToken),
    companyLogoUrl: board.companyLogoUrl ?? null,
    title: meta.title,
    url: `https://${host}/${encodeURIComponent(board.boardToken)}/j/${externalId}/`,
    location,
    remotePolicy: normalizeRemotePolicy(
      workplaceSignal,
      location,
      meta.places.some((p) => p.remote),
    ),
    salaryRange: null,
    description: meta.description,
    publishedAt: normalizeIsoTimestamp(meta.published),
  });
}

async function fetchDetail(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
  listed?: { job: WorkableListingJob; places: WorkablePlace[] },
): Promise<NormalizedAtsPosting> {
  const url = v2DetailUrl(params.boardToken, params.externalId);
  const job = await fetchAtsJson({
    source: "workable",
    url,
    schema: DetailJob,
    notFoundContext: params,
    options,
  });
  if (job.shortcode && job.shortcode !== params.externalId) {
    throw new AtsRequestError("workable", url, 200, "Mismatched posting shortcode");
  }
  const description = [job.description, job.requirements, job.benefits]
    .map((section) => htmlToPlainText(section ?? ""))
    .filter(Boolean)
    .join("\n\n");
  if (!description) {
    throw new AtsRequestError("workable", url, 200, "Empty Workable job description");
  }
  const detailPlaces = extractPlaces(job);
  const places = detailPlaces.some((p) => p.label)
    ? detailPlaces
    : (listed?.places ?? detailPlaces);
  const title = job.title?.trim() || listed?.job.title;
  if (!title) {
    throw new AtsRequestError("workable", url, 200, "Missing Workable job title");
  }
  return normalizeWorkablePosting(params, params.externalId, {
    title,
    places,
    workplace: job.workplace ?? listed?.job.workplace,
    published: job.published ?? listed?.job.published,
    description,
  });
}

export const workableAdapter: TenantAdapter = {
  source: "workable",
  ...boardUrls,
  maxConcurrentBoards: 3,
  boardTimeoutMs: 5 * 60_000,
  pollIntervalMs: 0,
  supportsDeltaPoll: true,
  async probeListing(boardToken, options) {
    const page = await listPage(boardToken, null, options);
    return {
      listedCompany: null,
      postings: page.results
        .flatMap(extractPlaces)
        .map(({ label, countryCode, remote }) => ({ locations: [label], countryCode, remote })),
    };
  },
  async pollBoard(board, context) {
    const isDelta = context.mode === "delta";
    const byCode = new Map<string, { job: WorkableListingJob; places: WorkablePlace[] }>();
    const usedTokens = new Set<string>();
    let nextPage: string | null = null;
    let pagesFetched = 0;
    let stoppedEarly = false;

    for (;;) {
      const page = await listPage(board.boardToken, nextPage, context);
      pagesFetched += 1;
      let pageUnseen = 0;
      let added = 0;
      for (const job of page.results) {
        if (!context.seenExternalIds.has(job.shortcode)) {
          pageUnseen += 1;
        }
        const existing = byCode.get(job.shortcode);
        if (existing) {
          existing.places.push(...extractPlaces(job));
        } else {
          added += 1;
          byCode.set(job.shortcode, { job, places: extractPlaces(job) });
        }
      }

      if (!page.nextPage) {
        break;
      }
      if (isDelta && (pageUnseen === 0 || pagesFetched >= MAX_DELTA_PAGES)) {
        stoppedEarly = true;
        break;
      }
      if (usedTokens.has(page.nextPage) || (page.results.length === 0 && added === 0)) {
        throw new AtsRequestError(
          "workable",
          v3Url(board.boardToken),
          200,
          "Incomplete or repeated Workable listing page",
        );
      }
      usedTokens.add(page.nextPage);
      nextPage = page.nextPage;
    }

    const listed = [...byCode.entries()].map(([externalId, entry]) => ({
      externalId,
      publishedAt: normalizeIsoTimestamp(entry.job.published),
      entry,
    }));

    return hydrateListing({
      listed,
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 2,
      provesCoverage: !stoppedEarly,
      shouldHydrate: context.shouldHydrate,
      skippedPosting: ({ externalId, entry }) =>
        normalizeWorkablePosting(board, externalId, {
          title: entry.job.title,
          places: entry.places,
          workplace: entry.job.workplace,
          published: entry.job.published,
          description: "",
        }),
      fetchDetail: ({ externalId, entry }) => fetchDetail({ ...board, externalId }, context, entry),
    });
  },
  fetchPosting: (params, options) => fetchDetail(params, options),
};
