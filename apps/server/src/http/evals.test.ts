import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ApplyEvalComparisonResponseSchema,
  EvalComparisonDetailSchema,
  EvalDashboardResponseSchema,
  EvalDatasetDetailResponseSchema,
  EvalDatasetSummarySchema,
  EvalRunDetailResponseSchema,
  EvalRunSummarySchema,
  type ResumeValidationMetrics,
  type SseEvent,
  applyResumeOps,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../config.js";
import { applications, jobPostings } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import type { AgenticProviderRunner, StructuredProviderRunner } from "../providers/index.js";
import { WORKING_RESUME_JSON_FILENAME } from "../resume/edit-mcp.js";
import type { FinalResumeValidator } from "../resume/index.js";
import { buildTestPdf } from "../resume/test-pdf.js";
import { createApp } from "./app.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-http-evals-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createEvalTestHarness(
  options: {
    scenario?: "fresh" | "onboarded" | "manual-review" | "ready-to-submit";
    structuredRunner?: StructuredProviderRunner;
    agenticRunner?: AgenticProviderRunner;
    validateFinalTex?: FinalResumeValidator;
  } = {},
) {
  const handle = openTestDatabase();
  if (options.scenario) {
    seedTestScenario(handle.db, handle.sqlite, options.scenario, { catalog: "curated" });
  }
  const eventBus = new EventBus();
  const dataDir = createTempDir();
  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 3000,
    dataDir,
    dbPath: ":memory:",
    checkpointsDir: path.join(dataDir, "checkpoints"),
    auth: { mode: "local" },
    webDistDir: path.join(dataDir, "nonexistent-web"),
    extensionId: null,
    submitUrlRewrites: [],
  };
  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus,
    structuredRunner: options.structuredRunner,
    agenticRunner: options.agenticRunner,
    tectonicBin: options.validateFinalTex ? "/usr/bin/true" : undefined,
    validateFinalTex: options.validateFinalTex,
  });
  return { app, handle, eventBus, dataDir };
}

function createKeywordMockRunner(): StructuredProviderRunner {
  return {
    async runStructured(request) {
      const keywords = [
        { keyword: "TypeScript", category: "technology", importance: "required" },
        { keyword: "Python", category: "technology", importance: "required" },
        { keyword: "React", category: "technology", importance: "required" },
        { keyword: "PostgreSQL", category: "technology", importance: "required" },
        { keyword: "OpenTelemetry", category: "technology", importance: "required" },
        { keyword: "Kafka", category: "technology", importance: "required" },
        { keyword: "SQLite", category: "technology", importance: "required" },
        { keyword: "Playwright", category: "technology", importance: "preferred" },
        { keyword: "code review", category: "practice", importance: "preferred" },
        { keyword: "design systems", category: "domain", importance: "required" },
      ];
      return {
        data: request.schema.parse({ keywords }),
        provider: request.provider,
        model: request.model ?? "gemini-4-hydrogen",
        durationMs: 85,
        retries: 0,
        rawOutput: JSON.stringify({ keywords }),
      };
    },
  };
}

function createTailorMock(): {
  agenticRunner: AgenticProviderRunner;
  validateFinalTex: FinalResumeValidator;
} {
  return {
    agenticRunner: {
      async runAgentic(request) {
        const workingPath = path.join(request.runDir, WORKING_RESUME_JSON_FILENAME);
        const doc = JSON.parse(fs.readFileSync(workingPath, "utf8"));
        const edited = applyResumeOps(doc, [
          {
            op: "update_bullet",
            bulletId: "b3",
            text: "Cut p95 checkout latency from **840ms to 190ms** using streaming SSR and SQLite local caching.",
          },
        ]);
        fs.writeFileSync(workingPath, JSON.stringify(edited, null, 2), "utf8");
        return {
          provider: request.provider,
          model: request.model ?? "gemini-4-neon",
          finalText: "- Changes: b3 | TAILOR | Highlighted latency",
          toolTrace: [],
          rawStdout: "",
          rawStderr: "",
          durationMs: 140,
          exitCode: 0,
        };
      },
    },
    validateFinalTex: async ({ runDir }) => {
      fs.writeFileSync(
        path.join(runDir, "resume.pdf"),
        buildTestPdf([[{ text: "Eval Comparison PDF", x: 72, y: 720 }]]),
      );
      const metrics: ResumeValidationMetrics = {
        ok: true,
        pageCount: 1,
        fillPct: 97.1,
        remainingHeightPt: 18,
        remainingLines: 1,
        overflowLines: 0,
        overfullBoxes: [],
        marginIssues: [],
        overlappingText: false,
        errors: [],
        hint: "1 page, 97.1% fill.",
      };
      return {
        metrics,
        attempt: {
          attempt: 1,
          ok: true,
          pageCount: 1,
          fillPct: 97.1,
          errors: [],
          durationMs: 38,
          timestamp: new Date().toISOString(),
        },
      };
    },
  };
}

describe("HTTP /api/evals/* endpoints", () => {
  it("returns populated seeded dashboard for manual-review and ready-to-submit with blind masking on CMP-001", async () => {
    const { app, handle } = createEvalTestHarness({ scenario: "manual-review" });
    try {
      const res = await app.request("/api/evals/dashboard");
      expect(res.status).toBe(200);
      const dashboard = EvalDashboardResponseSchema.parse(await res.json());

      expect(dashboard.workspace.datasetCount).toBe(3);
      expect(dashboard.workspace.runCount).toBe(5);
      expect(dashboard.workspace.overallScore).not.toBeNull();
      expect(dashboard.workspace.regressionsCount).toBe(1);

      expect(dashboard.stageCards).toHaveLength(3);
      const tailorCard = dashboard.stageCards.find((c) => c.stage === "tailor_resume");
      expect(tailorCard).toBeDefined();
      expect(tailorCard?.trend).toHaveLength(2);
      expect(tailorCard?.regressionsCount).toBe(1);
      expect(tailorCard?.implicitAcceptRate).not.toBeNull();
      expect(tailorCard?.arenaWinRate).toBe(100);

      const draftCard = dashboard.stageCards.find((c) => c.stage === "draft_answers");
      expect(draftCard).toBeDefined();
      expect(draftCard?.trend).toHaveLength(2);
      expect(draftCard?.trend[1] ?? 0).toBeGreaterThan(draftCard?.trend[0] ?? 100);
      expect(draftCard?.implicitAcceptRate).not.toBeNull();

      expect(dashboard.untestedStages.every((s) => !s.canCreateDataset)).toBe(true);
      expect(dashboard.datasets).toHaveLength(3);
      expect(dashboard.datasets[0]?.latestCaseDots).toHaveLength(4);
      expect(dashboard.recentRuns).toHaveLength(5);
      expect(dashboard.recentComparisons).toHaveLength(2);
      expect(dashboard.leaderboard.length).toBeGreaterThanOrEqual(4);
      expect(dashboard.targetOptions.some((t) => t.kind === "application")).toBe(true);
      expect(dashboard.targetOptions.some((t) => t.kind === "fixture")).toBe(true);

      const cmp1Res = await app.request("/api/evals/comparisons/cmp-seed-001");
      expect(cmp1Res.status).toBe(200);
      const cmp1 = EvalComparisonDetailSchema.parse((await cmp1Res.json()).comparison);
      expect(cmp1.blindMode).toBe(true);
      expect(cmp1.revealed).toBe(false);
      expect(cmp1.winnerEntryId).toBeNull();
      expect(cmp1.entries[0]?.provider).toBeNull();
      expect(cmp1.entries[0]?.model).toBeNull();
      expect(cmp1.entries[0]?.resumeScore).toBeNull();
      expect(cmp1.entries[0]?.score?.checks.some((c) => c.id === "no_ai_buzzwords")).toBe(true);

      const cmp2Res = await app.request("/api/evals/comparisons/cmp-seed-002");
      expect(cmp2Res.status).toBe(200);
      const cmp2 = EvalComparisonDetailSchema.parse((await cmp2Res.json()).comparison);
      expect(cmp2.revealed).toBe(true);
      expect(cmp2.winnerModel).toBe("gemini-4-neon");
      expect(cmp2.entries[0]?.resumeScore).not.toBeNull();
      expect(cmp2.entries[1]?.resumeScore).not.toBeNull();
      expect(cmp2.entries[0]?.resumeScore?.before).toBe(cmp2.entries[1]?.resumeScore?.before);
      expect(cmp2.entries[0]?.score?.checks.some((c) => c.id === "no_ai_slop_buzzwords")).toBe(
        false,
      );
    } finally {
      handle.close();
    }

    const rts = createEvalTestHarness({ scenario: "ready-to-submit" });
    try {
      const res = await rts.app.request("/api/evals/dashboard");
      expect(res.status).toBe(200);
      const dashboard = EvalDashboardResponseSchema.parse(await res.json());
      expect(dashboard.datasets).toHaveLength(3);
      expect(dashboard.recentRuns).toHaveLength(5);
      expect(dashboard.recentComparisons).toHaveLength(2);
    } finally {
      rts.handle.close();
    }
  });

  it("supports dataset CRUD, async dataset run with SSE eval.updated, and 404 checks", async () => {
    const { app, handle, eventBus } = createEvalTestHarness({
      scenario: "onboarded",
      structuredRunner: createKeywordMockRunner(),
    });
    const events: SseEvent[] = [];
    eventBus.subscribe((event) => events.push(event));

    try {
      const createRes = await app.request("/api/evals/datasets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: "extract_keywords", source: "starter" }),
      });
      expect(createRes.status).toBe(201);
      const dataset = EvalDatasetSummarySchema.parse((await createRes.json()).dataset);
      expect(dataset.code).toBe("DS-001");
      expect(dataset.caseCount).toBe(4);

      const detailRes = await app.request(`/api/evals/datasets/${dataset.id}`);
      expect(detailRes.status).toBe(200);
      const detail = EvalDatasetDetailResponseSchema.parse(await detailRes.json());
      expect(detail.cases).toHaveLength(4);

      const runRes = await app.request(`/api/evals/datasets/${dataset.id}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "agy", model: "gemini-4-hydrogen", thinkingLevel: "low" }),
      });
      expect(runRes.status).toBe(202);
      const startedRun = EvalRunSummarySchema.parse((await runRes.json()).run);

      await app.drainQueues();

      const getRunRes = await app.request(`/api/evals/runs/${startedRun.id}`);
      expect(getRunRes.status).toBe(200);
      const runDetail = EvalRunDetailResponseSchema.parse(await getRunRes.json());
      expect(runDetail.run.status).toBe("succeeded");
      expect(runDetail.cases).toHaveLength(4);
      expect(events.some((e) => e.type === "eval.updated" && e.entity === "run")).toBe(true);

      const delRes = await app.request(`/api/evals/datasets/${dataset.id}`, { method: "DELETE" });
      expect(delRes.status).toBe(204);
      expect((await app.request(`/api/evals/datasets/${dataset.id}`)).status).toBe(404);
      expect((await app.request("/api/evals/runs/nonexistent")).status).toBe(404);
      expect((await app.request("/api/evals/comparisons/nonexistent")).status).toBe(404);
    } finally {
      handle.close();
    }
  });

  it("runs blind tailor comparison, serves contender PDF, votes, reveals, applies winner, and enforces 409/400/404", async () => {
    const { agenticRunner, validateFinalTex } = createTailorMock();
    const { app, handle } = createEvalTestHarness({
      scenario: "manual-review",
      agenticRunner,
      validateFinalTex,
    });

    try {
      const createRes = await app.request("/api/evals/comparisons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "tailor_resume",
          applicationId: "app-notion-staff-pe",
          blindMode: true,
          contenders: [
            { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" },
            { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "high" },
          ],
        }),
      });
      expect(createRes.status).toBe(202);
      const created = EvalComparisonDetailSchema.parse((await createRes.json()).comparison);

      await app.drainQueues();

      const getRes = await app.request(`/api/evals/comparisons/${created.id}`);
      expect(getRes.status).toBe(200);
      const detail = EvalComparisonDetailSchema.parse((await getRes.json()).comparison);
      expect(detail.status).toBe("succeeded");
      expect(detail.revealed).toBe(false);
      expect(detail.entries[0]?.model).toBeNull();
      expect(detail.entries[0]?.resumeScore).not.toBeNull();
      expect(detail.entries[1]?.resumeScore).not.toBeNull();

      const entryId = detail.entries[0]?.id ?? "";
      expect(entryId).not.toBe("");
      const pdfRes = await app.request(
        `/api/evals/comparisons/${created.id}/entries/${entryId}/resume.pdf`,
      );
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
      const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
      expect(Buffer.from(pdfBytes).toString("latin1")).toContain("%PDF-");

      expect(
        (await app.request(`/api/evals/comparisons/${created.id}/entries/missing-entry/resume.pdf`))
          .status,
      ).toBe(404);

      expect(
        (await app.request(`/api/evals/comparisons/${created.id}/apply`, { method: "POST" }))
          .status,
      ).toBe(409);

      expect(
        (
          await app.request(`/api/evals/comparisons/${created.id}/vote`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ winnerEntryId: "wrong-entry" }),
          })
        ).status,
      ).toBe(400);

      const revealRes = await app.request(`/api/evals/comparisons/${created.id}/reveal`, {
        method: "POST",
      });
      expect(revealRes.status).toBe(200);
      const revealed = EvalComparisonDetailSchema.parse((await revealRes.json()).comparison);
      expect(revealed.revealed).toBe(true);
      expect(revealed.entries[0]?.model).not.toBeNull();

      const voteRes = await app.request(`/api/evals/comparisons/${created.id}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ winnerEntryId: entryId, notes: "Best diff" }),
      });
      expect(voteRes.status).toBe(200);
      const voted = EvalComparisonDetailSchema.parse((await voteRes.json()).comparison);
      expect(voted.winnerEntryId).toBe(entryId);

      const applyRes = await app.request(`/api/evals/comparisons/${created.id}/apply`, {
        method: "POST",
      });
      expect(applyRes.status).toBe(200);
      const applied = ApplyEvalComparisonResponseSchema.parse(await applyRes.json());
      expect(applied.applicationId).toBe("app-notion-staff-pe");
      expect(applied.comparison.appliedAt).not.toBeNull();

      handle.db
        .update(applications)
        .set({ status: "submitted" })
        .where(eq(applications.id, "app-notion-staff-pe"))
        .run();
      expect(
        (await app.request(`/api/evals/comparisons/${created.id}/apply`, { method: "POST" }))
          .status,
      ).toBe(409);

      const fixtureCmpRes = await app.request("/api/evals/comparisons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "tailor_resume",
          starterFixtureId: "starter-tailor-fintech-infra",
          blindMode: true,
          contenders: [
            { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" },
            { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "medium" },
          ],
        }),
      });
      expect(fixtureCmpRes.status).toBe(202);
      const fixtureCmp = EvalComparisonDetailSchema.parse((await fixtureCmpRes.json()).comparison);
      await app.drainQueues();
      const fixtureDone = EvalComparisonDetailSchema.parse(
        (await (await app.request(`/api/evals/comparisons/${fixtureCmp.id}`)).json()).comparison,
      );
      expect(fixtureDone.status).toBe("succeeded");
      expect(fixtureDone.entries[0]?.resumeScore).toBeNull();
    } finally {
      handle.close();
    }
  });

  it("extracts keywords via LLM before tailoring when POST /api/evals/comparisons targets an application with empty keywordSpansJson", async () => {
    let extractionCalls = 0;
    const structuredRunner: StructuredProviderRunner = {
      async runStructured(request) {
        extractionCalls += 1;
        const keywords = [
          {
            keyword: "collaborative document editors",
            category: "domain",
            importance: "required",
          },
          {
            keyword: "TypeScript state engines",
            category: "technology",
            importance: "required",
          },
        ];
        return {
          data: request.schema.parse({ keywords }),
          provider: request.provider,
          model: request.model ?? "gemini-4-hydrogen",
          durationMs: 60,
          retries: 0,
          rawOutput: JSON.stringify({ keywords }),
        };
      },
    };
    const { agenticRunner, validateFinalTex } = createTailorMock();
    const { app, handle } = createEvalTestHarness({
      scenario: "manual-review",
      structuredRunner,
      agenticRunner,
      validateFinalTex,
    });

    try {
      const appRow = handle.db
        .select({ jobPostingId: applications.jobPostingId })
        .from(applications)
        .where(eq(applications.id, "app-notion-staff-pe"))
        .get();
      expect(appRow).toBeDefined();
      if (!appRow) return;

      handle.db
        .update(jobPostings)
        .set({ keywordSpansJson: "[]" })
        .where(eq(jobPostings.id, appRow.jobPostingId))
        .run();

      const createRes = await app.request("/api/evals/comparisons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "tailor_resume",
          applicationId: "app-notion-staff-pe",
          blindMode: false,
          contenders: [
            { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" },
            { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "high" },
          ],
        }),
      });
      expect(createRes.status).toBe(202);
      const created = EvalComparisonDetailSchema.parse((await createRes.json()).comparison);

      await app.drainQueues();

      const detailRes = await app.request(`/api/evals/comparisons/${created.id}`);
      expect(detailRes.status).toBe(200);
      const detail = EvalComparisonDetailSchema.parse((await detailRes.json()).comparison);
      expect(detail.status).toBe("succeeded");
      expect(detail.entries).toHaveLength(2);
      expect(detail.entries.every((entry) => entry.status === "succeeded")).toBe(true);
      expect(extractionCalls).toBe(1);

      const postingAfter = handle.db
        .select({ keywordSpansJson: jobPostings.keywordSpansJson })
        .from(jobPostings)
        .where(eq(jobPostings.id, appRow.jobPostingId))
        .get();
      expect(postingAfter?.keywordSpansJson).toBe("[]");
    } finally {
      handle.close();
    }
  });

  it("computes resumeScore for application-backed tailor_resume dataset runs", async () => {
    const { agenticRunner, validateFinalTex } = createTailorMock();
    const { app, handle } = createEvalTestHarness({
      scenario: "manual-review",
      agenticRunner,
      validateFinalTex,
    });

    try {
      const createRes = await app.request("/api/evals/datasets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "tailor_resume",
          source: "applications",
          applicationIds: ["app-notion-staff-pe"],
        }),
      });
      expect(createRes.status).toBe(201);
      const dataset = EvalDatasetSummarySchema.parse((await createRes.json()).dataset);

      const runRes = await app.request(`/api/evals/datasets/${dataset.id}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" }),
      });
      expect(runRes.status).toBe(202);
      const startedRun = EvalRunSummarySchema.parse((await runRes.json()).run);

      await app.drainQueues();

      const detailRes = await app.request(`/api/evals/runs/${startedRun.id}`);
      expect(detailRes.status).toBe(200);
      const runDetail = EvalRunDetailResponseSchema.parse(await detailRes.json());
      expect(runDetail.run.status).toBe("succeeded");
      expect(runDetail.cases).toHaveLength(1);
      expect(runDetail.cases[0]?.resumeScore).not.toBeNull();
    } finally {
      handle.close();
    }
  });
});
