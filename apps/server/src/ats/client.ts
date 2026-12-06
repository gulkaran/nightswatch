import type { AtsProvider, BoardCatalogEntry, NormalizedAtsPosting } from "@nightswatch/shared";
import type { z } from "zod";
import { fetchAshbyPosting, pollAshbyBoard } from "./ashby.js";
import { findCatalogEntry } from "./catalog.js";
import { fetchGreenhousePosting, pollGreenhouseBoard } from "./greenhouse.js";
import { fetchLeverPosting, pollLeverBoard } from "./lever.js";
import { parseJobUrl } from "./url-parser.js";

export type NormalizedRemotePolicy = "Remote" | "Hybrid" | "Onsite" | "Unknown";

export interface AtsFetchOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

export interface FetchPostingParams {
  boardToken: string;
  externalId: string;
  company?: string;
  companyLogoUrl?: string | null;
}

export interface AtsAdapter {
  readonly ats: AtsProvider;
  pollBoard(entry: BoardCatalogEntry, options?: AtsFetchOptions): Promise<NormalizedAtsPosting[]>;
  fetchPosting(
    params: FetchPostingParams,
    options?: AtsFetchOptions,
  ): Promise<NormalizedAtsPosting>;
}

export class AtsJobNotFoundError extends Error {
  readonly ats: AtsProvider;
  readonly boardToken: string;
  readonly externalId: string;

  constructor(ats: AtsProvider, boardToken: string, externalId: string) {
    super(`ATS posting not found (${ats}/${boardToken}/${externalId})`);
    this.name = "AtsJobNotFoundError";
    this.ats = ats;
    this.boardToken = boardToken;
    this.externalId = externalId;
  }
}

export class AtsRequestError extends Error {
  readonly ats: AtsProvider;
  readonly url: string;
  readonly statusCode: number | null;

  constructor(ats: AtsProvider, url: string, statusCode: number | null, detail: string) {
    const statusLabel = statusCode === null ? "" : ` (HTTP ${statusCode})`;
    super(`ATS request failed for ${ats}${statusLabel}: ${detail}`);
    this.name = "AtsRequestError";
    this.ats = ats;
    this.url = url;
    this.statusCode = statusCode;
  }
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

export async function fetchAtsJson<TSchema extends z.ZodTypeAny>(params: {
  ats: AtsProvider;
  url: string;
  schema: TSchema;
  options?: AtsFetchOptions;
  notFoundContext?: { boardToken: string; externalId: string };
}): Promise<z.infer<TSchema>> {
  const fetchImpl = params.options?.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchImpl(params.url, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      signal: params.options?.signal,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new AtsRequestError(params.ats, params.url, null, detail);
  }

  if (response.status === 404 && params.notFoundContext) {
    throw new AtsJobNotFoundError(
      params.ats,
      params.notFoundContext.boardToken,
      params.notFoundContext.externalId,
    );
  }

  if (!response.ok) {
    const detail = response.statusText || "Unexpected non-OK response";
    throw new AtsRequestError(params.ats, params.url, response.status, detail);
  }

  let rawJson: unknown;
  try {
    rawJson = await response.json();
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Invalid JSON response";
    throw new AtsRequestError(params.ats, params.url, response.status, detail);
  }

  const parsed = params.schema.safeParse(rawJson);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathLabel = firstIssue && firstIssue.path.length > 0 ? firstIssue.path.join(".") : "root";
    const issueMessage = firstIssue ? `${pathLabel}: ${firstIssue.message}` : "invalid payload";
    throw new AtsRequestError(
      params.ats,
      params.url,
      response.status,
      `Schema validation failed (${issueMessage})`,
    );
  }

  return parsed.data;
}

export const ATS_ADAPTERS: Readonly<Record<AtsProvider, AtsAdapter>> = Object.freeze({
  greenhouse: {
    ats: "greenhouse",
    pollBoard: (entry, options) => pollGreenhouseBoard(entry, options),
    fetchPosting: (params, options) => fetchGreenhousePosting(params, options),
  },
  ashby: {
    ats: "ashby",
    pollBoard: (entry, options) => pollAshbyBoard(entry, options),
    fetchPosting: (params, options) => fetchAshbyPosting(params, options),
  },
  lever: {
    ats: "lever",
    pollBoard: (entry, options) => pollLeverBoard(entry, options),
    fetchPosting: (params, options) => fetchLeverPosting(params, options),
  },
});

export function getAtsAdapter(ats: AtsProvider): AtsAdapter {
  return ATS_ADAPTERS[ats];
}

export async function pollBoard(
  entry: BoardCatalogEntry,
  options?: AtsFetchOptions,
): Promise<NormalizedAtsPosting[]> {
  return getAtsAdapter(entry.ats).pollBoard(entry, options);
}

export async function fetchPostingByUrl(
  url: string,
  options?: AtsFetchOptions,
): Promise<NormalizedAtsPosting> {
  const parsed = parseJobUrl(url);
  const catalogEntry = findCatalogEntry(parsed.ats, parsed.boardToken);
  return getAtsAdapter(parsed.ats).fetchPosting(
    {
      boardToken: parsed.boardToken,
      externalId: parsed.externalId,
      company: catalogEntry?.company,
      companyLogoUrl: catalogEntry?.companyLogoUrl ?? null,
    },
    options,
  );
}

export interface BoardPollSuccess {
  readonly entry: BoardCatalogEntry;
  readonly postings: NormalizedAtsPosting[];
}

export interface BoardPollFailure {
  readonly entry: BoardCatalogEntry;
  readonly error: Error;
  readonly message: string;
}

export interface PollCatalogOptions extends AtsFetchOptions {
  concurrency?: number;
}

export interface PollCatalogResult {
  readonly results: BoardPollSuccess[];
  readonly postings: NormalizedAtsPosting[];
  readonly errors: BoardPollFailure[];
}

export async function pollCatalog(
  entries: readonly BoardCatalogEntry[],
  options?: PollCatalogOptions,
): Promise<PollCatalogResult> {
  if (entries.length === 0) {
    return { results: [], postings: [], errors: [] };
  }

  const requestedConcurrency = options?.concurrency ?? 4;
  const workerCount = Math.max(1, Math.min(entries.length, Math.floor(requestedConcurrency) || 1));

  type Outcome = { ok: true; value: BoardPollSuccess } | { ok: false; failure: BoardPollFailure };

  const outcomes: Array<Outcome | undefined> = new Array(entries.length);
  let nextIndex = 0;

  const fetchOptions: AtsFetchOptions = {
    fetchImpl: options?.fetchImpl,
    signal: options?.signal,
  };

  async function worker(): Promise<void> {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      if (currentIndex >= entries.length) {
        return;
      }

      const entry = entries[currentIndex];
      if (!entry) {
        return;
      }

      try {
        const postings = await pollBoard(entry, fetchOptions);
        outcomes[currentIndex] = { ok: true, value: { entry, postings } };
      } catch (caught) {
        const error = caught instanceof Error ? caught : new Error(String(caught));
        outcomes[currentIndex] = {
          ok: false,
          failure: {
            entry,
            error,
            message: error.message,
          },
        };
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const results: BoardPollSuccess[] = [];
  const postings: NormalizedAtsPosting[] = [];
  const errors: BoardPollFailure[] = [];

  for (const outcome of outcomes) {
    if (!outcome) {
      continue;
    }
    if (outcome.ok) {
      results.push(outcome.value);
      postings.push(...outcome.value.postings);
    } else {
      errors.push(outcome.failure);
    }
  }

  return { results, postings, errors };
}
