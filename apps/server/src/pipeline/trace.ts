import crypto from "node:crypto";
import type { CliProvider, PipelineStage } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { traceSteps } from "../db/schema.js";

type FinishedStatus = "succeeded" | "failed" | "skipped";

function makeStepId(): string {
  return `step-${crypto.randomUUID().slice(0, 12)}`;
}

/** Writes one finished trace step. */
export function recordTraceStep(
  db: AppDatabase,
  input: {
    applicationId: string;
    stage: PipelineStage;
    status: FinishedStatus;
    provider?: CliProvider | null;
    model?: string | null;
    durationMs: number;
    retries?: number;
    error?: string | null;
    startedAt: string;
    finishedAt: string;
  },
): void {
  db.insert(traceSteps)
    .values({
      id: makeStepId(),
      applicationId: input.applicationId,
      stage: input.stage,
      status: input.status,
      provider: input.provider ?? null,
      model: input.model ?? null,
      durationMs: Math.max(0, Math.round(input.durationMs)),
      retries: input.retries ?? 0,
      error: input.error ?? null,
      startedAt: input.startedAt,
      finishedAt: input.finishedAt,
    })
    .run();
}

export interface RunningTraceStep {
  finish(result: {
    status: FinishedStatus;
    provider?: CliProvider | null;
    model?: string | null;
    retries?: number;
    error?: string | null;
  }): void;
}

/** Writes a running trace step, so the Working view shows the stage while it runs. */
export function startTraceStep(
  db: AppDatabase,
  input: {
    applicationId: string;
    stage: PipelineStage;
    provider?: CliProvider | null;
    model?: string | null;
  },
): RunningTraceStep {
  const id = makeStepId();
  const startedAt = new Date().toISOString();
  const startedMs = performance.now();
  db.insert(traceSteps)
    .values({
      id,
      applicationId: input.applicationId,
      stage: input.stage,
      status: "running",
      provider: input.provider ?? null,
      model: input.model ?? null,
      durationMs: 0,
      retries: 0,
      error: null,
      startedAt,
      finishedAt: null,
    })
    .run();
  return {
    finish(result) {
      db.update(traceSteps)
        .set({
          status: result.status,
          ...(result.provider !== undefined ? { provider: result.provider } : {}),
          ...(result.model !== undefined ? { model: result.model } : {}),
          durationMs: Math.max(0, Math.round(performance.now() - startedMs)),
          retries: result.retries ?? 0,
          error: result.error ?? null,
          finishedAt: new Date().toISOString(),
        })
        .where(eq(traceSteps.id, id))
        .run();
    },
  };
}
