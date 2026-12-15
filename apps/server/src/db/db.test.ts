import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { getAppSettings } from "../settings/index.js";
import { listCheckpoints, restoreCheckpoint, saveCheckpoint } from "./checkpoint.js";
import { getSchemaVersion, openDatabase } from "./client.js";
import { updateFieldAnswerByUser } from "./fields-repo.js";
import { seedScenario } from "./fixtures/scenarios.js";
import { searchKnowledgeDocs } from "./knowledge-search.js";
import { applyMigrations } from "./migrate.js";
import {
  getApplicationDetail,
  getMissionControl,
  getOnboardingAgentsState,
  getOnboardingResumeSource,
  listApplications,
  saveOnboardingResumeSource,
  upsertOnboardingAgentRun,
} from "./queries.js";
import { knowledgeDocs } from "./schema.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-db-test-"));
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

describe("SQLite migrations and FTS5 knowledge search", () => {
  it("applies migrations cleanly and idempotently", () => {
    const handle = openDatabase(":memory:");
    try {
      expect(getSchemaVersion(handle.sqlite)).toBe(23);

      applyMigrations(handle.db);
      expect(getSchemaVersion(handle.sqlite)).toBe(23);

      const tables = handle.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all();
      const tableNames = tables
        .map((row) =>
          typeof row === "object" && row !== null && "name" in row && typeof row.name === "string"
            ? row.name
            : "",
        )
        .filter((name) => name.length > 0);

      expect(tableNames).toEqual(
        expect.arrayContaining([
          "runtime_state",
          "candidate_profiles",
          "knowledge_docs",
          "knowledge_docs_fts",
          "job_postings",
          "applications",
          "tailored_resumes",
          "tailor_traces",
          "onboarding_resume_sources",
          "onboarding_agent_runs",
          "application_fields",
          "prepare_jobs",
          "trace_steps",
          "chat_messages",
          "connection_secrets",
          "company_logos",
        ]),
      );
    } finally {
      handle.close();
    }
  });

  it("synchronizes FTS5 search across insert, update, and delete", () => {
    const handle = openDatabase(":memory:");
    try {
      handle.db
        .insert(knowledgeDocs)
        .values({
          id: "doc-fts-1",
          kind: "story",
          title: "Distributed Telemetry Pipeline",
          content: "Built resilient OpenTelemetry ingestion with sub-second latency.",
          sourceUrl: null,
          updatedAt: "2026-04-15T10:00:00.000Z",
        })
        .run();

      expect(searchKnowledgeDocs(handle.sqlite, "OpenTelemetry")).toHaveLength(1);
      expect(searchKnowledgeDocs(handle.sqlite, "   ")).toEqual([]);
      expect(searchKnowledgeDocs(handle.sqlite, "---!!!")).toEqual([]);

      handle.db
        .update(knowledgeDocs)
        .set({
          content: "Built resilient GraphQL federation gateway with strict schema checks.",
          updatedAt: "2026-04-15T11:00:00.000Z",
        })
        .where(eq(knowledgeDocs.id, "doc-fts-1"))
        .run();

      expect(searchKnowledgeDocs(handle.sqlite, "OpenTelemetry")).toEqual([]);
      const updatedMatches = searchKnowledgeDocs(handle.sqlite, "GraphQL federation");
      expect(updatedMatches).toHaveLength(1);
      expect(updatedMatches[0]?.id).toBe("doc-fts-1");

      handle.db.delete(knowledgeDocs).where(eq(knowledgeDocs.id, "doc-fts-1")).run();
      expect(searchKnowledgeDocs(handle.sqlite, "GraphQL")).toEqual([]);
    } finally {
      handle.close();
    }
  });
});

describe("Seed scenarios", () => {
  it("seeds every scenario idempotently with valid keyword offsets", () => {
    const handle = openDatabase(":memory:");
    try {
      const freshResult = seedScenario(handle.db, handle.sqlite, "fresh");
      expect(freshResult.counts.applications).toBe(0);
      const freshControl = getMissionControl(handle.db);
      expect(freshControl.onboarded).toBe(false);
      expect(getAppSettings(handle.db)).toMatchObject({ autoPrepare: false, autoSubmit: false });
      expect(freshControl.daemonState).toBe("paused");
      expect(freshControl.needsInput).toHaveLength(0);
      expect(freshControl.findings).toHaveLength(0);

      const onboardedResult = seedScenario(handle.db, handle.sqlite, "onboarded");
      expect(onboardedResult.counts.profiles).toBe(1);
      expect(onboardedResult.counts.knowledgeDocs).toBeGreaterThan(0);
      expect(onboardedResult.counts.applications).toBe(0);
      expect(searchKnowledgeDocs(handle.sqlite, "TypeScript")).not.toHaveLength(0);

      const autopilotFirst = seedScenario(handle.db, handle.sqlite, "active-autopilot");
      const autopilotSecond = seedScenario(handle.db, handle.sqlite, "active-autopilot");
      expect(autopilotSecond).toEqual(autopilotFirst);

      const autopilotControl = getMissionControl(handle.db);
      expect(autopilotControl.onboarded).toBe(true);
      expect(getAppSettings(handle.db)).toMatchObject({ autoPrepare: true, autoSubmit: true });
      expect(autopilotControl.needsInput.length).toBeGreaterThanOrEqual(1);
      expect(autopilotControl.working.length).toBeGreaterThanOrEqual(1);
      expect(autopilotControl.submitted.length).toBeGreaterThanOrEqual(1);
      expect(autopilotControl.findings.length).toBeGreaterThanOrEqual(1);

      for (const summary of listApplications(handle.db)) {
        const detail = getApplicationDetail(handle.db, summary.id);
        expect(detail).not.toBeNull();
        if (!detail) {
          continue;
        }
        for (const span of detail.jobPosting.keywordSpans) {
          expect(detail.jobPosting.description.slice(span.startOffset, span.endOffset)).toBe(
            span.text,
          );
        }
      }

      seedScenario(handle.db, handle.sqlite, "manual-review");
      const manualControl = getMissionControl(handle.db);
      expect(getAppSettings(handle.db)).toMatchObject({ autoPrepare: true, autoSubmit: false });
      expect(manualControl.needsInput.length).toBeGreaterThanOrEqual(1);
      expect(manualControl.needsInput.map((item) => item.needsInputReason).sort()).toEqual([
        "extension_required",
        "review_before_submit",
        "unresolved_fields",
      ]);

      seedScenario(handle.db, handle.sqlite, "ready-to-submit");
      expect(getAppSettings(handle.db)).toMatchObject({ autoPrepare: false, autoSubmit: false });
      const ready = getMissionControl(handle.db).needsInput;
      expect(ready.map((item) => [item.source, item.needsInputReason]).sort()).toEqual([
        ["ashby", "review_before_submit"],
        ["greenhouse", "review_before_submit"],
        ["lever", "review_before_submit"],
        ["workable", "review_before_submit"],
      ]);
    } finally {
      handle.close();
    }
  });

  it("clears onboarding resume sources and agent runs when reseeding fresh", () => {
    const handle = openDatabase(":memory:");
    try {
      const now = new Date().toISOString();
      const source = saveOnboardingResumeSource(handle.db, {
        title: "Resume.pdf",
        rawText: "Jane Doe\njane@example.com",
      });
      upsertOnboardingAgentRun(handle.db, {
        id: "res-test-1",
        kind: "resume_research",
        title: "Research online profiles",
        status: "succeeded",
        provider: "claude",
        model: "claude-sonnet-4-6",
        modelLabel: "Claude Sonnet 4.6",
        stepNumber: 4,
        totalSteps: 4,
        currentStepLabel: "Finished researching profile",
        sources: [],
        steps: [],
        doneLabel: "Finished researching",
        warning: null,
        error: null,
        pdfAvailable: false,
        contactSuggestions: null,
        factsCount: 0,
        resumeHash: source.resumeHash,
        startedAt: now,
        updatedAt: now,
        finishedAt: now,
        durationMs: 100,
      });

      expect(getOnboardingResumeSource(handle.db)).not.toBeNull();
      expect(getOnboardingAgentsState(handle.db).research?.status).toBe("succeeded");

      seedScenario(handle.db, handle.sqlite, "fresh");

      expect(getOnboardingResumeSource(handle.db)).toBeNull();
      expect(getOnboardingAgentsState(handle.db)).toEqual({ conversion: null, research: null });
    } finally {
      handle.close();
    }
  });
});

describe("SQLite checkpoints", () => {
  it("saves, lists, and restores a WAL-mode database cleanly", async () => {
    const tmpDir = createTempDir();
    const dbPath = path.join(tmpDir, "nightswatch.sqlite");
    const checkpointsDir = path.join(tmpDir, "checkpoints");

    const initialHandle = openDatabase(dbPath);
    try {
      seedScenario(initialHandle.db, initialHandle.sqlite, "active-autopilot");
    } finally {
      initialHandle.close();
    }

    const saved = await saveCheckpoint({
      dbPath,
      checkpointsDir,
      name: "before-edits",
    });
    expect(saved.name).toBe("before-edits");
    expect(saved.sizeBytes).toBeGreaterThan(0);

    const listed = listCheckpoints({ checkpointsDir });
    expect(listed.map((entry) => entry.name)).toEqual(["before-edits"]);

    const mutatedHandle = openDatabase(dbPath);
    try {
      const updated = updateFieldAnswerByUser(mutatedHandle.db, {
        applicationId: "app-stripe-staff-fe",
        fieldKey: "question_31415901",
        value: { kind: "text", text: "Temporary mutated answer that should be rolled back." },
      });
      expect(updated.kind).toBe("updated");

      seedScenario(mutatedHandle.db, mutatedHandle.sqlite, "fresh");
      expect(getMissionControl(mutatedHandle.db).onboarded).toBe(false);
    } finally {
      mutatedHandle.close();
    }

    restoreCheckpoint({
      dbPath,
      checkpointsDir,
      name: "before-edits",
    });

    const restoredHandle = openDatabase(dbPath);
    try {
      const control = getMissionControl(restoredHandle.db);
      expect(control.onboarded).toBe(true);
      expect(getAppSettings(restoredHandle.db).autoPrepare).toBe(true);
      const stripe = getApplicationDetail(restoredHandle.db, "app-stripe-staff-fe");
      const why = stripe?.fields.find((row) => row.field.key === "question_31415901");
      expect(why?.answer).toMatchObject({ status: "needs_review", origin: "ai" });
      expect(why?.answer.value).toMatchObject({
        text: expect.stringContaining("checkout latency"),
      });
    } finally {
      restoredHandle.close();
    }
  });

  it("rejects unsafe checkpoint names with path traversal", async () => {
    const tmpDir = createTempDir();
    const dbPath = path.join(tmpDir, "nightswatch.sqlite");
    const checkpointsDir = path.join(tmpDir, "checkpoints");

    await expect(
      saveCheckpoint({
        dbPath,
        checkpointsDir,
        name: "../escape",
      }),
    ).rejects.toThrow(/Invalid checkpoint name/);

    expect(() =>
      restoreCheckpoint({
        dbPath,
        checkpointsDir,
        name: "nested/name",
      }),
    ).toThrow(/Invalid checkpoint name/);
  });
});
