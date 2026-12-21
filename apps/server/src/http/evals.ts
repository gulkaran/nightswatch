import fs from "node:fs";
import path from "node:path";
import {
  ApplyEvalComparisonResponseSchema,
  CreateEvalComparisonRequestSchema,
  CreateEvalDatasetRequestSchema,
  EvalComparisonDetailSchema,
  EvalDashboardResponseSchema,
  EvalDatasetDetailResponseSchema,
  EvalDatasetSummarySchema,
  EvalRunDetailResponseSchema,
  EvalRunSummarySchema,
  RunEvalDatasetRequestSchema,
  VoteEvalComparisonRequestSchema,
} from "@nightswatch/shared";
import { and, eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { ServerConfig } from "../config.js";
import type { AppDatabase } from "../db/client.js";
import { evalComparisonEntries } from "../db/schema.js";
import {
  EvalConflictError,
  EvalNotFoundError,
  EvalValidationError,
  applyEvalComparisonWinner,
  buildEvalDashboard,
  createEvalDataset,
  deleteEvalDataset,
  getEvalComparisonDetail,
  getEvalDatasetDetail,
  getEvalRunDetail,
  revealEvalComparison,
  startDatasetEvalRun,
  startEvalComparison,
  voteEvalComparison,
} from "../evals/index.js";
import type { EventBus } from "../events/bus.js";
import type { AgenticProviderRunner, StructuredProviderRunner } from "../providers/index.js";
import type { FinalResumeValidator } from "../resume/index.js";
import { readJsonBody } from "./json-body.js";

export interface EvalsApiDependencies {
  db: AppDatabase;
  config: ServerConfig;
  eventBus: EventBus;
  agenticRunner?: AgenticProviderRunner;
  structuredRunner?: StructuredProviderRunner;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
}

async function readOptionalJson(c: Context): Promise<{ ok: true; data: unknown } | { ok: false }> {
  const raw = await c.req.text();
  if (raw.trim().length === 0) {
    return { ok: true, data: {} };
  }
  try {
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

function mapEvalError(c: Context, error: unknown): Response {
  if (error instanceof EvalNotFoundError) {
    return c.json({ error: error.message }, 404);
  }
  if (error instanceof EvalValidationError) {
    return c.json({ error: error.message }, 400);
  }
  if (error instanceof EvalConflictError) {
    return c.json({ error: error.message }, 409);
  }
  throw error;
}

export function mountEvalsApi(app: Hono, deps: EvalsApiDependencies): void {
  const { db, config, eventBus } = deps;
  const runnerDeps = {
    db,
    dataDir: config.dataDir,
    eventBus,
    agenticRunner: deps.agenticRunner,
    structuredRunner: deps.structuredRunner,
    tectonicBin: deps.tectonicBin,
    validateFinalTex: deps.validateFinalTex,
  };

  app.get("/api/evals/dashboard", (c) => {
    const payload = EvalDashboardResponseSchema.parse(buildEvalDashboard(db));
    return c.json(payload, 200);
  });

  app.get("/api/evals/datasets/:id", (c) => {
    const detail = getEvalDatasetDetail(db, c.req.param("id"));
    if (!detail) {
      return c.json({ error: "Eval dataset not found" }, 404);
    }
    return c.json(EvalDatasetDetailResponseSchema.parse(detail), 200);
  });

  app.post("/api/evals/datasets", async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = CreateEvalDatasetRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid eval dataset payload", issues: parsed.error.issues }, 400);
    }
    try {
      const dataset = EvalDatasetSummarySchema.parse(createEvalDataset(db, parsed.data));
      eventBus.publish({
        type: "eval.updated",
        entity: "dataset",
        id: dataset.id,
        updatedAt: dataset.updatedAt,
      });
      return c.json({ dataset }, 201);
    } catch (error) {
      return mapEvalError(c, error);
    }
  });

  app.delete("/api/evals/datasets/:id", (c) => {
    const id = c.req.param("id");
    const deleted = deleteEvalDataset(db, id);
    if (!deleted) {
      return c.json({ error: "Eval dataset not found" }, 404);
    }
    eventBus.publish({
      type: "eval.updated",
      entity: "dataset",
      id,
      updatedAt: new Date().toISOString(),
    });
    return c.body(null, 204);
  });

  app.post("/api/evals/datasets/:id/run", async (c) => {
    const body = await readOptionalJson(c);
    if (!body.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = RunEvalDatasetRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid eval run request", issues: parsed.error.issues }, 400);
    }
    try {
      const run = startDatasetEvalRun(runnerDeps, c.req.param("id"), parsed.data);
      if (!run) {
        return c.json({ error: "Eval dataset not found" }, 404);
      }
      return c.json({ run: EvalRunSummarySchema.parse(run) }, 202);
    } catch (error) {
      return mapEvalError(c, error);
    }
  });

  app.get("/api/evals/runs/:id", (c) => {
    const detail = getEvalRunDetail(db, c.req.param("id"));
    if (!detail) {
      return c.json({ error: "Eval run not found" }, 404);
    }
    return c.json(EvalRunDetailResponseSchema.parse(detail), 200);
  });

  app.post("/api/evals/comparisons", async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = CreateEvalComparisonRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid eval comparison request", issues: parsed.error.issues }, 400);
    }
    try {
      const comparison = EvalComparisonDetailSchema.parse(
        startEvalComparison(runnerDeps, parsed.data),
      );
      return c.json({ comparison }, 202);
    } catch (error) {
      return mapEvalError(c, error);
    }
  });

  app.get("/api/evals/comparisons/:id", (c) => {
    const comparison = getEvalComparisonDetail(db, c.req.param("id"));
    if (!comparison) {
      return c.json({ error: "Eval comparison not found" }, 404);
    }
    return c.json({ comparison: EvalComparisonDetailSchema.parse(comparison) }, 200);
  });

  app.get("/api/evals/comparisons/:id/entries/:entryId/resume.pdf", (c) => {
    const comparisonId = c.req.param("id");
    const entryId = c.req.param("entryId");
    const entry = db
      .select({
        blindLabel: evalComparisonEntries.blindLabel,
        pdfPath: evalComparisonEntries.pdfPath,
      })
      .from(evalComparisonEntries)
      .where(
        and(
          eq(evalComparisonEntries.comparisonId, comparisonId),
          eq(evalComparisonEntries.id, entryId),
        ),
      )
      .get();

    if (!entry?.pdfPath) {
      return c.json({ error: "Comparison entry resume PDF not found" }, 404);
    }

    const resolvedDataDir = path.resolve(config.dataDir);
    const evalsRoot = path.resolve(resolvedDataDir, "evals");
    const resolvedPdf = path.resolve(resolvedDataDir, entry.pdfPath);
    if (!resolvedPdf.startsWith(`${evalsRoot}${path.sep}`) || !fs.existsSync(resolvedPdf)) {
      return c.json({ error: "Comparison entry resume PDF not found" }, 404);
    }

    return new Response(fs.readFileSync(resolvedPdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="Contender-${entry.blindLabel}-Resume.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  });

  app.post("/api/evals/comparisons/:id/vote", async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = VoteEvalComparisonRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid vote request", issues: parsed.error.issues }, 400);
    }
    try {
      const comparison = voteEvalComparison(db, c.req.param("id"), parsed.data);
      if (!comparison) {
        return c.json({ error: "Eval comparison not found" }, 404);
      }
      eventBus.publish({
        type: "eval.updated",
        entity: "comparison",
        id: comparison.id,
        updatedAt: new Date().toISOString(),
      });
      return c.json({ comparison: EvalComparisonDetailSchema.parse(comparison) }, 200);
    } catch (error) {
      return mapEvalError(c, error);
    }
  });

  app.post("/api/evals/comparisons/:id/reveal", (c) => {
    const comparison = revealEvalComparison(db, c.req.param("id"));
    if (!comparison) {
      return c.json({ error: "Eval comparison not found" }, 404);
    }
    eventBus.publish({
      type: "eval.updated",
      entity: "comparison",
      id: comparison.id,
      updatedAt: new Date().toISOString(),
    });
    return c.json({ comparison: EvalComparisonDetailSchema.parse(comparison) }, 200);
  });

  app.post("/api/evals/comparisons/:id/apply", async (c) => {
    try {
      const result = await applyEvalComparisonWinner(runnerDeps, c.req.param("id"));
      return c.json(ApplyEvalComparisonResponseSchema.parse(result), 200);
    } catch (error) {
      return mapEvalError(c, error);
    }
  });
}
