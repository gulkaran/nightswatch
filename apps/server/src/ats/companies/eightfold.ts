import { setTimeout as delay } from "node:timers/promises";
import { NormalizedAtsPostingSchema, SOURCE_REGISTRY } from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  COMPANY_POLL_INTERVAL_MS,
  type CompanyJobUrl,
  type FetchPostingParams,
  type SourceAdapter,
  fetchAtsJson,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
  parseRetryAfterMs,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";

const PositionId = z.number().int().positive().safe();
export const EightfoldPage = z.object({
  count: z.number().int().nonnegative(),
  positions: z.array(z.object({ id: PositionId, postedTs: z.number().nullish() })),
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
  pageSchema: z.ZodType<z.infer<typeof EightfoldPage>, z.ZodTypeDef, unknown>;
  detailPath: (id: string) => string;
  detailSchema: z.ZodType<Position, z.ZodTypeDef, unknown>;
  salaryRange: (description: string) => string | null;
}

/**
 * Keep the anonymous session on this site's requests for one poll. Starting a new
 * session on every page trips Microsoft's rate limit after just a few searches.
 */
function pollSession(options: AtsFetchOptions) {
  const request = options.fetchImpl ?? fetch;
  let cookie = "";
  const stop = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;
  const fetchImpl: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    if (cookie) headers.set("Cookie", cookie);
    for (let attempt = 0; ; attempt++) {
      const response = await request(input, { ...init, headers, signal });
      if (response.ok && !cookie) {
        cookie = response.headers
          .getSetCookie()
          .map((value) => value.split(";")[0])
          .join("; ");
      }
      if (response.status !== 429) return response;
      const wait = parseRetryAfterMs(response.headers.get("retry-after")) ?? 15_000;
      if (attempt >= 2 || wait > 30_000) {
        stop.abort();
        return response;
      }
      await response.body?.cancel();
      await delay(wait, undefined, { signal });
    }
  };
  return { fetchImpl, signal };
}

async function listPositions(site: EightfoldSite, options: AtsFetchOptions) {
  const listed: { externalId: string; publishedAt: string | null }[] = [];
  let complete = true;
  for (const location of ["United States", "Canada"]) {
    // A position can belong to both countries. Check coverage within each search
    // before hydrateListing deduplicates the combined results.
    const ids = new Set<number>();
    let total: number | undefined;
    let start = 0;
    do {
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
      for (const { id, postedTs } of page.positions) {
        ids.add(id);
        listed.push({
          externalId: String(id),
          publishedAt: postedTs ? normalizeIsoTimestamp(postedTs * 1000) : null,
        });
      }
      if (ids.size === before) break;
      start += page.positions.length;
      if (start < total) await delay(700, undefined, { signal: options.signal });
    } while (start < total);
    if (total === 0 || start !== total || ids.size !== total) complete = false;
  }
  return { listed, complete };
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
      pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
      fetchPosting,
      async pollBoard(board, context) {
        const session = pollSession(context);
        const { listed, complete } = await listPositions(site, session);
        const result = await hydrateListing({
          listed,
          seenExternalIds: context.seenExternalIds,
          concurrency: 2,
          signal: session.signal,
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
