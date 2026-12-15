import { gunzipSync } from "node:zlib";
import { z } from "zod";

/** Every Common Crawl monthly snapshot, newest first. */
export const COMMON_CRAWL_COLLINFO_URL = "https://index.commoncrawl.org/collinfo.json";

/** Snapshots a few months apart overlap heavily, so a fourth adds little but cost. */
export const SNAPSHOT_COUNT = 3;

/**
 * Backstop against a runaway query, not an expected limit. A single host spans a handful
 * of blocks; a wildcard subdomain such as `*.myworkdayjobs.com` spans 20 or more.
 */
export const MAX_PAGES_PER_SNAPSHOT = 40;

const S3_INDEX_BASE = "https://data.commoncrawl.org/cc-index/collections";

/** S3/CloudFront can answer 503 SlowDown briefly under load. */
const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [3_000, 10_000, 30_000, 60_000];
const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
const USER_AGENT = "nightswatch-board-harvester";

const SMALL_INDEX_BYTES = 64 * 1024;
const BINARY_SEARCH_WINDOW = 16 * 1024;
const LOOKBACK_BYTES = 4 * 1024;
const SCAN_CHUNK_BYTES = 64 * 1024;

/**
 * Where a source's boards live on the web. A path platform keys boards by the first path
 * segment on one host. A subdomain platform keys them by the first host label.
 */
export type CrawlPattern =
  | { readonly kind: "path"; readonly host: string }
  | { readonly kind: "subdomain"; readonly domain: string };

/**
 * Human-readable URL pattern for logs and reports.
 */
export function cdxUrlPattern(pattern: CrawlPattern): string {
  return pattern.kind === "path" ? `${pattern.host}/*` : `*.${pattern.domain}`;
}

/**
 * SURT key prefix for binary-searching Common Crawl's `cluster.idx` and filtering CDX-J lines.
 */
export function surtPrefix(pattern: CrawlPattern): string {
  if (pattern.kind === "path") {
    return `${pattern.host.toLowerCase().split(".").reverse().join(",")})/`;
  }
  return `${pattern.domain.toLowerCase().split(".").reverse().join(",")},`;
}

export interface CrawlClientOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Wait before each retry of a failed request. Its length is the retry count. */
  retryDelaysMs?: readonly number[];
  requestTimeoutMs?: number;
  snapshotCount?: number;
  maxPagesPerSnapshot?: number;
  log?: (line: string) => void;
}

export interface CrawlSweep {
  /** Distinct board tokens, as first crawled. Case is preserved; dedup is the caller's. */
  readonly tokens: readonly string[];
  readonly snapshotsSwept: number;
  readonly snapshotsFailed: number;
  /** One line per failed snapshot or block, for the harvest report. */
  readonly failures: readonly string[];
}

export class CommonCrawlUnavailableError extends Error {
  constructor(detail: string) {
    super(`Common Crawl unavailable: ${detail}`);
    this.name = "CommonCrawlUnavailableError";
  }
}

const CollInfoSchema = z.array(z.object({ id: z.string() }));

/** A response that a retry cannot fix, such as HTTP 400 or 404. */
class PermanentCrawlError extends Error {}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function snapshotIndexBase(snapshotId: string): string {
  return `${S3_INDEX_BASE}/${snapshotId}/indexes`;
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

function concatChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Reads a response body to the end, keeping what arrived before a mid-stream cut.
 */
async function readBytesSalvaging(
  response: Response,
): Promise<{ bytes: Uint8Array; cut: boolean }> {
  if (!response.body) {
    return { bytes: new Uint8Array(await response.arrayBuffer()), cut: false };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return { bytes: concatChunks(chunks, totalLength), cut: false };
      }
      chunks.push(value);
      totalLength += value.byteLength;
    }
  } catch {
    return { bytes: concatChunks(chunks, totalLength), cut: true };
  }
}

interface FetchedBytes {
  readonly bytes: Uint8Array;
  readonly cut: boolean;
}

async function withCrawlRetry<T>(
  options: CrawlClientOptions,
  attemptFn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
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
      return await attemptFn(signal);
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

function assertOkResponse(response: Response): void {
  if (!response.ok) {
    const detail = `HTTP ${response.status}`;
    throw isRetryableStatus(response.status) ? new Error(detail) : new PermanentCrawlError(detail);
  }
}

async function fetchHeadContentLength(url: string, options: CrawlClientOptions): Promise<number> {
  const fetchImpl = options.fetchImpl ?? fetch;
  return withCrawlRetry(options, async (signal) => {
    const response = await fetchImpl(url, {
      method: "HEAD",
      headers: { "User-Agent": USER_AGENT },
      signal,
    });
    assertOkResponse(response);
    const raw = response.headers.get("content-length");
    const size = raw === null ? Number.NaN : Number(raw);
    if (!Number.isInteger(size) || size < 0) {
      throw new PermanentCrawlError(`invalid Content-Length: ${raw ?? "missing"}`);
    }
    return size;
  });
}

async function fetchCrawlBytes(
  url: string,
  range: string | undefined,
  options: CrawlClientOptions,
  fetchOpts: { allowCut?: boolean } = {},
): Promise<FetchedBytes> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = { "User-Agent": USER_AGENT };
  const parsedRange = range?.match(/^bytes=(\d+)-(\d+)$/);
  if (range !== undefined) {
    headers.Range = range;
  }
  return withCrawlRetry(options, async (signal) => {
    const response = await fetchImpl(url, { headers, signal });
    assertOkResponse(response);
    if (parsedRange) {
      const expectedStart = Number(parsedRange[1]);
      const expectedEnd = Number(parsedRange[2]);
      if (response.status === 206) {
        const contentRange = response.headers.get("content-range");
        if (contentRange) {
          const match = contentRange.match(/^bytes (\d+)-(\d+)\//);
          if (!match || Number(match[1]) !== expectedStart || Number(match[2]) > expectedEnd) {
            throw new Error(`unexpected Content-Range: ${contentRange}`);
          }
        }
      } else if (response.status === 200 && expectedStart > 0) {
        throw new Error(`server ignored Range ${range} with HTTP 200`);
      }
    }
    const body = await readBytesSalvaging(response);
    if (body.cut) {
      const isGzip = body.bytes.length >= 2 && body.bytes[0] === 0x1f && body.bytes[1] === 0x8b;
      if (!fetchOpts.allowCut || body.bytes.length === 0 || isGzip) {
        throw new Error("body truncated before complete payload arrived");
      }
    }
    return body;
  });
}

async function fetchCrawlJson<T>(
  url: string,
  schema: z.ZodType<T>,
  options: CrawlClientOptions,
): Promise<T> {
  const { bytes } = await fetchCrawlBytes(url, undefined, options);
  const text = new TextDecoder().decode(bytes);
  return schema.parse(JSON.parse(text));
}

interface ClusterIdxEntry {
  readonly surtKey: string;
  readonly shard: string;
  readonly offset: number;
  readonly length: number;
}

function parseClusterIdxLine(line: string): ClusterIdxEntry | null {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parts = trimmed.split("\t");
  if (parts.length < 4) {
    return null;
  }
  const keyPart = parts[0] ?? "";
  const spaceIndex = keyPart.indexOf(" ");
  const surtKey = spaceIndex === -1 ? keyPart : keyPart.slice(0, spaceIndex);
  const shard = parts[1] ?? "";
  const offset = Number(parts[2]);
  const length = Number(parts[3]);
  if (
    surtKey.length === 0 ||
    shard.length === 0 ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    !Number.isInteger(length) ||
    length <= 0
  ) {
    return null;
  }
  return { surtKey, shard, offset, length };
}

function selectBlocksFromEntries(
  entries: readonly ClusterIdxEntry[],
  prefix: string,
  maxBlocks: number,
): ClusterIdxEntry[] {
  let prevBeforePrefix: ClusterIdxEntry | null = null;
  const matched: ClusterIdxEntry[] = [];

  for (const entry of entries) {
    if (entry.surtKey < prefix) {
      prevBeforePrefix = entry;
      continue;
    }
    if (entry.surtKey.startsWith(prefix)) {
      if (matched.length === 0 && prevBeforePrefix !== null) {
        matched.push(prevBeforePrefix);
      }
      if (matched.length < maxBlocks) {
        matched.push(entry);
      }
      if (matched.length >= maxBlocks) {
        return matched;
      }
      continue;
    }
    if (matched.length === 0 && prevBeforePrefix !== null) {
      matched.push(prevBeforePrefix);
    }
    return matched;
  }

  if (matched.length === 0 && prevBeforePrefix !== null) {
    matched.push(prevBeforePrefix);
  }
  return matched.slice(0, maxBlocks);
}

/**
 * Binary-searches `cluster.idx` on S3 via HTTP `Range` requests to find the compressed CDX
 * blocks that may contain records matching `prefix`.
 */
async function findBlocksInClusterIdx(
  snapshotId: string,
  prefix: string,
  maxBlocks: number,
  options: CrawlClientOptions,
): Promise<ClusterIdxEntry[]> {
  if (maxBlocks <= 0) {
    return [];
  }
  const idxUrl = `${snapshotIndexBase(snapshotId)}/cluster.idx`;
  const size = await fetchHeadContentLength(idxUrl, options);
  if (size === 0) {
    return [];
  }

  const decoder = new TextDecoder();

  if (size <= SMALL_INDEX_BYTES) {
    const { bytes } = await fetchCrawlBytes(idxUrl, `bytes=0-${size - 1}`, options);
    const entries: ClusterIdxEntry[] = [];
    for (const line of decoder.decode(bytes).split("\n")) {
      const entry = parseClusterIdxLine(line);
      if (entry !== null) {
        entries.push(entry);
      }
    }
    return selectBlocksFromEntries(entries, prefix, maxBlocks);
  }

  // Binary search for the byte offset of the first line with surtKey >= prefix.
  let lo = 0;
  let hi = size;
  while (hi - lo > BINARY_SEARCH_WINDOW) {
    const mid = Math.floor((lo + hi) / 2);
    const end = Math.min(size - 1, mid + BINARY_SEARCH_WINDOW - 1);
    const { bytes } = await fetchCrawlBytes(idxUrl, `bytes=${mid}-${end}`, options);
    let lineStart = 0;
    if (mid > 0) {
      const firstNl = bytes.indexOf(0x0a);
      if (firstNl === -1) {
        break;
      }
      lineStart = firstNl + 1;
    }
    const lineEnd = bytes.indexOf(0x0a, lineStart);
    if (lineEnd === -1) {
      break;
    }
    const entry = parseClusterIdxLine(decoder.decode(bytes.subarray(lineStart, lineEnd)));
    if (entry === null) {
      break;
    }
    if (entry.surtKey < prefix) {
      lo = Math.min(hi, mid + lineEnd + 1);
    } else {
      hi = mid;
    }
  }

  // Back up slightly to include the immediately preceding line (< prefix), since that block
  // can end with records matching `prefix`.
  const scanStart = Math.max(0, lo - LOOKBACK_BYTES);
  let pos = scanStart;
  let remainder = "";
  let prevBeforePrefix: ClusterIdxEntry | null = null;
  const matched: ClusterIdxEntry[] = [];

  const processLine = (line: string): boolean => {
    const entry = parseClusterIdxLine(line);
    if (entry === null) {
      return false;
    }
    if (entry.surtKey < prefix) {
      prevBeforePrefix = entry;
      return false;
    }
    if (entry.surtKey.startsWith(prefix)) {
      if (matched.length === 0 && prevBeforePrefix !== null) {
        matched.push(prevBeforePrefix);
      }
      if (matched.length < maxBlocks) {
        matched.push(entry);
      }
      return matched.length >= maxBlocks;
    }
    if (matched.length === 0 && prevBeforePrefix !== null) {
      matched.push(prevBeforePrefix);
    }
    return true;
  };

  while (pos < size) {
    const end = Math.min(size - 1, pos + SCAN_CHUNK_BYTES - 1);
    const { bytes } = await fetchCrawlBytes(idxUrl, `bytes=${pos}-${end}`, options);
    let chunk = decoder.decode(bytes);
    if (pos === scanStart && scanStart > 0) {
      const firstNl = chunk.indexOf("\n");
      if (firstNl === -1) {
        pos = end + 1;
        continue;
      }
      chunk = chunk.slice(firstNl + 1);
    }
    const combined = remainder + chunk;
    const lines = combined.split("\n");
    remainder = lines.pop() ?? "";
    for (const line of lines) {
      if (processLine(line)) {
        return matched.slice(0, maxBlocks);
      }
    }
    pos = end + 1;
  }

  if (remainder.length > 0) {
    processLine(remainder);
  }
  if (matched.length === 0 && prevBeforePrefix !== null) {
    matched.push(prevBeforePrefix);
  }
  return matched.slice(0, maxBlocks);
}

/**
 * Pulls `url` from each CDX-J (`<surt> <ts> <json>`) or plain JSON line. When `prefix` is
 * given, CDX-J lines whose SURT key does not start with `prefix` are skipped. Unparseable
 * lines (a truncated tail) are skipped.
 */
export function parseCdxPage(body: string, prefix?: string): string[] {
  const urls: string[] = [];
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    let jsonPart = trimmed;
    if (!trimmed.startsWith("{")) {
      const firstSpace = trimmed.indexOf(" ");
      if (firstSpace === -1) {
        continue;
      }
      const surtKey = trimmed.slice(0, firstSpace);
      if (prefix !== undefined && !surtKey.startsWith(prefix)) {
        continue;
      }
      const secondSpace = trimmed.indexOf(" ", firstSpace + 1);
      if (secondSpace === -1) {
        continue;
      }
      jsonPart = trimmed.slice(secondSpace + 1);
    }
    try {
      const record: unknown = JSON.parse(jsonPart);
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

function decodeBlockBytes(bytes: Uint8Array): string {
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip) {
    return gunzipSync(bytes).toString("utf8");
  }
  return new TextDecoder().decode(bytes);
}

/** Rounds over the failed requests of a sweep, the first round included. */
const SWEEP_ROUNDS = 2;

type CrawlJob =
  | { readonly kind: "index"; readonly snapshot: string }
  | {
      readonly kind: "block";
      readonly snapshot: string;
      readonly blockIndex: number;
      readonly block: ClusterIdxEntry;
    };

function jobLabel(job: CrawlJob): string {
  return job.kind === "index"
    ? `${job.snapshot}: cluster.idx`
    : `${job.snapshot} block ${job.blockIndex}`;
}

export async function listRecentSnapshots(options: CrawlClientOptions): Promise<string[]> {
  const collections = await fetchCrawlJson(COMMON_CRAWL_COLLINFO_URL, CollInfoSchema, options);
  const count = options.snapshotCount ?? SNAPSHOT_COUNT;
  return collections.slice(0, count).map((collection) => collection.id);
}

/**
 * Collects board tokens for one pattern from the most recent snapshots via Common Crawl's
 * static S3 index (`cluster.idx` + HTTP Range requests on gzipped CDX shards). A block or
 * index lookup that fails in both rounds is reported and skipped. Throws only when no
 * snapshot was read.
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

  const prefix = surtPrefix(pattern);
  const maxBlocks = options.maxPagesPerSnapshot ?? MAX_PAGES_PER_SNAPSHOT;
  const tokens = new Set<string>();
  const failures: string[] = [];
  const blocksRead = new Map<string, number>();

  const runJob = async (job: CrawlJob, enqueue: (next: CrawlJob) => void): Promise<void> => {
    if (job.kind === "index") {
      const blocks = await findBlocksInClusterIdx(job.snapshot, prefix, maxBlocks, options);
      for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
        const block = blocks[blockIndex];
        if (block !== undefined) {
          enqueue({ kind: "block", snapshot: job.snapshot, blockIndex, block });
        }
      }
      if (blocks.length === 0) {
        blocksRead.set(job.snapshot, 0);
      }
      return;
    }

    const shardUrl = `${snapshotIndexBase(job.snapshot)}/${job.block.shard}`;
    const range = `bytes=${job.block.offset}-${job.block.offset + job.block.length - 1}`;
    const body = await fetchCrawlBytes(shardUrl, range, options, { allowCut: true });
    const text = decodeBlockBytes(body.bytes);
    if (body.cut) {
      const detail = `${jobLabel(job)}: body cut, kept the complete records before it`;
      log(`commoncrawl ${detail}`);
      failures.push(detail);
    }
    blocksRead.set(job.snapshot, (blocksRead.get(job.snapshot) ?? 0) + 1);
    for (const rawUrl of parseCdxPage(text, prefix)) {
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

  let jobs: CrawlJob[] = snapshots.map((snapshot) => ({ kind: "index", snapshot }));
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

  const snapshotsFailed = snapshots.filter((snapshot) => !blocksRead.has(snapshot)).length;
  log(
    `commoncrawl ${cdxUrlPattern(pattern)}: ${tokens.size} tokens, ${failed.length} requests failed`,
  );
  if (snapshots.length > 0 && snapshotsFailed === snapshots.length) {
    throw new CommonCrawlUnavailableError(`all ${snapshotsFailed} snapshots failed`);
  }

  return { tokens: [...tokens], snapshotsSwept: snapshots.length, snapshotsFailed, failures };
}
