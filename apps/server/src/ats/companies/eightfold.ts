import { setTimeout as delay } from "node:timers/promises";
import { NormalizedAtsPostingSchema, SOURCE_REGISTRY } from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type CompanyJobUrl,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  fetchAtsJson,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
  parseRetryAfterMs,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";

const MAX_DELTA_PAGES = 3;

const PositionId = z.number().int().positive().safe();
export const EightfoldPage = z.object({
  count: z.number().int().nonnegative(),
  positions: z.array(
    z.object({
      id: PositionId,
      name: z.string().trim().nullish(),
      locations: z.array(z.string()).nullish(),
      workLocationOption: z.string().nullish(),
      work_location_option: z.string().nullish(),
      postedTs: z.number().nullish(),
    }),
  ),
});

export const EightfoldPosition = z.object({
  id: PositionId,
  name: z.string().trim().min(1),
  locations: z.array(z.string()),
});

interface Position {
  id: number;
  name: string;
  locations: string[];
  html: string;
  workSite: string | null | undefined;
  publishedAt: string | null;
}

interface EightfoldSite {
  source: "microsoft" | "netflix";
  host: string;
  searchPath: string;
  /** Optional landing page that sets the anonymous session cookie before `/search` is called. */
  bootstrapPath?: string;
  normalizeListingLocations?: (locations: readonly string[]) => string[];
  pageSchema: z.ZodType<z.infer<typeof EightfoldPage>, z.ZodTypeDef, unknown>;
  detailPath: (id: string) => string;
  detailSchema: z.ZodType<Position, z.ZodTypeDef, unknown>;
  salaryRange: (description: string) => string | null;
}

interface ListedEightfoldPosition {
  externalId: string;
  publishedAt: string | null;
  name: string | null;
  locations: string[];
  workSite: string | null;
}

function extractCookieHeader(headers: Headers): string {
  return headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .filter(Boolean)
    .join("; ");
}

/**
 * Keep the anonymous session on this site's requests for one poll. Starting a new
 * session on every page trips Microsoft's rate limit; bootstrapping `/careers` first
 * obtains a session cookie before the first search request.
 */
function pollSession(site: EightfoldSite, options: AtsFetchOptions) {
  const request = options.fetchImpl ?? fetch;
  let cookie = "";
  let bootstrapped = false;
  const stop = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;

  async function bootstrapCookie(force = false): Promise<void> {
    if (!site.bootstrapPath || (bootstrapped && !force)) return;
    bootstrapped = true;
    try {
      const response = await request(`https://${site.host}${site.bootstrapPath}`, {
        method: "GET",
        signal,
      });
      const next = extractCookieHeader(response.headers);
      if (next) cookie = next;
      await response.body?.cancel();
    } catch {
      // Best-effort cookie warm-up; subsequent API requests surface real failures.
    }
  }

  const fetchImpl: typeof fetch = async (input, init) => {
    if (!cookie && site.bootstrapPath) {
      await bootstrapCookie();
    }
    for (let attempt = 0; ; attempt++) {
      const headers = new Headers(init?.headers);
      if (cookie) headers.set("Cookie", cookie);
      const response = await request(input, { ...init, headers, signal });
      if (response.ok && !cookie) {
        const next = extractCookieHeader(response.headers);
        if (next) cookie = next;
      }
      if (response.status !== 429) return response;
      const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"));
      const wait = retryAfter !== null && retryAfter > 0 ? retryAfter : 2_000 * 2 ** attempt;
      if (attempt >= 2 || wait > 30_000) {
        stop.abort();
        return response;
      }
      await response.body?.cancel();
      if (site.bootstrapPath) {
        await bootstrapCookie(true);
      }
      await delay(wait, undefined, { signal });
    }
  };
  return {
    fetchImpl,
    signal,
    rateLimiter: options.rateLimiter,
    rateLimitDomain: options.rateLimitDomain,
  };
}

async function listPositions(
  site: EightfoldSite,
  options: AtsFetchOptions,
  context: PollBoardContext,
): Promise<{ listed: ListedEightfoldPosition[]; complete: boolean; provesCoverage: boolean }> {
  const isDelta = context.mode === "delta";
  const listed: ListedEightfoldPosition[] = [];
  let complete = true;
  let stoppedEarly = false;

  for (const location of ["United States", "Canada"]) {
    // A position can belong to both countries. Check coverage within each search
    // before hydrateListing deduplicates the combined results.
    const ids = new Set<number>();
    let total: number | undefined;
    let start = 0;
    let pagesFetched = 0;
    do {
      pagesFetched += 1;
      const query = new URLSearchParams({
        domain: `${site.source}.com`,
        query: "",
        location,
        start: String(start),
        sort_by: "timestamp",
      });
      const page = await fetchAtsJson({
        source: site.source,
        url: `https://${site.host}${site.searchPath}?${query}`,
        schema: site.pageSchema,
        options,
      });
      total ??= page.count;
      if (page.count !== total) complete = false;
      const before = ids.size;
      let pageUnseen = 0;
      for (const item of page.positions) {
        const externalId = String(item.id);
        if (!context.seenExternalIds.has(externalId)) {
          pageUnseen += 1;
        }
        ids.add(item.id);
        listed.push({
          externalId,
          publishedAt: item.postedTs ? normalizeIsoTimestamp(item.postedTs * 1000) : null,
          name: item.name?.trim() || null,
          locations: item.locations ?? [],
          workSite: item.workLocationOption ?? item.work_location_option ?? null,
        });
      }
      if (ids.size === before) break;
      start += page.positions.length;
      if (isDelta && start < total && (pageUnseen === 0 || pagesFetched >= MAX_DELTA_PAGES)) {
        stoppedEarly = true;
        break;
      }
      if (start < total) await delay(700, undefined, { signal: options.signal });
    } while (start < total);
    if (!stoppedEarly && (total === 0 || start !== total || ids.size !== total)) complete = false;
  }
  return { listed, complete, provesCoverage: !stoppedEarly && complete };
}

export function eightfoldSite(site: EightfoldSite): {
  adapter: SourceAdapter;
  jobUrl: CompanyJobUrl;
} {
  const { source, host } = site;
  async function fetchPosting(params: FetchPostingParams, options?: AtsFetchOptions) {
    const url = `https://${host}${site.detailPath(encodeURIComponent(params.externalId))}`;
    const job = await fetchAtsJson({
      source,
      url,
      options,
      schema: site.detailSchema,
      notFoundContext: params,
    });
    if (String(job.id) !== params.externalId) {
      throw new AtsRequestError(source, url, 200, `Detail answered position ${job.id}`);
    }
    const description = htmlToPlainText(job.html);
    if (!description) throw new AtsRequestError(source, url, 200, "Empty job description");
    const places = job.locations
      .map((place) => place.trim().replace(/,\s*/g, ", "))
      .filter(Boolean);
    const location = [...new Set(places)].join("; ");
    return NormalizedAtsPostingSchema.parse({
      source,
      externalId: params.externalId,
      company: params.company?.trim() || SOURCE_REGISTRY[source].label,
      companyLogoUrl: params.companyLogoUrl ?? null,
      title: job.name,
      location,
      remotePolicy: normalizeRemotePolicy(job.workSite, location),
      salaryRange: site.salaryRange(description),
      url: `https://${host}/careers/job/${job.id}`,
      description,
      publishedAt: job.publishedAt,
    });
  }

  return {
    adapter: {
      source,
      maxConcurrentBoards: 1,
      boardTimeoutMs: 30 * 60_000,
      pollIntervalMs: 0,
      supportsDeltaPoll: true,
      fetchPosting,
      async pollBoard(board, context) {
        const session = pollSession(site, context);
        const { listed, complete, provesCoverage } = await listPositions(site, session, context);
        const result = await hydrateListing({
          listed,
          seenExternalIds: context.seenExternalIds,
          concurrency: 2,
          signal: session.signal,
          provesCoverage,
          shouldHydrate: context.shouldHydrate,
          skippedPosting: (ref) => {
            if (!ref.name) return null;
            const rawLocations = site.normalizeListingLocations
              ? site.normalizeListingLocations(ref.locations)
              : ref.locations;
            const places = rawLocations
              .map((place) => place.trim().replace(/,\s*/g, ", "))
              .filter(Boolean);
            const location = [...new Set(places)].join("; ");
            return NormalizedAtsPostingSchema.parse({
              source,
              externalId: ref.externalId,
              company: board.company?.trim() || SOURCE_REGISTRY[source].label,
              companyLogoUrl: board.companyLogoUrl ?? null,
              title: ref.name,
              location,
              remotePolicy: normalizeRemotePolicy(ref.workSite, location),
              salaryRange: null,
              url: `https://${host}/careers/job/${ref.externalId}`,
              description: "",
              publishedAt: ref.publishedAt,
            });
          },
          fetchDetail: ({ externalId }) => fetchPosting({ ...board, externalId }, session),
        });
        return { ...result, completedCleanly: complete && result.completedCleanly };
      },
    },
    jobUrl: {
      hosts: new Set([host]),
      externalIdFromUrl(url) {
        if (/^\/careers\/?$/.test(url.pathname)) {
          const pid = url.searchParams.get("pid");
          return pid && /^\d+$/.test(pid) ? pid : null;
        }
        return /^\/careers\/job\/(\d+)(?:-[^/]+)?\/?$/.exec(url.pathname)?.[1] ?? null;
      },
    },
  };
}
