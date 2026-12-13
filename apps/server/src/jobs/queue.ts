export interface JobQueue {
  /** Starts claimable jobs until the concurrency cap is reached. Safe to call any time. */
  kick(): void;
  /** Resolves once nothing is running and nothing claimable is queued. */
  idle(): Promise<void>;
}

/**
 * Runs jobs from a durable table, at most `concurrency` at once. The table is the queue, so jobs
 * survive a restart. `claim` marks the next job started and returns its id, or null when nothing
 * is claimable. `run` does the work and records how it ended; it should not throw.
 */
export function createJobQueue(input: {
  name: string;
  concurrency: number;
  claim: () => string | null;
  run: (id: string) => Promise<void>;
}): JobQueue {
  const concurrency = Math.max(1, input.concurrency);
  const running = new Set<Promise<void>>();

  const logFailure = (event: string, error: unknown) => {
    process.stderr.write(
      `${JSON.stringify({ event: `${input.name}.${event}`, error: String(error) })}\n`,
    );
  };

  const start = (id: string) => {
    const job = input
      .run(id)
      .catch((error: unknown) => logFailure("run_failed", error))
      .finally(() => {
        running.delete(job);
        try {
          kick();
        } catch (error) {
          logFailure("kick_failed", error);
        }
      });
    running.add(job);
  };

  const kick = () => {
    while (running.size < concurrency) {
      const id = input.claim();
      if (id === null) {
        return;
      }
      start(id);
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
