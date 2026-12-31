import crypto from "node:crypto";
import {
  type ApplicationStatus,
  ApplicationStatusSchema,
  type BoardSubmitOutcomes,
  FillReportSchema,
  type NeedsInputReason,
  NeedsInputReasonSchema,
  SOURCE_REGISTRY,
  type SourceId,
  SourceIdSchema,
  type SubmitOutcome,
  SubmitOutcomeSchema,
  type SubmitRun,
  SubmitRunSchema,
  type SubmitTrigger,
  nextApplicationAction,
} from "@nightswatch/shared";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { applications, jobPostings, submitRuns } from "../db/schema.js";

type SubmitRunRow = typeof submitRuns.$inferSelect;

export function toSubmitRun(row: SubmitRunRow): SubmitRun {
  return SubmitRunSchema.parse({
    id: row.id,
    applicationId: row.applicationId,
    trigger: row.trigger,
    status: row.status,
    queuedAt: row.queuedAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    outcome: row.outcome,
    detail: row.detail,
    finalUrl: row.finalUrl,
    fillReport:
      row.fillReportJson === null ? null : FillReportSchema.parse(JSON.parse(row.fillReportJson)),
    hasScreenshot: row.screenshotPath !== null,
  });
}

export function getSubmitRunRow(db: AppDatabase, runId: string): SubmitRunRow | null {
  return db.select().from(submitRuns).where(eq(submitRuns.id, runId)).get() ?? null;
}

/** The application's newest run, finished or not. */
export function latestSubmitRun(db: AppDatabase, applicationId: string): SubmitRun | null {
  const row = db
    .select()
    .from(submitRuns)
    .where(eq(submitRuns.applicationId, applicationId))
    .orderBy(desc(submitRuns.queuedAt), desc(submitRuns.id))
    .limit(1)
    .get();
  return row ? toSubmitRun(row) : null;
}

export type EnqueueSubmitResult =
  | { kind: "enqueued"; run: SubmitRun }
  | { kind: "unchanged"; run: SubmitRun }
  | { kind: "not_found" }
  /** The board is assisted, or the application isn't where this trigger submits from. */
  | { kind: "refused"; message: string };

/**
 * Queues a Submit Runner run, which puts the application in Working. The user submits only where
 * Needs Your Input offers Submit, so a CAPTCHA, a sign-in, or an unconfirmed click (which may have
 * gone through) is never submitted again. Auto Submit submits from the Working state Prepare
 * leaves. Idempotent: an application with an unfinished run keeps it.
 */
export function enqueueSubmit(
  db: AppDatabase,
  applicationId: string,
  trigger: SubmitTrigger,
  now: Date = new Date(),
): EnqueueSubmitResult {
  return db.transaction((tx) => {
    const app = tx
      .select({
        status: applications.status,
        needsInputReason: applications.needsInputReason,
        source: jobPostings.source,
      })
      .from(applications)
      .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
      .where(eq(applications.id, applicationId))
      .get();
    if (!app) {
      return { kind: "not_found" } as const;
    }
    const active = tx
      .select()
      .from(submitRuns)
      .where(
        and(eq(submitRuns.applicationId, applicationId), sql`${submitRuns.status} != 'finished'`),
      )
      .get();
    if (active) {
      return { kind: "unchanged", run: toSubmitRun(active) } as const;
    }
    const source = SourceIdSchema.parse(app.source);
    if (SOURCE_REGISTRY[source].submitMode !== "automatic") {
      return {
        kind: "refused",
        message: `${SOURCE_REGISTRY[source].label} applications are submitted from your browser`,
      } as const;
    }
    const status = ApplicationStatusSchema.parse(app.status);
    const refusal = submitRefusal(
      trigger,
      status,
      NeedsInputReasonSchema.nullable().parse(app.needsInputReason),
      source,
    );
    if (refusal !== null) {
      return { kind: "refused", message: refusal } as const;
    }

    const queuedAt = now.toISOString();
    const id = `submit-${crypto.randomUUID().slice(0, 12)}`;
    tx.insert(submitRuns).values({ id, applicationId, trigger, status: "queued", queuedAt }).run();
    tx.update(applications)
      .set({ status: "working", needsInputReason: null, updatedAt: queuedAt })
      .where(eq(applications.id, applicationId))
      .run();
    const row = tx.select().from(submitRuns).where(eq(submitRuns.id, id)).get();
    if (!row) {
      throw new Error(`Submit run ${id} vanished after insert`);
    }
    return { kind: "enqueued", run: toSubmitRun(row) } as const;
  });
}

function submitRefusal(
  trigger: SubmitTrigger,
  status: ApplicationStatus,
  needsInputReason: NeedsInputReason | null,
  source: SourceId,
): string | null {
  if (trigger === "auto") {
    return status === "working" ? null : `An application in status "${status}" can't be submitted`;
  }
  if (status !== "needs_input") {
    return `An application in status "${status}" can't be submitted`;
  }
  switch (nextApplicationAction({ source, status, needsInputReason })) {
    case "submit":
      return null;
    case "open_posting":
      return "Finish this application on the posting";
    case null:
      return "Answer every required field before submitting";
  }
}

/**
 * Starts the queued run for the freshest posting first (breaking ties by oldest `queuedAt`).
 * A run whose posting is dismissed stays queued and resumes when the posting is restored.
 */
export function claimNextSubmitRun(db: AppDatabase, now: Date = new Date()): string | null {
  return db.transaction((tx) => {
    const next = tx
      .select({ id: submitRuns.id })
      .from(submitRuns)
      .innerJoin(applications, eq(applications.id, submitRuns.applicationId))
      .innerJoin(jobPostings, eq(jobPostings.id, applications.jobPostingId))
      .where(and(eq(submitRuns.status, "queued"), isNull(jobPostings.dismissedAt)))
      .orderBy(desc(jobPostings.discoveredAt), asc(submitRuns.queuedAt), asc(submitRuns.id))
      .limit(1)
      .get();
    if (!next) {
      return null;
    }
    tx.update(submitRuns)
      .set({ status: "running", startedAt: now.toISOString() })
      .where(eq(submitRuns.id, next.id))
      .run();
    return next.id;
  });
}

/** Recorded just before the submit click: from here on the run may have reached the employer. */
export function markSubmitting(db: AppDatabase, runId: string): void {
  db.update(submitRuns)
    .set({ status: "submitting", detail: null })
    .where(
      and(
        eq(submitRuns.id, runId),
        inArray(submitRuns.status, ["running", "awaiting_verification_code"]),
      ),
    )
    .run();
}

/** Recorded when the employer asks for an emailed security code after the submit click. */
export function markAwaitingVerificationCode(db: AppDatabase, runId: string, detail: string): void {
  db.update(submitRuns)
    .set({ status: "awaiting_verification_code", detail })
    .where(and(eq(submitRuns.id, runId), eq(submitRuns.status, "submitting")))
    .run();
}

/** How a run ended, as it is stored. */
export interface FinishedSubmitRun {
  outcome: SubmitOutcome;
  detail: string | null;
  finalUrl: string | null;
  fillReportJson: string | null;
  screenshotPath: string | null;
}

export function finishSubmitRun(
  db: AppDatabase,
  runId: string,
  finished: FinishedSubmitRun,
  now: Date = new Date(),
): void {
  db.update(submitRuns)
    .set({ status: "finished", finishedAt: now.toISOString(), ...finished })
    .where(eq(submitRuns.id, runId))
    .run();
}

const UNCONFIRMED_AFTER_RESTART =
  "The server stopped after the submit click, before any confirmation";
const VERIFICATION_CODE_INTERRUPTED =
  "The server stopped while waiting for an emailed security code";

/**
 * Runs a stopped server left unfinished. One that never clicked submit is queued again. One that
 * clicked may have reached the employer, so it finishes `unconfirmed` and is never run again.
 * One waiting on an emailed security code finishes `verification_code_timeout` so it can be retried.
 */
export function recoverInterruptedSubmitRuns(db: AppDatabase, now: Date = new Date()): void {
  db.transaction((tx) => {
    tx.update(submitRuns)
      .set({ status: "queued", startedAt: null })
      .where(eq(submitRuns.status, "running"))
      .run();
    const at = now.toISOString();

    const clicked = tx
      .select({ id: submitRuns.id, applicationId: submitRuns.applicationId })
      .from(submitRuns)
      .where(eq(submitRuns.status, "submitting"))
      .all();
    if (clicked.length > 0) {
      tx.update(submitRuns)
        .set({
          status: "finished",
          outcome: "unconfirmed",
          detail: UNCONFIRMED_AFTER_RESTART,
          finishedAt: at,
        })
        .where(
          inArray(
            submitRuns.id,
            clicked.map((row) => row.id),
          ),
        )
        .run();
      const reason: NeedsInputReason = "submit_unconfirmed";
      tx.update(applications)
        .set({ status: "needs_input", needsInputReason: reason, updatedAt: at })
        .where(
          and(
            inArray(
              applications.id,
              clicked.map((row) => row.applicationId),
            ),
            eq(applications.status, "working"),
          ),
        )
        .run();
    }

    const awaitingCode = tx
      .select({ id: submitRuns.id, applicationId: submitRuns.applicationId })
      .from(submitRuns)
      .where(eq(submitRuns.status, "awaiting_verification_code"))
      .all();
    if (awaitingCode.length > 0) {
      tx.update(submitRuns)
        .set({
          status: "finished",
          outcome: "verification_code_timeout",
          detail: VERIFICATION_CODE_INTERRUPTED,
          finishedAt: at,
        })
        .where(
          inArray(
            submitRuns.id,
            awaitingCode.map((row) => row.id),
          ),
        )
        .run();
      const reason: NeedsInputReason = "blocker_verification_code";
      tx.update(applications)
        .set({ status: "needs_input", needsInputReason: reason, updatedAt: at })
        .where(
          and(
            inArray(
              applications.id,
              awaitingCode.map((row) => row.applicationId),
            ),
            eq(applications.status, "working"),
          ),
        )
        .run();
    }
  });
}

/** Finished runs per board, by outcome, for deciding whether a board stays automatic. */
export function listBoardSubmitOutcomes(db: AppDatabase): BoardSubmitOutcomes[] {
  const rows = db
    .select({
      source: jobPostings.source,
      outcome: submitRuns.outcome,
      count: sql<number>`count(*)`,
    })
    .from(submitRuns)
    .innerJoin(applications, eq(applications.id, submitRuns.applicationId))
    .innerJoin(jobPostings, eq(jobPostings.id, applications.jobPostingId))
    .where(eq(submitRuns.status, "finished"))
    .groupBy(jobPostings.source, submitRuns.outcome)
    .all();

  const boards = new Map<string, BoardSubmitOutcomes>();
  for (const row of rows) {
    const source = SourceIdSchema.parse(row.source);
    const outcome = SubmitOutcomeSchema.parse(row.outcome);
    const board = boards.get(source) ?? {
      source,
      runs: 0,
      outcomes: Object.fromEntries(SubmitOutcomeSchema.options.map((key) => [key, 0])) as Record<
        SubmitOutcome,
        number
      >,
      captchaRate: 0,
    };
    board.outcomes[outcome] += row.count;
    board.runs += row.count;
    boards.set(source, board);
  }
  return [...boards.values()]
    .map((board) => ({ ...board, captchaRate: board.outcomes.captcha / board.runs }))
    .sort((a, b) => a.source.localeCompare(b.source));
}
