import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { parse } from "node-html-parser";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type FetchPostingParams,
  fetchAtsJson,
  fetchAtsResponse,
  humanizeBoardToken,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import type { TenantAdapter } from "./contract.js";

const HOST = /^(?:[a-z0-9-]+\.)+oraclecloud\.com$/i;
const SITE = /^[\w-]+$/;
const OFFSET_LIMIT = 10_000;
const MAX_DELTA_PAGES = 5;
const text = z.string().nullish();
const safeText = z.string().nullish().catch(null);
const id = z
  .union([
    z
      .string()
      .trim()
      .min(1)
      .regex(/^[^/\\?#";,\r\n]+$/),
    z.number().int(),
  ])
  .transform(String);
const requisition = z.object({
  Id: id,
  Title: safeText,
  PostedDate: safeText,
  PrimaryLocation: safeText,
  PrimaryLocationCountry: safeText,
  WorkplaceTypeCode: safeText,
  WorkplaceType: safeText,
  secondaryLocations: z
    .array(z.object({ Name: safeText, CountryCode: safeText }).nullable().catch(null))
    .nullish()
    .catch(null)
    .transform((items) => (items ? items.filter((item) => item !== null) : null)),
});
type Requisition = z.infer<typeof requisition>;
const facet = z
  .array(z.object({ Id: z.union([z.number(), z.string()]), TotalCount: z.number() }))
  .nullish();
const pageSchema = z.object({
  TotalJobsCount: z.number().int().nonnegative(),
  requisitionList: z.array(requisition.nullable().catch(null)),
  categoriesFacet: facet,
  titlesFacet: facet,
  locationsFacet: facet,
});
const detailSchema = requisition.partial().extend({
  ExternalPostedStartDate: text,
  ExternalDescriptionStr: text,
  ExternalResponsibilitiesStr: text,
  ExternalQualificationsStr: text,
  CorporateDescriptionStr: text,
  OrganizationDescriptionStr: text,
  LegalEmployer: text,
});

function oracleSite(boardToken: string) {
  const [host, site, extra] = boardToken.split("/");
  if (!host || !HOST.test(host) || !site || !SITE.test(site) || extra !== undefined) {
    throw new Error("Invalid Oracle host/site");
  }
  return {
    host,
    site,
    careers: `https://${host}/hcmUI/CandidateExperience/en/sites/${site}`,
    api: `https://${host}/hcmRestApi/resources/latest`,
  };
}
type Site = ReturnType<typeof oracleSite>;

async function resolveCompany(boardToken: string, options: AtsFetchOptions) {
  const { careers } = oracleSite(boardToken);
  try {
    const response = await fetchAtsResponse({ source: "oracle", url: careers, options });
    const page = parse(await response.text());
    return (
      page.querySelector('meta[property="og:site_name"]')?.getAttribute("content")?.trim() ||
      page.querySelector("title")?.text.trim() ||
      null
    );
  } catch {
    return null;
  }
}

async function listPage(
  board: Site,
  options: AtsFetchOptions,
  offset: number,
  filter = "",
  includeFacets = true,
) {
  const facets =
    includeFacets && offset === 0 && !filter ? ",facetsList=CATEGORIES%3BTITLES%3BLOCATIONS" : "";
  const finder = `findReqs;siteNumber=${board.site}${facets}${filter},limit=100,offset=${offset},sortBy=POSTING_DATES_DESC`;
  const {
    items: [page],
  } = await fetchAtsJson({
    source: "oracle",
    url: `${board.api}/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations,requisitionList.workLocation&finder=${finder}`,
    schema: z.object({ items: z.tuple([pageSchema]) }),
    options,
  });
  return page;
}

function hasSubstantialCoverage(found: number, reportedTotal: number): boolean {
  if (found >= reportedTotal) return true;
  if (found === 0) return false;
  const missing = reportedTotal - found;
  return missing <= Math.max(2, Math.floor(reportedTotal * 0.05)) && found / reportedTotal >= 0.9;
}

async function listRequisitions(board: Site, options: AtsFetchOptions) {
  const jobs = new Map<string, Requisition>();
  async function slice(filter: string) {
    const first = await listPage(board, options, 0, filter);
    let page = first;
    let offset = 0;
    const seen = new Set<string>();
    for (;;) {
      const before = seen.size;
      let skipped = 0;
      for (const job of page.requisitionList) {
        if (!job) {
          skipped += 1;
          continue;
        }
        seen.add(job.Id);
        jobs.set(job.Id, job);
      }
      offset += page.requisitionList.length;
      if (
        (seen.size === before && skipped === 0) ||
        offset >= Math.min(OFFSET_LIMIT, first.TotalJobsCount)
      )
        return first;
      page = await listPage(board, options, offset, filter);
    }
  }
  const first = await slice("");
  // Oracle returns empty pages past offset 10,000, and occasionally under-delivers a slice.
  // Skip facet recovery when TotalJobsCount <= 10,000 and we already have substantial coverage
  // (Oracle's TotalJobsCount frequently over-reports by 1-2 stale/unlisted requisitions).
  if (
    first.TotalJobsCount > OFFSET_LIMIT ||
    !hasSubstantialCoverage(jobs.size, first.TotalJobsCount)
  ) {
    for (const key of ["categoriesFacet", "titlesFacet", "locationsFacet"] as const) {
      for (const value of first[key] ?? []) {
        if (jobs.size >= first.TotalJobsCount) break;
        if (value.TotalCount > OFFSET_LIMIT) continue;
        const param = key.charAt(0).toUpperCase() + key.slice(1);
        await slice(`,selected${param}=${encodeURIComponent(JSON.stringify(value.Id))}`);
      }
    }
  }
  return { jobs, complete: hasSubstantialCoverage(jobs.size, first.TotalJobsCount) };
}

async function listDeltaRequisitions(
  board: Site,
  options: AtsFetchOptions,
  seenExternalIds: Pick<ReadonlySet<string>, "has">,
) {
  const jobs = new Map<string, Requisition>();
  const first = await listPage(board, options, 0, "", false);
  let page = first;
  let offset = 0;
  let pagesFetched = 0;
  let stoppedEarly = false;

  for (;;) {
    pagesFetched += 1;
    const before = jobs.size;
    let skipped = 0;
    let pageUnseen = 0;
    for (const job of page.requisitionList) {
      if (!job) {
        skipped += 1;
        continue;
      }
      if (!seenExternalIds.has(job.Id)) {
        pageUnseen += 1;
      }
      jobs.set(job.Id, job);
    }
    offset += page.requisitionList.length;
    if (
      (jobs.size === before && skipped === 0) ||
      offset >= Math.min(OFFSET_LIMIT, first.TotalJobsCount)
    ) {
      break;
    }
    if (pageUnseen === 0 || pagesFetched >= MAX_DELTA_PAGES) {
      stoppedEarly = true;
      break;
    }
    page = await listPage(board, options, offset, "", false);
  }

  const provesCoverage =
    !stoppedEarly &&
    first.TotalJobsCount <= OFFSET_LIMIT &&
    hasSubstantialCoverage(jobs.size, first.TotalJobsCount);
  return { jobs, complete: true, provesCoverage };
}

async function fetchDetail(
  params: FetchPostingParams,
  options: AtsFetchOptions,
  listed?: Requisition,
) {
  const board = oracleSite(params.boardToken);
  const externalId = id.parse(params.externalId);
  const encodedId = encodeURIComponent(externalId);
  const url = `${board.api}/recruitingCEJobRequisitionDetails?onlyData=true&expand=all&finder=ById;Id=%22${encodedId}%22,siteNumber=${board.site}`;
  const {
    items: [detail],
  } = await fetchAtsJson({
    source: "oracle",
    url,
    schema: z.object({ items: z.array(detailSchema) }),
    options,
    notFoundContext: params,
  });
  if (!detail || (detail.Id && detail.Id !== externalId))
    throw new AtsRequestError("oracle", url, 200, "Missing or mismatched requisition");
  const description =
    htmlToPlainText(
      [
        detail.ExternalDescriptionStr,
        detail.ExternalResponsibilitiesStr,
        detail.ExternalQualificationsStr,
      ].join("\n\n"),
    ) ||
    htmlToPlainText(
      [detail.CorporateDescriptionStr, detail.OrganizationDescriptionStr].join("\n\n"),
    );
  if (!description) throw new AtsRequestError("oracle", url, 200, "Empty requisition description");
  const location = [
    ...new Set(
      [
        detail.PrimaryLocation || listed?.PrimaryLocation,
        ...(detail.secondaryLocations ?? listed?.secondaryLocations ?? []).map(
          (place) => place.Name,
        ),
      ].filter(Boolean),
    ),
  ].join("; ");
  const code = (detail.WorkplaceTypeCode || listed?.WorkplaceTypeCode)
    ?.replace(/^ORA_/, "")
    .replaceAll("_", " ");
  return NormalizedAtsPostingSchema.parse({
    source: "oracle",
    externalId,
    company:
      detail.LegalEmployer?.trim() ||
      params.company ||
      (await resolveCompany(params.boardToken, options)) ||
      humanizeBoardToken(board.host.split(".")[0] ?? board.site),
    companyLogoUrl: params.companyLogoUrl ?? null,
    title: detail.Title?.trim() || listed?.Title?.trim(),
    url: `${board.careers}/job/${encodedId}`,
    description,
    location,
    remotePolicy: normalizeRemotePolicy(code, detail.WorkplaceType, location),
    salaryRange: null,
    publishedAt: normalizeIsoTimestamp(
      detail.ExternalPostedStartDate ?? detail.PostedDate ?? listed?.PostedDate,
    ),
  });
}

export const oracleAdapter: TenantAdapter = {
  source: "oracle",
  maxConcurrentBoards: 6,
  boardTimeoutMs: 60 * 60_000,
  pollIntervalMs: 0,
  supportsDeltaPoll: true,
  crawlPatterns: [{ kind: "subdomain", domain: "oraclecloud.com" }],
  parseUrl(url) {
    if (!HOST.test(url.host)) return null;
    const match =
      /^\/hcmUI\/CandidateExperience\/(?:[a-z-]+\/)?sites\/([\w-]+)(?:\/(?:requisitions\/)?job\/([^/?#]+)(?:\/apply)?)?(?:\/|$)/i.exec(
        url.pathname,
      );
    if (!match?.[1]) return null;
    let externalId: string | null = null;
    if (match[2]) {
      try {
        externalId = decodeURIComponent(match[2]);
      } catch {
        return null;
      }
    }
    return { boardToken: `${url.hostname}/${match[1]}`, externalId };
  },
  resolveCompany,
  async probeListing(boardToken, options) {
    const { requisitionList } = await listPage(oracleSite(boardToken), options, 0);
    return {
      listedCompany: null,
      postings: requisitionList.flatMap((job) =>
        job
          ? [
              {
                locations: [job.PrimaryLocation ?? ""],
                countryCode: job.PrimaryLocationCountry ?? null,
                remote: job.WorkplaceTypeCode === "ORA_REMOTE",
              },
              ...(job.secondaryLocations ?? []).map((place) => ({
                locations: [place.Name ?? ""],
                countryCode: place.CountryCode ?? null,
                remote: false,
              })),
            ]
          : [],
      ),
    };
  },
  async pollBoard(board, context) {
    const site = oracleSite(board.boardToken);
    const isDelta = context.mode === "delta";
    const { jobs, complete, provesCoverage } = isDelta
      ? await listDeltaRequisitions(site, context, context.seenExternalIds)
      : { ...(await listRequisitions(site, context)), provesCoverage: true };
    const result = await hydrateListing({
      listed: [...jobs].map(([externalId, job]) => ({
        externalId,
        publishedAt: normalizeIsoTimestamp(job.PostedDate),
      })),
      seenExternalIds: context.seenExternalIds,
      concurrency: 3,
      signal: context.signal,
      provesCoverage,
      shouldHydrate: context.shouldHydrate,
      skippedPosting: ({ externalId }) => {
        const job = jobs.get(externalId);
        const title = job?.Title?.trim();
        if (!job || !title) return null;
        const location = [
          ...new Set(
            [
              job.PrimaryLocation,
              ...(job.secondaryLocations ?? []).map((place) => place.Name),
            ].filter(Boolean),
          ),
        ].join("; ");
        const code = job.WorkplaceTypeCode?.replace(/^ORA_/, "").replaceAll("_", " ");
        return NormalizedAtsPostingSchema.parse({
          source: "oracle",
          externalId,
          company: board.company || humanizeBoardToken(site.host.split(".")[0] ?? site.site),
          companyLogoUrl: board.companyLogoUrl ?? null,
          title,
          url: `${site.careers}/job/${encodeURIComponent(externalId)}`,
          description: "",
          location,
          remotePolicy: normalizeRemotePolicy(code, job.WorkplaceType, location),
          salaryRange: null,
          publishedAt: normalizeIsoTimestamp(job.PostedDate),
        });
      },
      fetchDetail: ({ externalId }) =>
        fetchDetail({ ...board, externalId }, context, jobs.get(externalId)),
    });
    return { ...result, completedCleanly: complete && result.completedCleanly };
  },
  fetchPosting: (params, options = {}) => fetchDetail(params, options),
};
