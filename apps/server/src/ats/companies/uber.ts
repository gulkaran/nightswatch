import {
  type BoardTarget,
  type NormalizedAtsPosting,
  NormalizedAtsPostingSchema,
  SOURCE_REGISTRY,
  companyBoardToken,
} from "@nightswatch/shared";
import { z } from "zod";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  type BoardPollOutcome,
  type CompanyJobUrl,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  fetchAtsJson,
  formatCurrencyRange,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";

/** jobs.uber.com renders Uber's Oracle Recruiting Cloud site, whose public REST API this reads. */
const ORACLE_API = "https://iaziqy.fa.ocs.oraclecloud.com/hcmRestApi/resources/latest";
const ORACLE_SITE_NUMBER = "UberCareers";
/** The largest page the requisition search serves; a larger `limit` still answers 200 rows. */
const LISTING_PAGE_SIZE = 200;
const DETAIL_CONCURRENCY = 6;
const MAX_DELTA_PAGES = 3;
const UBER_BOARD_TOKEN = companyBoardToken("uber");

/** `jobs.uber.com/en/jobs/<id>/`, also served without the locale. */
const JOBS_SITE_PATH = /^\/(?:en\/)?jobs\/(\d+)\/?$/;
/** The legacy `www.uber.com/<region>/<language>/careers/list/<id>/`, which serves the same page. */
const LEGACY_CAREERS_PATH = /^\/[a-z-]+\/[a-z-]+\/careers\/list\/(\d+)\/?$/i;

const ListedRequisitionSchema = z.object({
  Id: z.string().min(1),
  Title: z.string().nullish(),
  PostedDate: z.string().nullish(),
  PrimaryLocation: z.string().nullish(),
  PrimaryLocationCountry: z.string().nullish(),
  WorkplaceType: z.string().nullish(),
  secondaryLocations: z
    .array(z.object({ CountryCode: z.string().nullish(), Name: z.string().nullish() }))
    .nullish(),
});

const RequisitionSearchSchema = z.object({
  items: z.tuple([
    z.object({
      TotalJobsCount: z.number().int().nonnegative(),
      requisitionList: z.array(ListedRequisitionSchema),
    }),
  ]),
});

const RequisitionDetailSchema = z.object({
  Id: z.string().min(1),
  Title: z.string().min(1),
  ExternalPostedStartDate: z.string().nullish(),
  ExternalDescriptionStr: z.string().nullish(),
  ExternalQualificationsStr: z.string().nullish(),
  /** Usually holds the per-location pay lines. */
  ExternalResponsibilitiesStr: z.string().nullish(),
  PrimaryLocation: z.string().nullish(),
  secondaryLocations: z.array(z.object({ Name: z.string().nullish() })).nullish(),
  WorkplaceType: z.string().nullish(),
});

/** A missing ID answers HTTP 200 with no items. */
const RequisitionDetailsSchema = z.object({ items: z.array(RequisitionDetailSchema) });

type ListedRequisition = z.infer<typeof ListedRequisitionSchema>;
type RequisitionDetail = z.infer<typeof RequisitionDetailSchema>;

/**
 * A base pay range, as "USD $190,000 per year - USD $211,000 per year" or
 * "USD $137,000 - $147,000 per year". One per location, usually in the responsibilities field.
 */
const UBER_PAY_PATTERN =
  /([A-Z]{3})\s*\$?\s*(\d[\d,]*(?:\.\d+)?)(?:\s+per\s+(?:year|hour))?\s*-\s*(?:[A-Z]{3}\s*)?\$?\s*(\d[\d,]*(?:\.\d+)?)\s+per\s+(year|hour)/g;

function uberPostingUrl(externalId: string): string {
  return `https://jobs.uber.com/en/jobs/${externalId}/`;
}

function externalIdFromUrl(url: URL): string | null {
  const pattern = url.hostname === "jobs.uber.com" ? JOBS_SITE_PATH : LEGACY_CAREERS_PATH;
  return pattern.exec(url.pathname)?.[1] ?? null;
}

function listingUrl(offset: number, newestFirst = false): string {
  const sort = newestFirst ? ",sortBy=POSTING_DATES_DESC" : "";
  const finder = `findReqs;siteNumber=${ORACLE_SITE_NUMBER},limit=${LISTING_PAGE_SIZE},offset=${offset}${sort}`;
  return `${ORACLE_API}/recruitingCEJobRequisitions?${new URLSearchParams({
    onlyData: "true",
    expand: "requisitionList.secondaryLocations",
    finder,
  })}`;
}

function detailUrl(externalId: string): string {
  return `${ORACLE_API}/recruitingCEJobRequisitionDetails?${new URLSearchParams({
    expand: "all",
    onlyData: "true",
    finder: `ById;Id="${externalId}",siteNumber=${ORACLE_SITE_NUMBER}`,
  })}`;
}

/** Whether any of the requisition's locations is in the US or Canada, by its country code. */
function isNorthAmericaRequisition(requisition: ListedRequisition): boolean {
  const codes = [
    requisition.PrimaryLocationCountry,
    ...(requisition.secondaryLocations ?? []).map((location) => location.CountryCode),
  ];
  return codes.some(
    (countryCode) =>
      countryCode != null && isNorthAmericaPosting({ locations: [], countryCode, remote: false }),
  );
}

/** The lowest and highest base pay across the pay lines, in USD when any line is in USD. */
function extractUberSalaryRange(description: string): string | null {
  const lines = [...description.matchAll(UBER_PAY_PATTERN)].map((match) => ({
    currency: match[1] ?? "",
    min: Number((match[2] ?? "").replaceAll(",", "")),
    max: Number((match[3] ?? "").replaceAll(",", "")),
    unit: match[4] ?? "",
  }));
  const first = lines.find((line) => line.currency === "USD") ?? lines[0];
  if (!first) {
    return null;
  }
  const same = lines.filter((line) => line.currency === first.currency && line.unit === first.unit);
  const min = Math.min(...same.map((line) => line.min));
  const max = Math.max(...same.map((line) => line.max));
  // formatCurrencyRange rounds to whole units, which would misstate an hourly rate.
  return first.unit === "hour"
    ? `${min.toFixed(2)} - ${max.toFixed(2)} ${first.currency} per hour`
    : formatCurrencyRange({ min, max, currency: first.currency });
}

function normalizeUberPosting(
  job: RequisitionDetail,
  context: { company?: string; companyLogoUrl?: string | null },
): NormalizedAtsPosting {
  const places = [job.PrimaryLocation, ...(job.secondaryLocations ?? []).map((place) => place.Name)]
    .map((place) => place?.trim() ?? "")
    .filter((place) => place.length > 0);
  const location = [...new Set(places)].join("; ");
  const description = [
    job.ExternalDescriptionStr,
    job.ExternalQualificationsStr,
    job.ExternalResponsibilitiesStr,
  ]
    .map((part) => htmlToPlainText(part ?? ""))
    .filter((part) => part.length > 0)
    .join("\n\n");
  return NormalizedAtsPostingSchema.parse({
    source: "uber",
    externalId: job.Id,
    company: context.company?.trim() || SOURCE_REGISTRY.uber.label,
    companyLogoUrl: context.companyLogoUrl ?? null,
    title: job.Title.trim(),
    location,
    remotePolicy: normalizeRemotePolicy(job.WorkplaceType, location),
    salaryRange: extractUberSalaryRange(description),
    url: uberPostingUrl(job.Id),
    description,
    publishedAt: normalizeIsoTimestamp(job.ExternalPostedStartDate),
  });
}

async function fetchUberJob(
  externalId: string,
  options: AtsFetchOptions,
  context: { company?: string; companyLogoUrl?: string | null },
): Promise<NormalizedAtsPosting> {
  const url = detailUrl(externalId);
  const { items } = await fetchAtsJson({
    source: "uber",
    url,
    schema: RequisitionDetailsSchema,
    options,
    notFoundContext: { boardToken: UBER_BOARD_TOKEN, externalId },
  });
  const job = items[0];
  if (!job) {
    throw new AtsJobNotFoundError("uber", UBER_BOARD_TOKEN, externalId);
  }
  if (job.Id !== externalId) {
    throw new AtsRequestError("uber", url, 200, `Detail answered requisition ${job.Id}`);
  }
  return normalizeUberPosting(job, context);
}

/** Lists the catalog (or newest pages in delta mode), then hydrates unseen US/Canada requisitions. */
async function pollUberBoard(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  const isDelta = context.mode === "delta";
  const listed: ListedRequisition[] = [];
  let pagesFetched = 0;
  let stoppedEarly = false;

  for (let offset = 0; ; offset += LISTING_PAGE_SIZE) {
    pagesFetched += 1;
    const [page] = (
      await fetchAtsJson({
        source: "uber",
        url: listingUrl(offset, isDelta),
        schema: RequisitionSearchSchema,
        options: context,
      })
    ).items;
    listed.push(...page.requisitionList);
    const pageUnseenNa = page.requisitionList.filter(
      (req) => isNorthAmericaRequisition(req) && !context.seenExternalIds.has(req.Id),
    ).length;
    if (page.requisitionList.length === 0 || offset + LISTING_PAGE_SIZE >= page.TotalJobsCount) {
      break;
    }
    if (isDelta && (pageUnseenNa === 0 || pagesFetched >= MAX_DELTA_PAGES)) {
      stoppedEarly = true;
      break;
    }
  }

  return hydrateListing({
    listed: listed.filter(isNorthAmericaRequisition).map((requisition) => ({
      externalId: requisition.Id,
      publishedAt: normalizeIsoTimestamp(requisition.PostedDate),
      requisition,
    })),
    seenExternalIds: context.seenExternalIds,
    concurrency: DETAIL_CONCURRENCY,
    signal: context.signal,
    provesCoverage: !stoppedEarly,
    shouldHydrate: context.shouldHydrate,
    skippedPosting: ({ externalId, publishedAt, requisition }) => {
      const title = requisition.Title?.trim();
      if (!title) return null;
      const places = [
        requisition.PrimaryLocation,
        ...(requisition.secondaryLocations ?? []).map((place) => place.Name),
      ]
        .map((place) => place?.trim() ?? "")
        .filter((place) => place.length > 0);
      const location = [...new Set(places)].join("; ");
      return NormalizedAtsPostingSchema.parse({
        source: "uber",
        externalId,
        company: board.company?.trim() || SOURCE_REGISTRY.uber.label,
        companyLogoUrl: board.companyLogoUrl ?? null,
        title,
        location,
        remotePolicy: normalizeRemotePolicy(requisition.WorkplaceType, location),
        salaryRange: null,
        url: uberPostingUrl(externalId),
        description: "",
        publishedAt,
      });
    },
    fetchDetail: (ref) => fetchUberJob(ref.externalId, context, board),
  });
}

export const uberAdapter: SourceAdapter = {
  source: "uber",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: 0,
  supportsDeltaPoll: true,
  pollBoard: pollUberBoard,
  fetchPosting: (params: FetchPostingParams, options: AtsFetchOptions = {}) =>
    fetchUberJob(params.externalId, options, params),
};

export const uberJobUrl: CompanyJobUrl = {
  hosts: new Set(["jobs.uber.com", "www.uber.com"]),
  externalIdFromUrl,
};
