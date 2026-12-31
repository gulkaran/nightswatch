import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ApplicationDetail,
  ApplicationDetailSchema,
  MatchTabResponseSchema,
  MissionControlResponseSchema,
  PreparePostingResponseSchema,
  type SseEvent,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "../config.js";
import type { DatabaseHandle } from "../db/client.js";
import { applications, jobPostings, prepareJobs } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createPairingCode, pairExtension } from "../extension/pairing.js";
import { createApp } from "../http/app.js";
import type {
  AgenticProviderRunner,
  ProviderRunRequest,
  StructuredProviderRunner,
} from "../providers/index.js";
import type { FinalResumeValidator } from "../resume/index.js";
import { buildTestPdf } from "../resume/test-pdf.js";
import { claimNextPrepareJob, enqueuePrepare } from "./jobs.js";

const TESTDATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "testdata");
const ASHBY_FORM_URL = "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting";
const ASHBY_FORM = fs.readFileSync(path.join(TESTDATA, "ashby-openai-240d459b.json"), "utf8");

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** Answers every field the prompt asks for with its first option, or a stock value. */
function draftEveryField(prompt: string): unknown {
  const pattern =
    /^- key ("(?:[^"\\]|\\.)*"): .*\((\w+), (?:required|optional)\)\n(?: {2}options: ("(?:[^"\\]|\\.)*") = [^\n]*\n)? {2}TO DRAFT/gm;
  return {
    answers: [...prompt.matchAll(pattern)].map((match) => {
      const key = JSON.parse(match[1] as string);
      const firstOption = match[3] ? JSON.parse(match[3]) : null;
      if (firstOption !== null) {
        return { key, answer: "value", kind: "choice", optionIds: [firstOption] };
      }
      if (match[2] === "single_choice" || match[2] === "multi_choice") {
        return {
          key,
          answer: "value",
          kind: "search_choice",
          query: "San Francisco",
          accept: ["San Francisco"],
        };
      }
      if (match[2] === "boolean") {
        return { key, answer: "value", kind: "boolean", value: true };
      }
      if (match[2] === "date") {
        return { key, answer: "value", kind: "date", iso: "2026-06-01" };
      }
      return { key, answer: "value", kind: "text", text: "Drafted from the resume." };
    }),
  };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

interface HarnessOptions {
  /** Replies to the answer-drafting call. Defaults to answering everything. */
  draft?: (prompt: string) => unknown;
  /** Holds every answer-drafting call until it resolves. */
  draftGate?: Promise<void>;
  fetchImpl?: typeof fetch;
  handle?: DatabaseHandle;
  dataDir?: string;
}

function createHarness(options: HarnessOptions = {}) {
  const handle =
    options.handle ??
    (() => {
      const opened = openTestDatabase();
      seedTestScenario(opened.db, opened.sqlite, "manual-review");
      cleanups.push(() => opened.close());
      return opened;
    })();
  const dataDir =
    options.dataDir ??
    (() => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-prepare-test-"));
      cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
      return dir;
    })();

  const draftPrompts: string[] = [];
  const briefPrompts: string[] = [];
  const structuredRunner: StructuredProviderRunner = {
    async runStructured<T>(request: ProviderRunRequest<T>) {
      let reply: unknown;
      if (request.userPrompt.includes("## Draft answers to humanize")) {
        const keys = [...request.userPrompt.matchAll(/### key ("(?:[^"\\]|\\.)*")/g)].map(
          (m) => JSON.parse(m[1] as string) as string,
        );
        reply = {
          answers: keys.map((key) => ({ key, text: "Drafted from the resume." })),
        };
      } else if (request.userPrompt.includes("## Questions to write")) {
        draftPrompts.push(request.userPrompt);
        await options.draftGate;
        if (options.draft) {
          reply = options.draft(request.userPrompt);
        } else {
          const keys = [...request.userPrompt.matchAll(/^- key ("(?:[^"\\]|\\.)*"):/gm)].map(
            (m) => JSON.parse(m[1] as string) as string,
          );
          reply = {
            answers: keys.map((key) => ({ key, text: "Drafted from the resume." })),
          };
        }
      } else if (request.userPrompt.includes("## Application form")) {
        draftPrompts.push(request.userPrompt);
        await options.draftGate;
        reply = (options.draft ?? draftEveryField)(request.userPrompt);
      } else if (request.webSearch) {
        briefPrompts.push(request.userPrompt);
        reply = {
          brief: "- Notion builds connected docs and collaborative workspace software.",
        };
      } else {
        reply = {
          keywords: [{ keyword: "React", category: "technology", importance: "required" }],
        };
      }
      return {
        data: request.schema.parse(reply),
        provider: request.provider,
        model: request.model ?? null,
        durationMs: 3,
        retries: 0,
        rawOutput: "",
      };
    },
  };
  const agenticRunner: AgenticProviderRunner = {
    async runAgentic(request) {
      const jsonPath = path.join(request.runDir, "resume.json");
      const doc = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as {
        experience: Array<{ roles: Array<{ bullets: Array<{ id: string; text: string }> }> }>;
      };
      const firstBullet = doc.experience[0]?.roles[0]?.bullets[0];
      if (firstBullet) {
        firstBullet.text = "Built React tools for **450K engineers**.";
      }
      fs.writeFileSync(jsonPath, JSON.stringify(doc, null, 2), "utf8");
      return {
        provider: request.provider,
        model: request.model ?? "test-model",
        finalText: "- Changes:\n  - b1 | TAILOR | Matched React",
        toolTrace: [],
        rawStdout: "",
        rawStderr: "",
        durationMs: 5,
        exitCode: 0,
      };
    },
  };
  const pdfBytes = buildTestPdf([[{ x: 40, y: 740, text: "Alex Rivera", fontSize: 12 }]]);
  const validateFinalTex: FinalResumeValidator = async ({ runDir }) => {
    fs.writeFileSync(path.join(runDir, "resume.pdf"), pdfBytes);
    return {
      metrics: {
        ok: true,
        pageCount: 1,
        fillPct: 96,
        remainingHeightPt: 20,
        remainingLines: 1,
        overflowLines: 0,
        overfullBoxes: [],
        marginIssues: [],
        overlappingText: false,
        errors: [],
        hint: "PASS",
      },
      attempt: {
        attempt: 1,
        ok: true,
        durationMs: 1,
        pageCount: 1,
        fillPct: 96,
        errors: [],
        timestamp: new Date().toISOString(),
      },
    };
  };
  const fetchImpl =
    options.fetchImpl ??
    ((async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url === ASHBY_FORM_URL
        ? new Response(ASHBY_FORM, { headers: { "Content-Type": "application/json" } })
        : new Response("Not Found", { status: 404 });
    }) as typeof fetch);

  const eventBus = new EventBus();
  const events: SseEvent[] = [];
  cleanups.push(eventBus.subscribe((event) => events.push(event)));
  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 3000,
    dataDir,
    dbPath: ":memory:",
    checkpointsDir: path.join(dataDir, "checkpoints"),
    auth: { mode: "local" },
    webDistDir: "/tmp/nightswatch-nonexistent-web-dist",
    extensionId: null,
    submitUrlRewrites: [],
  };
  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus,
    heartbeatIntervalMs: 60_000,
    fetchImpl,
    structuredRunner,
    agenticRunner,
    tectonicBin: "/fake/tectonic",
    validateFinalTex,
    providerWhichImpl: () => null,
  });
  cleanups.push(() => app.drainQueues());

  const prepare = (postingId: string) =>
    app.request(`/api/postings/${postingId}/prepare`, { method: "POST" });
  const detail = async (applicationId: string): Promise<ApplicationDetail> =>
    ApplicationDetailSchema.parse(
      await (await app.request(`/api/applications/${applicationId}`)).json(),
    );
  const working = async () =>
    MissionControlResponseSchema.parse(await (await app.request("/api/mission-control")).json())
      .working;
  const settled = (applicationId: string, status: "succeeded" | "failed" = "succeeded") =>
    vi.waitFor(
      async () => {
        const current = await detail(applicationId);
        expect(current.prepare?.status).toBe(status);
        return current;
      },
      { timeout: 10_000, interval: 20 },
    );

  return {
    app,
    handle,
    dataDir,
    events,
    draftPrompts,
    briefPrompts,
    prepare,
    detail,
    working,
    settled,
  };
}

describe("Prepare", () => {
  it("prepares a matched finding through the paired extension and reuses the web queue", async () => {
    const { app, handle, settled, prepare } = createHarness();
    const route = "/api/extension/postings/job-notion-editor-swe/prepare";
    expect((await app.request(route, { method: "POST" })).status).toBe(401);
    const pairing = pairExtension(handle.db, {
      code: createPairingCode(handle.db).code,
      deviceName: "Chrome",
    });
    const headers = {
      Authorization: `Bearer ${pairing?.token}`,
      "Content-Type": "application/json",
    };
    const match = async () => {
      const response = await app.request("/api/extension/match", {
        method: "POST",
        headers,
        body: JSON.stringify({ tabUrl: "https://jobs.ashbyhq.com/notion/8822/application" }),
      });
      return MatchTabResponseSchema.parse(await response.json());
    };
    expect(await match()).toMatchObject({ match: "not_prepared", applicationId: null });
    const res = await app.request(route, { method: "POST", headers });
    expect(res.status).toBe(202);
    const { applicationId } = PreparePostingResponseSchema.parse(await res.json());
    const again = await prepare("job-notion-editor-swe");
    expect(again.status).toBe(200);
    expect(PreparePostingResponseSchema.parse(await again.json()).applicationId).toBe(
      applicationId,
    );
    const detail = await settled(applicationId);
    expect(await match()).toMatchObject({
      match: "prepared",
      application: {
        id: applicationId,
        fields: detail.fields,
        resumePath: `/api/extension/applications/${applicationId}/resume.pdf`,
      },
    });
  });

  it("prepares a finding on an automatic board through every stage into Needs Your Input", async () => {
    const harness = createHarness();
    const res = await harness.prepare("job-notion-editor-swe");
    expect(res.status).toBe(202);
    const queued = PreparePostingResponseSchema.parse(await res.json());
    expect(queued.prepare.status).toBe("queued");

    // Pressing Prepare again leaves the job alone.
    const again = await harness.prepare("job-notion-editor-swe");
    expect(again.status).toBe(200);
    expect(PreparePostingResponseSchema.parse(await again.json()).applicationId).toBe(
      queued.applicationId,
    );

    const prepared = await harness.settled(queued.applicationId);
    expect(prepared.traceSteps.map((step) => [step.stage, step.status])).toEqual([
      ["discover", "succeeded"],
      ["filter", "succeeded"],
      ["capture_form", "succeeded"],
      ["extract_keywords", "succeeded"],
      ["tailor_resume", "succeeded"],
      ["draft_answers", "succeeded"],
    ]);
    expect(prepared.application).toMatchObject({
      status: "needs_input",
      needsInputReason: "review_before_submit",
      prepareStatus: "succeeded",
    });
    expect(prepared.tailoredResume?.pdfPath).toBeTruthy();
    expect(harness.briefPrompts).toHaveLength(1);
    expect(harness.draftPrompts[0]).toContain("## Company brief");
    expect(harness.draftPrompts[0]).toContain("Notion builds connected docs");
    const pdf = await harness.app.request(`/api/applications/${queued.applicationId}/resume.pdf`);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");

    const fields = new Map(prepared.fields.map((row) => [row.field.key, row]));
    expect(fields.get("question_10174617004")?.answer).toEqual({
      status: "ready",
      value: { kind: "choice", optionIds: ["32770984004"] },
      origin: "profile",
    });
    const years = fields.get("question_10174615004");
    expect(years?.answer).toMatchObject({
      origin: "profile",
      value: { kind: "choice", optionIds: ["32770959004"] },
    });
    expect(fields.get("question_10174611004")?.answer).toMatchObject({
      origin: "ai",
      value: { kind: "text", text: "Drafted from the resume." },
    });
    expect(
      prepared.fields.filter((row) => row.field.required && row.answer.status === "unresolved"),
    ).toEqual([]);

    // The final event carries the Needs Your Input state.
    const last = harness.events.filter(
      (event) =>
        event.type === "application.updated" && event.applicationId === queued.applicationId,
    );
    expect(last.at(-1)).toMatchObject({ status: "needs_input" });
  });

  it.each(["rippling", "lever"])(
    "waits for the live form on %s without capturing or drafting",
    async (source) => {
      const harness = createHarness({ draft: () => ({ answers: [] }) });
      harness.handle.db
        .update(jobPostings)
        .set({ source })
        .where(eq(jobPostings.id, "job-notion-ai-pe"))
        .run();

      const assisted = PreparePostingResponseSchema.parse(
        await (await harness.prepare("job-notion-ai-pe")).json(),
      );
      const assistedDetail = await harness.settled(assisted.applicationId);
      expect(assistedDetail.application.needsInputReason).toBe("extension_required");
      expect(assistedDetail.fields).toEqual([]);
      expect(assistedDetail.traceSteps.map((step) => step.stage)).toEqual([
        "discover",
        "filter",
        "extract_keywords",
        "tailor_resume",
      ]);
      expect(harness.draftPrompts).toEqual([]);
    },
  );

  it("flags missing required API answers", async () => {
    const harness = createHarness({ draft: () => ({ answers: [] }) });
    const automatic = PreparePostingResponseSchema.parse(
      await (await harness.prepare("job-notion-editor-swe")).json(),
    );
    const unresolved = await harness.settled(automatic.applicationId);
    expect(unresolved.application.needsInputReason).toBe("unresolved_fields");
    expect(
      unresolved.fields.find((row) => row.field.key === "question_10174611004")?.answer.status,
    ).toBe("unresolved");
  });

  it("runs two jobs at once, pauses a dismissed posting's job, and resumes it on restore", async () => {
    const gate = deferred();
    const harness = createHarness({ draftGate: gate.promise });
    const ids: string[] = [];
    for (const postingId of ["job-notion-editor-swe", "job-notion-ai-pe", "job-notion-staff-pe"]) {
      const res = await harness.prepare(postingId);
      expect(res.status).toBe(202);
      ids.push(PreparePostingResponseSchema.parse(await res.json()).applicationId);
    }

    // All three wait under Working: two running, one queued.
    const working = await harness.working();
    const statusOf = (id: string) => working.find((item) => item.id === id)?.prepareStatus;
    expect(ids.map(statusOf)).toEqual(["running", "running", "queued"]);

    expect(
      (await harness.app.request("/api/postings/job-notion-staff-pe/dismiss", { method: "POST" }))
        .status,
    ).toBe(200);
    expect((await harness.prepare("job-notion-staff-pe")).status).toBe(409);
    gate.resolve();
    await harness.settled(ids[0] as string);
    await harness.settled(ids[1] as string);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect((await harness.detail(ids[2] as string)).prepare?.status).toBe("queued");

    const restore = await harness.app.request("/api/postings/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ postingIds: ["job-notion-staff-pe"] }),
    });
    expect(restore.status).toBe(200);
    const resumed = await harness.settled(ids[2] as string);
    expect(resumed.application.status).toBe("needs_input");
  });

  it("restarts a job a stopped server left running, reusing the stages that finished", async () => {
    const first = createHarness();
    const prepared = PreparePostingResponseSchema.parse(
      await (await first.prepare("job-notion-editor-swe")).json(),
    );
    await first.settled(prepared.applicationId);

    // A server that stopped mid-run leaves the row running.
    first.handle.db
      .update(prepareJobs)
      .set({ status: "running", finishedAt: null })
      .where(eq(prepareJobs.applicationId, prepared.applicationId))
      .run();

    const restarted = createHarness({ handle: first.handle, dataDir: first.dataDir });
    const resumed = await restarted.settled(prepared.applicationId);
    expect(resumed.prepare?.attempts).toBe(2);
    const second = resumed.traceSteps.slice(6).map((step) => [step.stage, step.status]);
    expect(second).toEqual([
      ["capture_form", "succeeded"],
      ["extract_keywords", "skipped"],
      ["tailor_resume", "skipped"],
      ["draft_answers", "succeeded"],
    ]);
    // Fields answered on the first run are kept, so the second run drafts nothing.
    expect(restarted.draftPrompts).toEqual([]);
  });

  it("records a failed stage and lets Prepare run again", async () => {
    let formUp = false;
    const harness = createHarness({
      fetchImpl: (async (input: string | URL | Request) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return formUp && url === ASHBY_FORM_URL
          ? new Response(ASHBY_FORM, { headers: { "Content-Type": "application/json" } })
          : new Response("Unavailable", { status: 503 });
      }) as typeof fetch,
    });
    const { applicationId } = PreparePostingResponseSchema.parse(
      await (await harness.prepare("job-notion-editor-swe")).json(),
    );
    const failed = await harness.settled(applicationId, "failed");
    expect(failed.prepare?.error).toBeTruthy();
    expect(failed.application).toMatchObject({ status: "working", prepareStatus: "failed" });
    expect(failed.traceSteps.at(-1)).toMatchObject({ stage: "capture_form", status: "failed" });

    formUp = true;
    expect((await harness.prepare("job-notion-editor-swe")).status).toBe(202);
    expect((await harness.settled(applicationId)).application.status).toBe("needs_input");
  });

  it("closes a vanished posting when captureForm hits 404, refuses re-prepare, and lets Working dismiss and restore it", async () => {
    const harness = createHarness({
      fetchImpl: (async () =>
        new Response(JSON.stringify({ data: { jobPosting: null } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch,
    });
    const { applicationId } = PreparePostingResponseSchema.parse(
      await (await harness.prepare("job-notion-editor-swe")).json(),
    );
    const failed = await harness.settled(applicationId, "failed");
    expect(failed.application).toMatchObject({ status: "working", prepareStatus: "failed" });
    expect(failed.jobPosting.closure).toMatchObject({ reason: "unseen" });
    expect((await harness.working()).map((item) => item.id)).toContain(applicationId);

    const retryRes = await harness.prepare("job-notion-editor-swe");
    expect(retryRes.status).toBe(409);

    const dismissRes = await harness.app.request("/api/postings/job-notion-editor-swe/dismiss", {
      method: "POST",
    });
    expect(dismissRes.status).toBe(200);
    expect((await harness.working()).map((item) => item.id)).not.toContain(applicationId);
    expect((await harness.detail(applicationId)).jobPosting.dismissedAt).not.toBeNull();

    const restoreRes = await harness.app.request("/api/postings/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ postingIds: ["job-notion-editor-swe"] }),
    });
    expect(restoreRes.status).toBe(200);
    expect((await harness.working()).map((item) => item.id)).toContain(applicationId);
  });

  it("claims freshly discovered postings ahead of older queued Prepare jobs", () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    cleanups.push(() => handle.close());

    const rows = handle.db
      .select({ appId: applications.id, postingId: applications.jobPostingId })
      .from(applications)
      .all();
    const [older, newer] = rows;
    if (!older || !newer) {
      throw new Error("Expected at least two seeded applications");
    }

    handle.db
      .update(jobPostings)
      .set({ discoveredAt: "2026-04-01T00:00:00.000Z" })
      .where(eq(jobPostings.id, older.postingId))
      .run();
    handle.db
      .update(jobPostings)
      .set({ discoveredAt: "2026-04-10T12:00:00.000Z" })
      .where(eq(jobPostings.id, newer.postingId))
      .run();

    // Enqueue older first, then newer a minute later.
    enqueuePrepare(handle.db, older.appId, new Date("2026-04-10T12:00:00.000Z"));
    enqueuePrepare(handle.db, newer.appId, new Date("2026-04-10T12:01:00.000Z"));

    expect(claimNextPrepareJob(handle.db)?.applicationId).toBe(newer.appId);
    expect(claimNextPrepareJob(handle.db)?.applicationId).toBe(older.appId);
  });
});
