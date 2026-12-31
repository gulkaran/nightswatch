import {
  type BoardTarget,
  type NormalizedAtsPosting,
  NormalizedAtsPostingSchema,
  SOURCE_REGISTRY,
  companyBoardToken,
} from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  type BoardPollOutcome,
  type CompanyJobUrl,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
  parseRetryAfterMs,
} from "../client.js";
import { decodeHtmlEntities, htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import {
  SchemaOrgJobPostingSchema,
  type SchemaOrgPlace,
  extractJobPostingLd,
  formatSchemaOrgPlace,
  parseSitemap,
} from "./schema-org.js";
import { impitFetch } from "./transport.js";

const META_SITEMAP_URL = "https://www.metacareers.com/jobsearch/sitemap.xml";
const META_BOARD_TOKEN = companyBoardToken("meta");
const DETAIL_CONCURRENCY = 6;
const PAGE_TIMEOUT_MS = 30_000;

const META_HOSTS = new Set([
  "www.metacareers.com",
  "metacareers.com",
  "www.facebookcareers.com",
  "facebookcareers.com",
]);
const META_JOB_PATH = /^\/(?:profile\/(?:job_details|create_application)|jobs|v2\/jobs)\/(\d+)\/?$/;

/** Meta answers 200 for any job ID; a missing one renders this empty query result. */
const MISSING_JOB_MARKER = '"xcp_requisition_job_description":null';
const PUBLIC_COMPENSATION_PATTERN = /"public_compensation":(\[[^\]]*\])/;

/** Meta writes responsibilities and qualifications as one string, items split by `&nbsp;`. */
const MetaJobPostingSchema = SchemaOrgJobPostingSchema.extend({
  responsibilities: z.string().nullish().catch(null),
  qualifications: z.string().nullish().catch(null),
});
type MetaJobPosting = z.infer<typeof MetaJobPostingSchema>;

/** Pay as Meta displays it, such as "$173,000/year" or "CA$115,000/year". */
const MetaCompensationSchema = z.array(
  z.object({
    compensation_amount_minimum: z.string().nullish(),
    compensation_amount_maximum: z.string().nullish(),
  }),
);

function metaPostingUrl(externalId: string): string {
  return `https://www.metacareers.com/profile/job_details/${externalId}/`;
}

function externalIdFromPath(pathname: string): string | null {
  return META_JOB_PATH.exec(pathname)?.[1] ?? null;
}

async function fetchMetaPage(
  url: string,
  options: AtsFetchOptions,
  headers?: Record<string, string>,
): Promise<Response> {
  const timeout = AbortSignal.timeout(PAGE_TIMEOUT_MS);
  try {
    return await (options.fetchImpl ?? impitFetch)(url, {
      headers,
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
  } catch (error) {
    throw new AtsRequestError(
      "meta",
      url,
      null,
      error instanceof Error ? error.message : String(error),
    );
  }
}

function requestFailed(url: string, response: Response): AtsRequestError {
  return new AtsRequestError(
    "meta",
    url,
    response.status,
    response.statusText || "Unexpected non-OK response",
    parseRetryAfterMs(response.headers.get("retry-after")),
  );
}

async function readBody(url: string, response: Response): Promise<string> {
  try {
    return await response.text();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new AtsRequestError("meta", url, response.status, detail);
  }
}

function formatMetaPlace(place: SchemaOrgPlace): string {
  return formatSchemaOrgPlace(place) || place.name || "";
}

function bulletList(heading: string, items: string | null | undefined): string {
  const entries = (items ?? "")
    .split("&nbsp;")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (entries.length === 0) {
    return "";
  }
  return `<h3>${heading}</h3><ul>${entries.map((item) => `<li>${item}</li>`).join("")}</ul>`;
}

function metaSalaryRange(html: string): string | null {
  const raw = PUBLIC_COMPENSATION_PATTERN.exec(html)?.[1];
  if (raw === undefined) {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = MetaCompensationSchema.safeParse(json);
  const first = parsed.success ? parsed.data[0] : undefined;
  const amounts = [first?.compensation_amount_minimum, first?.compensation_amount_maximum]
    .map((amount) => amount?.trim() ?? "")
    .filter((amount) => amount.length > 0);
  return amounts.length > 0 ? [...new Set(amounts)].join(" - ") : null;
}

function normalizeMetaPosting(
  externalId: string,
  job: MetaJobPosting,
  html: string,
  context: { company?: string; companyLogoUrl?: string | null },
): NormalizedAtsPosting {
  const locations = [...new Set(job.jobLocation.map(formatMetaPlace))].filter(
    (location) => location.length > 0,
  );
  const location = locations.join("; ");
  return NormalizedAtsPostingSchema.parse({
    source: "meta",
    externalId,
    company: context.company?.trim() || SOURCE_REGISTRY.meta.label,
    companyLogoUrl: context.companyLogoUrl ?? null,
    title: decodeHtmlEntities(job.title).trim(),
    location,
    remotePolicy: normalizeRemotePolicy(job.jobLocationType === "TELECOMMUTE", location),
    salaryRange: metaSalaryRange(html),
    url: metaPostingUrl(externalId),
    description: htmlToPlainText(
      `${job.description}\n${bulletList("Responsibilities", job.responsibilities)}${bulletList("Qualifications", job.qualifications)}`,
    ),
    publishedAt: normalizeIsoTimestamp(job.datePosted),
  });
}

async function fetchMetaJob(
  externalId: string,
  options: AtsFetchOptions,
  context: { company?: string; companyLogoUrl?: string | null },
): Promise<NormalizedAtsPosting> {
  const url = metaPostingUrl(externalId);
  const response = await fetchMetaPage(url, options);
  if (response.status === 404 || response.status === 410) {
    throw new AtsJobNotFoundError("meta", META_BOARD_TOKEN, externalId);
  }
  if (!response.ok) {
    throw requestFailed(url, response);
  }
  const html = await readBody(url, response);
  if (html.includes(MISSING_JOB_MARKER)) {
    throw new AtsJobNotFoundError("meta", META_BOARD_TOKEN, externalId);
  }
  const job = MetaJobPostingSchema.safeParse(extractJobPostingLd(html));
  if (!job.success) {
    throw new AtsRequestError("meta", url, response.status, "Page has no readable JobPosting");
  }
  return normalizeMetaPosting(externalId, job.data, html, context);
}

async function pollMetaBoard(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  const condHeaders: Record<string, string> = {};
  if (context.conditional?.etag) condHeaders["If-None-Match"] = context.conditional.etag;
  if (context.conditional?.lastModified) {
    condHeaders["If-Modified-Since"] = context.conditional.lastModified;
  }
  const response = await fetchMetaPage(
    META_SITEMAP_URL,
    context,
    Object.keys(condHeaders).length > 0 ? condHeaders : undefined,
  );
  if (response.status === 304) {
    await response.body?.cancel();
    return {
      postings: [],
      seenExternalIds: [],
      seenPublishedAt: new Map(),
      unreadableExternalIds: [],
      completedCleanly: true,
      notModified: true,
      etag: response.headers.get("etag") ?? context.conditional?.etag ?? null,
      lastModified:
        response.headers.get("last-modified") ?? context.conditional?.lastModified ?? null,
    };
  }
  if (!response.ok) {
    throw requestFailed(META_SITEMAP_URL, response);
  }
  const etag = response.headers.get("etag");
  const lastModified = response.headers.get("last-modified");
  let entries: ReturnType<typeof parseSitemap>;
  try {
    entries = parseSitemap(await readBody(META_SITEMAP_URL, response));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new AtsRequestError("meta", META_SITEMAP_URL, response.status, detail);
  }
  const listed = entries.flatMap((entry) => {
    const externalId = externalIdFromPath(new URL(entry.loc).pathname);
    return externalId === null ? [] : [{ externalId }];
  });
  if (entries.length > 0 && listed.length === 0) {
    throw new AtsRequestError("meta", META_SITEMAP_URL, response.status, "Sitemap lists no jobs");
  }

  return hydrateListing({
    listed,
    seenExternalIds: context.seenExternalIds,
    concurrency: DETAIL_CONCURRENCY,
    signal: context.signal,
    etag,
    lastModified,
    fetchDetail: (ref) => fetchMetaJob(ref.externalId, context, board),
  });
}

export const metaAdapter: SourceAdapter = {
  source: "meta",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: 0,
  pollBoard: pollMetaBoard,
  fetchPosting: (params: FetchPostingParams, options: AtsFetchOptions = {}) =>
    fetchMetaJob(params.externalId, options, params),
};

export const metaJobUrl: CompanyJobUrl = {
  hosts: META_HOSTS,
  externalIdFromUrl: (url) => externalIdFromPath(url.pathname),
};
