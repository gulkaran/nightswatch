import type { BoardTarget, NormalizedAtsPosting, SourceId } from "@nightswatch/shared";
import { ashbyAdapter } from "./ashby.js";
import type { AtsFetchOptions, BoardPollOutcome, SourceAdapter } from "./client.js";
import { greenhouseAdapter } from "./greenhouse.js";
import { leverAdapter } from "./lever.js";
import { type KnownBoardLookup, parseJobUrl } from "./url-parser.js";

export const SOURCE_ADAPTERS: Readonly<Record<SourceId, SourceAdapter>> = Object.freeze({
  greenhouse: greenhouseAdapter,
  ashby: ashbyAdapter,
  lever: leverAdapter,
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
  const parsed = parseJobUrl(url, lookupKnownBoard);
  const board = findBoard?.(parsed.source, parsed.boardToken) ?? null;
  const posting = await SOURCE_ADAPTERS[parsed.source].fetchPosting(
    {
      boardToken: parsed.boardToken,
      externalId: parsed.externalId,
      company: board?.company,
      companyLogoUrl: board?.companyLogoUrl ?? null,
    },
    options,
  );
  return { posting, board };
}

export const DEFAULT_BOARD_TIMEOUT_MS = 30_000;

export type BoardPollAttempt<TBoard extends BoardTarget> =
  | { readonly board: TBoard; readonly ok: true; readonly outcome: BoardPollOutcome }
  | { readonly board: TBoard; readonly ok: false; readonly error: Error };

export interface PollBoardsOptions<TBoard extends BoardTarget> extends AtsFetchOptions {
  seenExternalIdsFor: (source: SourceId) => ReadonlySet<string>;
  boardTimeoutMs?: number;
  /**
   * Receives each board's result as soon as it lands. The board's worker waits for it, so
   * a catalog of thousands of boards never holds more than one outcome per worker.
   */
  onAttempt: (attempt: BoardPollAttempt<TBoard>) => Promise<void> | void;
}

/** Runs `task` over `items` with at most `width` in flight. */
export async function runPool<T>(
  items: readonly T[],
  width: number,
  task: (item: T) => Promise<void>,
) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(width, items.length)) }, worker));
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
  const timeoutMs = options.boardTimeoutMs ?? DEFAULT_BOARD_TIMEOUT_MS;

  await Promise.all(
    [...bySource].map(([source, sourceBoards]) => {
      const adapter = SOURCE_ADAPTERS[source];
      const seenExternalIds = options.seenExternalIdsFor(source);
      return runPool(sourceBoards, adapter.maxConcurrentBoards, async (board) => {
        const timeout = AbortSignal.timeout(timeoutMs);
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
