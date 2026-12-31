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
  withRequestTimeout,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import type { TenantAdapter } from "./contract.js";
import { pathBoard } from "./path-board.js";

const hosts = ["jobs.smartrecruiters.com", "careers.smartrecruiters.com"];
const text = z.string().nullish();
const Job = z.object({
  id: z.string().regex(/^\d+$/),
  uuid: z.string().trim().min(1).nullish(),
  name: z.string().trim().min(1),
  releasedDate: text,
  company: z.object({ name: text, identifier: text }).nullish(),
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

const PublicationSummary = z.object({
  id: z.string().regex(/^\d+$/),
  uuid: z.string().trim().min(1).nullish(),
  company: z.object({ identifier: text }).nullish(),
});

const PUBLICATION_ID_CACHE_LIMIT = 500;
const PUBLICATION_RESOLVE_TIMEOUT_MS = 5_000;
const publicationIdCache = new WeakMap<typeof fetch, Map<string, string>>();

function publicationCacheKey(boardToken: string, publicationId: string): string {
  return `${boardToken.toLowerCase()}:${publicationId.toLowerCase()}`;
}

function getPublicationCache(fetchImpl: typeof fetch): Map<string, string> {
  let cache = publicationIdCache.get(fetchImpl);
  if (!cache) {
    cache = new Map();
    publicationIdCache.set(fetchImpl, cache);
  }
  return cache;
}

function rememberPublicationId(
  fetchImpl: typeof fetch,
  boardToken: string,
  publicationId: string,
  postingId: string,
): void {
  const cache = getPublicationCache(fetchImpl);
  const key = publicationCacheKey(boardToken, publicationId);
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= PUBLICATION_ID_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, postingId);
}

function postingsUrl(boardToken: string) {
  return `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(boardToken)}/postings`;
}

export async function resolveSmartRecruitersPostingId(
  boardToken: string,
  publicationId: string,
  options?: AtsFetchOptions,
): Promise<string | null> {
  if (/^\d+$/.test(publicationId)) return publicationId;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const cache = getPublicationCache(fetchImpl);
  const cached = cache.get(publicationCacheKey(boardToken, publicationId));
  if (cached !== undefined) return cached;

  const { signal } = withRequestTimeout(options, PUBLICATION_RESOLVE_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(`${postingsUrl(boardToken)}/${encodeURIComponent(publicationId)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
    });
  } catch {
    return null;
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    return null;
  }
  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch {
    return null;
  }
  const parsed = PublicationSummary.safeParse(rawJson);
  if (!parsed.success) return null;
  if (parsed.data.uuid && parsed.data.uuid.toLowerCase() !== publicationId.toLowerCase()) {
    return null;
  }
  const companyId = parsed.data.company?.identifier?.trim();
  if (companyId && companyId.toLowerCase() !== boardToken.toLowerCase()) {
    return null;
  }
  rememberPublicationId(fetchImpl, boardToken, publicationId, parsed.data.id);
  return parsed.data.id;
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
  const isNumericId = /^\d+$/.test(externalId);
  let canonicalId: string;
  if (isNumericId) {
    if (job.id && job.id !== externalId) {
      throw new AtsRequestError("smartrecruiters", url, 200, "Mismatched posting ID");
    }
    canonicalId = externalId;
  } else {
    const companyId = job.company?.identifier?.trim();
    if (
      !job.id ||
      job.uuid?.toLowerCase() !== externalId.toLowerCase() ||
      (companyId && companyId.toLowerCase() !== boardToken.toLowerCase())
    ) {
      throw new AtsRequestError("smartrecruiters", url, 200, "Mismatched posting ID");
    }
    canonicalId = job.id;
  }
  if (job.uuid) {
    rememberPublicationId(options?.fetchImpl ?? fetch, boardToken, job.uuid, canonicalId);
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
    externalId: canonicalId,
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
const MAX_DELTA_PAGES = 5;

export const smartrecruitersAdapter: TenantAdapter = {
  source: "smartrecruiters",
  crawlPatterns: board.crawlPatterns,
  parseUrl(url) {
    return smartRecruitersOneClick(url) ?? board.parseUrl(url);
  },
  maxConcurrentBoards: 4,
  boardTimeoutMs: 60 * 60_000,
  pollIntervalMs: 0,
  supportsDeltaPoll: true,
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
    const isDelta = context.mode === "delta";
    const jobs = new Map<string, Job>();
    const first = await listPage(boardToken, 0, context);
    let page = first;
    let pagesFetched = 0;
    let stoppedEarly = false;
    for (;;) {
      pagesFetched += 1;
      const expected = jobs.size + page.content.length;
      let pageUnseen = 0;
      for (const job of page.content) {
        if (!context.seenExternalIds.has(job.id)) {
          pageUnseen += 1;
        }
        jobs.set(job.id, job);
      }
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
      if (isDelta && (pageUnseen === 0 || pagesFetched >= MAX_DELTA_PAGES)) {
        stoppedEarly = true;
        break;
      }
      page = await listPage(boardToken, jobs.size, context);
    }
    return hydrateListing({
      listed: [...jobs.values()].map((job) => ({
        externalId: job.id,
        publishedAt: normalizeIsoTimestamp(job.releasedDate),
        job,
      })),
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 2,
      provesCoverage: !stoppedEarly,
      shouldHydrate: context.shouldHydrate,
      skippedPosting: ({ externalId, job }) => {
        const location = locationLabel(job.location);
        return NormalizedAtsPostingSchema.parse({
          source: "smartrecruiters",
          externalId,
          company: job.company?.name?.trim() || board.company || humanizeBoardToken(boardToken),
          companyLogoUrl: board.companyLogoUrl ?? null,
          title: job.name,
          url: `https://jobs.smartrecruiters.com/${encodeURIComponent(boardToken)}/${externalId}`,
          location,
          remotePolicy: normalizeRemotePolicy(
            job.location?.hybrid ? "Hybrid" : null,
            job.location?.remote,
            location,
          ),
          salaryRange: null,
          description: "",
          publishedAt: normalizeIsoTimestamp(job.releasedDate),
        });
      },
      fetchDetail: (ref) => detail({ ...board, externalId: ref.externalId }, context, ref.job),
    });
  },
  fetchPosting: detail,
};
