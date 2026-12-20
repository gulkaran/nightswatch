import fs from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  type ResumeDocument,
  type ResumeValidationMetrics,
  type SseEvent,
  applyResumeOps,
} from "@nightswatch/shared";
import { afterEach, describe, expect, it } from "vitest";
import { SEED_BASE_RESUME_DOC } from "../db/fixtures/scenarios.js";
import { getApplicationDetail } from "../db/queries.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import type { AgenticProviderRunner } from "../providers/agentic-runner.js";
import {
  BASE_RESUME_JSON_FILENAME,
  LAST_PASSING_JSON_FILENAME,
  LAST_PASSING_METRICS_FILENAME,
  LAST_PASSING_PDF_FILENAME,
  LAST_PASSING_TEX_FILENAME,
  VALIDATE_TRACE_FILENAME,
  WORKING_RESUME_JSON_FILENAME,
} from "./edit-mcp.js";
import { renderResumeTex } from "./renderer.js";
import { TailorValidationFailedError, tailorResumeForApplication } from "./tailor-resume.js";
import { buildTestPdf } from "./test-pdf.js";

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
  it("runs stripped agent with matched evidence, persists PDF + resumeJson + baseResumeJson + semantic diffs + SSE, and cleans up temp dir", async () => {
    const dataDir = await makeTempDir("nw-tailor-e2e-");
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    const publishedEvents: SseEvent[] = [];
    eventBus.subscribe((event) => publishedEvents.push(event));

    try {
      seedTestScenario(handle.db, handle.sqlite, "active-autopilot");

      const detailBefore = getApplicationDetail(handle.db, "app-stripe-staff-fe");
      expect(detailBefore).not.toBeNull();
      const flatPdf = path.join(dataDir, "resumes", "app-stripe-staff-fe.pdf");
      fs.mkdirSync(path.dirname(flatPdf), { recursive: true });
      fs.writeFileSync(flatPdf, "%PDF-1.4\n");
      handle.sqlite
        .prepare("UPDATE tailored_resumes SET pdf_path = ? WHERE application_id = ?")
        .run(flatPdf, "app-stripe-staff-fe");

      let observedRunDir = "";
      const samplePdf = buildTestPdf([
        [
          { x: 40, y: 740, text: "Alex Rivera - Tailored Resume", fontSize: 12 },
          { x: 40, y: 48, text: "Education", fontSize: 11 },
        ],
      ]);

      const mockRunner: AgenticProviderRunner = {
        async runAgentic(req) {
          observedRunDir = req.runDir;
          expect(req.strippedHarness).toBe(true);
          expect(req.mcpServer.approvedTools).toEqual(["apply_resume_edits"]);
          expect(fs.existsSync(path.join(req.runDir, BASE_RESUME_JSON_FILENAME))).toBe(true);
          expect(req.userPrompt).toContain("Pre-Matched Candidate Evidence Cards");

          const baseDoc = JSON.parse(
            await readFile(path.join(req.runDir, BASE_RESUME_JSON_FILENAME), "utf8"),
          ) as ResumeDocument;
          const tailoredDoc = applyResumeOps(baseDoc, [
            {
              op: "update_bullet",
              bulletId: "b3",
              text: "Architected low-latency TypeScript payment dashboards cutting p95 from **840ms to 190ms** via staged rollout.",
            },
          ]);
          const tailoredTex = renderResumeTex(tailoredDoc);

          await writeFile(
            path.join(req.runDir, WORKING_RESUME_JSON_FILENAME),
            JSON.stringify(tailoredDoc, null, 2),
            "utf8",
          );
          await writeFile(
            path.join(req.runDir, LAST_PASSING_JSON_FILENAME),
            JSON.stringify(tailoredDoc, null, 2),
            "utf8",
          );
          await writeFile(path.join(req.runDir, LAST_PASSING_TEX_FILENAME), tailoredTex, "utf8");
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
            model: req.model ?? "claude-sonnet-5-5",
            finalText: [
              "- Final resume PDF: resume.pdf | 1 page | 97.2% fill",
              "- Changes:",
              "  - b3 | TAILOR | Added TypeScript and staged rollout",
              "- Skipped hard skills:",
              "  - Go | Not in candidate sources",
            ].join("\n"),
            toolTrace: [
              {
                kind: "validate",
                name: "apply_resume_edits",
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
        model: "claude-sonnet-5-5",
        tectonicBin: "/fake/tectonic",
        agenticRunner: mockRunner,
      });

      expect(observedRunDir.length).toBeGreaterThan(0);
      expect(fs.existsSync(observedRunDir)).toBe(false);
      expect(result.pdfPath).toBe(
        path.join(dataDir, "resumes", "app-stripe-staff-fe", "Alex-Rivera-Resume.pdf"),
      );
      expect(fs.existsSync(result.pdfPath)).toBe(true);
      expect(fs.existsSync(flatPdf)).toBe(false);
      expect(result.metrics.ok).toBe(true);
      expect(result.resumeJson.header).toEqual(result.baseResumeJson.header);
      expect(result.skippedHardSkills).toEqual([
        { keyword: "Go", reason: "Not in candidate sources" },
      ]);
      expect(result.validationAttempts).toHaveLength(1);
      expect(result.diffHunks).toHaveLength(1);
      expect(result.diffHunks[0]).toMatchObject({
        targetId: "b3",
        targetKind: "bullet",
        changeKind: "modified",
        reason: "TAILOR: Added TypeScript and staged rollout",
      });

      const detailAfter = getApplicationDetail(handle.db, "app-stripe-staff-fe");
      expect(detailAfter?.tailoredResume?.pdfPath).toBe(result.pdfPath);
      expect(detailAfter?.tailoredResume?.resumeJson).toEqual(result.resumeJson);
      expect(detailAfter?.tailoredResume?.baseResumeJson).toEqual(result.baseResumeJson);
      expect(
        detailAfter?.traceSteps.some(
          (step) => step.stage === "tailor_resume" && step.status === "succeeded",
        ),
      ).toBe(true);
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
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "active-autopilot");
      const samplePdf = buildTestPdf([[{ x: 40, y: 740, text: "Passing snapshot" }]]);
      const passingDoc = applyResumeOps(SEED_BASE_RESUME_DOC, [
        { op: "update_bullet", bulletId: "b1", text: "Passing tailored bullet." },
      ]);
      const passingTex = renderResumeTex(passingDoc);
      const laterDoc = applyResumeOps(SEED_BASE_RESUME_DOC, [
        { op: "update_bullet", bulletId: "b1", text: "Overflowing edit." },
      ]);

      const mockRunner: AgenticProviderRunner = {
        async runAgentic(req) {
          await writeFile(
            path.join(req.runDir, LAST_PASSING_JSON_FILENAME),
            JSON.stringify(passingDoc),
            "utf8",
          );
          await writeFile(path.join(req.runDir, LAST_PASSING_TEX_FILENAME), passingTex, "utf8");
          await writeFile(path.join(req.runDir, LAST_PASSING_PDF_FILENAME), samplePdf);
          await writeFile(
            path.join(req.runDir, LAST_PASSING_METRICS_FILENAME),
            JSON.stringify(PASSING_METRICS),
            "utf8",
          );
          await writeFile(
            path.join(req.runDir, WORKING_RESUME_JSON_FILENAME),
            JSON.stringify(laterDoc),
            "utf8",
          );
          return {
            provider: "codex",
            model: "gpt-6.3-astra",
            finalText: "Finished",
            toolTrace: [],
            rawStdout: "",
            rawStderr: "",
            durationMs: 200,
            exitCode: 0,
          };
        },
      };

      let validatedBulletText: string | null = null;
      const result = await tailorResumeForApplication({
        db: handle.db,
        dataDir,
        applicationId: "app-stripe-staff-fe",
        provider: "codex",
        tectonicBin: "/fake/tectonic",
        agenticRunner: mockRunner,
        validateFinalTex: async ({ runDir }) => {
          const workingDoc = JSON.parse(
            await readFile(path.join(runDir, WORKING_RESUME_JSON_FILENAME), "utf8"),
          ) as ResumeDocument;
          validatedBulletText = workingDoc.experience[0]?.roles[0]?.bullets[0]?.text ?? null;
          return {
            metrics: {
              ...PASSING_METRICS,
              ok: false,
              pageCount: 2,
              fillPct: 100,
              overflowLines: 4,
              errors: [],
              hint: "FAIL: 2 pages",
            },
            attempt: {
              attempt: 2,
              ok: false,
              durationMs: 50,
              pageCount: 2,
              fillPct: 100,
              errors: [],
              timestamp: new Date().toISOString(),
            },
          };
        },
      });

      expect(validatedBulletText).toBe("Overflowing edit.");
      expect(result.latexSource).toBe(passingTex);
      expect(result.resumeJson).toEqual(passingDoc);
      expect(result.metrics.ok).toBe(true);

      const supersededDoc = applyResumeOps(SEED_BASE_RESUME_DOC, [
        { op: "update_bullet", bulletId: "b1", text: "Superseding passing edit." },
      ]);
      const supersededTex = renderResumeTex(supersededDoc);
      let supersededValidatedBullet: string | null = null;
      const supersededResult = await tailorResumeForApplication({
        db: handle.db,
        dataDir,
        applicationId: "app-stripe-staff-fe",
        provider: "codex",
        tectonicBin: "/fake/tectonic",
        agenticRunner: {
          async runAgentic(req) {
            await writeFile(
              path.join(req.runDir, LAST_PASSING_JSON_FILENAME),
              JSON.stringify(passingDoc),
              "utf8",
            );
            await writeFile(path.join(req.runDir, LAST_PASSING_TEX_FILENAME), passingTex, "utf8");
            await writeFile(path.join(req.runDir, LAST_PASSING_PDF_FILENAME), samplePdf);
            await writeFile(
              path.join(req.runDir, LAST_PASSING_METRICS_FILENAME),
              JSON.stringify(PASSING_METRICS),
              "utf8",
            );
            await writeFile(
              path.join(req.runDir, WORKING_RESUME_JSON_FILENAME),
              JSON.stringify(supersededDoc),
              "utf8",
            );
            return {
              provider: "codex",
              model: "gpt-6.3-astra",
              finalText: "Finished",
              toolTrace: [],
              rawStdout: "",
              rawStderr: "",
              durationMs: 200,
              exitCode: 0,
            };
          },
        },
        validateFinalTex: async ({ runDir }) => {
          const workingDoc = JSON.parse(
            await readFile(path.join(runDir, WORKING_RESUME_JSON_FILENAME), "utf8"),
          ) as ResumeDocument;
          supersededValidatedBullet = workingDoc.experience[0]?.roles[0]?.bullets[0]?.text ?? null;
          await writeFile(path.join(runDir, "resume.pdf"), samplePdf);
          return {
            metrics: PASSING_METRICS,
            attempt: {
              attempt: 2,
              ok: true,
              durationMs: 45,
              pageCount: 1,
              fillPct: 97.2,
              errors: [],
              timestamp: new Date().toISOString(),
            },
          };
        },
      });

      expect(supersededValidatedBullet).toBe("Superseding passing edit.");
      expect(supersededResult.resumeJson).toEqual(supersededDoc);
      expect(supersededResult.latexSource).toBe(supersededTex);
      expect(supersededResult.metrics.ok).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("throws TailorValidationFailedError, records failed trace step, and cleans up temp dir when no passing build exists", async () => {
    const dataDir = await makeTempDir("nw-tailor-fail-");
    const handle = openTestDatabase();
    let observedRunDir = "";

    try {
      seedTestScenario(handle.db, handle.sqlite, "active-autopilot");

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
    const handle = openTestDatabase();

    try {
      seedTestScenario(handle.db, handle.sqlite, "active-autopilot");
      handle.sqlite.prepare("DELETE FROM knowledge_docs WHERE kind = 'base_resume'").run();

      const customBaseDoc: ResumeDocument = {
        header: { name: "Jordan Override", phone: "555-000-1111", email: "jordan@example.com" },
        experience: [
          {
            id: "exp-1",
            company: "Acme",
            location: "Remote",
            roles: [
              {
                id: "role-1",
                title: "Engineer",
                dates: "2023 -- Present",
                bullets: [{ id: "b1", text: "Built internal dashboards in React." }],
              },
            ],
          },
        ],
        projects: [],
        education: [],
        skills: [{ id: "sk-1", category: "Languages", items: ["TypeScript"] }],
      };
      const tailoredDoc = applyResumeOps(customBaseDoc, [
        {
          op: "update_bullet",
          bulletId: "b1",
          text: "Built real-time TypeScript and React payment dashboards.",
        },
      ]);
      const tailoredTex = renderResumeTex(tailoredDoc);

      let initialBaseInRunDir = "";
      const mockRunner: AgenticProviderRunner = {
        async runAgentic(req) {
          initialBaseInRunDir = await readFile(
            path.join(req.runDir, BASE_RESUME_JSON_FILENAME),
            "utf8",
          );
          await writeFile(
            path.join(req.runDir, WORKING_RESUME_JSON_FILENAME),
            JSON.stringify(tailoredDoc),
            "utf8",
          );
          await writeFile(
            path.join(req.runDir, LAST_PASSING_JSON_FILENAME),
            JSON.stringify(tailoredDoc),
            "utf8",
          );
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
            model: "claude-sonnet-5-5",
            finalText: "Changes:\n- b1 | TAILOR | Added TypeScript keyword from posting",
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
        baseResumeOverride: JSON.stringify(customBaseDoc),
        tectonicBin: "/fake/tectonic",
        agenticRunner: mockRunner,
      });

      expect(JSON.parse(initialBaseInRunDir)).toEqual(customBaseDoc);
      expect(result.latexSource).toBe(tailoredTex);
      expect(result.diffHunks).toHaveLength(1);
      expect(result.diffHunks[0]?.before).toContain("Built internal dashboards");
      expect(result.diffHunks[0]?.after).toContain("TypeScript and React payment dashboards");
    } finally {
      handle.close();
    }
  });
});
