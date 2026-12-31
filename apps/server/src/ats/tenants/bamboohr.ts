import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { parse } from "node-html-parser";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  type ConditionalCacheHeaders,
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
import { fetchFullListing, fetchFullListingConditional } from "./full-listing.js";

const token =
  /^(?!(?:www|api|app|login|help|support|staticfe|static|developers|cdn|assets)$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const id = /^[1-9]\d*$/;

function careers(boardToken: string) {
  if (!token.test(boardToken)) throw new Error("Invalid BambooHR board token");
  return `https://${boardToken.toLowerCase()}.bamboohr.com/careers`;
}

function parseUrl(url: URL) {
  const boardToken = /^([^.]+)\.bamboohr\.com$/.exec(url.host)?.[1];
  if (
    !boardToken ||
    !token.test(boardToken) ||
    url.username ||
    url.password ||
    !/^https?:$/.test(url.protocol)
  )
    return null;
  if (url.pathname === "/" || /^\/(?:careers|jobs)\/?$/.test(url.pathname))
    return { boardToken, externalId: null };
  const externalId =
    url.pathname === "/jobs/view.php"
      ? url.searchParams.get("id")
      : /^\/careers\/([1-9]\d*)\/?$/.exec(url.pathname)?.[1];
  return externalId && id.test(externalId) ? { boardToken, externalId } : null;
}

const text = z.string().trim().nullish();
const Place = z.object({
  city: text,
  state: text,
  province: text,
  country: text,
  addressCountry: text,
});
const Opening = z.object({
  jobOpeningName: z.string().trim().min(1),
  location: Place.nullish(),
  atsLocation: Place.nullish(),
  locationType: text,
  isRemote: z.boolean().nullish(),
});
const Listing = z
  .object({
    meta: z.object({ totalCount: z.number().int().nonnegative() }),
    result: z.array(Opening.extend({ id: z.string().regex(id) })),
  })
  .refine(
    ({ meta, result }) =>
      result.length === meta.totalCount &&
      new Set(result.map((job) => job.id)).size === meta.totalCount,
    "Incomplete BambooHR listing",
  );
const Detail = z.object({
  result: z.object({
    jobOpening: Opening.extend({
      jobOpeningShareUrl: z.string().url(),
      jobOpeningStatus: z.string(),
      description: text,
      compensation: text,
      datePosted: text,
    }),
  }),
});

function place(job: z.infer<typeof Opening>) {
  const ats = job.atsLocation;
  const office = job.location;
  // An explicitly selected ATS location replaces the employer's office address.
  const location = ats && (ats.city || ats.state || ats.province || ats.country) ? ats : office;
  const country = location?.country || location?.addressCountry;
  const label = [location?.city, location?.state || location?.province, country]
    .filter(Boolean)
    .join(", ");
  return {
    locations: [label],
    countryCode: country?.length === 2 ? country : null,
    remote: job.locationType === "1" || job.isRemote === true,
  };
}

async function listConditional(
  boardToken: string,
  options: AtsFetchOptions,
  conditional?: ConditionalCacheHeaders,
) {
  const url = `${careers(boardToken)}/list`;
  return fetchFullListingConditional(
    "bamboohr",
    url,
    Listing.transform(({ result }) => result),
    options,
    conditional,
  );
}

async function list(boardToken: string, options: AtsFetchOptions) {
  const url = `${careers(boardToken)}/list`;
  return fetchFullListing(
    "bamboohr",
    url,
    Listing.transform(({ result }) => result),
    options,
  );
}

async function resolveCompany(boardToken: string, options: AtsFetchOptions) {
  const url = careers(boardToken);
  try {
    const response = await fetchAtsResponse({ source: "bamboohr", url, options });
    return (
      parse(await response.text())
        .querySelector('meta[property="og:site_name"]')
        ?.getAttribute("content")
        ?.trim() || null
    );
  } catch {
    return null;
  }
}

async function detail(params: FetchPostingParams, options: AtsFetchOptions = {}) {
  const { boardToken, externalId } = params;
  if (!id.test(externalId)) throw new Error("Invalid BambooHR job ID");
  const url = `${careers(boardToken)}/${externalId}`;
  const {
    result: { jobOpening: job },
  } = await fetchAtsJson({
    source: "bamboohr",
    url: `${url}/detail`,
    schema: Detail,
    options,
    notFoundContext: params,
  });
  const share = parseUrl(new URL(job.jobOpeningShareUrl));
  if (share?.boardToken !== boardToken.toLowerCase() || share.externalId !== externalId)
    throw new AtsRequestError("bamboohr", url, 200, "Mismatched job opening");
  if (job.jobOpeningStatus === "Closed")
    throw new AtsJobNotFoundError("bamboohr", boardToken, externalId);
  const description = htmlToPlainText(job.description ?? "");
  if (job.jobOpeningStatus !== "Open" || !description)
    throw new AtsRequestError("bamboohr", url, 200, "Unreadable job opening");
  const { locations, remote } = place(job);
  const location = locations.join(", ");
  return NormalizedAtsPostingSchema.parse({
    source: "bamboohr",
    externalId,
    url,
    description,
    company:
      params.company ||
      (await resolveCompany(boardToken, options)) ||
      humanizeBoardToken(boardToken),
    companyLogoUrl: params.companyLogoUrl ?? null,
    title: job.jobOpeningName,
    location,
    remotePolicy: normalizeRemotePolicy(
      job.locationType === "2" ? "Hybrid" : null,
      remote,
      location,
      job.locationType === "0" && !remote ? "Onsite" : null,
    ),
    salaryRange: job.compensation || null,
    publishedAt: normalizeIsoTimestamp(job.datePosted),
  });
}

export const bamboohrAdapter: TenantAdapter = {
  source: "bamboohr",
  crawlPatterns: [{ kind: "subdomain", domain: "bamboohr.com" }],
  maxConcurrentBoards: 2,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: 0,
  parseUrl,
  resolveCompany,
  async probeListing(boardToken, options) {
    return { listedCompany: null, postings: (await list(boardToken, options)).map(place) };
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
    const baseUrl = careers(board.boardToken);
    return hydrateListing({
      listed: result.items.map((job) => ({ externalId: job.id, job })),
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 2,
      etag: result.etag,
      lastModified: result.lastModified,
      shouldHydrate: context.shouldHydrate,
      skippedPosting: ({ externalId, job }) => {
        const { locations, remote } = place(job);
        const location = locations.join(", ");
        return NormalizedAtsPostingSchema.parse({
          source: "bamboohr",
          externalId,
          url: `${baseUrl}/${externalId}`,
          description: "",
          company: board.company || humanizeBoardToken(board.boardToken),
          companyLogoUrl: board.companyLogoUrl ?? null,
          title: job.jobOpeningName,
          location,
          remotePolicy: normalizeRemotePolicy(
            job.locationType === "2" ? "Hybrid" : null,
            remote,
            location,
            job.locationType === "0" && !remote ? "Onsite" : null,
          ),
          salaryRange: null,
          publishedAt: null,
        });
      },
      fetchDetail: ({ externalId }) => detail({ ...board, externalId }, context),
    });
  },
  fetchPosting: detail,
};
