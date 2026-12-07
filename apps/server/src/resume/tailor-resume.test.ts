import fs from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ResumeValidationMetrics, SseEvent } from "@nightswatch/shared";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db/client.js";
import { seedScenario } from "../db/fixtures/scenarios.js";
import { getApplicationDetail } from "../db/queries.js";
import { EventBus } from "../events/bus.js";
import type { AgenticProviderRunner } from "../providers/agentic-runner.js";
import { TailorValidationFailedError, tailorResumeForApplication } from "./tailor-resume.js";
import { buildTestPdf } from "./test-pdf.js";
import {
  LAST_PASSING_METRICS_FILENAME,
  LAST_PASSING_PDF_FILENAME,
  LAST_PASSING_TEX_FILENAME,
  VALIDATE_TRACE_FILENAME,
} from "./validate-mcp.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

const PASSING_METRICS: ResumeValidationMetrics = {
  ok: true,
  pageCount: 1,
  fillPct: 97.2,
  remainingHeightPt: 20.1,
  remainingLines: 1,
  overflowLines: 0,
  overfullBoxes: [],
  marginIssues: [],
  overlappingText: false,
  errors: [],
  hint: "PASS: 1 page, 97.2% filled, clean margins and layout.",
};

describe("tailorResumeForApplication", () => {
  it("syncs knowledge, runs agent in isolated temp dir, persists PDF + SQLite rows + SSE, and deletes temp dir", async () => {
    const dataDir = await makeTempDir("nw-tailor-e2e-");
    const handle = openDatabase(":memory:");
    const eventBus = new EventBus();
    const publishedEvents: SseEvent[] = [];
    eventBus.subscribe((event) => publishedEvents.push(event));

    try {
      seedScenario(handle.db, handle.sqlite, "active-autopilot");

      // Pick a seeded working application from active-autopilot.
      const detailBefore = getApplicationDetail(handle.db, "app-stripe-staff-fe");
      expect(detailBefore).not.toBeNull();

      let observedRunDir = "";
      let observedKnowledgeDir = "";
      const samplePdf = buildTestPdf([
        [
          { x: 40, y: 740, text: "Alex Rivera - Tailored Resume", fontSize: 12 },
          { x: 40, y: 48, text: "Education", fontSize: 11 },
        ],
      ]);

      const mockRunner: AgenticProviderRunner = {
        async runAgentic(req) {
          observedRunDir = req.runDir;
          observedKnowledgeDir = req.knowledgeDir;
          expect(fs.existsSync(path.join(req.runDir, "resume.tex"))).toBe(true);
          expect(fs.existsSync(path.join(req.knowledgeDir, "profile.md"))).toBe(true);

          const baseTex = fs.readFileSync(path.join(req.runDir, "resume.tex"), "utf8");
          const finalTex = `${baseTex}\nArchitected low-latency TypeScript payment dashboards via staged rollout.\n`;

          await writeFile(path.join(req.runDir, "resume.tex"), finalTex, "utf8");
          await writeFile(path.join(req.runDir, LAST_PASSING_TEX_FILENAME), finalTex, "utf8");
          await writeFile(path.join(req.runDir, LAST_PASSING_PDF_FILENAME), samplePdf);
          await writeFile(
            path.join(req.runDir, LAST_PASSING_METRICS_FILENAME),
            JSON.stringify(PASSING_METRICS),
            "utf8",
          );
          await writeFile(
            path.join(req.runDir, VALIDATE_TRACE_FILENAME),
            `${JSON.stringify({
              attempt: 1,
              ok: true,
              durationMs: 180,
              pageCount: 1,
              fillPct: 97.2,
              errors: [],
              timestamp: new Date().toISOString(),
            })}\n`,
            "utf8",
          );

          return {
            provider: req.provider,
            model: req.model ?? "claude-sonnet-4-6",
            finalText: [
              "- Final resume PDF: resume.pdf | 1 page | 97.2% fill",
              "- Changes:",
              "  - Architected low-latency TypeScript payment dashboards via staged rollout. | TAILOR | Added TypeScript and staged rollout",
              "- Skipped hard skills:",
              "  - Go | Not in candidate sources",
            ].join("\n"),
            toolTrace: [
              {
                kind: "validate",
                name: "resume_validate",
                summary: "PASS: 1 page, 97.2% filled",
                timestamp: new Date().toISOString(),
                durationMs: 180,
              },
            ],
            rawStdout: "",
            rawStderr: "",
            durationMs: 900,
            exitCode: 0,
          };
        },
      };

      const result = await tailorResumeForApplication({
        db: handle.db,
        dataDir,
        eventBus,
        applicationId: "app-stripe-staff-fe",
        provider: "claude",
        model: "claude-sonnet-4-6",
        tectonicBin: "/fake/tectonic",
        agenticRunner: mockRunner,
      });

      // Temp runDir MUST be cleaned up in finally.
      expect(observedRunDir.length).toBeGreaterThan(0);
      expect(fs.existsSync(observedRunDir)).toBe(false);
      // Canonical knowledgeDir persists under dataDir.
      expect(observedKnowledgeDir).toBe(path.join(dataDir, "knowledge"));
      expect(fs.existsSync(observedKnowledgeDir)).toBe(true);

      // Persisted PDF exists.
      expect(result.pdfPath).toBe(path.join(dataDir, "resumes", "app-stripe-staff-fe.pdf"));
      expect(fs.existsSync(result.pdfPath)).toBe(true);
      expect(result.metrics.ok).toBe(true);
      expect(result.skippedHardSkills).toEqual([
        { keyword: "Go", reason: "Not in candidate sources" },
      ]);
      expect(result.validationAttempts).toHaveLength(1);
      expect(result.diffHunks.length).toBeGreaterThanOrEqual(1);

      // SQLite persistence check.
      const detailAfter = getApplicationDetail(handle.db, "app-stripe-staff-fe");
      expect(detailAfter?.tailoredResume?.pdfPath).toBe(result.pdfPath);
      expect(detailAfter?.tailoredResume?.latexSource).toBe(result.latexSource);
      expect(
        detailAfter?.traceSteps.some(
          (step) => step.stage === "tailor_resume" && step.status === "succeeded",
        ),
      ).toBe(true);

      // SSE event emitted.
      expect(
        publishedEvents.some(
          (e) => e.type === "application.updated" && e.applicationId === "app-stripe-staff-fe",
        ),
      ).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("falls back to last-passing snapshot when final edit fails validation", async () => {
    const dataDir = await makeTempDir("nw-tailor-fallback-");
    const handle = openDatabase(":memory:");
    try {
      seedScenario(handle.db, handle.sqlite, "active-autopilot");
      const samplePdf = buildTestPdf([[{ x: 40, y: 740, text: "Passing snapshot" }]]);
      const passingTex = "\\documentclass{article}\\begin{document}Passing\\end{document}\n";
      const brokenTex = "\\documentclass{article}\\begin{document}\\broken\\end{document}\n";

      const mockRunner: AgenticProviderRunner = {
        async runAgentic(req) {
          await writeFile(path.join(req.runDir, LAST_PASSING_TEX_FILENAME), passingTex, "utf8");
          await writeFile(path.join(req.runDir, LAST_PASSING_PDF_FILENAME), samplePdf);
          await writeFile(
            path.join(req.runDir, LAST_PASSING_METRICS_FILENAME),
            JSON.stringify(PASSING_METRICS),
            "utf8",
          );
          await writeFile(path.join(req.runDir, "resume.tex"), brokenTex, "utf8");
          return {
            provider: "codex",
            model: "gpt-5.4-codex",
            finalText: "Finished",
            toolTrace: [],
            rawStdout: "",
            rawStderr: "",
            durationMs: 200,
            exitCode: 0,
          };
        },
      };

      const result = await tailorResumeForApplication({
        db: handle.db,
        dataDir,
        applicationId: "app-stripe-staff-fe",
        provider: "codex",
        tectonicBin: "/fake/tectonic",
        agenticRunner: mockRunner,
        validateFinalTex: async () => ({
          metrics: {
            ...PASSING_METRICS,
            ok: false,
            pageCount: 0,
            fillPct: 0,
            errors: ["LaTeX error: Undefined control sequence."],
            hint: "FAIL: Compile error",
          },
          attempt: {
            attempt: 2,
            ok: false,
            durationMs: 50,
            pageCount: null,
            fillPct: null,
            errors: ["LaTeX error: Undefined control sequence."],
            timestamp: new Date().toISOString(),
          },
        }),
      });

      expect(result.latexSource).toBe(passingTex);
      expect(result.metrics.ok).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("throws TailorValidationFailedError, records failed trace step, and cleans up temp dir when no passing build exists", async () => {
    const dataDir = await makeTempDir("nw-tailor-fail-");
    const handle = openDatabase(":memory:");
    let observedRunDir = "";

    try {
      seedScenario(handle.db, handle.sqlite, "active-autopilot");

      const mockRunner: AgenticProviderRunner = {
        async runAgentic(req) {
          observedRunDir = req.runDir;
          return {
            provider: "claude",
            model: "default",
            finalText: "",
            toolTrace: [],
            rawStdout: "",
            rawStderr: "",
            durationMs: 100,
            exitCode: 0,
          };
        },
      };

      await expect(
        tailorResumeForApplication({
          db: handle.db,
          dataDir,
          applicationId: "app-stripe-staff-fe",
          tectonicBin: "/fake/tectonic",
          agenticRunner: mockRunner,
          validateFinalTex: async () => ({
            metrics: {
              ...PASSING_METRICS,
              ok: false,
              pageCount: 2,
              fillPct: 100,
              overflowLines: 5,
              hint: "FAIL: 2 pages",
            },
            attempt: {
              attempt: 1,
              ok: false,
              durationMs: 40,
              pageCount: 2,
              fillPct: 100,
              errors: [],
              timestamp: new Date().toISOString(),
            },
          }),
        }),
      ).rejects.toBeInstanceOf(TailorValidationFailedError);

      expect(fs.existsSync(observedRunDir)).toBe(false);
      const detail = getApplicationDetail(handle.db, "app-stripe-staff-fe");
      expect(
        detail?.traceSteps.some(
          (step) => step.stage === "tailor_resume" && step.status === "failed",
        ),
      ).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("supports baseResumeOverride without requiring a base_resume row in SQLite", async () => {
    const dataDir = await makeTempDir("nw-tailor-override-");
    const handle = openDatabase(":memory:");

    try {
      seedScenario(handle.db, handle.sqlite, "active-autopilot");
      handle.sqlite.prepare("DELETE FROM knowledge_docs WHERE kind = 'base_resume'").run();

      const customBaseTex = [
        "\\section{Experience}",
        "\\resumeItem{Built internal dashboards in React.}",
      ].join("\n");
      const tailoredTex = [
        "\\section{Experience}",
        "\\resumeItem{Built real-time TypeScript and React payment dashboards.}",
      ].join("\n");

      let initialResumeInRunDir = "";
      const mockRunner: AgenticProviderRunner = {
        async runAgentic(req) {
          initialResumeInRunDir = await readFile(path.join(req.runDir, "resume.tex"), "utf8");
          await writeFile(path.join(req.runDir, "resume.tex"), tailoredTex, "utf8");
          await writeFile(
            path.join(req.runDir, LAST_PASSING_PDF_FILENAME),
            Buffer.from("%PDF-1.4\n%override\n"),
          );
          await writeFile(path.join(req.runDir, LAST_PASSING_TEX_FILENAME), tailoredTex, "utf8");
          await writeFile(
            path.join(req.runDir, LAST_PASSING_METRICS_FILENAME),
            JSON.stringify(PASSING_METRICS),
            "utf8",
          );
          return {
            provider: "claude",
            model: "claude-sonnet-4-5",
            finalText:
              "Changes:\n- Built real-time TypeScript and React payment dashboards. | TAILOR | Added TypeScript keyword from posting",
            toolTrace: [],
            rawStdout: "",
            rawStderr: "",
            durationMs: 120,
            exitCode: 0,
          };
        },
      };

      const result = await tailorResumeForApplication({
        db: handle.db,
        dataDir,
        applicationId: "app-stripe-staff-fe",
        baseResumeOverride: customBaseTex,
        tectonicBin: "/fake/tectonic",
        agenticRunner: mockRunner,
      });

      expect(initialResumeInRunDir).toBe(customBaseTex);
      expect(result.latexSource).toBe(tailoredTex);
      expect(result.diffHunks).toHaveLength(1);
      expect(result.diffHunks[0]?.before).toContain("Built internal dashboards");
      expect(result.diffHunks[0]?.after).toContain("TypeScript and React payment dashboards");
    } finally {
      handle.close();
    }
  });
});
