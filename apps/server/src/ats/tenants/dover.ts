import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  type ConditionalCacheHeaders,
  type FetchPostingParams,
  fetchAtsConditional,
  fetchAtsJson,
  formatCurrencyRange,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import type { TenantAdapter } from "./contract.js";

const host = "jobs.dover.com";
const app = "app.dover.com";
const api = `https://${host}/api/v1`;
const uuid = z.string().uuid().toLowerCase();
const text = z.string().trim().min(1);
const slug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,99}$/i)
  .toLowerCase()
  .refine(
    (value) => !/^(api|apply|jobs|static|assets|login|signup|sitemap|robots|auth)$/.test(value),
  );

function parseUrl(url: URL) {
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  const path = url.pathname;
  const match =
    url.host === host
      ? /^\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path)
      : url.host === app
        ? (/^\/jobs\/([^/]+)\/?$/.exec(path) ?? /^\/apply\/([^/]+)\/([^/]+)\/?$/.exec(path))
        : null;
  if (!match) return null;
  const boardToken = slug.safeParse(match[1]).data;
  if (!boardToken) return null;
  if (!match[2]) return { boardToken, externalId: null };
  const externalId = uuid.safeParse(match[2]).data;
  return externalId ? { boardToken, externalId } : null;
}

const Company = z.object({ id: uuid, slug, name: text, logo: z.string().nullish() });
const Role = z.object({
  id: uuid,
  title: text,
  is_sample: z.boolean(),
  workplace_type: z.string().nullish(),
  locations: z
    .array(
      z.object({
        name: z.string().nullish(),
        location_type: z.string().nullish(),
        location_option: z
          .object({
            display_name: z.string().nullish(),
            country: z.string().nullish(),
          })
          .nullish(),
      }),
    )
    .nullish(),
});
const Summary = Role.extend({ is_published: z.boolean() });
const Page = z.object({
  count: z.number().int().nonnegative(),
  next: text.nullable(),
  results: z.array(Summary),
});
const Detail = Role.extend({
  client_id: uuid,
  active: z.boolean(),
  is_private: z.boolean(),
  user_provided_description: z.string().nullish(),
  created: z.string().nullish(),
  compensation: z
    .object({
      lower_bound: z.number().nullish(),
      upper_bound: z.number().nullish(),
      currency_code: z.string().nullish(),
      open_to_sharing_comp: z.boolean(),
      salary_range_type: z.string().nullish(),
    })
    .nullish(),
});

const COMPANY_CACHE_LIMIT = 2_000;
const companyCache = new WeakMap<typeof fetch, Map<string, z.infer<typeof Company>>>();

async function company(boardToken: string, options?: AtsFetchOptions) {
  const token = slug.parse(boardToken);
  const fetchImpl = options?.fetchImpl ?? fetch;
  let cache = companyCache.get(fetchImpl);
  if (!cache) {
    cache = new Map();
    companyCache.set(fetchImpl, cache);
  }
  const cached = cache.get(token);
  if (cached) return cached;

  const url = `${api}/careers-page-slug/${token}`;
  const client = await fetchAtsJson({ source: "dover", url, schema: Company, options });
  if (client.slug !== token)
    throw new AtsRequestError("dover", url, 200, "Mismatched company slug");
  if (cache.size >= COMPANY_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(token, client);
  return client;
}

async function listConditional(
  boardToken: string,
  options: AtsFetchOptions,
  conditional?: ConditionalCacheHeaders,
) {
  const client = await company(boardToken, options);
  const jobs = new Map<string, z.infer<typeof Summary>>();
  let total: number | undefined;
  let firstEtag: string | null = null;
  let firstLastModified: string | null = null;
  let multiPage = false;

  // Compute offsets locally. A provider-supplied next URL must never choose the request host.
  for (;;) {
    const isFirstPage = jobs.size === 0;
    const url = `${api}/careers-page/${client.id}/jobs?limit=100&offset=${jobs.size}`;
    const result = await fetchAtsConditional({
      source: "dover",
      url,
      options,
      conditional: isFirstPage ? conditional : undefined,
      headers: { Accept: "application/json" },
    });
    if (result.notModified) {
      return result;
    }
    const { response } = result;
    if (isFirstPage) {
      firstEtag = result.etag;
      firstLastModified = result.lastModified;
    }
    if (response.status !== 200 || response.headers.has("content-range")) {
      await response.body?.cancel();
      throw new AtsRequestError("dover", url, response.status, "Partial job listing");
    }
    const page = Page.safeParse(await response.json().catch(() => null)).data;
    if (!page) throw new AtsRequestError("dover", url, 200, "Invalid job listing");
    total ??= page.count;
    const expectedSize = jobs.size + page.results.length;
    for (const job of page.results) jobs.set(job.id, job);
    if (
      page.count !== total ||
      (page.next === null && /rel="?next\b/i.test(response.headers.get("link") ?? "")) ||
      jobs.size !== expectedSize ||
      jobs.size > total ||
      (page.next === null ? jobs.size !== total : !page.results.length || jobs.size === total)
    )
      throw new AtsRequestError("dover", url, 200, "Incomplete or inconsistent job listing");
    if (!page.next) break;
    multiPage = true;
  }
  return {
    notModified: false as const,
    client,
    jobs: [...jobs.values()].filter((job) => job.is_published && !job.is_sample),
    // Only cache conditional validators when the entire board fits on page 0.
    etag: multiPage ? null : firstEtag,
    lastModified: multiPage ? null : firstLastModified,
  };
}

async function list(boardToken: string, options: AtsFetchOptions) {
  const result = await listConditional(boardToken, options);
  if (result.notModified) {
    throw new AtsRequestError("dover", api, 304, "Unexpected 304 Not Modified");
  }
  return { client: result.client, jobs: result.jobs };
}

function places(job: z.infer<typeof Role>) {
  return (job.locations?.length ? job.locations : [{}]).map((place) => ({
    locations: [place.name || place.location_option?.display_name || ""],
    countryCode: place.location_option?.country?.toUpperCase() || null,
    remote: job.workplace_type === "REMOTE" || place.location_type === "REMOTE",
  }));
}

async function detail(
  params: FetchPostingParams,
  client: z.infer<typeof Company>,
  options?: AtsFetchOptions,
) {
  const { externalId, boardToken } = params;
  const url = `${api}/inbound/application-portal-job/${externalId}`;
  const job = await fetchAtsJson({
    source: "dover",
    url,
    schema: Detail,
    options,
    notFoundContext: params,
  });
  // Dover's detail API is global, so the pasted slug alone cannot establish ownership.
  if (job.id !== externalId || job.client_id !== client.id)
    throw new AtsRequestError("dover", url, 200, "Mismatched posting or company ID");
  if (!job.active || job.is_private || job.is_sample)
    throw new AtsJobNotFoundError("dover", boardToken, externalId);
  const description = htmlToPlainText(job.user_provided_description ?? "");
  if (!description) throw new AtsRequestError("dover", url, 200, "Empty job description");
  const locations = places(job);
  const location = [...new Set(locations.flatMap((p) => p.locations).filter(Boolean))].join("; ");
  const pay = job.compensation;
  const range = pay?.open_to_sharing_comp
    ? formatCurrencyRange({
        min: pay.lower_bound,
        max: pay.upper_bound,
        currency: pay.currency_code,
      })
    : null;
  const period = pay?.salary_range_type;
  return NormalizedAtsPostingSchema.parse({
    source: "dover",
    externalId,
    company: client.name,
    companyLogoUrl: params.companyLogoUrl ?? client.logo ?? null,
    title: job.title,
    url: `https://${host}/${client.slug}/${externalId}`,
    location,
    remotePolicy: normalizeRemotePolicy(
      job.workplace_type,
      location,
      locations.some((p) => p.remote),
    ),
    salaryRange:
      range && period && period !== "YEARLY" ? `${range} (${period.toLowerCase()})` : range,
    description,
    publishedAt: normalizeIsoTimestamp(job.created),
  });
}

export const doverAdapter: TenantAdapter = {
  source: "dover",
  crawlPatterns: [
    { kind: "path", host },
    { kind: "path", host: app },
  ],
  parseUrl,
  maxConcurrentBoards: 4,
  boardTimeoutMs: 5 * 60_000,
  pollIntervalMs: 0,
  async probeListing(boardToken, options) {
    const { client, jobs } = await list(boardToken, options);
    return { listedCompany: client.name, postings: jobs.flatMap(places) };
  },
  async pollBoard(board, context) {
    const result = await listConditional(board.boardToken, context, context.conditional);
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
    const { client, jobs } = result;
    return hydrateListing({
      listed: jobs.map((job) => ({ externalId: job.id, job })),
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 2,
      etag: result.etag,
      lastModified: result.lastModified,
      shouldHydrate: context.shouldHydrate,
      skippedPosting: ({ externalId, job }) => {
        const locations = places(job);
        const location = [...new Set(locations.flatMap((p) => p.locations).filter(Boolean))].join(
          "; ",
        );
        return NormalizedAtsPostingSchema.parse({
          source: "dover",
          externalId,
          company: board.company || client.name,
          companyLogoUrl: board.companyLogoUrl ?? client.logo ?? null,
          title: job.title,
          url: `https://${host}/${client.slug}/${externalId}`,
          location,
          remotePolicy: normalizeRemotePolicy(
            job.workplace_type,
            location,
            locations.some((p) => p.remote),
          ),
          salaryRange: null,
          description: "",
          publishedAt: null,
        });
      },
      fetchDetail: ({ externalId }) => detail({ ...board, externalId }, client, context),
    });
  },
  async fetchPosting(params, options) {
    const externalId = uuid.parse(params.externalId);
    return detail({ ...params, externalId }, await company(params.boardToken, options), options);
  },
};
