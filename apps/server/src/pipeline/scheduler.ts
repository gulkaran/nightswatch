import { type SourceId, SourceIdSchema } from "@nightswatch/shared";
import { type DomainRateLimiter, defaultRateLimiter } from "../ats/rate-limit.js";
import { listActiveBoardPollMeta } from "../boards/repo.js";
import { isBoardDue } from "../boards/rings.js";
import type { AppDatabase, SqliteDatabase } from "../db/client.js";
import { getRuntimeState } from "../db/queries.js";
import type { EventBus } from "../events/bus.js";
import { getAppSettings } from "../settings/index.js";
import { type PollRunResult, runBoardPoll, runCatalogMaintenance } from "./orchestrator.js";
import { acquirePollerLock, releasePollerLock } from "./poller-lock.js";

const DEFAULT_CHECK_INTERVAL_MS = 5_000;
const MAINTENANCE_INTERVAL_MS = 30 * 60_000;

export interface PollSchedulerDependencies {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  eventBus?: EventBus;
  fetchImpl?: typeof fetch;
  /** Optional data directory for single-poller advisory PID lockfile enforcement. */
  dataDir?: string;
  /** Optional AIMD rate limiter + circuit breaker override for tests. */
  rateLimiter?: DomainRateLimiter;
  onPollComplete?: (result: PollRunResult) => void;
  /** How often the scheduler checks for due sources. Defaults to 5_000 ms. */
  checkIntervalMs?: number;
  /** Optional clock override for tests. */
  now?: () => Date;
  /** Optional structured logger for tests; defaults to stdout/stderr JSON lines. */
  log?: (level: "info" | "error", entry: Record<string, unknown>) => void;
}

export interface PollScheduler {
  start(): void;
  stop(): Promise<void>;
  tick(): void;
  kick(): void;
  scanNow(fetchImpl?: typeof fetch): Promise<PollRunResult | null>;
  getRunningSources(): ReadonlySet<SourceId>;
}

function defaultLog(level: "info" | "error", entry: Record<string, unknown>): void {
  const stream = level === "error" ? process.stderr : process.stdout;
  stream.write(`${JSON.stringify({ level, ...entry })}\n`);
}

export function createPollScheduler(deps: PollSchedulerDependencies): PollScheduler {
  const checkIntervalMs = deps.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? defaultLog;
  const rateLimiter =
    deps.rateLimiter ?? (deps.fetchImpl === undefined ? defaultRateLimiter : undefined);

  const runningSources = new Set<SourceId>();
  const activePromises = new Set<Promise<unknown>>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let abortController = new AbortController();
  let started = false;
  let stopping = false;
  let holdsLock = false;
  let lastMaintenanceAtMs: number | null = null;

  const runMaintenanceIfDue = (currentNow: Date): void => {
    const currentMs = currentNow.getTime();
    if (lastMaintenanceAtMs !== null && currentMs - lastMaintenanceAtMs < MAINTENANCE_INTERVAL_MS) {
      return;
    }
    lastMaintenanceAtMs = currentMs;
    runCatalogMaintenance(deps.db, deps.eventBus, currentNow);
  };

  const tick = (): void => {
    if (stopping || abortController.signal.aborted) {
      return;
    }

    const runtime = getRuntimeState(deps.db);
    if (!runtime.onboarded || runtime.daemonState !== "running") {
      return;
    }

    const currentNow = now();
    runMaintenanceIfDue(currentNow);

    const baseIntervalMinutes = getAppSettings(deps.db).pollingIntervalMinutes;
    const activeBoards = listActiveBoardPollMeta(deps.db, currentNow);
    const signal = abortController.signal;

    for (const source of SourceIdSchema.options) {
      if (runningSources.has(source)) {
        continue;
      }
      if (rateLimiter && !rateLimiter.canAdmitSource(source)) {
        continue;
      }
      const hasDueBoard = activeBoards.some(
        (board) =>
          board.source === source && isBoardDue(board, currentNow, { baseIntervalMinutes }),
      );
      if (!hasDueBoard) {
        continue;
      }

      runningSources.add(source);
      const runPromise = runBoardPoll({
        db: deps.db,
        sqlite: deps.sqlite,
        eventBus: deps.eventBus,
        fetchImpl: deps.fetchImpl,
        sources: [source],
        adaptive: true,
        baseIntervalMinutes,
        rateLimiter,
        signal,
        skipMaintenance: true,
      })
        .then((result) => {
          deps.onPollComplete?.(result);
          log("info", {
            event: "poll.source_completed",
            source,
            boardsPolled: result.boardsPolled,
            discoveredCount: result.discoveredCount,
            boardErrors: result.boardErrors.length,
          });
        })
        .catch((error) => {
          if (signal.aborted) {
            return;
          }
          log("error", {
            event: "poll.source_failed",
            source,
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => {
          runningSources.delete(source);
          activePromises.delete(runPromise);
        });
      activePromises.add(runPromise);
    }
  };

  const start = (): void => {
    if (started) {
      return;
    }
    if (deps.dataDir) {
      const lock = acquirePollerLock(deps.dataDir);
      if (!lock.acquired) {
        log("error", {
          event: "poll.lock_held",
          lockPath: lock.lockPath,
          ownerPid: lock.ownerPid,
        });
        return;
      }
      holdsLock = true;
    }
    stopping = false;
    if (abortController.signal.aborted) {
      abortController = new AbortController();
    }
    started = true;
    timer = setInterval(tick, checkIntervalMs);
    timer.unref();
    tick();
  };

  const kick = (): void => {
    if (!started || stopping) {
      return;
    }
    tick();
  };

  const scanNow = async (overrideFetchImpl?: typeof fetch): Promise<PollRunResult | null> => {
    if (stopping) {
      return null;
    }

    const currentNow = now();
    const dueBoards = listActiveBoardPollMeta(deps.db, currentNow).filter((board) =>
      isBoardDue(board, currentNow, { force: true }),
    );
    const dueSources = [...new Set(dueBoards.map((board) => board.source))];
    const availableDueSources = dueSources.filter((source) => !runningSources.has(source));

    if (dueSources.length > 0 && availableDueSources.length === 0) {
      return null;
    }
    if (dueSources.length === 0 && runningSources.size === SourceIdSchema.options.length) {
      return null;
    }

    const signal = started ? abortController.signal : undefined;

    if (availableDueSources.length === 0) {
      const result = await runBoardPoll({
        db: deps.db,
        sqlite: deps.sqlite,
        eventBus: deps.eventBus,
        fetchImpl: overrideFetchImpl ?? deps.fetchImpl,
        sources: [],
        minIntervalMs: 0,
        rateLimiter,
        signal,
        skipMaintenance: false,
      });
      if (!signal?.aborted) {
        lastMaintenanceAtMs = now().getTime();
      }
      deps.onPollComplete?.(result);
      return result;
    }

    const isFirstSync = !getRuntimeState(deps.db).firstSyncCompleted;

    // Release each source as soon as it finishes so a slow source never blocks fast ones.
    const perSourcePromises = availableDueSources.map((source) => {
      runningSources.add(source);
      const sourcePromise = runBoardPoll({
        db: deps.db,
        sqlite: deps.sqlite,
        eventBus: deps.eventBus,
        fetchImpl: overrideFetchImpl ?? deps.fetchImpl,
        sources: [source],
        minIntervalMs: 0,
        rateLimiter,
        signal,
        skipMaintenance: true,
      }).finally(() => {
        runningSources.delete(source);
        activePromises.delete(sourcePromise);
      });
      activePromises.add(sourcePromise);
      return sourcePromise;
    });

    const results = await Promise.all(perSourcePromises);
    const maintenanceNow = now();
    const maintenance =
      stopping || abortController.signal.aborted
        ? { closedCount: 0, deletedCount: 0 }
        : runCatalogMaintenance(deps.db, deps.eventBus, maintenanceNow);
    if (!stopping && !abortController.signal.aborted) {
      lastMaintenanceAtMs = maintenanceNow.getTime();
    }

    const combined: PollRunResult = {
      isFirstSync,
      boardsPolled: results.reduce((sum, item) => sum + item.boardsPolled, 0),
      boardsCoolingDown: results[0]?.boardsCoolingDown ?? 0,
      discoveredCount: results.reduce((sum, item) => sum + item.discoveredCount, 0),
      existingCount: results.reduce((sum, item) => sum + item.existingCount, 0),
      unreadableCount: results.reduce((sum, item) => sum + item.unreadableCount, 0),
      passedCount: results.reduce((sum, item) => sum + item.passedCount, 0),
      skippedCount: results.reduce((sum, item) => sum + item.skippedCount, 0),
      createdApplicationIds: results.flatMap((item) => item.createdApplicationIds),
      queuedPrepareIds: results.flatMap((item) => item.queuedPrepareIds),
      boardErrors: results.flatMap((item) => item.boardErrors),
      reopenedCount: results.reduce((sum, item) => sum + item.reopenedCount, 0),
      closedCount:
        results.reduce((sum, item) => sum + item.closedCount, 0) + maintenance.closedCount,
      deletedCount:
        results.reduce((sum, item) => sum + item.deletedCount, 0) + maintenance.deletedCount,
    };

    deps.onPollComplete?.(combined);
    return combined;
  };

  const stop = async (): Promise<void> => {
    stopping = true;
    started = false;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    abortController.abort();
    await Promise.allSettled([...activePromises]);
    if (holdsLock && deps.dataDir) {
      releasePollerLock(deps.dataDir);
      holdsLock = false;
    }
  };

  return {
    start,
    stop,
    tick,
    kick,
    scanNow,
    getRunningSources: () => new Set(runningSources),
  };
}
