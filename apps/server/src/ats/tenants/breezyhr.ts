import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { parse } from "node-html-parser";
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
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import type { TenantAdapter } from "./contract.js";
import { fetchFullListing } from "./full-listing.js";

const token =
  /^(?!(?:www|api|app|login|help|support|gallery-cdn|assets-cdn|cdn|static|developers|assets)$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const id = /^[a-f0-9]{12}(?:[a-f0-9]{2})?$/;

function parseUrl(url: URL) {
  const boardToken = /^([^.]+)\.breezy\.hr$/.exec(url.host)?.[1];
  if (
    !boardToken ||
    !token.test(boardToken) ||
    url.username ||
    url.password ||
    !/^https?:$/.test(url.protocol)
  )
    return null;
  if (url.pathname === "/") return { boardToken, externalId: null };
  const externalId = /^\/p\/([a-f0-9]{12}(?:[a-f0-9]{2})?)(?:-[^/]+)?(?:\/apply)?\/?$/.exec(
    url.pathname,
  )?.[1];
  return externalId ? { boardToken, externalId } : null;
}

const text = z.string().trim().nullish();
const Place = z.object({
  name: text,
  country: z.object({ id: text, name: text }).nullish(),
  is_remote: z.boolean().nullish(),
  remote_details: z.object({ value: text }).nullish(),
});
const Job = z.object({
  id: z.string().regex(id),
  name: z.string().trim().min(1),
  url: z.string().url(),
  company: z.object({ name: z.string().trim().min(1), friendly_id: text, logo_url: text }),
  published_date: text,
  salary: text,
  location: Place,
  locations: z.array(Place).nullish(),
});
type Job = z.infer<typeof Job>;

function places(job: Job) {
  return (job.locations?.length ? job.locations : [job.location]).map((place) => ({
    locations: [place.name || place.country?.name || ""],
    countryCode: place.country?.id || null,
    remote: place.is_remote === true && place.remote_details?.value !== "hybrid",
    hybrid: place.remote_details?.value === "hybrid",
  }));
}

async function list(boardToken: string, options: AtsFetchOptions) {
  if (!token.test(boardToken)) throw new Error("Invalid Breezy HR board token");
  const board = boardToken.toLowerCase();
  const url = `https://${board}.breezy.hr/json`;
  const jobs = await fetchFullListing("breezyhr", url, z.array(Job), options);
  const ids = new Set<string>();
  return jobs.map((job) => {
    const target = new URL(job.url);
    const ref = parseUrl(target);
    if (
      target.protocol !== "https:" ||
      ref?.boardToken !== board ||
      ref.externalId !== job.id ||
      (job.company.friendly_id && job.company.friendly_id.toLowerCase() !== board) ||
      ids.has(job.id)
    )
      throw new AtsRequestError("breezyhr", url, 200, "Unexpected or duplicate listing entry");
    ids.add(job.id);
    return {
      externalId: job.id,
      publishedAt: normalizeIsoTimestamp(job.published_date),
      url: target.origin + target.pathname,
      job,
    };
  });
}

type Ref = Awaited<ReturnType<typeof list>>[number];

async function detail(params: FetchPostingParams, ref: Ref, options: AtsFetchOptions) {
  const { url, job, externalId, publishedAt } = ref;
  const response = await fetchAtsResponse({
    source: "breezyhr",
    url,
    options,
    notFoundContext: params,
  });
  const page = parse(await response.text());
  const canonical = URL.parse(
    page.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "",
  );
  const identity = canonical && parseUrl(canonical);
  // Breezy only emits JobPosting JSON-LD on some boards.
  const description = htmlToPlainText(
    page.querySelector(".position-description .description")?.innerHTML ?? "",
  );
  if (
    identity?.boardToken !== params.boardToken.toLowerCase() ||
    identity.externalId !== externalId ||
    !description
  )
    throw new AtsRequestError("breezyhr", url, 200, "Missing or mismatched job description");
  const locations = places(job);
  const location = [...new Set(locations.flatMap((p) => p.locations).filter(Boolean))].join("; ");
  return NormalizedAtsPostingSchema.parse({
    source: "breezyhr",
    url,
    externalId,
    publishedAt,
    description,
    location,
    company: params.company || job.company.name,
    companyLogoUrl: params.companyLogoUrl ?? job.company.logo_url ?? null,
    title: job.name,
    remotePolicy: normalizeRemotePolicy(
      locations.some((p) => p.hybrid) ? "Hybrid" : null,
      location,
      locations.some((p) => p.remote),
    ),
    salaryRange: job.salary || null,
  });
}

export const breezyhrAdapter: TenantAdapter = {
  source: "breezyhr",
  crawlPatterns: [{ kind: "subdomain", domain: "breezy.hr" }],
  maxConcurrentBoards: 2,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: 0,
  parseUrl,
  async probeListing(boardToken, options) {
    const jobs = await list(boardToken, options);
    return {
      listedCompany: jobs[0]?.job.company.name ?? null,
      postings: jobs.flatMap(({ job }) => places(job)),
    };
  },
  async pollBoard(board, context) {
    return hydrateListing({
      listed: await list(board.boardToken, context),
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 2,
      fetchDetail: (ref) => detail({ ...board, externalId: ref.externalId }, ref, context),
    });
  },
  async fetchPosting(params, options = {}) {
    if (!id.test(params.externalId)) throw new Error("Invalid Breezy HR job ID");
    const jobs = await list(params.boardToken, options);
    const ref = jobs.find((job) => job.externalId === params.externalId);
    if (!ref) throw new AtsJobNotFoundError("breezyhr", params.boardToken, params.externalId);
    return detail(params, ref, options);
  },
};
