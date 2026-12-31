import { NormalizedAtsPostingSchema, SOURCE_REGISTRY } from "@nightswatch/shared";
import { parse } from "node-html-parser";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type CompanyJobUrl,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  fetchAtsJson,
  fetchAtsResponse,
  formatCurrencyRange,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
  withRequestTimeout,
} from "../client.js";
import { decodeHtmlEntities, htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import {
  SchemaOrgJobPostingSchema,
  extractJobPostingLd,
  formatSchemaOrgPlace,
} from "./schema-org.js";

const origin = "https://jobs.intuit.com";
const countries = [
  ["United States", "6252001"],
  ["Canada", "6251999"],
] as const;
const SearchResponse = z.object({ results: z.string().min(1) });
const Job = SchemaOrgJobPostingSchema.extend({ url: z.string().url() });

// The final TalentBrew ID identifies the public page. The separate data-job-id
// is an application-system identifier and can even be a free-form title.
export const intuitJobUrl: CompanyJobUrl = {
  hosts: new Set(["jobs.intuit.com"]),
  externalIdFromUrl: (url) =>
    /^\/job\/[a-z0-9-]+\/[a-z0-9-]+\/27595\/([1-9]\d*)\/?$/i.exec(url.pathname)?.[1] ?? null,
};

const MAX_DELTA_PAGES = 3;

interface ListedIntuitJob {
  externalId: string;
  url: string;
  title: string;
  location: string;
}

async function listJobs(context: PollBoardContext) {
  const isDelta = context.mode === "delta";
  const listed: ListedIntuitJob[] = [];
  let complete = true;
  let stoppedEarly = false;

  for (const [location, path] of countries) {
    const byId = new Map<string, ListedIntuitJob>();
    let total: number | undefined;
    let countryStoppedEarly = false;
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({
        SearchType: "1",
        LocationType: "2",
        LocationPath: path,
        Location: location,
        OrganizationIds: "27595",
        SearchResultsModuleName: "Search Results",
        RecordsPerPage: isDelta ? "20" : "1000",
        CurrentPage: String(page),
        ...(isDelta ? { SortCriteria: "1", SortDirection: "1" } : {}),
      });
      const url = `${origin}/search-jobs/results?${query}`;
      const { results } = await fetchAtsJson({
        source: "intuit",
        url,
        schema: SearchResponse,
        options: withRequestTimeout(context, 30_000),
      });
      const section = parse(results).querySelector("#search-results");
      const count = Number(section?.getAttribute("data-total-job-results"));
      const pages = Number(section?.getAttribute("data-total-pages"));
      if (
        !section ||
        section.getAttribute("data-location-path") !== path ||
        Number(section.getAttribute("data-current-page")) !== page ||
        !Number.isSafeInteger(pages) ||
        pages < page ||
        pages > Math.max(1, count) ||
        !Number.isSafeInteger(count) ||
        count < 0
      ) {
        throw new AtsRequestError("intuit", url, 200, "Unexpected country or pagination metadata");
      }
      total ??= count;
      const before = byId.size;
      let pageUnseen = 0;
      for (const link of section.querySelectorAll("#search-results-list a.sr-item")) {
        const job = URL.parse(link.getAttribute("href") ?? "", origin);
        const id = job?.origin === origin && intuitJobUrl.externalIdFromUrl(job);
        if (!id || !job) throw new AtsRequestError("intuit", url, 200, "Invalid posting link");
        if (byId.has(id)) complete = false;
        if (!context.seenExternalIds.has(id)) pageUnseen += 1;
        const rawTitle =
          link.getAttribute("data-title") || link.querySelector("h2")?.text || link.text;
        const rawLocation = link.querySelector(".job-location")?.text ?? "";
        byId.set(id, {
          externalId: id,
          url: origin + job.pathname,
          title: decodeHtmlEntities(rawTitle).replace(/\s+/g, " ").trim(),
          location: decodeHtmlEntities(rawLocation).replace(/\s+/g, " ").trim(),
        });
      }
      if (count !== total || before === byId.size) {
        complete = false;
        break;
      }
      if (page === pages) break;
      if (isDelta && (pageUnseen === 0 || page >= MAX_DELTA_PAGES)) {
        countryStoppedEarly = true;
        stoppedEarly = true;
        break;
      }
    }
    // Never close stored jobs on the strength of a shortened country listing.
    if (!countryStoppedEarly && (byId.size !== total || byId.size === 0)) complete = false;
    listed.push(...byId.values());
  }
  return { listed, complete, provesCoverage: !stoppedEarly && complete };
}

// Intuit leaves schema.org baseSalary empty. Read annual ranges only from
// the compensation section, avoiding hourly rates and unrelated dollar amounts.
function salaryRange(description: string, location: string) {
  const canadian = /\bCanada\b/.test(location);
  const american = /\b(?:United States|USA)\b/.test(location);
  if (canadian === american) return null;
  const pay = description.split(/expected base pay range for this position is:/i)[1];
  const ranges = [
    ...(pay ?? "").matchAll(/\$(\d{1,3}(?:,\d{3})+)\s*[-–]\s*\$(\d{1,3}(?:,\d{3})+)/g),
  ];
  if (!ranges.length) return null;
  return formatCurrencyRange({
    currency: canadian ? "CAD" : "USD",
    min: Math.min(...ranges.map((match) => Number(match[1]?.replaceAll(",", "")))),
    max: Math.max(...ranges.map((match) => Number(match[2]?.replaceAll(",", "")))),
  });
}

async function fetchPosting(params: FetchPostingParams, options?: AtsFetchOptions) {
  const { externalId } = params;
  // The site accepts placeholders for both slugs and returns the canonical
  // public URL in its structured data, even when the city or title changes.
  const url = `${origin}/job/-/-/27595/${encodeURIComponent(externalId)}`;
  if (!/^\d+$/.test(externalId))
    throw new AtsRequestError("intuit", url, null, "Invalid Intuit job ID");
  const response = await fetchAtsResponse({
    source: "intuit",
    url,
    options: withRequestTimeout(options, 30_000),
    notFoundContext: params,
  });
  const parsed = Job.safeParse(extractJobPostingLd(await response.text()));
  if (!parsed.success) throw new AtsRequestError("intuit", url, 200, "Missing Intuit JobPosting");
  const job = parsed.data;
  const canonical = new URL(job.url);
  if (canonical.origin !== origin || intuitJobUrl.externalIdFromUrl(canonical) !== externalId) {
    throw new AtsRequestError("intuit", url, 200, "Mismatched Intuit posting URL");
  }
  const description = htmlToPlainText(job.description);
  if (!description) throw new AtsRequestError("intuit", url, 200, "Empty job description");
  const location = [...new Set(job.jobLocation.map(formatSchemaOrgPlace).filter(Boolean))].join(
    "; ",
  );
  const title = decodeHtmlEntities(job.title).trim();
  return NormalizedAtsPostingSchema.parse({
    source: "intuit",
    externalId,
    company: params.company?.trim() || SOURCE_REGISTRY.intuit.label,
    companyLogoUrl: params.companyLogoUrl ?? null,
    title,
    description,
    url: origin + canonical.pathname,
    location,
    remotePolicy: normalizeRemotePolicy(job.jobLocationType === "TELECOMMUTE", title, location),
    salaryRange: salaryRange(description, location),
    publishedAt: normalizeIsoTimestamp(job.datePosted),
  });
}

export const intuitAdapter: SourceAdapter = {
  source: "intuit",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: 0,
  supportsDeltaPoll: true,
  fetchPosting,
  async pollBoard(board, context) {
    const { listed, complete, provesCoverage } = await listJobs(context);
    const result = await hydrateListing({
      listed,
      seenExternalIds: context.seenExternalIds,
      concurrency: 3,
      signal: context.signal,
      provesCoverage,
      shouldHydrate: context.shouldHydrate,
      skippedPosting: (ref) => {
        if (!ref.title) return null;
        return NormalizedAtsPostingSchema.parse({
          source: "intuit",
          externalId: ref.externalId,
          company: board.company?.trim() || SOURCE_REGISTRY.intuit.label,
          companyLogoUrl: board.companyLogoUrl ?? null,
          title: ref.title,
          description: "",
          url: ref.url,
          location: ref.location,
          remotePolicy: normalizeRemotePolicy(ref.title, ref.location),
          salaryRange: null,
          publishedAt: null,
        });
      },
      fetchDetail: ({ externalId }) => fetchPosting({ ...board, externalId }, context),
    });
    return { ...result, completedCleanly: complete && result.completedCleanly };
  },
};
