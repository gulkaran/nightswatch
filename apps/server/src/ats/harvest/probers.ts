import type { AtsSourceId } from "@nightswatch/shared";
import { greenhousePortal } from "@nightswatch/shared/submission-url";
import { z } from "zod";
import type { PostingLocation } from "../../boards/north-america.js";
import { type AtsFetchOptions, AtsRequestError, fetchAtsJson } from "../client.js";
import { decodeHtmlEntities } from "../html.js";
import { openAiCareersPath } from "../openai.js";
import type { TenantAdapter } from "../tenants/contract.js";
import { mapTenants } from "../tenants/index.js";
import type { CrawlPattern } from "./commoncrawl.js";

/** What one live request says about a candidate board. */
export type BoardProbe =
  | {
      readonly kind: "live";
      /** Employer name, when the listing itself carries one. */
      readonly listedCompany: string | null;
      readonly postings: readonly PostingLocation[];
    }
  /** The board exists but lists no open postings. */
  | { readonly kind: "empty" }
  /** HTTP 404 or 410: there is no such board. */
  | { readonly kind: "missing" }
  /** Timeouts, 429, 5xx, or an unexpected payload. Says nothing about the board. */
  | { readonly kind: "failed"; readonly error: string };

export interface BoardProber {
  readonly source: AtsSourceId;
  /** Where Common Crawl finds this source's boards. */
  readonly crawlPatterns: readonly CrawlPattern[];
  /** The board token a URL on one of this source's board hosts names, or null. */
  boardTokenFromUrl(url: URL): string | null;
  probe(boardToken: string, options: AtsFetchOptions): Promise<BoardProbe>;
  /** Employer name for a live board whose listing carried none. */
  resolveCompany(boardToken: string, options: AtsFetchOptions): Promise<string | null>;
}

const BOARD_TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

function validToken(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw).trim();
  } catch {
    return null;
  }
  return BOARD_TOKEN_PATTERN.test(decoded) ? decoded : null;
}

/** Applies a source's crawl patterns to a URL: first path segment, or first host label. */
function tokenFromPatterns(patterns: readonly CrawlPattern[], url: URL): string | null {
  const host = url.hostname.toLowerCase();
  for (const pattern of patterns) {
    if (pattern.kind === "path" && host === pattern.host) {
      return validToken(url.pathname.split("/").find((segment) => segment.length > 0));
    }
    if (pattern.kind === "subdomain" && host.endsWith(`.${pattern.domain}`)) {
      return validToken(host.slice(0, -pattern.domain.length - 1).split(".")[0]);
    }
  }
  return null;
}

function probeFailure(error: unknown): BoardProbe {
  if (error instanceof AtsRequestError && (error.statusCode === 404 || error.statusCode === 410)) {
    return { kind: "missing" };
  }
  return { kind: "failed", error: error instanceof Error ? error.message : String(error) };
}

function liveOrEmpty(listedCompany: string | null, postings: PostingLocation[]): BoardProbe {
  return postings.length === 0 ? { kind: "empty" } : { kind: "live", listedCompany, postings };
}

/** The storefront `<title>`, minus a platform suffix such as " Jobs". */
async function storefrontTitle(
  url: string,
  suffix: string,
  options: AtsFetchOptions,
): Promise<string | null> {
  try {
    const response = await (options.fetchImpl ?? fetch)(url, { signal: options.signal });
    if (!response.ok) {
      return null;
    }
    const raw = (await response.text()).match(/<title[^>]*>([^<]*)<\/title>/i)?.[1];
    let title = raw ? decodeHtmlEntities(raw).trim() : "";
    if (suffix !== "" && title.endsWith(suffix)) {
      title = title.slice(0, -suffix.length).trim();
    }
    return title.length > 0 ? title : null;
  } catch {
    return null;
  }
}

const nullableString = z.string().nullable().optional();

const GREENHOUSE_API_BASE = "https://boards-api.greenhouse.io/v1/boards";
const GREENHOUSE_PATTERNS: readonly CrawlPattern[] = [
  { kind: "path", host: "boards.greenhouse.io" },
  { kind: "path", host: "job-boards.greenhouse.io" },
];

const GreenhouseListingSchema = z.object({
  jobs: z.array(
    z.object({
      location: z.object({ name: nullableString }).nullable().optional(),
      company_name: nullableString,
    }),
  ),
});

const greenhouseProber: BoardProber = {
  source: "greenhouse",
  crawlPatterns: GREENHOUSE_PATTERNS,
  boardTokenFromUrl(url) {
    // Company career pages embed boards as /embed/job_board?for=<token>.
    const isBoardHost = GREENHOUSE_PATTERNS.some(
      (pattern) => pattern.kind === "path" && pattern.host === url.hostname.toLowerCase(),
    );
    if (isBoardHost && url.pathname.split("/")[1] === "embed") {
      return validToken(url.searchParams.get("for"));
    }
    return tokenFromPatterns(GREENHOUSE_PATTERNS, url);
  },
  async probe(boardToken, options) {
    try {
      const listing = await fetchAtsJson({
        source: "greenhouse",
        url: `${GREENHOUSE_API_BASE}/${encodeURIComponent(boardToken)}/jobs`,
        schema: GreenhouseListingSchema,
        options,
      });
      const listedCompany =
        listing.jobs.map((job) => job.company_name?.trim()).find((name) => !!name) ?? null;
      return liveOrEmpty(
        listedCompany,
        listing.jobs.map((job) => ({
          locations: [job.location?.name ?? ""],
          countryCode: null,
          remote: false,
        })),
      );
    } catch (error) {
      return probeFailure(error);
    }
  },
  async resolveCompany(boardToken, options) {
    try {
      const meta = await fetchAtsJson({
        source: "greenhouse",
        url: `${GREENHOUSE_API_BASE}/${encodeURIComponent(boardToken)}`,
        schema: z.object({ name: nullableString }),
        options,
      });
      return meta.name?.trim() || null;
    } catch {
      return null;
    }
  },
};

const ASHBY_PATTERNS: readonly CrawlPattern[] = [{ kind: "path", host: "jobs.ashbyhq.com" }];

const AshbyListingSchema = z.object({
  jobs: z.array(
    z.object({
      location: nullableString,
      secondaryLocations: z
        .array(z.object({ location: nullableString }))
        .nullable()
        .optional(),
      isListed: z.boolean().nullable().optional(),
      isRemote: z.boolean().nullable().optional(),
      workplaceType: nullableString,
      address: z
        .object({
          postalAddress: z.object({ addressCountry: nullableString }).nullable().optional(),
        })
        .nullable()
        .optional(),
    }),
  ),
});

const ashbyProber: BoardProber = {
  source: "ashby",
  crawlPatterns: ASHBY_PATTERNS,
  boardTokenFromUrl: (url) => tokenFromPatterns(ASHBY_PATTERNS, url),
  async probe(boardToken, options) {
    try {
      const listing = await fetchAtsJson({
        source: "ashby",
        url: `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(boardToken)}`,
        schema: AshbyListingSchema,
        options,
      });
      return liveOrEmpty(
        null,
        listing.jobs
          .filter((job) => job.isListed !== false)
          .map((job) => ({
            locations: [
              job.location ?? "",
              ...(job.secondaryLocations ?? []).map((item) => item.location ?? ""),
              job.address?.postalAddress?.addressCountry ?? "",
            ],
            countryCode: null,
            remote: job.isRemote === true || /remote/i.test(job.workplaceType ?? ""),
          })),
      );
    } catch (error) {
      return probeFailure(error);
    }
  },
  resolveCompany: (boardToken, options) =>
    storefrontTitle(`https://jobs.ashbyhq.com/${encodeURIComponent(boardToken)}`, " Jobs", options),
};

const LEVER_PATTERNS: readonly CrawlPattern[] = [{ kind: "path", host: "jobs.lever.co" }];

const LeverListingSchema = z.array(
  z.object({
    country: nullableString,
    workplaceType: nullableString,
    categories: z
      .object({ location: nullableString, allLocations: z.array(z.string()).nullable().optional() })
      .nullable()
      .optional(),
  }),
);

const leverProber: BoardProber = {
  source: "lever",
  crawlPatterns: LEVER_PATTERNS,
  boardTokenFromUrl: (url) => tokenFromPatterns(LEVER_PATTERNS, url),
  async probe(boardToken, options) {
    try {
      const postings = await fetchAtsJson({
        source: "lever",
        url: `https://api.lever.co/v0/postings/${encodeURIComponent(boardToken)}?mode=json`,
        schema: LeverListingSchema,
        options,
      });
      return liveOrEmpty(
        null,
        postings.map((posting) => ({
          locations: [
            posting.categories?.location ?? "",
            ...(posting.categories?.allLocations ?? []),
          ],
          countryCode: posting.country?.trim() || null,
          remote: posting.workplaceType === "remote",
        })),
      );
    } catch (error) {
      return probeFailure(error);
    }
  },
  resolveCompany: (boardToken, options) =>
    storefrontTitle(`https://jobs.lever.co/${encodeURIComponent(boardToken)}`, "", options),
};

function tenantProber(adapter: TenantAdapter): BoardProber {
  return {
    source: adapter.source,
    crawlPatterns: adapter.crawlPatterns,
    boardTokenFromUrl: (url) => adapter.parseUrl(url)?.boardToken ?? null,
    async probe(token, options) {
      try {
        const { listedCompany, postings } = await adapter.probeListing(token, options);
        return liveOrEmpty(listedCompany, postings);
      } catch (error) {
        return probeFailure(error);
      }
    },
    resolveCompany: adapter.resolveCompany ?? (async () => null),
  };
}

export const BOARD_PROBERS: Readonly<Record<AtsSourceId, BoardProber>> = Object.freeze({
  greenhouse: greenhouseProber,
  ashby: ashbyProber,
  lever: leverProber,
  ...mapTenants(tenantProber),
});

export interface ParsedBoardUrl {
  readonly source: AtsSourceId;
  readonly boardToken: string;
}

/** Reads the board a board or job URL belongs to, using each source's crawl patterns. */
export function parseBoardUrl(rawUrl: string): ParsedBoardUrl | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const portal = greenhousePortal(url);
  if (portal) return { source: "greenhouse", boardToken: portal.boardToken };
  if (openAiCareersPath(url)) return { source: "ashby", boardToken: "openai" };
  for (const prober of Object.values(BOARD_PROBERS)) {
    const boardToken = prober.boardTokenFromUrl(url);
    if (boardToken !== null) {
      return { source: prober.source, boardToken };
    }
  }
  return null;
}
