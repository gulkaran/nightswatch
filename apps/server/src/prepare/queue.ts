import type { AppDatabase } from "../db/client.js";
import { claimNextPrepareJob, finishPrepareJob, requeueInterruptedPrepareJobs } from "./jobs.js";

export const DEFAULT_PREPARE_CONCURRENCY = 2;

export interface PrepareQueue {
  /** Starts queued jobs until the concurrency cap is reached. Safe to call any time. */
  kick(): void;
  /** Resolves once nothing is running and nothing claimable is queued. */
  idle(): Promise<void>;
}

/**
 * Runs Prepare jobs from the `prepare_jobs` table, at most `concurrency` at once. The table is
 * the queue, so jobs survive a restart: jobs left running are queued again on creation.
 */
export function createPrepareQueue(input: {
  db: AppDatabase;
  run: (applicationId: string) => Promise<void>;
  concurrency?: number;
  /** Called once a job's row holds its final status, to tell listeners. */
  onSettled?: (applicationId: string, error: unknown | null) => void;
}): PrepareQueue {
  const concurrency = Math.max(1, input.concurrency ?? DEFAULT_PREPARE_CONCURRENCY);
  const running = new Set<Promise<void>>();
  requeueInterruptedPrepareJobs(input.db);

  const settle = async (applicationId: string) => {
    let failure: unknown | null = null;
    try {
      await input.run(applicationId);
      finishPrepareJob(input.db, applicationId, { status: "succeeded" });
    } catch (error) {
      failure = error;
      finishPrepareJob(input.db, applicationId, {
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
    input.onSettled?.(applicationId, failure);
  };

  const logFailure = (event: string, error: unknown) => {
    process.stderr.write(`${JSON.stringify({ event, error: String(error) })}\n`);
  };

  const startJob = (applicationId: string) => {
    const job = settle(applicationId)
      .catch((error: unknown) => logFailure("prepare.settle_failed", error))
      .finally(() => {
        running.delete(job);
        try {
          kick();
        } catch (error) {
          logFailure("prepare.kick_failed", error);
        }
      });
    running.add(job);
  };

  const kick = () => {
    while (running.size < concurrency) {
      const job = claimNextPrepareJob(input.db);
      if (!job) {
        return;
      }
      startJob(job.applicationId);
    }
  };

  return {
    kick,
    async idle() {
      while (running.size > 0) {
        await Promise.allSettled([...running]);
      }
    },
  };
}
