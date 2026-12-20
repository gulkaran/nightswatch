import { gzipSync } from "node:zlib";

/**
 * An in-memory Common Crawl S3 static index and ATS web for harvest tests. Every URL not
 * routed answers 404, the way a missing board does.
 */

export const TEST_SNAPSHOTS = ["CC-MAIN-2026-47", "CC-MAIN-2026-43", "CC-MAIN-2026-39"] as const;

export type CdxPageBody = string | Response | (() => Response);

export interface RawClusterBlock {
  readonly surtKey: string;
  readonly body: CdxPageBody;
}

export interface FakeWebSpec {
  /** CDX blocks per snapshot id, keyed by the decoded `url=` pattern. */
  cdx?: Partial<Record<string, Record<string, readonly CdxPageBody[]>>>;
  /** Explicit `cluster.idx` blocks per snapshot id, for binary-search and boundary tests. */
  rawSnapshots?: Partial<Record<string, readonly RawClusterBlock[]>>;
  /** Exact-URL routes for ATS APIs and storefronts. */
  routes?: Record<string, () => Response>;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function urlToSurt(rawUrl: string): string {
  const url = new URL(rawUrl);
  const host = url.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .split(".")
    .reverse()
    .join(",");
  return `${host})${url.pathname}${url.search}`;
}

export function cdxLines(urls: readonly string[]): string {
  return urls
    .map((url) => `${urlToSurt(url)} 20261108000000 ${JSON.stringify({ url })}`)
    .join("\n");
}

/** A 200 whose body stream breaks after `text`, the way a cut connection does. */
export function cutResponse(text: string): Response {
  const bytes = new TextEncoder().encode(text);
  let sent = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent) {
        controller.error(new Error("socket hang up"));
        return;
      }
      sent = true;
      controller.enqueue(bytes);
    },
  });
  return new Response(stream, { status: 200 });
}

function toResponse(body: CdxPageBody): Response {
  if (typeof body === "string") {
    return new Response(new Uint8Array(gzipSync(Buffer.from(body, "utf8"))), { status: 206 });
  }
  return typeof body === "function" ? body() : body.clone();
}

function patternToSurtPrefix(pattern: string): string {
  if (pattern.startsWith("*.")) {
    return `${pattern.slice(2).toLowerCase().split(".").reverse().join(",")},`;
  }
  const host = pattern.replace(/\/\*$/, "");
  return `${host.toLowerCase().split(".").reverse().join(",")})/`;
}

interface BuiltSnapshotIndex {
  readonly clusterIdx: Buffer;
  readonly shard: Buffer;
  readonly dynamicRanges: ReadonlyMap<string, () => Response>;
}

function buildSnapshotIndex(blocks: readonly RawClusterBlock[]): BuiltSnapshotIndex {
  const sorted = [...blocks].sort((a, b) =>
    a.surtKey < b.surtKey ? -1 : a.surtKey > b.surtKey ? 1 : 0,
  );
  const idxLines: string[] = [];
  const shardChunks: Buffer[] = [];
  const dynamicRanges = new Map<string, () => Response>();
  let offset = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const block = sorted[i] as RawClusterBlock;
    let length: number;
    if (typeof block.body === "string") {
      const gz = gzipSync(Buffer.from(block.body, "utf8"));
      shardChunks.push(gz);
      length = gz.length;
    } else {
      const placeholder = Buffer.alloc(16);
      shardChunks.push(placeholder);
      length = placeholder.length;
      const body = block.body;
      dynamicRanges.set(`${offset}-${offset + length - 1}`, () => toResponse(body));
    }
    idxLines.push(`${block.surtKey} 20261108000000\tcdx-00000.gz\t${offset}\t${length}\t${i + 1}`);
    offset += length;
  }

  const clusterIdx =
    idxLines.length > 0 ? Buffer.from(`${idxLines.join("\n")}\n`, "utf8") : Buffer.alloc(0);
  return { clusterIdx, shard: Buffer.concat(shardChunks), dynamicRanges };
}

function getHeader(init: RequestInit | undefined, name: string): string | null {
  const headers = init?.headers;
  if (!headers) {
    return null;
  }
  const lower = name.toLowerCase();
  if (headers instanceof Headers) {
    return headers.get(name);
  }
  if (Array.isArray(headers)) {
    const found = headers.find(([key]) => key.toLowerCase() === lower);
    return found ? found[1] : null;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return value;
    }
  }
  return null;
}

function parseRangeHeader(range: string | null, totalLength: number): [number, number] | null {
  if (!range) {
    return [0, Math.max(0, totalLength - 1)];
  }
  const match = /^bytes=(\d+)-(\d+)$/.exec(range.trim());
  if (!match) {
    return null;
  }
  const start = Number(match[1]);
  const end = Math.min(Number(match[2]), Math.max(0, totalLength - 1));
  if (start > end || start >= totalLength) {
    return null;
  }
  return [start, end];
}

export interface FakeWeb {
  readonly fetch: typeof fetch;
  /** Every URL requested, in order. */
  readonly requests: string[];
}

export function createFakeWeb(spec: FakeWebSpec): FakeWeb {
  const indexes = new Map<string, BuiltSnapshotIndex>();
  for (const [snapshot, patterns] of Object.entries(spec.cdx ?? {})) {
    if (!patterns) {
      continue;
    }
    const blocks: RawClusterBlock[] = [];
    for (const [pattern, pages] of Object.entries(patterns)) {
      const prefix = patternToSurtPrefix(pattern);
      for (let i = 0; i < pages.length; i += 1) {
        const page = pages[i];
        if (page !== undefined) {
          blocks.push({ surtKey: `${prefix}${String(i).padStart(4, "0")}`, body: page });
        }
      }
    }
    indexes.set(snapshot, buildSnapshotIndex(blocks));
  }
  for (const [snapshot, blocks] of Object.entries(spec.rawSnapshots ?? {})) {
    if (blocks) {
      indexes.set(snapshot, buildSnapshotIndex(blocks));
    }
  }

  const requests: string[] = [];
  const fetchImpl = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    requests.push(href);
    const url = new URL(href);

    if (href === "https://index.commoncrawl.org/collinfo.json") {
      return json(
        TEST_SNAPSHOTS.map((id) => ({
          id,
          "cdx-api": `https://index.commoncrawl.org/${id}-index`,
        })),
      );
    }

    const s3Match = url.pathname.match(
      /^\/cc-index\/collections\/(CC-MAIN-[\d-]+)\/indexes\/(cluster\.idx|cdx-\d+\.gz)$/,
    );
    if (url.hostname === "data.commoncrawl.org" && s3Match) {
      const snapshot = s3Match[1] as string;
      const file = s3Match[2] as string;
      const index = indexes.get(snapshot);
      if (!index) {
        return new Response("<html>504 Gateway Time-out</html>", { status: 504 });
      }
      if (file === "cluster.idx") {
        if (method === "HEAD") {
          return new Response(null, {
            status: 200,
            headers: { "Content-Length": String(index.clusterIdx.length) },
          });
        }
        const range = parseRangeHeader(getHeader(init, "Range"), index.clusterIdx.length);
        if (!range) {
          return new Response("Range Not Satisfiable", { status: 416 });
        }
        const [start, end] = range;
        const slice = new Uint8Array(index.clusterIdx.subarray(start, end + 1));
        return new Response(slice, {
          status: 206,
          headers: {
            "Content-Range": `bytes ${start}-${end}/${index.clusterIdx.length}`,
            "Content-Length": String(slice.length),
          },
        });
      }

      const rangeHeader = getHeader(init, "Range");
      const rawKey = rangeHeader?.replace(/^bytes=/, "").trim() ?? "";
      const dynamic = index.dynamicRanges.get(rawKey);
      if (dynamic) {
        const res = dynamic();
        if (res.status === 200) {
          return new Response(res.body, { status: 206, headers: res.headers });
        }
        return res;
      }
      const range = parseRangeHeader(rangeHeader, index.shard.length);
      if (!range) {
        return new Response("Range Not Satisfiable", { status: 416 });
      }
      const [start, end] = range;
      const slice = new Uint8Array(index.shard.subarray(start, end + 1));
      return new Response(slice, {
        status: 206,
        headers: {
          "Content-Range": `bytes ${start}-${end}/${index.shard.length}`,
          "Content-Length": String(slice.length),
        },
      });
    }

    const route = spec.routes?.[href];
    return route ? route() : new Response("Not Found", { status: 404 });
  };
  return { fetch: fetchImpl as typeof fetch, requests };
}

export function greenhouseJobs(token: string, company: string, locations: readonly string[]) {
  return {
    [`https://boards-api.greenhouse.io/v1/boards/${token}/jobs`]: () =>
      json({
        jobs: locations.map((name, index) => ({
          id: index + 1,
          location: { name },
          company_name: company,
        })),
      }),
  };
}

export function ashbyJobs(token: string, title: string, locations: readonly string[]) {
  return {
    [`https://api.ashbyhq.com/posting-api/job-board/${token}`]: () =>
      json({ jobs: locations.map((location, index) => ({ id: `${index}`, location })) }),
    [`https://jobs.ashbyhq.com/${token}`]: () =>
      new Response(`<html><head><title>${title} Jobs</title></head></html>`, { status: 200 }),
  };
}

export function leverJobs(
  token: string,
  title: string,
  postings: ReadonlyArray<{ location: string; country: string | null }>,
) {
  return {
    [`https://api.lever.co/v0/postings/${token}?mode=json`]: () =>
      json(
        postings.map((posting, index) => ({
          id: `${index}`,
          country: posting.country,
          categories: { location: posting.location },
        })),
      ),
    [`https://jobs.lever.co/${token}`]: () =>
      new Response(`<title>${title}</title>`, { status: 200 }),
  };
}
