import {
  ApplicationStatusSchema,
  type PrepareJob,
  PrepareJobSchema,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { applications, jobPostings, prepareJobs } from "../db/schema.js";

type PrepareJobRow = typeof prepareJobs.$inferSelect;

function toPrepareJob(row: PrepareJobRow): PrepareJob {
  return PrepareJobSchema.parse(row);
}

export function getPrepareJob(db: AppDatabase, applicationId: string): PrepareJob | null {
  const row = db
    .select()
    .from(prepareJobs)
    .where(eq(prepareJobs.applicationId, applicationId))
    .get();
  return row ? toPrepareJob(row) : null;
}

export type EnqueuePrepareResult =
  | { kind: "enqueued"; job: PrepareJob }
  | { kind: "unchanged"; job: PrepareJob }
  | { kind: "not_found" }
  | { kind: "read_only" };

/**
 * Queues Prepare for an application. Idempotent: a queued, running, or finished job is left
 * alone. Only a failed job, or none, is queued again, which puts the application in Working.
 */
export function enqueuePrepare(
  db: AppDatabase,
  applicationId: string,
  now: Date = new Date(),
): EnqueuePrepareResult {
  return db.transaction((tx) => {
    const app = tx
      .select({ status: applications.status })
      .from(applications)
      .where(eq(applications.id, applicationId))
      .get();
    if (!app) {
      return { kind: "not_found" } as const;
    }
    if (isApplicationReadOnly(ApplicationStatusSchema.parse(app.status))) {
      return { kind: "read_only" } as const;
    }
    const existing = tx
      .select()
      .from(prepareJobs)
      .where(eq(prepareJobs.applicationId, applicationId))
      .get();
    if (existing && existing.status !== "failed") {
      return { kind: "unchanged", job: toPrepareJob(existing) } as const;
    }

    const queuedAt = now.toISOString();
    const job = {
      status: "queued",
      error: null,
      queuedAt,
      startedAt: null,
      finishedAt: null,
    } as const;
    tx.insert(prepareJobs)
      .values({ applicationId, attempts: 0, ...job })
      .onConflictDoUpdate({ target: prepareJobs.applicationId, set: job })
      .run();
    tx.update(applications)
      .set({ status: "working", needsInputReason: null, updatedAt: queuedAt })
      .where(eq(applications.id, applicationId))
      .run();
    const row = tx
      .select()
      .from(prepareJobs)
      .where(eq(prepareJobs.applicationId, applicationId))
      .get();
    if (!row) {
      throw new Error(`Prepare job for ${applicationId} vanished after insert`);
    }
    return { kind: "enqueued", job: toPrepareJob(row) } as const;
  });
}

/**
 * Starts the queued job for the freshest posting first (breaking ties by oldest `queuedAt`).
 * Jobs whose posting is dismissed stay queued and resume when the posting is restored.
 */
export function claimNextPrepareJob(db: AppDatabase, now: Date = new Date()): PrepareJob | null {
  return db.transaction((tx) => {
    const next = tx
      .select({ job: prepareJobs })
      .from(prepareJobs)
      .innerJoin(applications, eq(applications.id, prepareJobs.applicationId))
      .innerJoin(jobPostings, eq(jobPostings.id, applications.jobPostingId))
      .where(and(eq(prepareJobs.status, "queued"), isNull(jobPostings.dismissedAt)))
      .orderBy(
        desc(jobPostings.discoveredAt),
        asc(prepareJobs.queuedAt),
        asc(prepareJobs.applicationId),
      )
      .limit(1)
      .get();
    if (!next) {
      return null;
    }
    const started = {
      status: "running",
      startedAt: now.toISOString(),
      attempts: next.job.attempts + 1,
    } as const;
    tx.update(prepareJobs)
      .set(started)
      .where(eq(prepareJobs.applicationId, next.job.applicationId))
      .run();
    return toPrepareJob({ ...next.job, ...started });
  });
}

export function finishPrepareJob(
  db: AppDatabase,
  applicationId: string,
  outcome: { status: "succeeded" } | { status: "failed"; error: string },
  now: Date = new Date(),
): void {
  db.update(prepareJobs)
    .set({
      status: outcome.status,
      error: outcome.status === "failed" ? outcome.error : null,
      finishedAt: now.toISOString(),
    })
    .where(eq(prepareJobs.applicationId, applicationId))
    .run();
}

/** Jobs left running by a stopped server start over. Every stage reuses finished work. */
export function requeueInterruptedPrepareJobs(db: AppDatabase): number {
  return db
    .update(prepareJobs)
    .set({ status: "queued", startedAt: null })
    .where(eq(prepareJobs.status, "running"))
    .run().changes;
}
