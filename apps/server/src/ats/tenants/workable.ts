import { type NormalizedAtsPosting, NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  fetchAtsJson,
  humanizeBoardToken,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import type { TenantAdapter } from "./contract.js";
import { pathBoard } from "./path-board.js";

const host = "apply.workable.com";
const shortPath = /^\/j\/([\w-]+)(?:\/apply)?\/?$/;

const boardUrls = pathBoard([host], shortPath);

// Workable's widget omits the board from /j/<shortcode> links. Its redirect names the account.
export async function resolveWorkableShortUrl(url: URL, options: AtsFetchOptions): Promise<URL> {
  const id = shortPath.exec(url.pathname)?.[1];
  if (url.host !== host || !id || !["https:", "http:"].includes(url.protocol)) return url;

  const short = `https://${host}/j/${id}`;
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(short, {
      redirect: "manual",
      signal: options.signal,
    });
  } catch (error) {
    throw new AtsRequestError("workable", short, null, String(error));
  }
  await response.body?.cancel();
  if (response.status === 404 || response.status === 410) {
    throw new AtsJobNotFoundError("workable", "", id);
  }
  const location = response.headers.get("location");
  if (location && response.status >= 300 && response.status < 400) {
    const target = URL.parse(location, short);
    if (target?.protocol === "https:" && boardUrls.parseUrl(target)?.externalId === id)
      return target;
  }
  throw new AtsRequestError("workable", short, response.status, "Missing board redirect");
}

const Location = z.object({
  city: z.string().nullish(),
  state: z.string().nullish(),
  country: z.string().nullish(),
  countryCode: z.string().nullish(),
  region: z.string().nullish(),
});

const Job = Location.extend({
  shortcode: z.string().regex(/^[\w-]+$/),
  title: z.string().trim().min(1),
  description: z.string().nullish(),
  published_on: z.string().nullish(),
  telecommuting: z.boolean().nullish(),
  locations: z.array(Location).nullish(),
});

function list(boardToken: string, options?: AtsFetchOptions) {
  return fetchAtsJson({
    source: "workable",
    url: `https://${host}/api/v1/widget/accounts/${encodeURIComponent(boardToken)}?details=true`,
    schema: z.object({ name: z.string().nullish(), jobs: z.array(Job) }),
    options,
  });
}

function locations(job: z.infer<typeof Job>) {
  return (job.locations?.length ? job.locations : [job]).map((place) => ({
    label: [place.city, place.region ?? place.state, place.country].filter(Boolean).join(", "),
    countryCode: place.countryCode ?? (place.country?.length === 2 ? place.country : null),
    remote: job.telecommuting === true,
  }));
}

function normalizeWorkableEntry(
  board: { boardToken: string; company?: string; companyLogoUrl?: string | null },
  accountName: string | null | undefined,
  job: z.infer<typeof Job>,
  places: ReturnType<typeof locations>,
): NormalizedAtsPosting {
  const location = [...new Set(places.map((p) => p.label).filter(Boolean))].join("; ");
  return NormalizedAtsPostingSchema.parse({
    source: "workable",
    externalId: job.shortcode,
    company: board.company || accountName?.trim() || humanizeBoardToken(board.boardToken),
    companyLogoUrl: board.companyLogoUrl ?? null,
    title: job.title,
    url: `https://${host}/${encodeURIComponent(board.boardToken)}/j/${job.shortcode}/`,
    location,
    remotePolicy: normalizeRemotePolicy(
      location,
      places.some((p) => p.remote),
    ),
    salaryRange: null,
    description: htmlToPlainText(job.description ?? ""),
    publishedAt: normalizeIsoTimestamp(job.published_on),
  });
}

function groupByShortcode(jobs: readonly z.infer<typeof Job>[]) {
  const byCode = new Map<
    string,
    { job: z.infer<typeof Job>; places: ReturnType<typeof locations> }
  >();
  for (const job of jobs) {
    const entry = byCode.get(job.shortcode);
    if (entry) entry.places.push(...locations(job));
    else byCode.set(job.shortcode, { job, places: locations(job) });
  }
  return byCode;
}

export const workableAdapter: TenantAdapter = {
  source: "workable",
  ...boardUrls,
  maxConcurrentBoards: 2,
  boardTimeoutMs: 30_000,
  pollIntervalMs: 0,
  async probeListing(boardToken, options) {
    const { name, jobs } = await list(boardToken, options);
    return {
      listedCompany: name?.trim() || null,
      postings: jobs
        .flatMap(locations)
        .map(({ label, countryCode, remote }) => ({ locations: [label], countryCode, remote })),
    };
  },
  async pollBoard(board, context) {
    const { name, jobs } = await list(board.boardToken, context);
    const byCode = groupByShortcode(jobs);
    const postings: NormalizedAtsPosting[] = [];
    const seenExternalIds: string[] = [];
    const seenPublishedAt = new Map<string, string>();
    for (const [shortcode, { job, places }] of byCode) {
      if (context.seenExternalIds.has(shortcode)) {
        seenExternalIds.push(shortcode);
        const publishedAt = normalizeIsoTimestamp(job.published_on);
        if (publishedAt !== null) {
          seenPublishedAt.set(shortcode, publishedAt);
        }
        continue;
      }
      postings.push(normalizeWorkableEntry(board, name, job, places));
    }
    return {
      postings,
      seenExternalIds,
      seenPublishedAt,
      unreadableExternalIds: [],
      completedCleanly: true,
    };
  },
  async fetchPosting(params, options) {
    const { name, jobs } = await list(params.boardToken, options);
    const entry = groupByShortcode(jobs).get(params.externalId);
    if (!entry) throw new AtsJobNotFoundError("workable", params.boardToken, params.externalId);
    return normalizeWorkableEntry(params, name, entry.job, entry.places);
  },
};
