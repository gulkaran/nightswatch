import { setTimeout as delay } from "node:timers/promises";
import type { BoardTarget, NormalizedAtsPosting, SourceId } from "@nightswatch/shared";
import type { z } from "zod";

export type NormalizedRemotePolicy = "Remote" | "Hybrid" | "Onsite" | "Unknown";

export interface AtsFetchOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

/** Keep each listing or detail request within its own deadline and the board's deadline. */
export function withRequestTimeout(
  options: AtsFetchOptions | undefined,
  ms: number,
): AtsFetchOptions {
  const timeout = AbortSignal.timeout(ms);
  return {
    fetchImpl: options?.fetchImpl,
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
}

/**
 * Company career sites serve catalogs of thousands of postings, and Amazon or Google cost
 * over 100 MB per full listing, so they are polled far less often than ATS boards.
 */
export const COMPANY_POLL_INTERVAL_MS = 2 * 60 * 60_000;

export interface SourceAdapter {
  readonly source: SourceId;
  /** Boards of this source polled at once, so one slow provider cannot starve the rest. */
  readonly maxConcurrentBoards: number;
  /** How long one board's poll may run before it is aborted and counted as failed. */
  readonly boardTimeoutMs: number;
  /** Least time between two polls of one board. Zero polls the board on every cycle. */
  readonly pollIntervalMs: number;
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
      source === "tesla" ||
      source === "bloomberg" ||
      source === "ea" ||
      source === "intuit")
  );
}

export async function fetchAtsResponse(params: AtsRequest): Promise<Response> {
  const fetchImpl = params.options?.fetchImpl ?? fetch;
  const signal = params.options?.signal;
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetchImpl(params.url, {
        method: params.body === undefined ? "GET" : "POST",
        headers: {
          ...(params.body === undefined ? {} : { "Content-Type": "application/json" }),
          ...params.headers,
        },
        body: params.body === undefined ? undefined : JSON.stringify(params.body),
        signal,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new AtsRequestError(params.source, params.url, null, detail);
    }

    if (response.ok) {
      return response;
    }
    await response.body?.cancel();
    const status = response.status;
    if ((status === 404 || status === 410) && params.notFoundContext) {
      throw new AtsJobNotFoundError(
        params.source,
        params.notFoundContext.boardToken,
        params.notFoundContext.externalId,
      );
    }
    const retryAfter = parseRetryAfterMs(response.headers.get("retry-after"));
    const wait = retryAfter ?? 1000 * 2 ** attempt;
    // Tesla's 403 switches the adapter to the daily public feed immediately.
    const retry = !(params.source === "tesla" && status === 403);
    if (retry && isEnterpriseThrottle(params.source, status) && attempt < 2 && wait <= 30_000) {
      await delay(wait, undefined, { signal });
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

export async function fetchAtsJson<TSchema extends z.ZodTypeAny>(
  params: AtsRequest & { schema: TSchema },
): Promise<z.infer<TSchema>> {
  const response = await fetchAtsResponse({
    ...params,
    headers: { Accept: "application/json", ...params.headers },
  });
  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Invalid JSON response";
    throw new AtsRequestError(params.source, params.url, response.status, detail);
  }

  const parsed = params.schema.safeParse(rawJson);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathLabel = firstIssue && firstIssue.path.length > 0 ? firstIssue.path.join(".") : "root";
    const issueMessage = firstIssue ? `${pathLabel}: ${firstIssue.message}` : "invalid payload";
    throw new AtsRequestError(
      params.source,
      params.url,
      response.status,
      `Schema validation failed (${issueMessage})`,
    );
  }

  return parsed.data;
}
