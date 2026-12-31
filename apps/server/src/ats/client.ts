import type { BoardTarget, NormalizedAtsPosting, SourceId } from "@nightswatch/shared";
import type { z } from "zod";
import type { DomainRateLimiter } from "./rate-limit.js";

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export type NormalizedRemotePolicy = "Remote" | "Hybrid" | "Onsite" | "Unknown";

export type PollMode = "delta" | "reconcile";

export interface ConditionalCacheHeaders {
  readonly etag?: string | null;
  readonly lastModified?: string | null;
}

export interface ListingFilterStub {
  readonly externalId?: string;
  readonly title: string;
  readonly location: string;
  readonly remotePolicy: string;
  readonly salaryRange: string | null;
}

export interface AtsFetchOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  rateLimiter?: DomainRateLimiter;
  rateLimitDomain?: string;
}

/** Keep each listing or detail request within its own deadline and the board's deadline. */
export function withRequestTimeout(
  options: AtsFetchOptions | undefined,
  ms: number,
): AtsFetchOptions {
  const timeout = AbortSignal.timeout(ms);
  return {
    fetchImpl: options?.fetchImpl,
    rateLimiter: options?.rateLimiter,
    rateLimitDomain: options?.rateLimitDomain,
    signal: options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  };
}

export interface FetchPostingParams {
  postingUrl?: URL;
  boardToken: string;
  externalId: string;
  company?: string;
  companyLogoUrl?: string | null;
}

export interface PollBoardContext extends AtsFetchOptions {
  /** Stored external IDs with a readable body. Adapters skip detail requests for these. */
  readonly seenExternalIds: Pick<ReadonlySet<string>, "has">;
  /** `delta` polls fetch only newest pages/304s without proving full-catalog closure coverage. */
  readonly mode?: PollMode;
  /** Stored HTTP validators for `If-None-Match` / `If-Modified-Since`. */
  readonly conditional?: ConditionalCacheHeaders;
  /**
   * Optional Stage-A metadata filter predicate. When it returns `false` for a listed job,
   * hydrating adapters skip the per-job detail HTTP fetch and emit a lightweight skipped row.
   */
  readonly shouldHydrate?: (stub: ListingFilterStub) => boolean;
}

export interface BoardPollOutcome {
  /** New postings, or stored postings re-hydrated because their body was empty. */
  readonly postings: NormalizedAtsPosting[];
  /** Stored postings confirmed still listed. Only their timestamps need refreshing. */
  readonly seenExternalIds: string[];
  /** Publish dates the listing reports for seen postings, keyed by external ID. */
  readonly seenPublishedAt: ReadonlyMap<string, string>;
  /** Listed postings whose detail fetch failed transiently (timeout, 429, 5xx, empty 200). */
  readonly unreadableExternalIds: string[];
  /** False when the listing aborted part way, so absence from it proves nothing. */
  readonly completedCleanly: boolean;
  /** True when the endpoint answered HTTP 304 Not Modified. */
  readonly notModified?: boolean;
  /** Updated HTTP validators returned by the listing response. */
  readonly etag?: string | null;
  readonly lastModified?: string | null;
  /**
   * Explicit coverage proof override. Partial newest-first delta polls set `false` so unwalked
   * pages never trigger `missing_since` closures.
   */
  readonly provesCoverage?: boolean;
}

/**
 * Full-catalog reconciliation interval for paginated sources (companies, Workday, Oracle,
 * SmartRecruiters, Workable). Delta discovery runs far more frequently via adaptive rings.
 */
export const COMPANY_POLL_INTERVAL_MS = 2 * 60 * 60_000;

export interface SourceAdapter {
  readonly source: SourceId;
  /** Boards of this source polled at once, so one slow provider cannot starve the rest. */
  readonly maxConcurrentBoards: number;
  /** How long one board's poll may run before it is aborted and counted as failed. */
  readonly boardTimeoutMs: number;
  /** Least time between two polls of one board. Zero lets the scheduler's adaptive ring decide. */
  readonly pollIntervalMs: number;
  /** True when `mode: "delta"` only inspects newest pages and needs periodic full reconciliation. */
  readonly supportsDeltaPoll?: boolean;
  pollBoard(board: BoardTarget, context: PollBoardContext): Promise<BoardPollOutcome>;
  fetchPosting(
    params: FetchPostingParams,
    options?: AtsFetchOptions,
  ): Promise<NormalizedAtsPosting>;
}

/** How `Paste Job URL` recognizes a single-company source's posting URLs. */
export interface CompanyJobUrl {
  readonly hosts: ReadonlySet<string>;
  /** The posting ID a direct posting URL names, or null when the path is not a posting. */
  externalIdFromUrl(url: URL): string | null;
}

/**
 * For sources whose listing already carries full postings: split the listing into
 * new postings and seen IDs. Hydrating adapters build their outcome themselves.
 */
export function outcomeFromListing(
  listed: readonly NormalizedAtsPosting[],
  seenExternalIds: Pick<ReadonlySet<string>, "has">,
): BoardPollOutcome {
  const postings: NormalizedAtsPosting[] = [];
  const seen: string[] = [];
  const seenPublishedAt = new Map<string, string>();
  for (const posting of listed) {
    if (seenExternalIds.has(posting.externalId)) {
      seen.push(posting.externalId);
      if (posting.publishedAt !== null)
        seenPublishedAt.set(posting.externalId, posting.publishedAt);
    } else {
      postings.push(posting);
    }
  }
  return {
    postings,
    seenExternalIds: seen,
    seenPublishedAt,
    unreadableExternalIds: [],
    completedCleanly: true,
  };
}

export class AtsJobNotFoundError extends Error {
  readonly source: SourceId;
  readonly boardToken: string;
  readonly externalId: string;

  constructor(source: SourceId, boardToken: string, externalId: string) {
    super(`ATS posting not found (${source}/${boardToken}/${externalId})`);
    this.name = "AtsJobNotFoundError";
    this.source = source;
    this.boardToken = boardToken;
    this.externalId = externalId;
  }
}

export class AtsRequestError extends Error {
  readonly source: SourceId;
  readonly url: string;
  readonly statusCode: number | null;
  /** Parsed `Retry-After` header, when the response carried one. */
  readonly retryAfterMs: number | null;

  constructor(
    source: SourceId,
    url: string,
    statusCode: number | null,
    detail: string,
    retryAfterMs: number | null = null,
  ) {
    const statusLabel = statusCode === null ? "" : ` (HTTP ${statusCode})`;
    super(`ATS request failed for ${source}${statusLabel}: ${detail}`);
    this.name = "AtsRequestError";
    this.source = source;
    this.url = url;
    this.statusCode = statusCode;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Reads `Retry-After` as delay seconds or an HTTP date. */
export function parseRetryAfterMs(header: string | null, now: Date = new Date()): number | null {
  if (header === null || header.trim() === "") {
    return null;
  }
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? null : Math.max(0, at - now.getTime());
}

export function normalizeRemotePolicy(
  ...signals: ReadonlyArray<string | boolean | null | undefined>
): NormalizedRemotePolicy {
  let sawRemoteBoolean = false;

  for (const signal of signals) {
    if (typeof signal === "boolean") {
      if (signal) {
        sawRemoteBoolean = true;
      }
      continue;
    }

    if (typeof signal !== "string") {
      continue;
    }

    const trimmed = signal.trim();
    if (trimmed.length === 0) {
      continue;
    }

    if (/\bhybrid\b/i.test(trimmed)) {
      return "Hybrid";
    }
    if (/\b(?:remote|work\s+from\s+home|wfh|distributed|anywhere)\b/i.test(trimmed)) {
      return "Remote";
    }
    if (/\b(?:on[- ]?site|in[- ]?office|in[- ]?person)\b/i.test(trimmed)) {
      return "Onsite";
    }
  }

  return sawRemoteBoolean ? "Remote" : "Unknown";
}

export function normalizeIsoTimestamp(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  if (typeof value === "number" && (!Number.isFinite(value) || value <= 0)) {
    return null;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString();
}

export function humanizeBoardToken(boardToken: string): string {
  const words = boardToken
    .trim()
    .split(/[-_\s]+/)
    .filter((word) => word.length > 0)
    .map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`);

  return words.length > 0 ? words.join(" ") : boardToken;
}

const NUMBER_FORMATTER = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
};

export function formatCurrencyRange(params: {
  min?: number | null;
  max?: number | null;
  currency?: string | null;
}): string | null {
  const min =
    typeof params.min === "number" && Number.isFinite(params.min) && params.min > 0
      ? params.min
      : null;
  const max =
    typeof params.max === "number" && Number.isFinite(params.max) && params.max > 0
      ? params.max
      : null;

  if (min === null && max === null) {
    return null;
  }

  const normalizedCurrency = params.currency?.trim().toUpperCase() || "USD";
  const symbol = CURRENCY_SYMBOLS[normalizedCurrency];
  const formatAmount = (amount: number): string => {
    const formatted = NUMBER_FORMATTER.format(Math.round(amount));
    return symbol ? `${symbol}${formatted}` : `${normalizedCurrency} ${formatted}`;
  };

  if (min !== null && max !== null) {
    if (symbol) {
      return `${formatAmount(min)} - ${formatAmount(max)}`;
    }
    return `${normalizedCurrency} ${NUMBER_FORMATTER.format(Math.round(min))} - ${NUMBER_FORMATTER.format(Math.round(max))}`;
  }

  if (min !== null) {
    return `${formatAmount(min)}+`;
  }

  return max !== null ? `Up to ${formatAmount(max)}` : null;
}

interface AtsRequest {
  source: SourceId;
  url: string;
  headers?: Record<string, string>;
  options?: AtsFetchOptions;
  notFoundContext?: { boardToken: string; externalId: string };
  /** Sent as a JSON POST body. Without it the request is a GET. */
  body?: unknown;
}

export function isEnterpriseThrottle(source: SourceId, status: number | null) {
  return (
    (status === 403 || status === 429) &&
    (source === "workday" ||
      source === "oracle" ||
      source === "uber" ||
      source === "tesla" ||
      source === "bloomberg" ||
      source === "ea" ||
      source === "intuit")
  );
}

export type ConditionalAtsResponse =
  | {
      readonly notModified: true;
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | {
      readonly notModified: false;
      readonly response: Response;
      readonly etag: string | null;
      readonly lastModified: string | null;
    };

export async function fetchAtsConditional(
  params: AtsRequest & { conditional?: ConditionalCacheHeaders },
): Promise<ConditionalAtsResponse> {
  const condHeaders: Record<string, string> = {};
  if (params.conditional?.etag) {
    condHeaders["If-None-Match"] = params.conditional.etag;
  }
  if (params.conditional?.lastModified) {
    condHeaders["If-Modified-Since"] = params.conditional.lastModified;
  }
  const fetchImpl = params.options?.fetchImpl ?? fetch;
  const signal = params.options?.signal;
  const rateLimiter = params.options?.rateLimiter;
  const domain = params.options?.rateLimitDomain ?? params.source;

  for (let attempt = 0; ; attempt++) {
    if (rateLimiter) {
      await rateLimiter.acquire(domain, signal);
    }
    let response: Response;
    try {
      response = await fetchImpl(params.url, {
        method: params.body === undefined ? "GET" : "POST",
        headers: {
          ...(params.body === undefined ? {} : { "Content-Type": "application/json" }),
          ...condHeaders,
          ...params.headers,
        },
        body: params.body === undefined ? undefined : JSON.stringify(params.body),
        signal,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new AtsRequestError(params.source, params.url, null, detail);
    }

    if (response.status === 304) {
      await response.body?.cancel();
      rateLimiter?.recordSuccess(domain, params.source);
      return {
        notModified: true,
        etag: response.headers.get("etag") ?? params.conditional?.etag ?? null,
        lastModified:
          response.headers.get("last-modified") ?? params.conditional?.lastModified ?? null,
      };
    }

    if (response.ok) {
      rateLimiter?.recordSuccess(domain, params.source);
      return {
        notModified: false,
        response,
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
      };
    }

    await response.body?.cancel();
    const status = response.status;
    rateLimiter?.recordReachable(params.source);
    if ((status === 404 || status === 410) && params.notFoundContext) {
      throw new AtsJobNotFoundError(
        params.source,
        params.notFoundContext.boardToken,
        params.notFoundContext.externalId,
      );
    }
    const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"));
    if (
      status === 429 ||
      (status === 403 && response.headers.get("cf-mitigated") === "challenge")
    ) {
      rateLimiter?.recordThrottle(domain, retryAfter);
    }
    const wait = retryAfter !== null && retryAfter > 0 ? retryAfter : 1000 * 2 ** attempt;
    // Tesla's 403 switches the adapter to the daily public feed immediately.
    const retry = !(params.source === "tesla" && status === 403);
    if (retry && isEnterpriseThrottle(params.source, status) && attempt < 2 && wait <= 30_000) {
      await sleep(wait, signal);
      continue;
    }
    throw new AtsRequestError(
      params.source,
      params.url,
      status,
      response.statusText || "Unexpected non-OK response",
      retryAfter,
    );
  }
}

export async function fetchAtsResponse(params: AtsRequest): Promise<Response> {
  const result = await fetchAtsConditional(params);
  if (result.notModified) {
    throw new AtsRequestError(params.source, params.url, 304, "Unexpected 304 Not Modified");
  }
  return result.response;
}

export async function fetchAtsJson<TSchema extends z.ZodTypeAny>(
  params: AtsRequest & { schema: TSchema },
): Promise<z.infer<TSchema>> {
  const response = await fetchAtsResponse({
    ...params,
    headers: { Accept: "application/json", ...params.headers },
  });
  return parseAtsJsonResponse(params.source, params.url, response, params.schema);
}

export async function fetchAtsConditionalJson<TSchema extends z.ZodTypeAny>(
  params: AtsRequest & { schema: TSchema; conditional?: ConditionalCacheHeaders },
): Promise<
  | {
      readonly notModified: true;
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | {
      readonly notModified: false;
      readonly data: z.infer<TSchema>;
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
> {
  const result = await fetchAtsConditional({
    ...params,
    headers: { Accept: "application/json", ...params.headers },
  });
  if (result.notModified) {
    return result;
  }
  const data = await parseAtsJsonResponse(
    params.source,
    params.url,
    result.response,
    params.schema,
  );
  return {
    notModified: false,
    data,
    etag: result.etag,
    lastModified: result.lastModified,
  };
}

async function parseAtsJsonResponse<TSchema extends z.ZodTypeAny>(
  source: SourceId,
  url: string,
  response: Response,
  schema: TSchema,
): Promise<z.infer<TSchema>> {
  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Invalid JSON response";
    throw new AtsRequestError(source, url, response.status, detail);
  }

  const parsed = schema.safeParse(rawJson);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathLabel = firstIssue && firstIssue.path.length > 0 ? firstIssue.path.join(".") : "root";
    const issueMessage = firstIssue ? `${pathLabel}: ${firstIssue.message}` : "invalid payload";
    throw new AtsRequestError(
      source,
      url,
      response.status,
      `Schema validation failed (${issueMessage})`,
    );
  }

  return parsed.data;
}
