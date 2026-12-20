import type { BoardTarget, NormalizedAtsPosting, SourceId } from "@nightswatch/shared";
import { ashbyAdapter } from "./ashby.js";
import type { AtsFetchOptions, BoardPollOutcome, SourceAdapter } from "./client.js";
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
import { mapTenants, tenantSource } from "./tenants/index.js";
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
  /**
   * Receives each board's result as soon as it lands. The board's worker waits for it, so
   * a catalog of thousands of boards never holds more than one outcome per worker.
   */
  onAttempt: (attempt: BoardPollAttempt<TBoard>) => Promise<void> | void;
}

/**
 * Polls every board, isolating failures per board. Each source gets its own bounded
 * worker pool so a slow or rate-limited provider never delays the others.
 */
export async function pollBoards<TBoard extends BoardTarget>(
  boards: readonly TBoard[],
  options: PollBoardsOptions<TBoard>,
): Promise<void> {
  const bySource = new Map<SourceId, TBoard[]>();
  for (const board of boards) {
    bySource.set(board.source, [...(bySource.get(board.source) ?? []), board]);
  }

  await Promise.all(
    [...bySource].map(([source, sourceBoards]) => {
      const adapter = SOURCE_ADAPTERS[source];
      return runPool(sourceBoards, adapter.maxConcurrentBoards, async (board) => {
        const seenExternalIds = options.seenExternalIdsFor(board);
        const timeout = AbortSignal.timeout(adapter.boardTimeoutMs);
        const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
        let attempt: BoardPollAttempt<TBoard>;
        try {
          const outcome = await adapter.pollBoard(board, {
            fetchImpl: options.fetchImpl,
            signal,
            seenExternalIds,
          });
          attempt = { board, ok: true, outcome };
        } catch (caught) {
          const error = caught instanceof Error ? caught : new Error(String(caught));
          attempt = { board, ok: false, error };
        }
        await options.onAttempt(attempt);
      });
    }),
  );
}
