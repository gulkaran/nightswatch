import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  type FetchPostingParams,
  fetchAtsResponse,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import { SchemaOrgJobPostingSchema, extractJobPostingLd } from "../companies/schema-org.js";
import { decodeHtmlEntities, htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import type { TenantAdapter } from "./contract.js";

const ycHosts = ["www.ycombinator.com", "ycombinator.com"];
const startupHosts = ["www.workatastartup.com", "workatastartup.com"];
const origin = "https://www.ycombinator.com";
const slug = /^(?!\d+$)[a-z0-9][a-z0-9-]*$/;
// YC also serves the case-sensitive code alone. The title after it can change.
const jobPath = /^\/companies\/([a-z0-9-]+)\/jobs\/([A-Za-z0-9]{7}|[A-Za-z0-9]{9})(?:-[\w-]+)?\/?$/;

function publicUrl(url: URL) {
  return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
}

function parseUrl(url: URL) {
  if (!publicUrl(url)) return null;
  const yc = ycHosts.includes(url.host);
  if (!yc && !startupHosts.includes(url.host)) return null;
  const job = yc ? jobPath.exec(url.pathname) : null;
  const company = yc ? /^\/companies\/([\w-]+)(?:\/jobs)?\/?$/ : /^\/companies\/([\w-]+)\/?$/;
  const boardToken = job?.[1] ?? company.exec(url.pathname)?.[1];
  return boardToken && slug.test(boardToken) ? { boardToken, externalId: job?.[2] ?? null } : null;
}

const Company = z.object({ slug: z.string().regex(slug), name: z.string().trim().min(1) });
const Job = z.object({
  id: z.number().int().positive(),
  url: z.string().regex(jobPath),
  location: z.string().trim(),
});
const Listing = z.object({
  component: z.literal("WaasShowJobsPage"),
  props: z.object({ company: Company, jobPostings: z.array(Job) }),
});
const Detail = z.object({
  component: z.literal("WaasShowJobPage"),
  props: z.object({
    company: Company,
    job: Job.extend({
      title: z.string().trim().min(1),
      salaryRange: z.string().trim().nullish(),
      companyLogoUrl: z.string().nullish(),
      description: z.string().trim().min(1),
    }),
  }),
});
const StartupDetail = z.object({
  component: z.literal("jobs/public/pages/JobDetailV2Page"),
  props: z.object({ company: Company, job: Job.pick({ id: true }) }),
});

async function page<T extends z.ZodTypeAny>(
  url: string,
  schema: T,
  options: AtsFetchOptions,
  notFoundContext?: FetchPostingParams,
): Promise<{ html: string; data: z.infer<T> }> {
  // Work at a Startup returns HTTP 406 with fetch's default Accept header.
  const response = await fetchAtsResponse({
    source: "yc",
    url,
    headers: { Accept: "text/html" },
    options,
    notFoundContext,
  });
  const html = await response.text();
  const encoded = /\bdata-page="([^"]+)"/.exec(html)?.[1];
  let raw: unknown;
  try {
    raw = JSON.parse(decodeHtmlEntities(encoded ?? ""));
  } catch {
    throw new AtsRequestError("yc", url, response.status, "Missing or invalid YC page data");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new AtsRequestError("yc", url, response.status, "Unexpected YC page");
  return { html, data: parsed.data };
}

async function list(token: string, options: AtsFetchOptions) {
  const boardToken = token.toLowerCase();
  if (!slug.test(boardToken)) throw new Error("Invalid YC board token");
  const url = `${origin}/companies/${boardToken}/jobs`;
  const {
    data: { props },
  } = await page(url, Listing, options);
  // Only jobPostings belongs to this company. relatedJobs can be present on an empty board.
  if (props.company.slug !== boardToken)
    throw new AtsRequestError("yc", url, 200, "Wrong YC company");
  const listed = props.jobPostings.map((job) => {
    const match = jobPath.exec(job.url);
    if (match?.[1] !== boardToken || !match[2])
      throw new AtsRequestError("yc", url, 200, "Wrong YC job link");
    return { ...job, externalId: match[2] };
  });
  return { company: props.company.name, listed };
}

// Numeric Work at a Startup links lack a tenant. Resolve before catalog lookup and ID scoping.
export async function startupJob(url: URL, options: AtsFetchOptions) {
  const id = /^\/jobs\/([1-9]\d*)(?:-[\w-]+)?\/?$/.exec(url.pathname)?.[1];
  if (!id || !publicUrl(url) || !startupHosts.includes(url.host)) return null;
  const target = `https://www.workatastartup.com/jobs/${id}`;
  const {
    data: { props },
  } = await page(target, StartupDetail, options, { boardToken: "", externalId: id });
  if (String(props.job.id) !== id)
    throw new AtsRequestError("yc", target, 200, "Wrong Work at a Startup job");
  return props;
}

export async function resolveYcJobUrl(url: URL, options: AtsFetchOptions): Promise<URL> {
  const props = await startupJob(url, options);
  if (!props) return url;
  const { listed } = await list(props.company.slug, options);
  const job = listed.find((item) => item.id === props.job.id);
  if (!job) throw new AtsJobNotFoundError("yc", props.company.slug, String(props.job.id));
  return new URL(job.url, origin);
}

async function detail(
  params: FetchPostingParams,
  options: AtsFetchOptions = {},
  listed?: z.infer<typeof Job>,
) {
  const boardToken = params.boardToken.toLowerCase();
  const { externalId } = params;
  const path =
    listed?.url ?? params.postingUrl?.pathname ?? `/companies/${boardToken}/jobs/${externalId}`;
  const requested = jobPath.exec(path);
  if (requested?.[1] !== boardToken || requested[2] !== externalId)
    throw new Error("Invalid YC job path");
  const url = origin + path;
  const {
    html,
    data: {
      props: { company, job },
    },
  } = await page(url, Detail, options, params);
  const match = jobPath.exec(job.url);
  if (
    company.slug !== boardToken ||
    match?.[1] !== boardToken ||
    match[2] !== externalId ||
    (listed && listed.id !== job.id)
  )
    throw new AtsRequestError("yc", url, 200, "Wrong YC posting");
  // createdAt is relative ("10 days"). The JobPosting contains an absolute date and rendered HTML.
  const ld = SchemaOrgJobPostingSchema.safeParse(extractJobPostingLd(html)).data;
  return NormalizedAtsPostingSchema.parse({
    source: "yc",
    externalId,
    company: company.name,
    companyLogoUrl: job.companyLogoUrl || params.companyLogoUrl || null,
    title: job.title,
    url: origin + job.url,
    location: job.location,
    remotePolicy: normalizeRemotePolicy(job.location),
    salaryRange: job.salaryRange || null,
    description: htmlToPlainText(ld?.description ?? "") || job.description,
    publishedAt: normalizeIsoTimestamp(ld?.datePosted),
  });
}

export const ycAdapter: TenantAdapter = {
  source: "yc",
  // Common Crawl folds www into the bare host in the SURT key, even for www URLs.
  crawlPatterns: [
    { kind: "path", host: "ycombinator.com" },
    { kind: "path", host: "workatastartup.com" },
  ],
  parseUrl,
  maxConcurrentBoards: 2,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: 0,
  async probeListing(boardToken, options) {
    const { company, listed } = await list(boardToken, options);
    return {
      listedCompany: company,
      postings: listed.map(({ location }) => {
        // "Remote (DE; GB)" is restricted. Only unqualified remote work is worldwide.
        const places = location.replace(/(?:Remote|Hybrid) \(([^)]*)\)/gi, "$1");
        const locations = places
          .split(/[;/]/)
          .map((place) => (place.trim() === "CA" ? "Canada" : place.trim()));
        return { locations, countryCode: null, remote: normalizeRemotePolicy(places) === "Remote" };
      }),
    };
  },
  async pollBoard(board, context) {
    const { listed } = await list(board.boardToken, context);
    return hydrateListing({
      listed,
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 2,
      fetchDetail: (ref) => detail({ ...board, externalId: ref.externalId }, context, ref),
    });
  },
  fetchPosting: detail,
};
