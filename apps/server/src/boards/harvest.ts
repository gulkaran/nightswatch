import {
  type AtsSourceId,
  type BoardHarvestRun,
  BoardHarvestRunSchema,
  type BoardHarvestSourceReport,
  type BoardHarvestTrigger,
  type BoardTarget,
} from "@nightswatch/shared";
import { and, desc, eq } from "drizzle-orm";
import { humanizeBoardToken } from "../ats/client.js";
import {
  type CrawlClientOptions,
  cdxUrlPattern,
  sweepCommonCrawl,
} from "../ats/harvest/commoncrawl.js";
import { BOARD_PROBERS } from "../ats/harvest/probers.js";
import { runPool } from "../ats/pool.js";
import type { AppDatabase } from "../db/client.js";
import { boardHarvestRuns } from "../db/schema.js";
import { countNorthAmericaPostings } from "./north-america.js";
import { insertHarvestedBoard, knownBoardTokens } from "./repo.js";

const DEFAULT_PROBE_CONCURRENCY = 4;
/** Minimum gap between probe request starts per source: about 4 requests a second. */
const DEFAULT_PROBE_INTERVAL_MS = 250;
const DEFAULT_PROBE_TIMEOUT_MS = 30_000;

/** The slice of the board catalog a harvest reads and writes. */
export interface HarvestCatalog {
  /** Lowercased tokens of every board of the source, in any status. */
  knownTokens(source: AtsSourceId): ReadonlySet<string>;
  /** Writes a live North American board unless it exists. Returns whether it was written. */
  insert(target: BoardTarget): boolean;
}

export interface HarvestOptions {
  sources: readonly AtsSourceId[];
  dryRun: boolean;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  /** Probe at most this many unknown candidates per source. */
  probeLimit?: number;
  probeConcurrency?: number;
  probeIntervalMs?: number;
  probeTimeoutMs?: number;
  crawl?: Pick<
    CrawlClientOptions,
    "retryDelaysMs" | "requestTimeoutMs" | "snapshotCount" | "maxPagesPerSnapshot"
  >;
  log?: (line: string) => void;
  onSourceReport?: (report: BoardHarvestSourceReport) => void;
}

/**
 * Spaces request starts at least `intervalMs` apart, however many workers share it. The
 * worker pool bounds requests in flight; this bounds requests per second.
 */
export function pacedFetch(fetchImpl: typeof fetch, intervalMs: number): typeof fetch {
  let nextSlot = 0;
  const paced = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const now = Date.now();
    const wait = Math.max(0, nextSlot - now);
    nextSlot = Math.max(now, nextSlot) + intervalMs;
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    return fetchImpl(input, init);
  };
  return paced as typeof fetch;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function discoverCandidates(
  source: AtsSourceId,
  options: HarvestOptions,
): Promise<{ tokens: string[]; crawlFailures: string[]; error: string | null }> {
  const prober = BOARD_PROBERS[source];
  const byKey = new Map<string, string>();
  const crawlFailures: string[] = [];
  const patternErrors: string[] = [];

  for (const pattern of prober.crawlPatterns) {
    try {
      const sweep = await sweepCommonCrawl(pattern, (url) => prober.boardTokenFromUrl(url), {
        ...options.crawl,
        fetchImpl: options.fetchImpl,
        signal: options.signal,
        log: options.log,
      });
      for (const token of sweep.tokens) {
        // Every harvested ATS treats board tokens case-insensitively.
        const key = token.toLowerCase();
        if (!byKey.has(key)) {
          byKey.set(key, token);
        }
      }
      crawlFailures.push(...sweep.failures);
    } catch (error) {
      options.signal?.throwIfAborted();
      patternErrors.push(`${cdxUrlPattern(pattern)}: ${message(error)}`);
    }
  }

  const tokens = [...byKey.values()].sort((left, right) => left.localeCompare(right));
  if (patternErrors.length === prober.crawlPatterns.length) {
    return { tokens, crawlFailures, error: patternErrors.join("; ") };
  }
  return { tokens, crawlFailures: [...patternErrors, ...crawlFailures], error: null };
}

async function harvestSource(
  source: AtsSourceId,
  catalog: HarvestCatalog,
  options: HarvestOptions,
): Promise<BoardHarvestSourceReport> {
  const log = options.log ?? (() => {});
  const prober = BOARD_PROBERS[source];
  const discovered = await discoverCandidates(source, options);
  const report: BoardHarvestSourceReport = {
    source,
    candidateCount: discovered.tokens.length,
    knownCount: 0,
    probedCount: 0,
    liveCount: 0,
    northAmericaCount: 0,
    insertedCount: 0,
    probeFailureCount: 0,
    crawlFailures: discovered.crawlFailures,
    error: discovered.error,
  };
  if (discovered.error !== null) {
    log(`${source}: Common Crawl failed, nothing to probe (${discovered.error})`);
    return report;
  }

  const known = catalog.knownTokens(source);
  const unknown = discovered.tokens.filter((token) => !known.has(token.toLowerCase()));
  report.knownCount = discovered.tokens.length - unknown.length;
  const toProbe = options.probeLimit === undefined ? unknown : unknown.slice(0, options.probeLimit);
  log(
    `${source}: ${report.candidateCount} candidates, ${report.knownCount} already known, probing ${toProbe.length}`,
  );

  const fetchImpl = pacedFetch(
    options.fetchImpl ?? fetch,
    options.probeIntervalMs ?? DEFAULT_PROBE_INTERVAL_MS,
  );
  const timeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;

  await runPool(toProbe, options.probeConcurrency ?? DEFAULT_PROBE_CONCURRENCY, async (token) => {
    options.signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const probe = await prober.probe(token, { fetchImpl, signal });
    report.probedCount += 1;
    if (probe.kind === "failed") {
      report.probeFailureCount += 1;
      return;
    }
    if (probe.kind !== "live") {
      return;
    }
    report.liveCount += 1;

    const northAmericaPostings = countNorthAmericaPostings(probe.postings);
    if (northAmericaPostings === 0) {
      return;
    }
    report.northAmericaCount += 1;
    const company =
      probe.listedCompany ??
      (await prober.resolveCompany(token, { fetchImpl, signal })) ??
      humanizeBoardToken(token);
    log(
      `+ ${source}/${token} (${company}): ${northAmericaPostings} of ${probe.postings.length} postings in North America`,
    );
    if (
      !options.dryRun &&
      catalog.insert({ source, boardToken: token, company, companyLogoUrl: null })
    ) {
      report.insertedCount += 1;
    }
  });

  options.signal?.throwIfAborted();
  log(
    `${source}: probed ${report.probedCount}, live ${report.liveCount}, North America ${report.northAmericaCount}, inserted ${report.insertedCount}, probe failures ${report.probeFailureCount}`,
  );
  return report;
}

/** Harvests each source in turn. Sources share no state, so one failing never stops the next. */
export async function harvestBoards(
  catalog: HarvestCatalog,
  options: HarvestOptions,
): Promise<BoardHarvestSourceReport[]> {
  const reports: BoardHarvestSourceReport[] = [];
  for (const source of options.sources) {
    const report = await harvestSource(source, catalog, options);
    reports.push(report);
    options.onSourceReport?.(report);
  }
  return reports;
}

type HarvestRunRow = typeof boardHarvestRuns.$inferSelect;

function rowToRun(row: HarvestRunRow): BoardHarvestRun {
  return BoardHarvestRunSchema.parse({
    id: row.id,
    trigger: row.trigger,
    sources: JSON.parse(row.sourcesJson),
    dryRun: row.dryRun,
    status: row.status,
    reports: JSON.parse(row.reportsJson),
    error: row.error,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  });
}

function getHarvestRun(db: AppDatabase, id: string): BoardHarvestRun {
  const row = db.select().from(boardHarvestRuns).where(eq(boardHarvestRuns.id, id)).get();
  if (!row) {
    throw new Error(`Harvest run not found: ${id}`);
  }
  return rowToRun(row);
}

export function getLatestHarvestRun(db: AppDatabase): BoardHarvestRun | null {
  const row = db
    .select()
    .from(boardHarvestRuns)
    .orderBy(desc(boardHarvestRuns.startedAt))
    .limit(1)
    .get();
  return row ? rowToRun(row) : null;
}

export function createHarvestRun(
  db: AppDatabase,
  input: { trigger: BoardHarvestTrigger; sources: readonly AtsSourceId[]; dryRun: boolean },
  now: Date = new Date(),
): BoardHarvestRun {
  const id = `harvest-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`;
  db.insert(boardHarvestRuns)
    .values({
      id,
      trigger: input.trigger,
      sourcesJson: JSON.stringify(input.sources),
      dryRun: input.dryRun,
      status: "running",
      startedAt: now.toISOString(),
    })
    .run();
  return getHarvestRun(db, id);
}

/**
 * Marks `running` runs of a trigger as failed. Only the server runs `settings` harvests,
 * so at server start any such row is left over from a process that died mid-run.
 */
export function failInterruptedHarvestRuns(
  db: AppDatabase,
  trigger: BoardHarvestTrigger,
  now: Date = new Date(),
): void {
  db.update(boardHarvestRuns)
    .set({
      status: "failed",
      error: "Interrupted before it finished",
      finishedAt: now.toISOString(),
    })
    .where(and(eq(boardHarvestRuns.status, "running"), eq(boardHarvestRuns.trigger, trigger)))
    .run();
}

/**
 * Runs a created harvest and records its progress on the run row after each source. Every
 * write is an idempotent insert, so a run cut short is safe to start again.
 */
export async function executeHarvestRun(
  db: AppDatabase,
  run: BoardHarvestRun,
  options: Omit<HarvestOptions, "sources" | "dryRun" | "onSourceReport">,
): Promise<BoardHarvestRun> {
  const reports: BoardHarvestSourceReport[] = [];
  const catalog: HarvestCatalog = {
    knownTokens: (source) => knownBoardTokens(db, source),
    insert: (target) => insertHarvestedBoard(db, target),
  };
  let status: BoardHarvestRun["status"] = "succeeded";
  let error: string | null = null;
  try {
    await harvestBoards(catalog, {
      ...options,
      sources: run.sources,
      dryRun: run.dryRun,
      onSourceReport: (report) => {
        reports.push(report);
        db.update(boardHarvestRuns)
          .set({ reportsJson: JSON.stringify(reports) })
          .where(eq(boardHarvestRuns.id, run.id))
          .run();
      },
    });
    if (reports.every((report) => report.error !== null)) {
      status = "failed";
      error = "Common Crawl failed for every source";
    }
  } catch (caught) {
    status = "failed";
    error = options.signal?.aborted ? "Interrupted before it finished" : message(caught);
  }
  db.update(boardHarvestRuns)
    .set({ status, error, finishedAt: new Date().toISOString() })
    .where(eq(boardHarvestRuns.id, run.id))
    .run();
  return getHarvestRun(db, run.id);
}
