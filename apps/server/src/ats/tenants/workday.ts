import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type FetchPostingParams,
  fetchAtsJson,
  humanizeBoardToken,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import { runPool } from "../pool.js";
import type { TenantAdapter } from "./contract.js";

const HOST = /^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/;
const LOCALE = /^[a-z]{2}-[a-z]{2}$/i;
const SERVICE =
  /^(?:robots\.txt|sitemap.*|favicon.*|[a-z]{2}|wday|static|assets|api|images?|job)$/i;
const CAP = 2_000;

function validSite(site: string | undefined): site is string {
  return !!site && /^[\w-][\w.-]*$/.test(site) && !SERVICE.test(site) && !LOCALE.test(site);
}

function boardApi(boardToken: string) {
  const [host, site, extra] = boardToken.split("/");
  const tenant = host?.match(HOST)?.[1];
  if (!tenant || !validSite(site) || extra !== undefined) {
    throw new Error("Invalid Workday board");
  }
  return { tenant, base: `https://${host}/wday/cxs/${tenant}/${site}` };
}

function jobPath(path: string): string | null {
  if (!path.startsWith("/job/")) return null;
  try {
    const parts = path.slice(5).split("/").map(decodeURIComponent);
    if (parts.some((part) => !part || part === "." || part === ".." || /[/\\?#]/.test(part))) {
      return null;
    }
    return `/job/${parts.map(encodeURIComponent).join("/")}`;
  } catch {
    return null;
  }
}

const Dimension = z.object({
  facetParameter: z.string().min(1),
  values: z.array(
    z.object({
      id: z.string().min(1),
      count: z.number().int().nonnegative(),
      descriptor: z.string().nullish(),
    }),
  ),
});
const RawListing = z.object({
  externalPath: z
    .string()
    .nullish()
    .transform((value) => (value ? jobPath(value) : null)),
  title: z.string().nullish(),
  locationsText: z.string().nullish(),
  postedOn: z.string().nullish(),
});
const Page = z.object({
  total: z.number().int().nonnegative(),
  jobPostings: z.array(RawListing),
  facets: z
    .array(
      z
        .union([Dimension, z.object({ values: z.array(Dimension) })])
        .nullable()
        .catch(null),
    )
    .nullish()
    .transform((facets) =>
      (facets ?? []).flatMap((f) => (!f ? [] : "facetParameter" in f ? [f] : f.values)),
    ),
});
const Detail = z.object({
  hiringOrganization: z.object({ name: z.string().trim().nullish() }).nullish(),
  jobPostingInfo: z.object({
    title: z.string().trim().min(1),
    jobDescription: z.string().transform(htmlToPlainText).pipe(z.string().min(1)),
    location: z.string().nullish(),
    additionalLocations: z.array(z.string()).nullish(),
    remoteType: z.string().nullish(),
    startDate: z.string().nullish(),
  }),
});
type Applied = Record<string, string[]>;
type Listing = {
  externalPath: string;
  title?: string | null;
  locationsText?: string | null;
  postedOn?: string | null;
};

const MAX_DRIFT_SHARE = 0.05;
const MAX_DELTA_PAGES = 5;

function hasSubstantialCoverage(found: number, reportedTotal: number): boolean {
  if (found >= reportedTotal) return true;
  if (found === 0) return false;
  return found >= Math.ceil(reportedTotal * (1 - MAX_DRIFT_SHARE));
}

function listPage(base: string, options: AtsFetchOptions, appliedFacets: Applied, offset: number) {
  return fetchAtsJson({
    source: "workday",
    url: `${base}/jobs`,
    schema: Page,
    body: { appliedFacets, offset, limit: 20, searchText: "" },
    options,
  });
}

// Workday wraps location dimensions in locationMainGroup and may count one job in many places.
function chooseDimension(page: z.infer<typeof Page>, applied: Applied) {
  return page.facets
    .filter((f) => !Object.hasOwn(applied, f.facetParameter) && f.values.length > 0)
    .map((f) => ({
      ...f,
      sum: f.values.reduce((total, value) => total + value.count, 0),
      largest: Math.max(...f.values.map((v) => v.count)),
    }))
    .filter((f) => f.sum >= page.total)
    .sort((a, b) => {
      const aCapped = Number(a.largest >= CAP);
      const bCapped = Number(b.largest >= CAP);
      if (aCapped !== bCapped) return aCapped - bCapped;
      // When every candidate still has a bucket at or above CAP, shrink the biggest bucket first
      // so we stay within the 3-level recursion cap instead of choosing a near-100% split.
      if (aCapped === 1) return a.largest - b.largest || a.sum - b.sum;
      return a.sum - b.sum || a.largest - b.largest;
    })[0];
}

async function listSlice(
  base: string,
  options: AtsFetchOptions,
  applied: Applied,
): Promise<Map<string, Listing>> {
  const first = await listPage(base, options, applied, 0);
  const paths = new Map<string, Listing>();
  if (first.total >= CAP) {
    // Offset 2000 loops to page one.
    const depth = Object.keys(applied).length;
    const split = chooseDimension(first, applied);
    if (!split || depth >= 3) {
      throw new AtsRequestError("workday", base, 200, "No complete facet split for capped listing");
    }
    await runPool(split.values, depth === 0 ? 3 : 1, async (value) => {
      if (!value.count) return;
      const child = await listSlice(base, options, {
        ...applied,
        [split.facetParameter]: [value.id],
      });
      for (const [path, job] of child) paths.set(path, job);
    });
    for (const job of first.jobPostings) {
      if (job.externalPath !== null) {
        paths.set(job.externalPath, {
          externalPath: job.externalPath,
          title: job.title,
          locationsText: job.locationsText,
          postedOn: job.postedOn,
        });
      }
    }
    if (!hasSubstantialCoverage(paths.size, first.total)) {
      throw new AtsRequestError("workday", base, 200, "Facet slices missed listed jobs");
    }
  } else {
    // Later pages can report total 0 even when more jobs remain.
    let page = first;
    let offset = 0;
    let skippedStubs = 0;
    while (true) {
      if (!page.jobPostings.length) {
        if (first.total === 0 || hasSubstantialCoverage(paths.size + skippedStubs, first.total)) {
          break;
        }
        throw new AtsRequestError("workday", base, 200, "Incomplete Workday listing");
      }
      let added = 0;
      let pageStubs = 0;
      for (const job of page.jobPostings) {
        if (job.externalPath === null) {
          pageStubs += 1;
          continue;
        }
        if (!paths.has(job.externalPath)) {
          added += 1;
        }
        paths.set(job.externalPath, {
          externalPath: job.externalPath,
          title: job.title,
          locationsText: job.locationsText,
          postedOn: job.postedOn,
        });
      }
      skippedStubs += pageStubs;
      if (added === 0 && pageStubs === 0) {
        throw new AtsRequestError("workday", base, 200, "Workday repeated a listing page");
      }
      offset += page.jobPostings.length;
      if (offset >= first.total) {
        if (hasSubstantialCoverage(paths.size + skippedStubs, first.total)) break;
        throw new AtsRequestError("workday", base, 200, "Incomplete Workday listing");
      }
      if (offset >= CAP) {
        if (hasSubstantialCoverage(paths.size + skippedStubs, first.total)) break;
        throw new AtsRequestError("workday", base, 200, "Incomplete Workday listing");
      }
      page = await listPage(base, options, applied, offset);
    }
  }
  return paths;
}

async function fetchPosting(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
  listed?: Listing,
) {
  const { tenant, base } = boardApi(params.boardToken);
  const externalId = jobPath(params.externalId);
  if (!externalId) throw new Error("Invalid Workday posting path");
  const { jobPostingInfo: info, hiringOrganization } = await fetchAtsJson({
    source: "workday",
    url: base + externalId,
    schema: Detail,
    options,
    notFoundContext: params,
  });
  const location = [info.location || listed?.locationsText, ...(info.additionalLocations ?? [])]
    .filter(Boolean)
    .join("; ");
  return {
    source: "workday" as const,
    externalId,
    title: info.title,
    description: info.jobDescription,
    url: `https://${params.boardToken}${externalId}`,
    company: params.company || hiringOrganization?.name || humanizeBoardToken(tenant),
    companyLogoUrl: params.companyLogoUrl ?? null,
    location,
    remotePolicy: normalizeRemotePolicy(info.remoteType, location),
    salaryRange: null,
    publishedAt: normalizeIsoTimestamp(info.startDate),
  };
}

async function listDelta(
  base: string,
  options: AtsFetchOptions,
  seenExternalIds: Pick<ReadonlySet<string>, "has">,
): Promise<{ paths: Map<string, Listing>; provesCoverage: boolean }> {
  const first = await listPage(base, options, {}, 0);
  const paths = new Map<string, Listing>();
  let page = first;
  let offset = 0;
  let skippedStubs = 0;
  let pagesFetched = 0;
  let stoppedEarly = false;

  while (true) {
    pagesFetched += 1;
    if (!page.jobPostings.length) {
      break;
    }
    let pageUnseen = 0;
    let added = 0;
    for (const job of page.jobPostings) {
      if (job.externalPath === null) {
        skippedStubs += 1;
        continue;
      }
      if (!seenExternalIds.has(job.externalPath)) {
        pageUnseen += 1;
      }
      if (!paths.has(job.externalPath)) {
        added += 1;
      }
      paths.set(job.externalPath, {
        externalPath: job.externalPath,
        title: job.title,
        locationsText: job.locationsText,
        postedOn: job.postedOn,
      });
    }
    offset += page.jobPostings.length;
    if (offset >= first.total || offset >= CAP || added === 0) {
      break;
    }
    if (pageUnseen === 0 || pagesFetched >= MAX_DELTA_PAGES) {
      stoppedEarly = true;
      break;
    }
    page = await listPage(base, options, {}, offset);
  }

  const provesCoverage =
    !stoppedEarly &&
    first.total < CAP &&
    (first.total === 0 || hasSubstantialCoverage(paths.size + skippedStubs, first.total));
  return { paths, provesCoverage };
}

export const workdayAdapter: TenantAdapter = {
  source: "workday",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 60 * 60_000,
  pollIntervalMs: 0,
  supportsDeltaPoll: true,
  crawlPatterns: [{ kind: "subdomain", domain: "myworkdayjobs.com" }],
  parseUrl(url) {
    if (!HOST.test(url.host)) return null;
    const parts = url.pathname.split("/").filter(Boolean);
    if (LOCALE.test(parts[0] ?? "")) parts.shift();
    const site = parts.shift();
    if (!validSite(site)) return null;
    const path = `/${parts.join("/")}`.replace(/\/apply(?:\/.*)?$/, "");
    return { boardToken: `${url.hostname}/${site}`, externalId: jobPath(path) };
  },
  async probeListing(boardToken, options) {
    const { tenant, base } = boardApi(boardToken);
    const page = await listPage(base, options, {}, 0);
    if (!page.jobPostings.length && page.total > 0) {
      throw new AtsRequestError("workday", base, 200, "Missing Workday listing");
    }
    const locations = page.jobPostings.map((job) => job.locationsText ?? "");
    for (const facet of page.facets) {
      if (
        /^(?:locationCountry|locationRegionStateProvince|locations)$/.test(facet.facetParameter) &&
        page.jobPostings.length
      ) {
        for (const value of facet.values) {
          if (value.count && value.descriptor) locations.push(value.descriptor);
        }
      }
    }
    return {
      listedCompany: humanizeBoardToken(tenant),
      postings: locations.map((location) => ({
        locations: [location],
        countryCode: null,
        remote: false,
      })),
    };
  },
  async pollBoard(board, context) {
    const { tenant, base } = boardApi(board.boardToken);
    const controller = new AbortController();
    const signal = context.signal
      ? AbortSignal.any([context.signal, controller.signal])
      : controller.signal;
    const isDelta = context.mode === "delta";
    const { paths, provesCoverage } = await (isDelta
      ? listDelta(base, { ...context, signal }, context.seenExternalIds)
      : listSlice(base, { ...context, signal }, {}).then((listed) => ({
          paths: listed,
          provesCoverage: true,
        }))
    ).finally(() => controller.abort());
    return hydrateListing({
      listed: Array.from(paths, ([externalId, job]) => ({ externalId, job })),
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 3,
      provesCoverage,
      shouldHydrate: context.shouldHydrate,
      skippedPosting: ({ externalId, job }) => {
        const title = job.title?.trim();
        if (!title) return null;
        const location = job.locationsText?.trim() ?? "";
        return {
          source: "workday" as const,
          externalId,
          title,
          description: "",
          url: `https://${board.boardToken}${externalId}`,
          company: board.company || humanizeBoardToken(tenant),
          companyLogoUrl: board.companyLogoUrl ?? null,
          location,
          remotePolicy: normalizeRemotePolicy(location),
          salaryRange: null,
          publishedAt: null,
        };
      },
      fetchDetail: ({ externalId, job }) => fetchPosting({ ...board, externalId }, context, job),
    });
  },
  fetchPosting,
};
