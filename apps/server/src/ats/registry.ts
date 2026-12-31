import type { BoardTarget, NormalizedAtsPosting, SourceId } from "@nightswatch/shared";
import { ashbyAdapter } from "./ashby.js";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type BoardPollOutcome,
  type ConditionalCacheHeaders,
  type PollBoardContext,
  type PollMode,
  type SourceAdapter,
} from "./client.js";
import { amazonAdapter } from "./companies/amazon.js";
import { appleAdapter } from "./companies/apple.js";
import { bloombergAdapter, eaAdapter } from "./companies/avature.js";
import { googleAdapter } from "./companies/google.js";
import { ibmAdapter } from "./companies/ibm.js";
import { intuitAdapter } from "./companies/intuit.js";
import { metaAdapter } from "./companies/meta.js";
import { microsoftAdapter } from "./companies/microsoft.js";
import { netflixAdapter } from "./companies/netflix.js";
import { teslaAdapter } from "./companies/tesla.js";
import { uberAdapter } from "./companies/uber.js";
import { greenhouseAdapter } from "./greenhouse.js";
import { leverAdapter } from "./lever.js";
import { resolveOpenAiPosting } from "./openai.js";
import { runPool } from "./pool.js";
import { type DomainRateLimiter, defaultRateLimiter, rateLimitDomainFor } from "./rate-limit.js";
import { GEM_BATCH_SIZE, pollGemBoardsBatch } from "./tenants/gem.js";
import {
  mapTenants,
  scopeTenantContext,
  scopeTenantOutcome,
  tenantSource,
} from "./tenants/index.js";
import { resolveWorkableShortUrl } from "./tenants/workable.js";
import { resolveYcJobUrl } from "./tenants/yc.js";
import { type KnownBoardLookup, parseJobUrl } from "./url-parser.js";

export const SOURCE_ADAPTERS: Readonly<Record<SourceId, SourceAdapter>> = Object.freeze({
  greenhouse: greenhouseAdapter,
  ashby: ashbyAdapter,
  lever: leverAdapter,
  ...mapTenants(tenantSource),
  amazon: amazonAdapter,
  google: googleAdapter,
  apple: appleAdapter,
  ibm: ibmAdapter,
  microsoft: microsoftAdapter,
  tesla: teslaAdapter,
  bloomberg: bloombergAdapter,
  intuit: intuitAdapter,
  ea: eaAdapter,
  netflix: netflixAdapter,
  uber: uberAdapter,
  meta: metaAdapter,
});

/** Catalog lookup for company metadata and custom-domain URL resolution. */
export type BoardLookup<TBoard extends BoardTarget> = (
  source: SourceId,
  boardToken: string,
) => TBoard | null;

export interface FetchedPosting<TBoard extends BoardTarget> {
  readonly posting: NormalizedAtsPosting;
  /** The catalog board the URL belongs to, when the catalog has it. */
  readonly board: TBoard | null;
}

export async function fetchPostingByUrl<TBoard extends BoardTarget>(
  url: string,
  options: AtsFetchOptions & { findBoard?: BoardLookup<TBoard> } = {},
): Promise<FetchedPosting<TBoard>> {
  const findBoard = options.findBoard;
  const lookupKnownBoard: KnownBoardLookup | undefined = findBoard
    ? (source, token) => findBoard(source, token)?.boardToken ?? null
    : undefined;
  let resolved = URL.parse(url);
  if (resolved) {
    // Resolve branded or short links before lookup so paste and polling use the same key.
    for (const resolve of [resolveWorkableShortUrl, resolveOpenAiPosting, resolveYcJobUrl]) {
      resolved = await resolve(resolved, options);
    }
  }
  const parsed = parseJobUrl(resolved?.href ?? url, lookupKnownBoard);
  const board = findBoard?.(parsed.source, parsed.boardToken) ?? null;
  const posting = await SOURCE_ADAPTERS[parsed.source].fetchPosting(
    {
      boardToken: parsed.boardToken,
      postingUrl: resolved ?? undefined,
      externalId: parsed.externalId,
      company: board?.company,
      companyLogoUrl: board?.companyLogoUrl ?? null,
    },
    options,
  );
  return { posting, board };
}

/** Whether the board's effective poll interval has passed since its last poll. */
export function isPollDue(
  board: { readonly source: SourceId; readonly lastPolledAt: string | null },
  now: Date,
  minIntervalMs = 0,
): boolean {
  if (board.lastPolledAt === null) {
    return true;
  }
  const elapsedMs = now.getTime() - Date.parse(board.lastPolledAt);
  return elapsedMs >= Math.max(SOURCE_ADAPTERS[board.source].pollIntervalMs, minIntervalMs);
}

export type BoardPollAttempt<TBoard extends BoardTarget> =
  | { readonly board: TBoard; readonly ok: true; readonly outcome: BoardPollOutcome }
  | { readonly board: TBoard; readonly ok: false; readonly error: Error };

export interface PollBoardsOptions<TBoard extends BoardTarget> extends AtsFetchOptions {
  seenExternalIdsFor: (board: TBoard) => Pick<ReadonlySet<string>, "has">;
  modeFor?: (board: TBoard) => PollMode;
  conditionalFor?: (board: TBoard) => ConditionalCacheHeaders | undefined;
  shouldHydrate?: PollBoardContext["shouldHydrate"];
  shouldHydrateFor?: (board: TBoard) => PollBoardContext["shouldHydrate"];
  /**
   * Receives each board's result as soon as it lands. The board's worker waits for it, so
   * a catalog of thousands of boards never holds more than one outcome per worker.
   */
  onAttempt: (attempt: BoardPollAttempt<TBoard>) => Promise<void> | void;
}

function groupByDomain<TBoard extends BoardTarget>(
  boards: readonly TBoard[],
): Map<string, TBoard[]> {
  const groups = new Map<string, TBoard[]>();
  for (const board of boards) {
    const domain = rateLimitDomainFor(board.source, board.boardToken);
    const list = groups.get(domain);
    if (list) list.push(board);
    else groups.set(domain, [board]);
  }
  return groups;
}

/**
 * Polls every board, isolating failures per board. Each source gets its own bounded
 * worker pool (per-shard for Workday, per-host for Oracle, aliased GraphQL batches for Gem)
 * coordinated by an AIMD rate limiter and canary outage circuit breaker.
 */
export async function pollBoards<TBoard extends BoardTarget>(
  boards: readonly TBoard[],
  options: PollBoardsOptions<TBoard>,
): Promise<void> {
  const bySource = new Map<SourceId, TBoard[]>();
  for (const board of boards) {
    const list = bySource.get(board.source);
    if (list) list.push(board);
    else bySource.set(board.source, [board]);
  }

  // Engage the global AIMD limiter automatically for real network requests; mocked unit tests
  // supply `fetchImpl` and opt in explicitly via `options.rateLimiter` when testing pacing.
  const rateLimiter: DomainRateLimiter | undefined =
    options.rateLimiter ?? (options.fetchImpl === undefined ? defaultRateLimiter : undefined);

  const buildBoardContext = (board: TBoard, signal: AbortSignal): PollBoardContext => ({
    fetchImpl: options.fetchImpl,
    signal,
    seenExternalIds: options.seenExternalIdsFor(board),
    mode: options.modeFor?.(board),
    conditional: options.conditionalFor?.(board),
    shouldHydrate: options.shouldHydrateFor?.(board) ?? options.shouldHydrate,
    rateLimiter,
    rateLimitDomain: rateLimitDomainFor(board.source, board.boardToken),
  });

  const pollOneBoard = async (adapter: SourceAdapter, board: TBoard): Promise<void> => {
    if (options.signal?.aborted) return;
    if (rateLimiter) {
      const admission = rateLimiter.allowSourceBoard(board.source);
      if (admission === "skip") {
        return;
      }
    }
    const timeout = AbortSignal.timeout(adapter.boardTimeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let attempt: BoardPollAttempt<TBoard>;
    try {
      const outcome = await adapter.pollBoard(board, buildBoardContext(board, signal));
      attempt = { board, ok: true, outcome };
    } catch (caught) {
      const error = caught instanceof Error ? caught : new Error(String(caught));
      if (
        rateLimiter &&
        !options.signal?.aborted &&
        error instanceof AtsRequestError &&
        error.statusCode === null
      ) {
        rateLimiter.recordNetworkFailure(board.source, board.boardToken);
      }
      attempt = { board, ok: false, error };
    }
    await options.onAttempt(attempt);
  };

  await Promise.all(
    [...bySource].map(async ([source, sourceBoards]) => {
      const adapter = SOURCE_ADAPTERS[source];

      // Workday rate-limits per shard (wd1, wd3, wd5, ...): run all shards concurrently,
      // 1 worker per shard paced by the per-shard AIMD bucket.
      if (source === "workday") {
        const shards = [...groupByDomain(sourceBoards).values()];
        await Promise.all(
          shards.map(async (shardBoards) => {
            for (const board of shardBoards) {
              if (options.signal?.aborted) break;
              await pollOneBoard(adapter, board);
            }
          }),
        );
        return;
      }

      // Oracle hosts are independent: run up to `maxConcurrentBoards` distinct hosts in
      // parallel, 1 board at a time per host.
      if (source === "oracle") {
        const hosts = [...groupByDomain(sourceBoards).values()];
        await runPool(hosts, adapter.maxConcurrentBoards, async (hostBoards) => {
          for (const board of hostBoards) {
            if (options.signal?.aborted) break;
            await pollOneBoard(adapter, board);
          }
        });
        return;
      }

      // Gem supports aliased GraphQL queries: fetch up to 15 boards in 1 POST, falling back
      // to individual `pollOneBoard` for any alias that errored or when the batch fails.
      if (source === "gem" && sourceBoards.length > 1) {
        const chunks: TBoard[][] = [];
        for (let i = 0; i < sourceBoards.length; i += GEM_BATCH_SIZE) {
          chunks.push(sourceBoards.slice(i, i + GEM_BATCH_SIZE));
        }
        await runPool(chunks, adapter.maxConcurrentBoards, async (chunk) => {
          if (options.signal?.aborted) return;
          if (rateLimiter && rateLimiter.allowSourceBoard("gem") === "skip") {
            return;
          }
          const timeout = AbortSignal.timeout(adapter.boardTimeoutMs);
          const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
          let outcomes: Map<TBoard, BoardPollOutcome> | null = null;
          try {
            outcomes = await pollGemBoardsBatch(
              chunk,
              (board) => scopeTenantContext(board.boardToken, buildBoardContext(board, signal)),
              {
                fetchImpl: options.fetchImpl,
                signal,
                rateLimiter,
                rateLimitDomain: "gem",
              },
            );
          } catch {
            outcomes = null;
          }
          for (const board of chunk) {
            if (options.signal?.aborted) break;
            const batched = outcomes?.get(board);
            if (batched) {
              await options.onAttempt({
                board,
                ok: true,
                outcome: scopeTenantOutcome(board.boardToken, batched),
              });
            } else {
              await pollOneBoard(adapter, board);
            }
          }
        });
        return;
      }

      await runPool(sourceBoards, adapter.maxConcurrentBoards, (board) =>
        pollOneBoard(adapter, board),
      );
    }),
  );
}
