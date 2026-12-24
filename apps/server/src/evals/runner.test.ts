import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type ResumeValidationMetrics, type SseEvent, applyResumeOps } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { runEvalCli } from "../cli/eval.js";
import { listApplicationFields, updateFieldAnswerByUser } from "../db/fields-repo.js";
import {
  applicationFields,
  applications,
  companyBriefs,
  evalComparisons,
  evalDatasetCases,
  evalRuns,
  jobPostings,
  resumeChatTurns,
  tailoredResumes,
} from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { draftAnswers } from "../prepare/draft-answers.js";
import type { AgenticProviderRunner, StructuredProviderRunner } from "../providers/index.js";
import { WORKING_RESUME_JSON_FILENAME } from "../resume/edit-mcp.js";
import type { FinalResumeValidator } from "../resume/index.js";
import { buildTestPdf } from "../resume/test-pdf.js";
import { upsertStageModelRoute, upsertStagePrompt } from "../settings/index.js";
import {
  EvalCaseFixtureSchema,
  EvalConflictError,
  applyEvalComparisonWinner,
  buildEvalDashboard,
  createEvalDataset,
  failInterruptedEvalWork,
  getEvalComparisonDetail,
  getEvalRunDetail,
  startDatasetEvalRun,
  startEvalComparison,
  voteEvalComparison,
  waitForActiveEvalTasks,
} from "./index.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-eval-runner-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await waitForActiveEvalTasks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createDraftMockRunner(mode: "clean" | "sloppy"): StructuredProviderRunner {
  return {
    async runStructured(request) {
      const answers = [
        {
          key: "why_ramp",
          answer: "value",
          kind: "text",
          text:
            mode === "clean"
              ? "Ramp's focus on dense financial tables matches the frontend latency problems I like solving. At Northstar Cloud I cut p95 checkout latency from 840ms to 190ms through local caching."
              : "I'm thrilled to apply — it is crucial to leverage vibrant design systems, not just for speed but to showcase 450K users, 62% fewer bugs, and 99.99% uptime.",
        },
        { key: "react_proficiency", answer: "value", kind: "choice", optionIds: ["advanced"] },
        {
          key: "perf_bottleneck",
          answer: "value",
          kind: "text",
          text: "On TraceLens I moved span indexing into an incremental worker and virtualized row rendering so frame budgets stayed under 16ms.",
        },
        { key: "ts_rubric", answer: "value", kind: "choice", optionIds: ["3"] },
        { key: "hear_about", answer: "value", kind: "choice", optionIds: ["direct"] },
        {
          key: "why_lattice",
          answer: "value",
          kind: "text",
          text: "Lattice's performance review tools combine complex GraphQL permissions with crisp React interfaces, which fits my enterprise reporting work at Meridian Labs.",
        },
        { key: "attention_check", answer: "value", kind: "text", text: "blue" },
        {
          key: "why_cloudflare",
          answer: "value",
          kind: "text",
          text: "Debugging edge workloads requires fast OpenTelemetry ingestion and responsive trace viewers. I built TraceLens to inspect 250K spans/min cleanly.",
        },
        { key: "otel_scale", answer: "value", kind: "choice", optionIds: ["high"] },
        {
          key: "ramp-senior-fe-why",
          answer: "value",
          kind: "text",
          text: "Ramp builds fast financial tables in React, which aligns with my checkout latency work at Northstar Cloud.",
        },
        {
          key: "ramp-senior-fe-start",
          answer: "value",
          kind: "text",
          text: "2 weeks from offer acceptance",
        },
        {
          key: "ramp-senior-fe-salary",
          answer: "value",
          kind: "text",
          text: "$240,000 base",
        },
      ];
      const prosePayload = {
        answers: answers
          .filter(
            (item): item is { key: string; answer: "value"; kind: "text"; text: string } =>
              "text" in item && typeof item.text === "string",
          )
          .map(({ key, text }) => ({ key, text })),
      };
      const payload =
        request.userPrompt.includes("## Questions to write") ||
        request.userPrompt.includes("## Draft answers to humanize")
          ? prosePayload
          : { answers };
      return {
        data: request.schema.parse(payload),
        provider: request.provider,
        model: request.model ?? "gpt-6.2-sol",
        durationMs: 120,
        retries: 0,
        rawOutput: JSON.stringify(payload),
      };
    },
  };
}

function createTailorMockDeps(): {
  agenticRunner: AgenticProviderRunner;
  validateFinalTex: FinalResumeValidator;
} {
  const agenticRunner: AgenticProviderRunner = {
    async runAgentic(request) {
      const workingPath = path.join(request.runDir, WORKING_RESUME_JSON_FILENAME);
      const current = JSON.parse(fs.readFileSync(workingPath, "utf8"));
      const edited = applyResumeOps(current, [
        {
          op: "update_bullet",
          bulletId: "b1",
          text: "Led TypeScript collaborative architecture and developer console serving **450K weekly active engineers**.",
        },
        {
          op: "update_bullet",
          bulletId: "b3",
          text: "Cut p95 checkout latency from **840ms to 190ms** using streaming SSR and offline SQLite caching.",
        },
      ]);
      fs.writeFileSync(workingPath, JSON.stringify(edited, null, 2), "utf8");
      return {
        provider: request.provider,
        model: request.model ?? "gemini-4-neon",
        finalText:
          "- Changes: b1 | TAILOR | Emphasized TypeScript collaborative architecture\n- Skipped hard skills: none",
        toolTrace: [],
        rawStdout: "",
        rawStderr: "",
        durationMs: 250,
        exitCode: 0,
      };
    },
  };

  const validateFinalTex: FinalResumeValidator = async ({ runDir }) => {
    const pdfPath = path.join(runDir, "resume.pdf");
    fs.writeFileSync(
      pdfPath,
      buildTestPdf([[{ text: "Tailored Resume Eval Winner", x: 72, y: 720 }]]),
    );
    const metrics: ResumeValidationMetrics = {
      ok: true,
      pageCount: 1,
      fillPct: 97.5,
      remainingHeightPt: 16,
      remainingLines: 1,
      overflowLines: 0,
      overfullBoxes: [],
      marginIssues: [],
      overlappingText: false,
      errors: [],
      hint: "1 page, 97.5% fill.",
    };
    return {
      metrics,
      attempt: {
        attempt: 1,
        ok: true,
        pageCount: 1,
        fillPct: 97.5,
        errors: [],
        durationMs: 42,
        timestamp: new Date().toISOString(),
      },
    };
  };

  return { agenticRunner, validateFinalTex };
}

describe("eval runner: dataset execution and regression detection", () => {
  it("runs a draft_answers dataset in isolation without mutating live application fields and detects regressions on a worse second run", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "manual-review", { catalog: "curated" });
    const dataDir = createTempDir();
    const eventBus = new EventBus();
    const events: SseEvent[] = [];
    eventBus.subscribe((event) => events.push(event));

    const fieldsBefore = listApplicationFields(handle.db, "app-ramp-senior-fe");

    const dataset = createEvalDataset(handle.db, {
      stage: "draft_answers",
      source: "starter",
      name: "Isolated Draft Suite",
    });
    expect(dataset.code).toBe("DS-004");
    expect(dataset.caseCount).toBe(4);

    const run1 = startDatasetEvalRun(
      {
        db: handle.db,
        dataDir,
        eventBus,
        structuredRunner: createDraftMockRunner("clean"),
      },
      dataset.id,
      { provider: "codex", model: "gpt-6.2-sol", thinkingLevel: "medium" },
    );
    expect(run1).not.toBeNull();
    if (!run1) return;
    await waitForActiveEvalTasks();

    const run1Detail = getEvalRunDetail(handle.db, run1.id);
    expect(run1Detail?.run.status).toBe("succeeded");
    expect(run1Detail?.run.passedCount).toBe(4);
    expect(run1Detail?.run.regressionsCount).toBe(0);
    expect(events.some((e) => e.type === "eval.updated" && e.entity === "run")).toBe(true);

    expect(listApplicationFields(handle.db, "app-ramp-senior-fe")).toEqual(fieldsBefore);

    const run2 = startDatasetEvalRun(
      {
        db: handle.db,
        dataDir,
        eventBus,
        structuredRunner: createDraftMockRunner("sloppy"),
      },
      dataset.id,
      { provider: "agy", model: "gemini-4-hydrogen", thinkingLevel: "low" },
    );
    expect(run2).not.toBeNull();
    if (!run2) return;
    await waitForActiveEvalTasks();

    const run2Detail = getEvalRunDetail(handle.db, run2.id);
    expect(run2Detail?.run.status).toBe("succeeded");
    expect(run2Detail?.run.passedCount).toBe(3);
    expect(run2Detail?.run.regressionsCount).toBe(1);
    expect(run2Detail?.cases.filter((c) => c.regressed)).toHaveLength(1);

    handle.close();
  });

  it("snapshots real workspace applications into a dataset and marks interrupted work failed on recovery", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "manual-review", { catalog: "curated" });

    const dataset = createEvalDataset(handle.db, {
      stage: "draft_answers",
      source: "applications",
      applicationIds: ["app-ramp-senior-fe"],
      name: "Ramp Snapshot Suite",
    });
    expect(dataset.caseCount).toBe(1);

    const now = new Date().toISOString();
    handle.db
      .insert(evalRuns)
      .values({
        id: "evr-stuck",
        runCode: "EVR-9999",
        datasetId: dataset.id,
        datasetVersion: 1,
        stage: "draft_answers",
        status: "running",
        provider: "codex",
        model: "gpt-6.2-sol",
        thinkingLevel: "medium",
        promptHash: "abc123456789",
        promptLabel: "Default",
        promptText: "prompt",
        startedAt: now,
      })
      .run();

    failInterruptedEvalWork(handle.db);

    const stuck = handle.db.select().from(evalRuns).where(eq(evalRuns.id, "evr-stuck")).get();
    expect(stuck?.status).toBe("failed");
    expect(stuck?.error).toContain("restarted");

    const seeded = handle.db.select().from(evalRuns).where(eq(evalRuns.id, "evr-seed-0001")).get();
    expect(seeded?.status).toBe("succeeded");

    handle.close();
  });
});

describe("eval runner: blind comparison, voting, revealing, and applying winner", () => {
  it("masks contenders in blind mode, reveals on vote, and applies winning resume PDF + telemetry to live application", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "manual-review", { catalog: "curated" });
    const dataDir = createTempDir();
    const eventBus = new EventBus();
    const events: SseEvent[] = [];
    eventBus.subscribe((event) => events.push(event));
    const { agenticRunner, validateFinalTex } = createTailorMockDeps();

    const turnsBefore = handle.db
      .select()
      .from(resumeChatTurns)
      .where(eq(resumeChatTurns.applicationId, "app-notion-staff-pe"))
      .all();
    expect(turnsBefore.length).toBe(2);

    const started = startEvalComparison(
      {
        db: handle.db,
        dataDir,
        eventBus,
        agenticRunner,
        validateFinalTex,
        tectonicBin: "/usr/bin/true",
      },
      {
        stage: "tailor_resume",
        applicationId: "app-notion-staff-pe",
        blindMode: true,
        contenders: [
          { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" },
          { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "high" },
        ],
      },
    );
    await waitForActiveEvalTasks();

    const blinded = getEvalComparisonDetail(handle.db, started.id);
    expect(blinded).not.toBeNull();
    if (!blinded) return;
    expect(blinded.status).toBe("succeeded");
    expect(blinded.revealed).toBe(false);
    expect(blinded.entries).toHaveLength(2);
    for (const entry of blinded.entries) {
      expect(entry.provider).toBeNull();
      expect(entry.model).toBeNull();
      expect(entry.thinkingLevel).toBeNull();
      expect(entry.promptLabel).toBeNull();
      expect(entry.hasPdf).toBe(true);
      expect(entry.score?.passed).toBe(true);
    }

    await expect(
      applyEvalComparisonWinner({ db: handle.db, dataDir, eventBus }, started.id),
    ).rejects.toBeInstanceOf(EvalConflictError);

    const chosenEntryId = blinded.entries[0]?.id ?? "";
    expect(chosenEntryId).not.toBe("");
    const voted = voteEvalComparison(handle.db, started.id, {
      winnerEntryId: chosenEntryId,
      notes: "Cleaner latency bullet",
    });
    expect(voted).not.toBeNull();
    if (!voted) return;
    expect(voted.revealed).toBe(true);
    expect(voted.winnerEntryId).toBe(chosenEntryId);
    expect(voted.winnerModel).not.toBeNull();
    expect(voted.entries[0]?.provider).not.toBeNull();

    const applied = await applyEvalComparisonWinner(
      { db: handle.db, dataDir, eventBus },
      started.id,
    );
    expect(applied.applicationId).toBe("app-notion-staff-pe");
    expect(applied.appliedStage).toBe("tailor_resume");
    expect(applied.comparison.appliedAt).not.toBeNull();

    const updatedResume = handle.db
      .select()
      .from(tailoredResumes)
      .where(eq(tailoredResumes.applicationId, "app-notion-staff-pe"))
      .get();
    expect(updatedResume?.pdfPath).toBeTruthy();
    expect(updatedResume?.pdfPath ? fs.existsSync(updatedResume.pdfPath) : false).toBe(true);
    expect(updatedResume?.model).toBe(voted.winnerModel);
    expect(updatedResume?.promptHash).toMatch(/^[0-9a-f]{12}$/);

    const turnsAfter = handle.db
      .select()
      .from(resumeChatTurns)
      .where(eq(resumeChatTurns.applicationId, "app-notion-staff-pe"))
      .all();
    expect(turnsAfter).toHaveLength(0);
    expect(
      events.some(
        (e) => e.type === "application.updated" && e.applicationId === "app-notion-staff-pe",
      ),
    ).toBe(true);

    handle.db
      .update(applications)
      .set({ status: "submitted" })
      .where(eq(applications.id, "app-notion-staff-pe"))
      .run();
    await expect(
      applyEvalComparisonWinner({ db: handle.db, dataDir, eventBus }, started.id),
    ).rejects.toBeInstanceOf(EvalConflictError);

    handle.close();
  });

  it("rejects applying a fixture-only comparison with EvalConflictError", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "onboarded", { catalog: "curated" });
    const dataDir = createTempDir();

    const started = startEvalComparison(
      { db: handle.db, dataDir, structuredRunner: createDraftMockRunner("clean") },
      {
        stage: "draft_answers",
        starterFixtureId: "starter-draft-fintech-why",
        blindMode: true,
        contenders: [
          { provider: "codex", model: "gpt-6.2-sol", thinkingLevel: "medium" },
          { provider: "claude", model: "claude-sonnet-5-5", thinkingLevel: "medium" },
        ],
      },
    );
    await waitForActiveEvalTasks();

    const detail = getEvalComparisonDetail(handle.db, started.id);
    expect(detail).not.toBeNull();
    if (!detail) return;
    const row = handle.db
      .select()
      .from(evalComparisons)
      .where(eq(evalComparisons.id, started.id))
      .get();
    expect(row?.datasetCaseId).toBeNull();
    expect(detail.status).toBe("succeeded");

    const firstEntryId = detail.entries[0]?.id ?? "";
    expect(firstEntryId).not.toBe("");
    voteEvalComparison(handle.db, started.id, { winnerEntryId: firstEntryId });
    await expect(
      applyEvalComparisonWinner({ db: handle.db, dataDir }, started.id),
    ).rejects.toBeInstanceOf(EvalConflictError);

    handle.close();
  });
});

describe("eval runner: LLM keyword extraction before tailor_resume evals", () => {
  function getPostingIdForApp(
    db: ReturnType<typeof openTestDatabase>["db"],
    applicationId: string,
  ) {
    const row = db
      .select({ jobPostingId: applications.jobPostingId })
      .from(applications)
      .where(eq(applications.id, applicationId))
      .get();
    if (!row) {
      throw new Error(`Missing seeded application ${applicationId}`);
    }
    return row.jobPostingId;
  }

  function createSpyKeywordRunner(
    keywords: Array<{
      keyword: string;
      category: "technology" | "practice" | "competency" | "qualification" | "domain";
      importance: "required" | "preferred" | "implied";
    }>,
  ) {
    const calls: Array<{
      provider: string;
      model: string | undefined;
      thinkingLevel: string | undefined;
      systemPrompt: string;
      userPrompt: string;
    }> = [];
    const structuredRunner: StructuredProviderRunner = {
      async runStructured(request) {
        calls.push({
          provider: request.provider,
          model: request.model,
          thinkingLevel: request.thinkingLevel,
          systemPrompt: request.systemPrompt,
          userPrompt: request.userPrompt,
        });
        return {
          data: request.schema.parse({ keywords }),
          provider: request.provider,
          model: request.model ?? "gpt-6.2-sol",
          durationMs: 75,
          retries: 0,
          rawOutput: JSON.stringify({ keywords }),
        };
      },
    };
    return { structuredRunner, calls };
  }

  function createSpyTailorDeps(onEdit?: (userPrompt: string) => void) {
    const base = createTailorMockDeps();
    const userPrompts: string[] = [];
    const agenticRunner: AgenticProviderRunner = {
      async runAgentic(request) {
        userPrompts.push(request.userPrompt);
        onEdit?.(request.userPrompt);
        const workingPath = path.join(request.runDir, WORKING_RESUME_JSON_FILENAME);
        const current = JSON.parse(fs.readFileSync(workingPath, "utf8"));
        const edited = applyResumeOps(current, [
          {
            op: "update_bullet",
            bulletId: "b1",
            text: "Led TypeScript state engines and collaborative document editors serving **450K weekly active engineers**.",
          },
          {
            op: "update_bullet",
            bulletId: "b3",
            text: "Cut p95 latency from **840ms to 190ms** across offline-capable workspace views using SQLite local caching.",
          },
        ]);
        fs.writeFileSync(workingPath, JSON.stringify(edited, null, 2), "utf8");
        return {
          provider: request.provider,
          model: request.model ?? "gemini-4-neon",
          finalText:
            "- Changes: b1 | TAILOR | Added collaborative document editors and TypeScript state engines",
          toolTrace: [],
          rawStdout: "",
          rawStderr: "",
          durationMs: 180,
          exitCode: 0,
        };
      },
    };
    return { agenticRunner, validateFinalTex: base.validateFinalTex, userPrompts };
  }

  it("extracts keywords once via configured extract_keywords route when keywordSpansJson is empty or programmatic-only, without mutating job_postings", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "manual-review", { catalog: "curated" });
    const dataDir = createTempDir();
    const postingId = getPostingIdForApp(handle.db, "app-notion-staff-pe");

    upsertStageModelRoute(handle.db, "extract_keywords", {
      provider: "codex",
      model: "gpt-6.2-sol",
      thinkingLevel: "low",
    });
    upsertStagePrompt(handle.db, "extract_keywords", "Custom eval keyword extraction prompt");

    const extracted = [
      {
        keyword: "collaborative document editors",
        category: "domain" as const,
        importance: "required" as const,
      },
      {
        keyword: "TypeScript state engines",
        category: "technology" as const,
        importance: "required" as const,
      },
      {
        keyword: "offline-capable workspace views",
        category: "domain" as const,
        importance: "preferred" as const,
      },
    ];

    const programmaticOnlyJson = JSON.stringify([
      {
        id: "kw-prog-1",
        text: "TypeScript",
        kind: "programmatic",
        category: "technology",
        importance: "required",
        startOffset: 97,
        endOffset: 107,
      },
    ]);

    for (const initialSpansJson of ["[]", programmaticOnlyJson]) {
      handle.db
        .update(jobPostings)
        .set({ keywordSpansJson: initialSpansJson })
        .where(eq(jobPostings.id, postingId))
        .run();

      const { structuredRunner, calls } = createSpyKeywordRunner(extracted);
      const { agenticRunner, validateFinalTex, userPrompts } = createSpyTailorDeps();

      const started = startEvalComparison(
        {
          db: handle.db,
          dataDir,
          structuredRunner,
          agenticRunner,
          validateFinalTex,
          tectonicBin: "/usr/bin/true",
        },
        {
          stage: "tailor_resume",
          applicationId: "app-notion-staff-pe",
          blindMode: false,
          contenders: [
            { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" },
            { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "high" },
          ],
        },
      );
      await waitForActiveEvalTasks();

      const detail = getEvalComparisonDetail(handle.db, started.id);
      expect(detail?.status).toBe("succeeded");
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        provider: "codex",
        model: "gpt-6.2-sol",
        thinkingLevel: "low",
        systemPrompt: "Custom eval keyword extraction prompt",
      });

      expect(userPrompts).toHaveLength(2);
      for (const prompt of userPrompts) {
        expect(prompt).toContain("collaborative document editors");
        expect(prompt).toContain("TypeScript state engines");
        expect(prompt).toContain("offline-capable workspace views");
      }

      for (const entry of detail?.entries ?? []) {
        expect(entry.status).toBe("succeeded");
        expect(entry.score?.summaryMetrics.keywordsAdded).toBe(3);
        const kwCheck = entry.score?.checks.find((c) => c.id === "keyword_coverage_gain");
        expect(kwCheck?.passed).toBe(true);
        expect(kwCheck?.detail).toContain("0/3 -> 3/3");
      }

      const postingAfter = handle.db
        .select({ keywordSpansJson: jobPostings.keywordSpansJson })
        .from(jobPostings)
        .where(eq(jobPostings.id, postingId))
        .get();
      expect(postingAfter?.keywordSpansJson).toBe(initialSpansJson);
    }

    handle.close();
  });

  it("marks all comparison entries and the comparison failed when keyword extraction fails", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "manual-review", { catalog: "curated" });
    const dataDir = createTempDir();
    const postingId = getPostingIdForApp(handle.db, "app-notion-staff-pe");
    handle.db
      .update(jobPostings)
      .set({ keywordSpansJson: "[]" })
      .where(eq(jobPostings.id, postingId))
      .run();

    const failingStructuredRunner: StructuredProviderRunner = {
      async runStructured() {
        throw new Error("extract_keywords backend unavailable");
      },
    };
    const { agenticRunner, validateFinalTex, userPrompts } = createSpyTailorDeps();

    const started = startEvalComparison(
      {
        db: handle.db,
        dataDir,
        structuredRunner: failingStructuredRunner,
        agenticRunner,
        validateFinalTex,
        tectonicBin: "/usr/bin/true",
      },
      {
        stage: "tailor_resume",
        applicationId: "app-notion-staff-pe",
        blindMode: false,
        contenders: [
          { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" },
          { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "high" },
        ],
      },
    );
    await waitForActiveEvalTasks();

    const detail = getEvalComparisonDetail(handle.db, started.id);
    expect(detail?.status).toBe("failed");
    expect(detail?.finishedAt).not.toBeNull();
    expect(detail?.entries).toHaveLength(2);
    for (const entry of detail?.entries ?? []) {
      expect(entry.status).toBe("failed");
      expect(entry.error).toContain("extract_keywords backend unavailable");
    }
    expect(userPrompts).toHaveLength(0);

    handle.close();
  });

  it("makes zero structuredRunner calls when the application already has extracted keyword spans", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "manual-review", { catalog: "curated" });
    const dataDir = createTempDir();

    const { structuredRunner, calls } = createSpyKeywordRunner([]);
    const { agenticRunner, validateFinalTex } = createSpyTailorDeps();

    const started = startEvalComparison(
      {
        db: handle.db,
        dataDir,
        structuredRunner,
        agenticRunner,
        validateFinalTex,
        tectonicBin: "/usr/bin/true",
      },
      {
        stage: "tailor_resume",
        applicationId: "app-notion-staff-pe",
        blindMode: false,
        contenders: [
          { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" },
          { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "high" },
        ],
      },
    );
    await waitForActiveEvalTasks();

    const detail = getEvalComparisonDetail(handle.db, started.id);
    expect(detail?.status).toBe("succeeded");
    expect(calls).toHaveLength(0);

    handle.close();
  });

  it("extracts keywords once on the first dataset run, persists them to eval_dataset_cases without mutating job_postings, and reuses them on subsequent runs", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "manual-review", { catalog: "curated" });
    const dataDir = createTempDir();
    const postingId = getPostingIdForApp(handle.db, "app-notion-staff-pe");

    handle.db
      .update(jobPostings)
      .set({ keywordSpansJson: "[]" })
      .where(eq(jobPostings.id, postingId))
      .run();

    const dataset = createEvalDataset(handle.db, {
      stage: "tailor_resume",
      source: "applications",
      applicationIds: ["app-notion-staff-pe"],
      name: "Unextracted Tailor Dataset",
    });

    const casesBefore = handle.db
      .select()
      .from(evalDatasetCases)
      .where(eq(evalDatasetCases.datasetId, dataset.id))
      .all();
    expect(casesBefore).toHaveLength(1);
    const initialFixture = EvalCaseFixtureSchema.parse(
      JSON.parse(casesBefore[0]?.fixtureJson ?? "{}"),
    );
    expect(initialFixture.stage).toBe("tailor_resume");
    if (initialFixture.stage === "tailor_resume") {
      expect(initialFixture.keywords).toEqual([]);
    }

    const { structuredRunner, calls } = createSpyKeywordRunner([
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
    ]);
    const { agenticRunner, validateFinalTex, userPrompts } = createSpyTailorDeps();

    const run1 = startDatasetEvalRun(
      {
        db: handle.db,
        dataDir,
        structuredRunner,
        agenticRunner,
        validateFinalTex,
        tectonicBin: "/usr/bin/true",
      },
      dataset.id,
      { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" },
    );
    expect(run1).not.toBeNull();
    if (!run1) return;
    await waitForActiveEvalTasks();

    const run1Detail = getEvalRunDetail(handle.db, run1.id);
    expect(run1Detail?.run.status).toBe("succeeded");
    expect(calls).toHaveLength(1);
    expect(userPrompts).toHaveLength(1);
    expect(userPrompts[0]).toContain("collaborative document editors");
    expect(userPrompts[0]).toContain("TypeScript state engines");

    const casesAfterRun1 = handle.db
      .select()
      .from(evalDatasetCases)
      .where(eq(evalDatasetCases.datasetId, dataset.id))
      .all();
    const persistedFixture = EvalCaseFixtureSchema.parse(
      JSON.parse(casesAfterRun1[0]?.fixtureJson ?? "{}"),
    );
    expect(persistedFixture.stage).toBe("tailor_resume");
    if (persistedFixture.stage === "tailor_resume") {
      expect(persistedFixture.keywords.map((kw) => kw.keyword)).toEqual([
        "collaborative document editors",
        "TypeScript state engines",
      ]);
    }

    const postingAfterRun1 = handle.db
      .select({ keywordSpansJson: jobPostings.keywordSpansJson })
      .from(jobPostings)
      .where(eq(jobPostings.id, postingId))
      .get();
    expect(postingAfterRun1?.keywordSpansJson).toBe("[]");

    const run2 = startDatasetEvalRun(
      {
        db: handle.db,
        dataDir,
        structuredRunner,
        agenticRunner,
        validateFinalTex,
        tectonicBin: "/usr/bin/true",
      },
      dataset.id,
      { provider: "claude", model: "claude-opus-5-5", thinkingLevel: "high" },
    );
    expect(run2).not.toBeNull();
    if (!run2) return;
    await waitForActiveEvalTasks();

    const run2Detail = getEvalRunDetail(handle.db, run2.id);
    expect(run2Detail?.run.status).toBe("succeeded");
    expect(calls).toHaveLength(1);
    expect(userPrompts).toHaveLength(2);
    expect(userPrompts[1]).toContain("collaborative document editors");
    expect(userPrompts[1]).toContain("TypeScript state engines");

    handle.close();
  });
});

describe("implicit production telemetry stamping", () => {
  it("stamps initialAiValueJson on AI draft and preserves it across user edits to measure accept-as-is rate", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "manual-review", { catalog: "curated" });

    await draftAnswers({
      db: handle.db,
      applicationId: "app-ramp-senior-fe",
      fieldKeys: ["ramp-senior-fe-why", "ramp-senior-fe-start"],
      allowCompanyResearch: false,
      runner: createDraftMockRunner("clean"),
      target: { provider: "codex", model: "gpt-6.2-sol", thinkingLevel: "high" },
    });

    const beforeEdit = handle.db
      .select()
      .from(applicationFields)
      .where(eq(applicationFields.applicationId, "app-ramp-senior-fe"))
      .all();
    const whyRow = beforeEdit.find((r) => r.fieldKey === "ramp-senior-fe-why");
    expect(whyRow).toBeDefined();
    if (!whyRow) return;
    expect(whyRow.draftProvider).toBe("codex");
    expect(whyRow.draftModel).toBe("gpt-6.2-sol");
    expect(whyRow.draftThinkingLevel).toBe("high");
    expect(whyRow.draftPromptHash).toMatch(/^[0-9a-f]{12}$/);
    expect(whyRow.initialAiValueJson).toBe(whyRow.valueJson);

    const editRes = updateFieldAnswerByUser(handle.db, {
      applicationId: "app-ramp-senior-fe",
      fieldKey: "ramp-senior-fe-why",
      value: { kind: "text", text: "User customized why Ramp answer." },
    });
    expect(editRes.kind).toBe("updated");

    const afterEdit = handle.db
      .select()
      .from(applicationFields)
      .where(eq(applicationFields.applicationId, "app-ramp-senior-fe"))
      .all()
      .find((r) => r.fieldKey === "ramp-senior-fe-why");
    expect(afterEdit).toBeDefined();
    if (!afterEdit) return;
    expect(afterEdit.initialAiValueJson).toBe(whyRow.initialAiValueJson);
    expect(afterEdit.valueJson).not.toBe(afterEdit.initialAiValueJson);

    const dashboard = buildEvalDashboard(handle.db);
    const codexHighRow = dashboard.leaderboard.find(
      (r) =>
        r.stage === "draft_answers" &&
        r.provider === "codex" &&
        r.model === "gpt-6.2-sol" &&
        r.thinkingLevel === "high",
    );
    expect(codexHighRow?.productionSamples).toBe(2);
    expect(codexHighRow?.acceptAsIsRate).toBe(50);

    handle.close();
  });
});

describe("CLI eval runner --dry-run", () => {
  it("scores starter fixtures with zero LLM calls and outputs valid JSON", async () => {
    const res = await runEvalCli(["--stage", "draft_answers", "--dry-run", "--json"]);
    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe("");
    const parsed = JSON.parse(res.stdout);
    expect(parsed.stage).toBe("draft_answers");
    expect(parsed.dryRun).toBe(true);
    expect(parsed.results).toHaveLength(1);
    expect(parsed.results[0].passedCount).toBe(4);
    expect(parsed.results[0].totalCases).toBe(4);
    expect(parsed.results[0].violationsCount).toBe(0);
  });

  it("handles leading -- separator forwarded by pnpm run eval --", async () => {
    const res = await runEvalCli(["--", "--stage", "tailor_resume", "--dry-run"]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("Nightswatch Eval [tailor_resume] (DRY RUN)");
    expect(res.stdout).toContain("4/4");
  });
});

describe("eval company brief hydration", () => {
  it("fetches and caches a missing company brief once before running blind comparison contenders", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "manual-review", { catalog: "curated" });
    const dataDir = createTempDir();

    const briefCalls: string[] = [];
    const prosePrompts: string[] = [];
    const runner: StructuredProviderRunner = {
      async runStructured(request) {
        if (request.userPrompt.includes("## Draft answers to humanize")) {
          return {
            data: request.schema.parse({
              answers: [
                {
                  key: "ramp-senior-fe-why",
                  text: "Ramp's spend automation and fast React tables fit the frontend problems I enjoy.",
                },
              ],
            }),
            provider: request.provider,
            model: request.model ?? "gpt-6.2-sol",
            durationMs: 25,
            retries: 0,
            rawOutput: "",
          };
        }
        if (request.userPrompt.includes("## Questions to write")) {
          prosePrompts.push(request.userPrompt);
          return {
            data: request.schema.parse({
              answers: [
                {
                  key: "ramp-senior-fe-why",
                  text: "Ramp's spend automation and fast React tables fit the frontend problems I enjoy.",
                },
              ],
            }),
            provider: request.provider,
            model: request.model ?? "gpt-6.2-sol",
            durationMs: 30,
            retries: 0,
            rawOutput: "",
          };
        }
        if (!request.userPrompt.includes("## Application form")) {
          briefCalls.push(request.userPrompt);
          return {
            data: request.schema.parse({
              brief: "- Ramp builds corporate cards and real-time spend automation.",
            }),
            provider: request.provider,
            model: request.model ?? "gpt-6.2-sol",
            durationMs: 25,
            retries: 0,
            rawOutput: "",
          };
        }
        return {
          data: request.schema.parse({
            answers: [
              {
                key: "ramp-senior-fe-start",
                answer: "value",
                kind: "text",
                text: "2 weeks",
              },
              {
                key: "ramp-senior-fe-salary",
                answer: "value",
                kind: "text",
                text: "$240,000",
              },
            ],
          }),
          provider: request.provider,
          model: request.model ?? "gpt-6.2-sol",
          durationMs: 20,
          retries: 0,
          rawOutput: "",
        };
      },
    };

    const comp = startEvalComparison(
      { db: handle.db, dataDir, structuredRunner: runner },
      {
        stage: "draft_answers",
        applicationId: "app-ramp-senior-fe",
        blindMode: true,
        contenders: [
          { provider: "codex", model: "gpt-6.2-sol", thinkingLevel: "medium" },
          { provider: "agy", model: "gemini-4-neon", thinkingLevel: "medium" },
        ],
      },
    );
    await waitForActiveEvalTasks();

    const detail = getEvalComparisonDetail(handle.db, comp.id);
    expect(detail?.status).toBe("succeeded");
    expect(briefCalls).toHaveLength(1);
    expect(prosePrompts).toHaveLength(2);
    for (const prompt of prosePrompts) {
      expect(prompt).toContain("## Company brief");
      expect(prompt).toContain("Ramp builds corporate cards and real-time spend automation.");
    }

    const cached = handle.db
      .select()
      .from(companyBriefs)
      .where(eq(companyBriefs.companyKey, "ramp"))
      .get();
    expect(cached?.brief).toContain("Ramp builds corporate cards");

    handle.close();
  });
});
