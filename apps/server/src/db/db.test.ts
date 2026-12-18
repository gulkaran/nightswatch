import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DiscoveryFilterRulesSchema } from "@nightswatch/shared";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { EXPERIENCE_PARSER_VERSION } from "../pipeline/experience.js";
import { compilePostingFilter } from "../pipeline/filter.js";
import { backfillExperienceRequirements } from "../pipeline/refilter.js";
import { getAppSettings } from "../settings/index.js";
import { listCheckpoints, restoreCheckpoint, saveCheckpoint } from "./checkpoint.js";
import { getSchemaVersion, openDatabase, registerDatabaseFunctions } from "./client.js";
import { updateFieldAnswerByUser } from "./fields-repo.js";
import { getCandidateProfile } from "./knowledge-repo.js";
import { searchKnowledgeDocs } from "./knowledge-search.js";
import { applyMigrations, resolveMigrationsFolder } from "./migrate.js";
import { getPostingDescription } from "./posting-storage.js";
import {
  getApplicationDetail,
  getMissionControl,
  getOnboardingAgentsState,
  getOnboardingResumeSource,
  listApplications,
  saveOnboardingResumeSource,
  upsertOnboardingAgentRun,
} from "./queries.js";
import { jobPostings, knowledgeDocs, schema } from "./schema.js";
import { openTestDatabase, seedTestScenario } from "./test-db.js";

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
    const journalPath = path.join(resolveMigrationsFolder(), "meta", "_journal.json");
    const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const expectedSchemaVersion = journal.entries.length;
    expect(expectedSchemaVersion).toBeGreaterThan(0);

    const handle = openDatabase(":memory:", { seedStarterBoards: false });
    try {
      expect(getSchemaVersion(handle.sqlite)).toBe(expectedSchemaVersion);

      applyMigrations(handle.db);
      expect(getSchemaVersion(handle.sqlite)).toBe(expectedSchemaVersion);

      // Standalone applyMigrations also registers zstd_compress on a fresh raw handle.
      const standaloneSqlite = new Database(":memory:");
      try {
        standaloneSqlite.pragma("foreign_keys = ON");
        applyMigrations(drizzle(standaloneSqlite, { schema }));
        expect(getSchemaVersion(standaloneSqlite)).toBe(expectedSchemaVersion);
      } finally {
        standaloneSqlite.close();
      }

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
          "job_posting_descriptions",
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

  it("upgrades existing review answers and enforces the two remaining statuses", () => {
    const sqlite = new Database(":memory:");
    try {
      sqlite.pragma("foreign_keys = ON");
      registerDatabaseFunctions(sqlite);
      const dir = resolveMigrationsFolder();
      for (const file of fs
        .readdirSync(dir)
        .filter((name) => name.endsWith(".sql") && name < "0027")
        .sort()) {
        sqlite.exec(fs.readFileSync(path.join(dir, file), "utf8"));
      }
      sqlite.exec(`
        INSERT INTO job_postings (id,source,external_id,company,title,location,remote_policy,url,filter_verdict,keyword_spans_json,discovered_at)
        VALUES ('j','ashby','123','Acme','Engineer','Remote','Remote','https://example.com','passed','[]','2026-12-01');
        INSERT INTO applications (id,job_posting_id,status,created_at,updated_at)
        VALUES ('a','j','needs_input','2026-12-01','2026-12-01');
        INSERT INTO application_fields (application_id,field_key,position,label,kind,required,schema_source,value_json,origin,status,updated_at)
        VALUES ('a','why',0,'Why?','textarea',1,'page','{"kind":"text","text":"Robotics"}','ai','needs_review','2026-12-01');
      `);
      sqlite.exec(fs.readFileSync(path.join(dir, "0027_field_answers_and_chat.sql"), "utf8"));
      expect(
        sqlite
          .prepare("SELECT field_key, status, origin, value_json FROM application_fields")
          .get(),
      ).toEqual({
        field_key: "why",
        status: "ready",
        origin: "ai",
        value_json: '{"kind":"text","text":"Robotics"}',
      });
      expect(() => sqlite.exec("UPDATE application_fields SET status='needs_review'")).toThrow(
        /CHECK/,
      );
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);
    } finally {
      sqlite.close();
    }
  });

  it("synchronizes FTS5 search across insert, update, and delete", () => {
    const handle = openTestDatabase();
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

  it("replaces the experience range with a required experience limit from years of experience", () => {
    const sqlite = new Database(":memory:");
    try {
      registerDatabaseFunctions(sqlite);
      const dir = resolveMigrationsFolder();
      for (const file of fs
        .readdirSync(dir)
        .filter((name) => name.endsWith(".sql") && name < "0032")
        .sort()) {
        sqlite.exec(fs.readFileSync(path.join(dir, file), "utf8"));
      }
      const insert = sqlite.prepare(
        `INSERT INTO candidate_profiles (id,full_name,email,location,summary,work_authorization,target_roles_json,discovery_rules_json,details_json,updated_at)
         VALUES (?,'Alex','a@example.com','SF','','Authorized','[]',?,?,'2026-12-01')`,
      );
      const rules = JSON.stringify({ targetRoles: ["Frontend Engineer"], minSalaryUsd: 150000 });
      const details = (years?: number) =>
        JSON.stringify({
          ...(years === undefined ? {} : { yearsExperience: years }),
          experienceMinYears: 0,
          experienceMaxYears: 5,
          skills: ["React"],
        });
      insert.run("none", rules, details());
      insert.run("junior", rules, details(2));
      insert.run("fractional", rules, details(2.5));
      insert.run("senior", rules, details(8));
      insert.run("veteran", rules, details(10));

      sqlite.exec(fs.readFileSync(path.join(dir, "0032_experience_requirement.sql"), "utf8"));

      const rows = sqlite
        .prepare<[], { id: string; discovery_rules_json: string; details_json: string }>(
          "SELECT id, discovery_rules_json, details_json FROM candidate_profiles ORDER BY id",
        )
        .all()
        .map((row) => ({
          id: row.id,
          rules: JSON.parse(row.discovery_rules_json),
          details: JSON.parse(row.details_json),
        }));
      expect(rows.map((row) => [row.id, row.rules.maxRequiredExperienceYears])).toEqual([
        ["fractional", 4],
        ["junior", 4],
        ["none", 2],
        ["senior", 12],
        ["veteran", null],
      ]);
      for (const row of rows) {
        expect(row.rules).toMatchObject({
          targetRoles: ["Frontend Engineer"],
          minSalaryUsd: 150000,
        });
        expect(row.details).not.toHaveProperty("experienceMinYears");
        expect(row.details).not.toHaveProperty("experienceMaxYears");
        expect(row.details.skills).toEqual(["React"]);
      }

      const columns = sqlite
        .prepare<[], { name: string }>("SELECT name FROM pragma_table_info('job_postings')")
        .all()
        .map((column) => column.name);
      expect(columns).toEqual(
        expect.arrayContaining([
          "required_experience_years",
          "required_experience_evidence",
          "experience_parser_version",
        ]),
      );
    } finally {
      sqlite.close();
    }
  });

  it("migrates legacy v22 job_postings descriptions into zstd sidecar rows and active-only FTS", () => {
    const sqlite = new Database(":memory:");
    try {
      sqlite.pragma("foreign_keys = ON");
      registerDatabaseFunctions(sqlite);
      const migrationsDir = resolveMigrationsFolder();
      const sqlFiles = fs
        .readdirSync(migrationsDir)
        .filter((name) => name.endsWith(".sql"))
        .sort();
      const pre0023 = sqlFiles.filter((name) => Number.parseInt(name.slice(0, 4), 10) <= 22);
      const m0023 = sqlFiles.find((name) => name.startsWith("0023_"));
      expect(m0023).toBeDefined();

      for (const file of pre0023) {
        const content = fs.readFileSync(path.join(migrationsDir, file), "utf8");
        for (const stmt of content.split("--> statement-breakpoint")) {
          if (stmt.trim().length > 0) {
            sqlite.exec(stmt);
          }
        }
      }

      sqlite
        .prepare(
          `INSERT INTO job_postings
            (id, source, board_id, external_id, company, title, location, remote_policy, url, description, filter_verdict, keyword_spans_json, discovered_at, last_seen_at, baselined)
           VALUES
            ('job-active', 'greenhouse', NULL, 'ext-1', 'Acme', 'Staff Engineer', 'Remote', 'Remote', 'https://example.com/1', 'Build Rust and SQLite engines.', 'passed', '[]', '2026-12-10T00:00:00.000Z', '2026-12-11T00:00:00.000Z', 0),
            ('job-base', 'greenhouse', NULL, 'ext-2', 'Acme', 'Old Engineer', 'Remote', 'Remote', 'https://example.com/2', 'Legacy backlog role.', 'passed', '[]', '2026-12-10T00:00:00.000Z', '2026-12-11T00:00:00.000Z', 1),
            ('job-skipped', 'greenhouse', NULL, 'ext-3', 'Acme', 'Sales Lead', 'Remote', 'Remote', 'https://example.com/3', 'Enterprise quota carrying role.', 'skipped', '[]', '2026-12-10T00:00:00.000Z', '2026-12-11T00:00:00.000Z', 0),
            ('job-empty', 'greenhouse', NULL, 'ext-4', 'Acme', 'Empty Role', 'Remote', 'Remote', 'https://example.com/4', '', 'skipped', '[]', '2026-12-10T00:00:00.000Z', '2026-12-11T00:00:00.000Z', 0)`,
        )
        .run();
      sqlite
        .prepare(
          `INSERT INTO applications (id, job_posting_id, status, created_at, updated_at)
           VALUES ('app-active', 'job-active', 'working', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z')`,
        )
        .run();

      const migrationSql = fs.readFileSync(path.join(migrationsDir, m0023 as string), "utf8");
      sqlite.transaction(() => {
        for (const stmt of migrationSql.split("--> statement-breakpoint")) {
          if (stmt.trim().length > 0) {
            sqlite.exec(stmt);
          }
        }
      })();

      expect(sqlite.pragma("foreign_key_check")).toEqual([]);
      const cols = (sqlite.pragma("table_info(job_postings)") as Array<{ name: string }>).map(
        (c) => c.name,
      );
      expect(cols).not.toContain("description");
      expect(cols).not.toContain("last_seen_at");
      expect(cols).toContain("has_description");
      expect(cols).toContain("missing_since");

      const db = drizzle(sqlite, { schema });
      expect(getPostingDescription(db, "job-active")).toBe("Build Rust and SQLite engines.");
      expect(getPostingDescription(db, "job-skipped")).toBe("Enterprise quota carrying role.");
      expect(getPostingDescription(db, "job-empty")).toBe("");

      const hasDescRows = sqlite
        .prepare("SELECT id, has_description FROM job_postings ORDER BY id")
        .all();
      expect(hasDescRows).toEqual([
        { id: "job-active", has_description: 1 },
        { id: "job-base", has_description: 1 },
        { id: "job-empty", has_description: 0 },
        { id: "job-skipped", has_description: 1 },
      ]);

      const ftsIds = (
        sqlite.prepare("SELECT posting_id FROM job_postings_fts").all() as Array<{
          posting_id: string;
        }>
      ).map((r) => r.posting_id);
      expect(ftsIds).toEqual(["job-active"]);

      // Deleting a posting removes both its compressed description and FTS entry.
      sqlite.prepare("DELETE FROM applications WHERE id = 'app-active'").run();
      sqlite.prepare("DELETE FROM job_postings WHERE id = 'job-active'").run();
      expect(getPostingDescription(db, "job-active")).toBe("");
      expect(sqlite.prepare("SELECT posting_id FROM job_postings_fts").all()).toEqual([]);
    } finally {
      sqlite.close();
    }
  });
});

describe("Seed scenarios", () => {
  it("seeds a passed finding and a posting skipped by the experience rule as the filter decides", () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "active-autopilot");
      const rules = getCandidateProfile(handle.db)?.discoveryRules;
      expect(rules?.maxRequiredExperienceYears).toBe(9);
      const evaluate = compilePostingFilter(DiscoveryFilterRulesSchema.parse(rules));

      for (const id of ["job-supabase-platform-swe", "job-plaid-staff-fe"]) {
        const row = handle.db.select().from(jobPostings).where(eq(jobPostings.id, id)).get();
        expect(row?.experienceParserVersion).toBe(EXPERIENCE_PARSER_VERSION);
        expect(row && evaluate(row)).toEqual({
          verdict: row?.filterVerdict,
          reason: row?.filterReason,
        });
      }
      expect(
        handle.db.select().from(jobPostings).where(eq(jobPostings.id, "job-plaid-staff-fe")).get()
          ?.filterReason,
      ).toBe("Requires 12+ years of experience; you allow up to 9");
      expect(backfillExperienceRequirements(handle.db)).toBe(0);
    } finally {
      handle.close();
    }
  });

  it("seeds every scenario idempotently with valid keyword offsets", () => {
    const handle = openTestDatabase();
    try {
      const freshResult = seedTestScenario(handle.db, handle.sqlite, "fresh");
      expect(freshResult.counts.applications).toBe(0);
      const freshControl = getMissionControl(handle.db);
      expect(freshControl.onboarded).toBe(false);
      expect(getAppSettings(handle.db)).toMatchObject({ autoPrepare: false, autoSubmit: false });
      expect(freshControl.daemonState).toBe("paused");
      expect(freshControl.needsInput).toHaveLength(0);
      expect(freshControl.findings).toHaveLength(0);

      const onboardedResult = seedTestScenario(handle.db, handle.sqlite, "onboarded");
      expect(onboardedResult.counts.profiles).toBe(1);
      expect(onboardedResult.counts.knowledgeDocs).toBeGreaterThan(0);
      expect(onboardedResult.counts.applications).toBe(0);
      expect(searchKnowledgeDocs(handle.sqlite, "TypeScript")).not.toHaveLength(0);

      const autopilotFirst = seedTestScenario(handle.db, handle.sqlite, "active-autopilot");
      const autopilotSecond = seedTestScenario(handle.db, handle.sqlite, "active-autopilot");
      expect(autopilotSecond).toEqual(autopilotFirst);

      const autopilotControl = getMissionControl(handle.db);
      expect(autopilotControl.onboarded).toBe(true);
      expect(getAppSettings(handle.db)).toMatchObject({ autoPrepare: true, autoSubmit: true });
      expect(autopilotControl.needsInput.length).toBeGreaterThanOrEqual(1);
      expect(autopilotControl.working.length).toBeGreaterThanOrEqual(1);
      expect(autopilotControl.submitted.length).toBeGreaterThanOrEqual(1);
      expect(autopilotControl.findings.length).toBeGreaterThanOrEqual(1);

      const summaries = listApplications(handle.db);
      expect(summaries.length).toBeGreaterThan(0);
      let validatedSpans = 0;
      for (const summary of summaries) {
        const detail = getApplicationDetail(handle.db, summary.id);
        expect(detail).not.toBeNull();
        if (!detail) {
          continue;
        }
        for (const span of detail.jobPosting.keywordSpans) {
          validatedSpans += 1;
          expect(detail.jobPosting.description.slice(span.startOffset, span.endOffset)).toBe(
            span.text,
          );
        }
      }
      expect(validatedSpans).toBeGreaterThan(0);

      seedTestScenario(handle.db, handle.sqlite, "manual-review");
      const manualControl = getMissionControl(handle.db);
      expect(getAppSettings(handle.db)).toMatchObject({ autoPrepare: true, autoSubmit: false });
      expect(manualControl.needsInput.length).toBeGreaterThanOrEqual(1);
      expect(manualControl.needsInput.map((item) => item.needsInputReason).sort()).toEqual([
        "extension_required",
        "review_before_submit",
        "unresolved_fields",
      ]);

      seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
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
    const handle = openTestDatabase();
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

      seedTestScenario(handle.db, handle.sqlite, "fresh");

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

    const initialHandle = openDatabase(dbPath, { seedStarterBoards: false });
    try {
      seedTestScenario(initialHandle.db, initialHandle.sqlite, "active-autopilot");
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

    const mutatedHandle = openDatabase(dbPath, { seedStarterBoards: false });
    try {
      const updated = updateFieldAnswerByUser(mutatedHandle.db, {
        applicationId: "app-stripe-staff-fe",
        fieldKey: "question_31415901",
        value: { kind: "text", text: "Temporary mutated answer that should be rolled back." },
      });
      expect(updated.kind).toBe("updated");

      seedTestScenario(mutatedHandle.db, mutatedHandle.sqlite, "fresh");
      expect(getMissionControl(mutatedHandle.db).onboarded).toBe(false);
    } finally {
      mutatedHandle.close();
    }

    restoreCheckpoint({
      dbPath,
      checkpointsDir,
      name: "before-edits",
    });

    const restoredHandle = openDatabase(dbPath, { seedStarterBoards: false });
    try {
      const control = getMissionControl(restoredHandle.db);
      expect(control.onboarded).toBe(true);
      expect(getAppSettings(restoredHandle.db).autoPrepare).toBe(true);
      const stripe = getApplicationDetail(restoredHandle.db, "app-stripe-staff-fe");
      const why = stripe?.fields.find((row) => row.field.key === "question_31415901");
      expect(why?.answer).toMatchObject({ status: "ready", origin: "ai" });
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
