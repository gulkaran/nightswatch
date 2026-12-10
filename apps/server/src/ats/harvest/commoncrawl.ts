import { z } from "zod";

/** Every Common Crawl monthly snapshot, newest first, each with its own CDX API root. */
export const COMMON_CRAWL_COLLINFO_URL = "https://index.commoncrawl.org/collinfo.json";

/** Snapshots a few months apart overlap heavily, so a fourth adds little but cost. */
export const SNAPSHOT_COUNT = 3;

/**
 * Backstop against a runaway query, not an expected limit. A single host spans a handful
 * of pages; a wildcard subdomain such as `*.myworkdayjobs.com` spans 20 or more.
 */
export const MAX_PAGES_PER_SNAPSHOT = 40;

/** The index answers 504 after about 10s when overloaded, often for minutes at a time. */
const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [3_000, 10_000, 30_000, 60_000];
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const USER_AGENT = "nightswatch-board-harvester";

/**
 * Where a source's boards live on the web. A path platform keys boards by the first path
 * segment on one host. A subdomain platform keys them by the first host label.
 */
export type CrawlPattern =
  | { readonly kind: "path"; readonly host: string }
  | { readonly kind: "subdomain"; readonly domain: string };

/**
 * The CDX `url=` value. A subdomain glob carries no path glob, because the index answers
 * `*.myworkdayjobs.com/*` with HTTP 502.
 */
export function cdxUrlPattern(pattern: CrawlPattern): string {
  return pattern.kind === "path" ? `${pattern.host}/*` : `*.${pattern.domain}`;
}

export interface CrawlClientOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Wait before each retry of a failed request. Its length is the retry count. */
  retryDelaysMs?: readonly number[];
  requestTimeoutMs?: number;
  log?: (line: string) => void;
}

export interface CrawlSweep {
  /** Distinct board tokens, as first crawled. Case is preserved; dedup is the caller's. */
  readonly tokens: readonly string[];
  readonly snapshotsSwept: number;
  readonly snapshotsFailed: number;
  /** One line per failed snapshot or page, for the harvest report. */
  readonly failures: readonly string[];
}

export class CommonCrawlUnavailableError extends Error {
  constructor(detail: string) {
    super(`Common Crawl unavailable: ${detail}`);
    this.name = "CommonCrawlUnavailableError";
  }
}

const CollInfoSchema = z.array(z.object({ id: z.string(), "cdx-api": z.string().url() }));
const PageCountSchema = z.object({ pages: z.number().int().nonnegative() });

/** A response that a retry cannot fix, such as HTTP 400 or 404. */
class PermanentCrawlError extends Error {}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

/**
 * Reads a body to the end, keeping what arrived before a mid-stream cut. A CDX page is
 * JSON lines, so every complete line before the cut is still a valid record.
 */
async function readBodySalvaging(response: Response): Promise<{ text: string; cut: boolean }> {
  if (!response.body) {
    return { text: await response.text(), cut: false };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return { text: text + decoder.decode(), cut: false };
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return { text, cut: true };
  }
}

interface FetchedText {
  readonly text: string;
  readonly cut: boolean;
}

/**
 * GETs a Common Crawl URL, retrying network errors, timeouts, 429, and 5xx (the index
 * answers 504 under load). A body cut after some bytes arrived is returned, not retried.
 */
async function fetchCrawlText(url: string, options: CrawlClientOptions): Promise<FetchedText> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  let lastError = "no attempt made";

  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    if (attempt > 0) {
      await sleep(retryDelays[attempt - 1] ?? 0, options.signal);
    }
    options.signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    try {
      const response = await fetchImpl(url, { headers: { "User-Agent": USER_AGENT }, signal });
      if (!response.ok) {
        const detail = `HTTP ${response.status}`;
        throw isRetryableStatus(response.status)
          ? new Error(detail)
          : new PermanentCrawlError(detail);
      }
      const body = await readBodySalvaging(response);
      if (body.cut && body.text.length === 0) {
        throw new Error("body cut before any data arrived");
      }
      return body;
    } catch (error) {
      options.signal?.throwIfAborted();
      lastError = error instanceof Error ? error.message : String(error);
      if (error instanceof PermanentCrawlError) {
        break;
      }
    }
  }
  throw new Error(lastError);
}

async function fetchCrawlJson<T>(
  url: string,
  schema: z.ZodType<T>,
  options: CrawlClientOptions,
): Promise<T> {
  const { text } = await fetchCrawlText(url, options);
  return schema.parse(JSON.parse(text));
}

/** Pulls `url` from each JSON line. Unparseable lines (a truncated tail) are skipped. */
export function parseCdxPage(body: string): string[] {
  const urls: string[] = [];
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    try {
      const record: unknown = JSON.parse(trimmed);
      if (
        typeof record === "object" &&
        record !== null &&
        "url" in record &&
        typeof record.url === "string"
      ) {
        urls.push(record.url);
      }
    } catch {
      // A half-written last line from a cut body.
    }
  }
  return urls;
}

/** Rounds over the failed requests of a sweep, the first round included. */
const SWEEP_ROUNDS = 2;

type CrawlJob =
  | { readonly kind: "count"; readonly cdxApi: string }
  | { readonly kind: "page"; readonly cdxApi: string; readonly page: number };

function jobLabel(job: CrawlJob): string {
  const snapshot = job.cdxApi.split("/").pop() ?? job.cdxApi;
  return job.kind === "count" ? `${snapshot}: page count` : `${snapshot} page ${job.page}`;
}

export async function listRecentSnapshots(options: CrawlClientOptions): Promise<string[]> {
  const collections = await fetchCrawlJson(COMMON_CRAWL_COLLINFO_URL, CollInfoSchema, options);
  return collections.slice(0, SNAPSHOT_COUNT).map((collection) => collection["cdx-api"]);
}

/**
 * Collects board tokens for one pattern from the most recent snapshots. A page or page count
 * that fails in both rounds is reported and skipped. Throws only when no snapshot was read.
 */
export async function sweepCommonCrawl(
  pattern: CrawlPattern,
  tokenFromUrl: (url: URL) => string | null,
  options: CrawlClientOptions = {},
): Promise<CrawlSweep> {
  const log = options.log ?? (() => {});
  let snapshots: string[];
  try {
    snapshots = await listRecentSnapshots(options);
  } catch (error) {
    throw new CommonCrawlUnavailableError(
      `collinfo: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const urlPattern = encodeURIComponent(cdxUrlPattern(pattern));
  const tokens = new Set<string>();
  const failures: string[] = [];
  const pagesRead = new Map<string, number>();

  const runJob = async (job: CrawlJob, enqueue: (next: CrawlJob) => void): Promise<void> => {
    if (job.kind === "count") {
      const count = await fetchCrawlJson(
        `${job.cdxApi}?url=${urlPattern}&output=json&showNumPages=true&pageSize=1`,
        PageCountSchema,
        options,
      );
      const pages = Math.min(count.pages, MAX_PAGES_PER_SNAPSHOT);
      for (let page = 0; page < pages; page += 1) {
        enqueue({ kind: "page", cdxApi: job.cdxApi, page });
      }
      if (pages === 0) {
        pagesRead.set(job.cdxApi, 0);
      }
      return;
    }
    const body = await fetchCrawlText(
      `${job.cdxApi}?url=${urlPattern}&output=json&fl=url&page=${job.page}&pageSize=1`,
      options,
    );
    if (body.cut) {
      const detail = `${jobLabel(job)}: body cut, kept the complete records before it`;
      log(`commoncrawl ${detail}`);
      failures.push(detail);
    }
    pagesRead.set(job.cdxApi, (pagesRead.get(job.cdxApi) ?? 0) + 1);
    for (const rawUrl of parseCdxPage(body.text)) {
      let url: URL;
      try {
        url = new URL(rawUrl);
      } catch {
        continue;
      }
      const token = tokenFromUrl(url);
      if (token !== null) {
        tokens.add(token);
      }
    }
  };

  // A request that still fails after its retries is tried again in a later round, once
  // every other request has run, since the index often recovers within minutes.
  let jobs: CrawlJob[] = snapshots.map((cdxApi) => ({ kind: "count", cdxApi }));
  let failed: Array<{ job: CrawlJob; error: string }> = [];
  for (let round = 0; round < SWEEP_ROUNDS && jobs.length > 0; round += 1) {
    failed = [];
    for (let index = 0; index < jobs.length; index += 1) {
      const job = jobs[index] as CrawlJob;
      try {
        await runJob(job, (next) => jobs.push(next));
      } catch (error) {
        options.signal?.throwIfAborted();
        const message = error instanceof Error ? error.message : String(error);
        log(`commoncrawl ${jobLabel(job)}: ${message}`);
        failed.push({ job, error: message });
      }
    }
    jobs = failed.map((entry) => entry.job);
  }
  failures.push(...failed.map((entry) => `${jobLabel(entry.job)}: ${entry.error}`));

  const snapshotsFailed = snapshots.filter((cdxApi) => !pagesRead.has(cdxApi)).length;
  log(
    `commoncrawl ${cdxUrlPattern(pattern)}: ${tokens.size} tokens, ${failed.length} requests failed`,
  );
  if (snapshots.length > 0 && snapshotsFailed === snapshots.length) {
    throw new CommonCrawlUnavailableError(`all ${snapshotsFailed} snapshots failed`);
  }

  return { tokens: [...tokens], snapshotsSwept: snapshots.length, snapshotsFailed, failures };
}
