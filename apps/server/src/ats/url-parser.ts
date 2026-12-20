import {
  type CompanySourceId,
  CompanySourceIdSchema,
  SOURCE_REGISTRY,
  type SourceId,
  companyBoardToken,
} from "@nightswatch/shared";
import { greenhousePortal, postingPath } from "@nightswatch/shared/submission-url";
import type { CompanyJobUrl } from "./client.js";
import { amazonJobUrl } from "./companies/amazon.js";
import { appleJobUrl } from "./companies/apple.js";
import { bloombergJobUrl, eaJobUrl } from "./companies/avature.js";
import { googleJobUrl } from "./companies/google.js";
import { ibmJobUrl } from "./companies/ibm.js";
import { intuitJobUrl } from "./companies/intuit.js";
import { metaJobUrl } from "./companies/meta.js";
import { microsoftJobUrl } from "./companies/microsoft.js";
import { netflixJobUrl } from "./companies/netflix.js";
import { teslaJobUrl } from "./companies/tesla.js";
import { uberJobUrl } from "./companies/uber.js";
import { TENANTS } from "./tenants/index.js";

/** Resolves a board token against the catalog, returning its canonical token. */
export type KnownBoardLookup = (source: SourceId, boardToken: string) => string | null;

export interface ParsedJobUrl {
  readonly source: SourceId;
  readonly boardToken: string;
  readonly externalId: string;
}

export class UnsupportedJobUrlError extends Error {
  readonly url: string;

  constructor(url: string, reason?: string) {
    super(reason ? `Unsupported job URL (${reason}): ${url}` : `Unsupported job URL: ${url}`);
    this.name = "UnsupportedJobUrlError";
    this.url = url;
  }
}

const GREENHOUSE_HOSTS = new Set([
  "boards.greenhouse.io",
  "job-boards.greenhouse.io",
  "boards.eu.greenhouse.io",
  "job-boards.eu.greenhouse.io",
]);

const ASHBY_HOSTS = new Set(["jobs.ashbyhq.com"]);

const LEVER_HOSTS = new Set(["jobs.lever.co", "jobs.eu.lever.co"]);

const COMPANY_JOB_URLS: Readonly<Record<CompanySourceId, CompanyJobUrl>> = Object.freeze({
  amazon: amazonJobUrl,
  google: googleJobUrl,
  apple: appleJobUrl,
  ibm: ibmJobUrl,
  microsoft: microsoftJobUrl,
  tesla: teslaJobUrl,
  bloomberg: bloombergJobUrl,
  intuit: intuitJobUrl,
  ea: eaJobUrl,
  netflix: netflixJobUrl,
  uber: uberJobUrl,
  meta: metaJobUrl,
});

function companySourceForHost(host: string): CompanySourceId | null {
  return (
    CompanySourceIdSchema.options.find((source) => COMPANY_JOB_URLS[source].hosts.has(host)) ?? null
  );
}

function decodeSegment(segment: string, rawUrl: string): string {
  try {
    const decoded = decodeURIComponent(segment).trim();
    if (decoded.length === 0 || decoded.includes("/")) {
      throw new UnsupportedJobUrlError(rawUrl, "empty or invalid path segment");
    }
    return decoded;
  } catch (error) {
    if (error instanceof UnsupportedJobUrlError) {
      throw error;
    }
    throw new UnsupportedJobUrlError(rawUrl, "invalid URL encoding");
  }
}

function getPathSegments(pathname: string, rawUrl: string): string[] {
  return pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => decodeSegment(segment, rawUrl));
}

function parseGreenhouseUrl(parsed: URL, segments: string[], rawUrl: string): ParsedJobUrl {
  if (segments.length === 3 && segments[1] === "jobs") {
    const boardToken = segments[0];
    const externalId = segments[2];
    if (boardToken && externalId) {
      return { source: "greenhouse", boardToken, externalId };
    }
  }

  const ghJid = parsed.searchParams.get("gh_jid")?.trim();
  if (ghJid && ghJid.length > 0) {
    if (segments.length === 1 || (segments.length === 2 && segments[1] === "jobs")) {
      const boardToken = segments[0];
      if (boardToken) {
        return { source: "greenhouse", boardToken, externalId: ghJid };
      }
    }
  }

  // The iframe a company careers page embeds: /embed/job_app?for=<board>&token=<job id>.
  if (segments.length === 2 && segments[0] === "embed" && segments[1] === "job_app") {
    const boardToken = parsed.searchParams.get("for")?.trim();
    const externalId = parsed.searchParams.get("token")?.trim();
    if (boardToken && externalId) {
      return { source: "greenhouse", boardToken, externalId };
    }
  }

  throw new UnsupportedJobUrlError(rawUrl, "unrecognized Greenhouse job URL format");
}

function parseAshbyUrl(segments: string[], rawUrl: string): ParsedJobUrl {
  if (segments.length === 2 || (segments.length === 3 && segments[2] === "application")) {
    const boardToken = segments[0];
    const externalId = segments[1];
    if (boardToken && externalId) {
      return { source: "ashby", boardToken, externalId };
    }
  }

  throw new UnsupportedJobUrlError(rawUrl, "unrecognized Ashby job URL format");
}

function parseLeverUrl(segments: string[], rawUrl: string): ParsedJobUrl {
  if (segments.length === 2 || (segments.length === 3 && segments[2] === "apply")) {
    const boardToken = segments[0];
    const externalId = segments[1];
    if (boardToken && externalId) {
      return { source: "lever", boardToken, externalId };
    }
  }

  throw new UnsupportedJobUrlError(rawUrl, "unrecognized Lever job URL format");
}

export function parseJobUrl(rawUrl: string, lookupKnownBoard?: KnownBoardLookup): ParsedJobUrl {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    throw new UnsupportedJobUrlError(rawUrl, "URL is empty");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnsupportedJobUrlError(rawUrl, "malformed URL");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new UnsupportedJobUrlError(rawUrl, "unsupported protocol");
  }

  const host = parsed.hostname.toLowerCase();
  const segments = getPathSegments(parsed.pathname, rawUrl);

  const portal = greenhousePortal(parsed);
  if (portal?.externalId) {
    return { source: "greenhouse", boardToken: portal.boardToken, externalId: portal.externalId };
  }

  if (GREENHOUSE_HOSTS.has(host)) {
    return parseGreenhouseUrl(parsed, segments, rawUrl);
  }

  if (ASHBY_HOSTS.has(host)) {
    return parseAshbyUrl(segments, rawUrl);
  }

  if (LEVER_HOSTS.has(host)) {
    return parseLeverUrl(segments, rawUrl);
  }

  for (const adapter of Object.values(TENANTS)) {
    const match = adapter.parseUrl(parsed);
    if (match?.externalId) {
      return { source: adapter.source, boardToken: match.boardToken, externalId: match.externalId };
    }
  }

  const companySource = companySourceForHost(host);
  if (companySource !== null) {
    const externalId = COMPANY_JOB_URLS[companySource].externalIdFromUrl(parsed);
    if (externalId === null) {
      throw new UnsupportedJobUrlError(
        rawUrl,
        `not a ${SOURCE_REGISTRY[companySource].label} posting URL`,
      );
    }
    return { source: companySource, boardToken: companyBoardToken(companySource), externalId };
  }

  const ghJid = parsed.searchParams.get("gh_jid")?.trim();
  if (ghJid && ghJid.length > 0) {
    const hostLabels = host.split(".").filter((label) => label.length > 0 && label !== "www");
    const candidateToken = hostLabels.length >= 2 ? hostLabels[hostLabels.length - 2] : undefined;
    if (candidateToken) {
      const knownToken = lookupKnownBoard?.("greenhouse", candidateToken) ?? null;
      if (knownToken) {
        return { source: "greenhouse", boardToken: knownToken, externalId: ghJid };
      }
    }
  }

  throw new UnsupportedJobUrlError(rawUrl, `unsupported ATS host "${host}"`);
}

/**
 * The posting a page URL shows. A careers page that embeds Greenhouse names only the job
 * (`?gh_jid=`), which is enough on its own because Greenhouse job ids are unique across boards.
 */
export type PostingRef =
  | ParsedJobUrl
  | { readonly source: "greenhouse"; readonly boardToken: null; readonly externalId: string };

/** Reads the posting a tab or frame URL shows, or null when it shows none. */
export function parsePostingRef(rawUrl: string): PostingRef | null {
  try {
    const page = URL.parse(rawUrl);
    if (!page) return null;
    page.pathname = postingPath(page.pathname);
    return parseJobUrl(page.href);
  } catch (error) {
    if (!(error instanceof UnsupportedJobUrlError)) {
      throw error;
    }
  }
  const ghJid = URL.parse(rawUrl.trim())?.searchParams.get("gh_jid")?.trim() ?? "";
  return /^\d+$/.test(ghJid) ? { source: "greenhouse", boardToken: null, externalId: ghJid } : null;
}

/**
 * The part of a Workday external id that names the job. Workday serves one job under every
 * location segment (`/job/<location>/<title>_<req>` and `/job/<other>/<title>_<req>` read the same
 * posting), and a tab can arrive through any of them.
 */
export function workdayJobKey(externalId: string): string {
  return externalId.slice(externalId.lastIndexOf("/") + 1);
}
