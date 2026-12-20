import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { parse } from "csv-parse";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  fetchAtsJson,
  fetchAtsResponse,
  withRequestTimeout,
} from "../client.js";

// Stapply's public daily export keeps the original Tesla requisition IDs and URLs.
// Only fetch these fixed resources. No pasted URL or job ID goes to the third party.
const ROOT = "https://storage.stapply.ai/jobs/v1";
const CSV = `${ROOT}/tesla/jobs.csv`;
const MAX_AGE = 48 * 60 * 60_000;

const Manifest = z.object({
  stale_sources: z.record(z.unknown()),
  by_ats: z.object({
    tesla: z.object({
      rows: z.number().int().positive(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      size_bytes: z
        .number()
        .int()
        .positive()
        .max(128 * 1024 * 1024),
    }),
  }),
});

const Row = z.object({
  ats_type: z.literal("tesla"),
  company: z.literal("Tesla"),
  ats_id: z.string().regex(/^[1-9]\d*$/),
  url: z.string(),
  title: z.string().trim().min(1),
  description: z.string().trim().min(1),
  location: z.string().trim(),
  country_iso: z.string(),
  fetched_at: z.string().datetime({ offset: true }),
  is_stale: z.literal("false"),
});

export type TeslaRow = z.infer<typeof Row>;
interface Snapshot {
  sha256: string;
  oldest: number;
  jobs: Map<string, TeslaRow>;
}

// A new manifest is read for every poll and paste. Reuse only an identical, still fresh export.
const cache = new WeakMap<typeof fetch, Snapshot>();

function invalid(reason: string) {
  return new AtsRequestError("tesla", CSV, null, `Invalid Tesla snapshot: ${reason}`);
}

export async function teslaSnapshot(options: AtsFetchOptions = {}) {
  const request = withRequestTimeout(options, 60_000);
  const key = request.fetchImpl ?? fetch;
  const manifest = await fetchAtsJson({
    source: "tesla",
    url: `${ROOT}/manifest.json`,
    schema: Manifest,
    options: request,
  });
  if ("tesla" in manifest.stale_sources) throw invalid("source flagged stale");
  const { sha256, rows, size_bytes } = manifest.by_ats.tesla;
  const cached = cache.get(key);
  if (
    cached?.sha256 === sha256 &&
    cached.jobs.size === rows &&
    cached.oldest >= Date.now() - MAX_AGE
  )
    return cached.jobs;

  const response = await fetchAtsResponse({ source: "tesla", url: CSV, options: request });
  const body = response.body;
  if (!body) throw invalid("empty response");
  const hash = createHash("sha256");
  const jobs = new Map<string, TeslaRow>();
  let oldest = Date.now();
  let bytes = 0;
  try {
    await pipeline(
      async function* () {
        for await (const chunk of body) {
          bytes += chunk.length;
          if (bytes > size_bytes) throw invalid("unexpected file size");
          hash.update(chunk);
          yield chunk;
        }
      },
      parse({ columns: true, bom: true, max_record_size: 1024 * 1024 }),
      async (records) => {
        for await (const record of records) {
          const parsed = Row.safeParse(record);
          if (!parsed.success) throw invalid("invalid or stale job");
          const job = parsed.data;
          const url = URL.parse(job.url);
          if (
            !url ||
            url.origin !== "https://www.tesla.com" ||
            url.username ||
            url.password ||
            url.search ||
            url.hash ||
            teslaPathId(url.pathname) !== job.ats_id
          )
            throw invalid("mismatched job URL");
          const fetched = Date.parse(job.fetched_at);
          if (fetched > Date.now() + 5 * 60_000 || fetched < Date.now() - MAX_AGE)
            throw invalid("job data outside the freshness window");
          oldest = Math.min(oldest, fetched);
          if (jobs.has(job.ats_id)) throw invalid("duplicate ID");
          jobs.set(job.ats_id, job);
        }
      },
      { signal: request.signal },
    );
  } catch (error) {
    if (error instanceof AtsRequestError) throw error;
    throw invalid("could not read the CSV");
  }
  if (bytes !== size_bytes || jobs.size !== rows || hash.digest("hex") !== sha256)
    throw invalid("file does not match published manifest");
  cache.set(key, { sha256, oldest, jobs });
  return jobs;
}

export function teslaPathId(path: string) {
  return (
    /^\/(?:[a-z]{2}_[a-z]{2}\/)?careers\/search\/job\/(?:[^/]+-)?([1-9]\d*)\/?$/i.exec(path)?.[1] ??
    null
  );
}
