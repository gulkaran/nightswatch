import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { parse } from "node-html-parser";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  type ConditionalCacheHeaders,
  type FetchPostingParams,
  fetchAtsResponse,
  humanizeBoardToken,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import type { TenantAdapter } from "./contract.js";
import { fetchFullListingConditional } from "./full-listing.js";

const token = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i)
  .toLowerCase()
  .refine(
    (name) =>
      !/^(api|app|www|cdn|static|developers|support|help|assets|content|trends)$/.test(name),
  );
const uuid = z.string().uuid().toLowerCase();

function parseUrl(url: URL) {
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
  const host = /^([^.]+)\.pinpointhq\.com$/.exec(url.host);
  if (!host) return null;
  const boardToken = token.safeParse(host[1]).data;
  if (!boardToken) return null;
  const path = url.pathname.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/i, "");
  if (/^\/?$|^\/(?:jobs|postings)\/?$/.test(path)) return { boardToken, externalId: null };
  const match = /^\/postings\/([^/]+)(?:\/applications\/new)?\/?$/.exec(path);
  const externalId = uuid.safeParse(match?.[1]).data;
  return externalId ? { boardToken, externalId } : null;
}

const optionalText = z.string().nullish();
const Posting = z.object({
  url: z.string().url(),
  title: z.string().trim().min(1),
  job: z.object({ id: z.string() }).nullish(),
  location: z.object({ name: optionalText, city: optionalText, province: optionalText }).nullish(),
  workplace_type: optionalText,
  compensation: optionalText,
  compensation_visible: z.boolean().nullish(),
  description: optionalText,
  key_responsibilities: optionalText,
  key_responsibilities_header: optionalText,
  skills_knowledge_expertise: optionalText,
  skills_knowledge_expertise_header: optionalText,
  benefits: optionalText,
  benefits_header: optionalText,
});

// postings.json is an unpaginated feed. One numeric job may have several public posting UUIDs.
async function listConditional(
  boardToken: string,
  options?: AtsFetchOptions,
  conditional?: ConditionalCacheHeaders,
) {
  const name = token.parse(boardToken);
  const url = `https://${name}.pinpointhq.com/postings.json`;
  const result = await fetchFullListingConditional(
    "pinpoint",
    url,
    z
      .object({ data: z.array(Posting) })
      .strict()
      .transform(({ data }) => data),
    options,
    conditional,
  );
  if (result.notModified) {
    return result;
  }
  const ids = new Set<string>();
  const listed = result.items.map((posting) => {
    const target = new URL(posting.url);
    const parsed = parseUrl(target);
    if (
      target.protocol !== "https:" ||
      parsed?.boardToken !== name ||
      !parsed.externalId ||
      ids.has(parsed.externalId)
    )
      throw new AtsRequestError("pinpoint", url, 200, "Invalid or duplicate posting URL");
    const { externalId } = parsed;
    ids.add(externalId);
    const place = posting.location;
    const location =
      place?.name?.trim() || [place?.city, place?.province].filter(Boolean).join(", ");
    return { posting, externalId, location, url: target.origin + target.pathname };
  });
  return {
    notModified: false as const,
    listed,
    etag: result.etag,
    lastModified: result.lastModified,
  };
}

async function list(boardToken: string, options?: AtsFetchOptions) {
  const result = await listConditional(boardToken, options);
  if (result.notModified) {
    throw new AtsRequestError(
      "pinpoint",
      `https://${token.parse(boardToken)}.pinpointhq.com/postings.json`,
      304,
      "Unexpected 304 Not Modified",
    );
  }
  return result.listed;
}

// RSS supplies the employer name and job dates, but cannot enumerate individual postings.
async function metadata(boardToken: string, options?: AtsFetchOptions) {
  const url = `https://${token.parse(boardToken)}.pinpointhq.com/jobs.rss`;
  try {
    const response = await fetchAtsResponse({ source: "pinpoint", url, options });
    const feed = parse(await response.text(), { lowerCaseTagName: true });
    const company = /^Careers at (.+)$/i.exec(
      feed.querySelector("channel > title")?.text.trim() ?? "",
    )?.[1];
    const dates = new Map<string, string>();
    for (const item of feed.querySelectorAll("item")) {
      const id = /\/jobs\/(\d+)$/.exec(item.querySelector("guid")?.text.trim() ?? "")?.[1];
      const date = normalizeIsoTimestamp(item.querySelector("pubdate")?.text);
      if (id && date) dates.set(id, date);
    }
    return { company, dates };
  } catch {
    options?.signal?.throwIfAborted();
    return null;
  }
}

function normalize(
  row: Awaited<ReturnType<typeof list>>[number],
  board: Omit<FetchPostingParams, "externalId">,
  info: Awaited<ReturnType<typeof metadata>>,
) {
  const { posting, externalId, url, location } = row;
  const parts = [htmlToPlainText(posting.description ?? "")];
  for (const key of ["key_responsibilities", "skills_knowledge_expertise", "benefits"] as const) {
    const body = htmlToPlainText(posting[key] ?? "");
    if (body) parts.push(htmlToPlainText(posting[`${key}_header`] ?? ""), body);
  }
  const description = parts.filter(Boolean).join("\n\n");
  if (!description) throw new AtsRequestError("pinpoint", url, 200, "Empty job description");
  return NormalizedAtsPostingSchema.parse({
    source: "pinpoint",
    externalId,
    title: posting.title,
    company: board.company || info?.company || humanizeBoardToken(board.boardToken),
    companyLogoUrl: board.companyLogoUrl ?? null,
    url,
    location,
    remotePolicy: normalizeRemotePolicy(posting.workplace_type, location),
    salaryRange: posting.compensation_visible ? posting.compensation?.trim() || null : null,
    description,
    publishedAt: posting.job ? (info?.dates.get(posting.job.id) ?? null) : null,
  });
}

export const pinpointAdapter: TenantAdapter = {
  source: "pinpoint",
  crawlPatterns: [{ kind: "subdomain", domain: "pinpointhq.com" }],
  parseUrl,
  maxConcurrentBoards: 4,
  boardTimeoutMs: 60_000,
  pollIntervalMs: 0,
  async resolveCompany(boardToken, options) {
    return (await metadata(boardToken, options))?.company ?? null;
  },
  async probeListing(boardToken, options) {
    const jobs = await list(boardToken, options);
    return {
      listedCompany: null,
      postings: jobs.map(({ posting, location }) => ({
        // Marketing labels like "Home based" can hide a country restriction.
        locations: [
          location,
          [posting.location?.city, posting.location?.province].filter(Boolean).join(", "),
        ],
        countryCode: null,
        remote: posting.workplace_type === "remote",
      })),
    };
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
    const fresh = result.listed.some((row) => !context.seenExternalIds.has(row.externalId));
    const info = fresh ? await metadata(board.boardToken, context) : null;
    return hydrateListing({
      listed: result.listed,
      seenExternalIds: context.seenExternalIds,
      signal: context.signal,
      concurrency: 1,
      etag: result.etag,
      lastModified: result.lastModified,
      fetchDetail: async (row) => normalize(row, board, info),
    });
  },
  async fetchPosting(params, options) {
    const externalId = uuid.parse(params.externalId);
    const listed = await list(params.boardToken, options);
    const row = listed.find((entry) => entry.externalId === externalId);
    if (!row) throw new AtsJobNotFoundError("pinpoint", params.boardToken, externalId);
    return normalize(row, params, await metadata(params.boardToken, options));
  },
};
