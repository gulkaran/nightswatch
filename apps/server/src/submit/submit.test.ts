import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  DraftGaps,
  PageBlocker,
  PlannedField,
  VerificationCodePrompt,
} from "@nightswatch/form-driver";
import {
  type AnswerValue,
  type ApplicationDetail,
  ApplicationDetailSchema,
  type FillReport,
  type FormField,
  type SeedScenario,
  type SseEvent,
  SubmitApplicationResponseSchema,
  SubmitOutcomesResponseSchema,
  SubmitVerificationCodeResponseSchema,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerConfig } from "../config.js";
import type { DatabaseHandle } from "../db/client.js";
import { jobPostings } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import type { pollGmailVerificationCode } from "../gmail/service.js";
import { createApp } from "../http/app.js";
import type { ProviderRunRequest, StructuredProviderRunner } from "../providers/index.js";
import { getAppSettings, updateAppSettings } from "../settings/index.js";
import { setConnectionSecret } from "../settings/secrets.js";
import type { ConfirmationWait, FormWait, OpenSubmitPageInput, SubmitPage } from "./page.js";
import {
  claimNextSubmitRun,
  enqueueSubmit,
  markAwaitingVerificationCode,
  markSubmitting,
} from "./runs.js";

const PREPARE_TESTDATA = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../prepare/testdata",
);
const ASHBY_FORM_URL = "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting";
const ASHBY_FORM = fs.readFileSync(
  path.join(PREPARE_TESTDATA, "ashby-openai-240d459b.json"),
  "utf8",
);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const WORKABLE = { app: "app-huggingface-oss-mle", posting: "job-huggingface-oss-mle" };
const GREENHOUSE = { app: "app-discord-data-eng", posting: "job-discord-data-eng" };
const ASHBY = { app: "app-openai-research-eng", posting: "job-openai-research-eng" };
const LEVER = { app: "app-palantir-abp", posting: "job-palantir-abp" };

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

/** How the fake posting page behaves. Every default is the happy path. */
interface PageScript {
  form?: FormWait;
  /** Fields the page renders that the plan lacks; the fill hands them to the drafter. */
  pageOnly?: FormField[];
  /** Reports these fields as holding nothing, whatever the plan says. */
  failing?: string[];
  observedOverrides?: Record<string, AnswerValue>;
  blockerAfterFill?: PageBlocker;
  confirmation?: ConfirmationWait;
  confirmationSequence?: ConfirmationWait[];
  /** Holds `open` until it resolves. */
  openGate?: Promise<void>;
  openError?: Error;
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A fake browser page: it reports each planned answer as what the page holds. */
function fakeBrowser(script: PageScript = {}) {
  const log = {
    opened: [] as { url: string; input: OpenSubmitPageInput }[],
    filled: [] as PlannedField[][],
    clicks: 0,
    submittedCodes: [] as { prompt: VerificationCodePrompt; code: string }[],
  };
  let url = "about:blank";
  let confirmIndex = 0;
  const open = async (input: OpenSubmitPageInput): Promise<SubmitPage> => ({
    async open(target) {
      url = target;
      log.opened.push({ url: target, input });
      await script.openGate;
      if (script.openError) {
        throw script.openError;
      }
    },
    async waitForForm() {
      return script.form ?? { kind: "form", fields: [] };
    },
    async fill(plan: PlannedField[], draft: DraftGaps): Promise<FillReport> {
      log.filled.push(plan);
      const drafted = new Map(
        (script.pageOnly?.length ? await draft(script.pageOnly) : []).map((entry) => [
          entry.key,
          entry.answer,
        ]),
      );
      const entries = [
        ...plan,
        ...(script.pageOnly ?? []).map((field) => ({
          field,
          answer: drafted.get(field.key) ?? {
            status: "unresolved" as const,
            value: null,
            origin: null,
          },
        })),
      ];
      return {
        frameUrl: url,
        passes: 1,
        stable: true,
        fields: entries.map(({ field, answer }) => {
          const failing = script.failing?.includes(field.key) ?? false;
          const observed = failing ? null : (script.observedOverrides?.[field.key] ?? answer.value);
          return {
            field,
            status:
              answer.status === "unresolved" ? "unresolved" : failing ? "mismatch" : "verified",
            expected: answer.value,
            observed,
            detail: failing ? "The page held nothing" : null,
          };
        }),
      };
    },
    async detectBlocker() {
      return script.blockerAfterFill ?? null;
    },
    async clickSubmit() {
      log.clicks += 1;
    },
    async submitVerificationCode(prompt, code) {
      log.submittedCodes.push({ prompt, code });
    },
    async waitForConfirmation() {
      if (script.confirmationSequence && script.confirmationSequence.length > 0) {
        const next = script.confirmationSequence[confirmIndex];
        confirmIndex += 1;
        return next ?? { kind: "confirmed" };
      }
      return script.confirmation ?? { kind: "confirmed" };
    },
    url: () => url,
    async screenshot(file) {
      fs.writeFileSync(file, PNG);
    },
    async close() {},
  });
  return { open, log };
}

interface HarnessOptions {
  scenario?: SeedScenario;
  page?: PageScript;
  handle?: DatabaseHandle;
  dataDir?: string;
  autoSubmit?: boolean;
  draft?: (prompt: string) => unknown;
  pollVerificationCode?: typeof pollGmailVerificationCode;
  verificationCodeTimeoutMs?: number;
}

function createHarness(options: HarnessOptions = {}) {
  const handle =
    options.handle ??
    (() => {
      const opened = openTestDatabase();
      seedTestScenario(opened.db, opened.sqlite, options.scenario ?? "ready-to-submit");
      cleanups.push(() => opened.close());
      return opened;
    })();
  const dataDir =
    options.dataDir ??
    (() => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-submit-test-"));
      cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
      return dir;
    })();
  const browser = fakeBrowser(options.page);
  const draftPrompts: string[] = [];
  const structuredRunner: StructuredProviderRunner = {
    async runStructured<T>(request: ProviderRunRequest<T>) {
      draftPrompts.push(request.userPrompt);
      return {
        data: request.schema.parse(
          (options.draft ?? (() => ({ answers: [] })))(request.userPrompt),
        ),
        provider: request.provider,
        model: request.model ?? null,
        durationMs: 3,
        retries: 0,
        rawOutput: "",
      };
    },
  };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return url === ASHBY_FORM_URL
      ? new Response(ASHBY_FORM, { headers: { "Content-Type": "application/json" } })
      : new Response("Not Found", { status: 404 });
  }) as typeof fetch;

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
    providerWhichImpl: () => null,
    openSubmitPage: browser.open,
    pollVerificationCode: options.pollVerificationCode,
    submitTiming: {
      formTimeoutMs: 50,
      confirmTimeoutMs: 50,
      verificationCodeTimeoutMs: options.verificationCodeTimeoutMs ?? 500,
      gmailPollIntervalMs: 10,
    },
  });
  cleanups.push(() => app.drainQueues());

  const submit = (applicationId: string) =>
    app.request(`/api/applications/${applicationId}/submit`, { method: "POST" });
  const detail = async (applicationId: string): Promise<ApplicationDetail> =>
    ApplicationDetailSchema.parse(
      await (await app.request(`/api/applications/${applicationId}`)).json(),
    );
  const settled = (applicationId: string) =>
    vi.waitFor(
      async () => {
        const current = await detail(applicationId);
        expect(current.submitRun?.status).toBe("finished");
        return current;
      },
      { timeout: 10_000, interval: 20 },
    );
  const setAutoSubmit = (autoSubmit: boolean) =>
    app.request("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoSubmit }),
    });

  return {
    app,
    handle,
    dataDir,
    events,
    browser: browser.log,
    draftPrompts,
    submit,
    detail,
    settled,
    setAutoSubmit,
  };
}

function finished(detailed: ApplicationDetail) {
  const run = detailed.submitRun;
  if (run?.status !== "finished") {
    throw new Error(`Expected a finished run, got ${run?.status ?? "none"}`);
  }
  return run;
}

it("records an external submission once without sending or guessing answers", async () => {
  const harness = createHarness();
  const before = await harness.detail(WORKABLE.app);
  const originalKeys = before.fields.map((field) => field.field.key);
  expect(originalKeys.length).toBeGreaterThan(0);

  const mark = () =>
    harness.app.request(`/api/applications/${WORKABLE.app}/submitted`, { method: "POST" });
  expect((await mark()).status).toBe(200);
  expect((await mark()).status).toBe(200);
  const detail = await harness.detail(WORKABLE.app);
  expect(detail.application.status).toBe("submitted");
  expect(detail.readOnly).toBe(true);
  expect(detail.fields.map((field) => field.field.key)).toEqual(originalKeys);
  expect(detail.fields.every((field) => field.submittedValue === null)).toBe(true);
  expect(detail.submitRun).toBeNull();
  expect(harness.browser.opened).toHaveLength(0);
  expect(
    harness.events.filter(
      (event) => event.type === "application.updated" && event.status === "submitted",
    ),
  ).toHaveLength(1);
  expect((await harness.submit(WORKABLE.app)).status).toBe(409);
});

describe("Submit Runner", () => {
  it("submits on the user's Submit, records what the page held, and keeps the screenshot", async () => {
    const normalizedEmail: AnswerValue = {
      kind: "text",
      text: "ALEX.RIVERA@EXAMPLE.COM",
    };
    const harness = createHarness({
      page: { observedOverrides: { email: normalizedEmail } },
    });
    const resume = path.join(harness.dataDir, "resumes", WORKABLE.app, "Alex-Rivera-Resume.pdf");
    fs.mkdirSync(path.dirname(resume), { recursive: true });
    fs.writeFileSync(resume, "%PDF-1.4\n");
    const res = await harness.submit(WORKABLE.app);
    expect(res.status).toBe(202);
    const queued = SubmitApplicationResponseSchema.parse(await res.json());
    expect(queued.run).toMatchObject({ trigger: "user", status: "queued" });

    const done = await harness.settled(WORKABLE.app);
    expect(done.application).toMatchObject({ status: "submitted", needsInputReason: null });
    expect(done.application.submittedAt).not.toBeNull();
    const run = finished(done);
    expect(run).toMatchObject({ id: queued.run.id, outcome: "submitted", hasScreenshot: true });
    expect(run.finalUrl).toBe("https://apply.workable.com/huggingface/j/19A136F8E2/apply/");
    expect(run.fillReport?.fields.every((entry) => entry.status === "verified")).toBe(true);
    expect(done.fields.length).toBeGreaterThan(0);
    expect(done.fields.map((entry) => entry.field.key)).toContain("email");
    for (const entry of done.fields) {
      if (entry.field.key === "email") {
        expect(entry.submittedValue).toEqual(normalizedEmail);
        expect(entry.submittedValue).not.toEqual(entry.answer.value);
      } else {
        expect(entry.submittedValue).toEqual(entry.answer.value);
      }
    }
    expect(harness.browser.clicks).toBe(1);
    expect(harness.browser.opened[0]?.input.files.tailored_resume?.name).toBe(
      "Alex-Rivera-Resume.pdf",
    );
    expect(
      done.traceSteps.filter((step) => step.stage === "fill" || step.stage === "submit"),
    ).toMatchObject([
      { stage: "fill", status: "succeeded" },
      { stage: "submit", status: "succeeded" },
    ]);
    expect(harness.events).toContainEqual(
      expect.objectContaining({
        type: "application.updated",
        applicationId: WORKABLE.app,
        status: "submitted",
      }),
    );

    const shot = await harness.app.request(
      `/api/applications/${WORKABLE.app}/submit-runs/${run.id}/screenshot.png`,
    );
    expect(shot.status).toBe(200);
    expect(shot.headers.get("Content-Type")).toBe("image/png");
    expect(Buffer.from(await shot.arrayBuffer())).toEqual(PNG);
    const elsewhere = await harness.app.request(
      `/api/applications/${GREENHOUSE.app}/submit-runs/${run.id}/screenshot.png`,
    );
    expect(elsewhere.status).toBe(404);

    // A submitted application can't be submitted again.
    expect((await harness.submit(WORKABLE.app)).status).toBe(409);
  });

  it("leaves a queued run alone when Submit is pressed again, and refuses the wrong boards", async () => {
    const gate = deferred();
    const harness = createHarness({ page: { openGate: gate.promise } });
    const first = SubmitApplicationResponseSchema.parse(
      await (await harness.submit(GREENHOUSE.app)).json(),
    );
    const again = await harness.submit(GREENHOUSE.app);
    expect(again.status).toBe(200);
    expect(SubmitApplicationResponseSchema.parse(await again.json()).run.id).toBe(first.run.id);
    const working = await harness.detail(GREENHOUSE.app);
    expect(working.application.status).toBe("working");
    gate.resolve();
    await harness.settled(GREENHOUSE.app);
    expect(harness.browser.clicks).toBe(1);

    expect((await harness.submit("app-missing")).status).toBe(404);

    const assisted = createHarness({ scenario: "manual-review" });
    const refused = await assisted.submit("app-acme-senior-swe");
    expect(refused.status).toBe(409);
    expect((await assisted.detail("app-acme-senior-swe")).application).toMatchObject({
      status: "needs_input",
      needsInputReason: "extension_required",
    });
  });

  it("never clicks submit on a page with a CAPTCHA and hands it to the user", async () => {
    const harness = createHarness({
      page: {
        form: {
          kind: "blocked",
          blocker: { kind: "captcha", detail: "The page shows a reCAPTCHA challenge" },
        },
      },
    });
    await harness.submit(GREENHOUSE.app);
    const done = await harness.settled(GREENHOUSE.app);
    expect(done.application).toMatchObject({
      status: "needs_input",
      needsInputReason: "blocker_captcha",
    });
    expect(finished(done)).toMatchObject({
      outcome: "captcha",
      detail: "The page shows a reCAPTCHA challenge",
      fillReport: null,
    });
    expect(harness.browser.clicks).toBe(0);
    expect(done.traceSteps.find((step) => step.stage === "submit")).toMatchObject({
      status: "skipped",
      error: "The page shows a reCAPTCHA challenge",
    });
  });

  it("hands a sign-in wall to the user as blocker_auth", async () => {
    const harness = createHarness({
      page: {
        blockerAfterFill: {
          kind: "login_wall",
          detail: "The page asks to sign in or create an account",
        },
      },
    });
    await harness.submit(ASHBY.app);
    const done = await harness.settled(ASHBY.app);
    expect(done.application.needsInputReason).toBe("blocker_auth");
    expect(finished(done).outcome).toBe("login_wall");
    expect(finished(done).fillReport).not.toBeNull();
    expect(harness.browser.clicks).toBe(0);
  });

  it("reports a CAPTCHA that appears after the click as blocker_captcha", async () => {
    const harness = createHarness({
      page: {
        confirmation: {
          kind: "blocked",
          blocker: { kind: "captcha", detail: "The page shows a reCAPTCHA challenge" },
        },
      },
    });
    await harness.submit(WORKABLE.app);
    const done = await harness.settled(WORKABLE.app);
    expect(done.application.needsInputReason).toBe("blocker_captcha");
    expect(finished(done).detail).toBe(
      "The page shows a reCAPTCHA challenge after the submit click",
    );
    expect(harness.browser.clicks).toBe(1);
  });

  it("marks a click with no confirmation submit_unconfirmed and never runs it again", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    cleanups.push(() => handle.close());
    const harness = createHarness({ handle, page: { confirmation: { kind: "timeout" } } });
    await harness.submit(WORKABLE.app);
    const done = await harness.settled(WORKABLE.app);
    expect(done.application).toMatchObject({
      status: "needs_input",
      needsInputReason: "submit_unconfirmed",
    });
    expect(finished(done)).toMatchObject({ outcome: "unconfirmed", hasScreenshot: true });
    expect(finished(done).detail).toContain("never tried again");

    // A restart finds nothing to run.
    const restarted = createHarness({ handle, dataDir: harness.dataDir });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(restarted.browser.opened).toHaveLength(0);
    expect((await restarted.detail(WORKABLE.app)).submitRun?.id).toBe(finished(done).id);

    // The click may have gone through, so Submit can't send it again.
    const again = await restarted.submit(WORKABLE.app);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "Finish this application on the posting" });
    expect(restarted.browser.opened).toHaveLength(0);
  });

  it("holds back a form whose fields didn't take their answers, with the fill report", async () => {
    const harness = createHarness({ page: { failing: ["email"] } });
    await harness.submit(WORKABLE.app);
    const done = await harness.settled(WORKABLE.app);
    expect(done.application.needsInputReason).toBe("blocker_submission_error");
    const run = finished(done);
    expect(run.outcome).toBe("gate_failed");
    expect(run.detail).toBe(`1 field didn't take their answer: "Email" (The page held nothing)`);
    expect(run.fillReport?.fields.find((entry) => entry.field.key === "email")?.status).toBe(
      "mismatch",
    );
    expect(harness.browser.clicks).toBe(0);
    expect(done.traceSteps.find((step) => step.stage === "fill")?.status).toBe("failed");
  });

  it("holds back a page field nobody could answer as unresolved_fields", async () => {
    const harness = createHarness({
      page: {
        pageOnly: [
          {
            key: "team_choice",
            label: "Which team would you join first?",
            kind: "text",
            required: true,
            source: "page",
            options: null,
          },
        ],
      },
    });
    await harness.submit(WORKABLE.app);
    const done = await harness.settled(WORKABLE.app);
    expect(done.application.needsInputReason).toBe("unresolved_fields");
    expect(finished(done)).toMatchObject({
      outcome: "gate_failed",
      detail: `1 field has no answer: "Which team would you join first?"`,
    });
    // The page's field is stored, so the user can answer it.
    expect(done.fields.find((entry) => entry.field.key === "team_choice")?.field.source).toBe(
      "page",
    );
    expect(harness.draftPrompts).toHaveLength(1);
    const early = await harness.submit(WORKABLE.app);
    expect(early.status).toBe(409);
    expect(await early.json()).toEqual({
      error: "Answer every required field before submitting",
    });
  });

  it("finishes a run whose browser fails as blocker_submission_error", async () => {
    const harness = createHarness({ page: { openError: new Error("net::ERR_CONNECTION_RESET") } });
    await harness.submit(LEVER.app);
    const done = await harness.settled(LEVER.app);
    expect(done.application.needsInputReason).toBe("blocker_submission_error");
    expect(finished(done)).toMatchObject({
      outcome: "error",
      detail: "net::ERR_CONNECTION_RESET",
    });
  });

  it("adopts the page's fields for a board whose form only the page shows", async () => {
    const pageFields: FormField[] = [
      {
        key: "name",
        label: "Full name",
        kind: "text",
        required: true,
        source: "page",
        options: null,
      },
      { key: "email", label: "Email", kind: "text", required: true, source: "page", options: null },
      {
        key: "cards[why][field0]",
        label: "Why do you want to work at Palantir?",
        kind: "text",
        required: true,
        source: "page",
        options: null,
      },
    ];
    const harness = createHarness({
      page: { form: { kind: "form", fields: pageFields } },
      draft: () => ({
        answers: [
          {
            key: "cards[why][field0]",
            answer: "value",
            kind: "text",
            text: "Palantir's work matters.",
          },
        ],
      }),
    });
    await harness.submit(LEVER.app);
    const done = await harness.settled(LEVER.app);
    expect(done.application.status).toBe("submitted");
    expect(done.fields.map((entry) => [entry.field.key, entry.field.source])).toEqual([
      ["name", "page"],
      ["email", "page"],
      ["cards[why][field0]", "page"],
    ]);
    expect(harness.browser.filled[0]?.map((entry) => entry.answer.value)).toEqual([
      { kind: "text", text: "Alex Rivera" },
      { kind: "text", text: "alex.rivera@example.com" },
      { kind: "text", text: "Palantir's work matters." },
    ]);
  });

  it("hands a prepared application to Auto Submit only while Auto Submit is on", async () => {
    const off = createHarness();
    expect(
      (await off.app.request(`/api/postings/${ASHBY.posting}/prepare`, { method: "POST" })).status,
    ).toBe(202);
    const waiting = await vi.waitFor(
      async () => {
        const current = await off.detail(ASHBY.app);
        expect(current.prepare?.status).toBe("succeeded");
        return current;
      },
      { timeout: 10_000, interval: 20 },
    );
    expect(waiting.application).toMatchObject({
      status: "needs_input",
      needsInputReason: "review_before_submit",
    });
    expect(waiting.submitRun).toBeNull();
    expect(off.draftPrompts).toHaveLength(0);

    const on = createHarness();
    expect((await on.setAutoSubmit(true)).status).toBe(200);
    await on.app.request(`/api/postings/${ASHBY.posting}/prepare`, { method: "POST" });
    const done = await on.settled(ASHBY.app);
    expect(done.application.status).toBe("submitted");
    expect(finished(done)).toMatchObject({ trigger: "auto", outcome: "submitted" });
  });

  it("restarts a run stopped before its click and never repeats one stopped after it", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    cleanups.push(() => handle.close());
    enqueueSubmit(handle.db, WORKABLE.app, "user");
    enqueueSubmit(handle.db, GREENHOUSE.app, "user");
    const clicked = claimNextSubmitRun(handle.db);
    const stopped = claimNextSubmitRun(handle.db);
    if (!clicked || !stopped) {
      throw new Error("Expected two claimed runs");
    }
    markSubmitting(handle.db, clicked);

    const harness = createHarness({ handle });
    const [clickedApp, stoppedApp] =
      (await harness.detail(WORKABLE.app)).submitRun?.id === clicked
        ? [WORKABLE.app, GREENHOUSE.app]
        : [GREENHOUSE.app, WORKABLE.app];
    const unconfirmed = await harness.detail(clickedApp);
    expect(unconfirmed.application).toMatchObject({
      status: "needs_input",
      needsInputReason: "submit_unconfirmed",
    });
    expect(finished(unconfirmed).outcome).toBe("unconfirmed");

    const resumed = await harness.settled(stoppedApp);
    expect(resumed.application.status).toBe("submitted");
    expect(harness.browser.opened).toHaveLength(1);
  });

  it("counts each board's finished runs by outcome", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    cleanups.push(() => handle.close());

    const errorHarness = createHarness({
      handle,
      page: { openError: new Error("net::ERR_CONNECTION_RESET") },
    });
    expect((await errorHarness.submit(GREENHOUSE.app)).status).toBe(202);
    await errorHarness.settled(GREENHOUSE.app);

    const captchaHarness = createHarness({
      handle,
      dataDir: errorHarness.dataDir,
      page: {
        form: {
          kind: "blocked",
          blocker: { kind: "captcha", detail: "The page shows a reCAPTCHA challenge" },
        },
      },
    });
    const secondRes = await captchaHarness.submit(GREENHOUSE.app);
    expect(secondRes.status).toBe(202);
    const secondQueued = SubmitApplicationResponseSchema.parse(await secondRes.json());
    await vi.waitFor(
      async () => {
        const current = await captchaHarness.detail(GREENHOUSE.app);
        expect(current.submitRun?.id).toBe(secondQueued.run.id);
        expect(current.submitRun?.status).toBe("finished");
      },
      { timeout: 10_000, interval: 20 },
    );

    const timeoutHarness = createHarness({
      handle,
      dataDir: errorHarness.dataDir,
      page: { confirmation: { kind: "timeout" } },
    });
    expect((await timeoutHarness.submit(WORKABLE.app)).status).toBe(202);
    await timeoutHarness.settled(WORKABLE.app);

    const res = await timeoutHarness.app.request("/api/submit/outcomes");
    expect(res.status).toBe(200);
    const { boards } = SubmitOutcomesResponseSchema.parse(await res.json());
    expect(
      boards.map((board) => ({
        source: board.source,
        runs: board.runs,
        error: board.outcomes.error,
        captcha: board.outcomes.captcha,
        unconfirmed: board.outcomes.unconfirmed,
        captchaRate: board.captchaRate,
      })),
    ).toEqual([
      {
        source: "greenhouse",
        runs: 2,
        error: 1,
        captcha: 1,
        unconfirmed: 0,
        captchaRate: 0.5,
      },
      {
        source: "workable",
        runs: 1,
        error: 0,
        captcha: 0,
        unconfirmed: 1,
        captchaRate: 0,
      },
    ]);
  });

  it("pauses for a manual security code via HTTP and confirms after entering it", async () => {
    const prompt: VerificationCodePrompt = {
      detail: "The page asks for an emailed security code",
      inputCount: 8,
      inputSelectors: Array.from({ length: 8 }, (_, i) => `#security-input-${i}`),
      submitSelector: 'form#application-form button[type="submit"]',
    };
    const harness = createHarness({
      page: {
        confirmationSequence: [{ kind: "verification_code", prompt }, { kind: "confirmed" }],
      },
      verificationCodeTimeoutMs: 5_000,
    });

    // Submitting a code when no run is waiting returns 409.
    const earlyRes = await harness.app.request(`/api/applications/${GREENHOUSE.app}/submit-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "ABCD1234" }),
    });
    expect(earlyRes.status).toBe(409);

    expect((await harness.submit(GREENHOUSE.app)).status).toBe(202);

    await vi.waitFor(
      async () => {
        const current = await harness.detail(GREENHOUSE.app);
        expect(current.submitRun?.status).toBe("awaiting_verification_code");
      },
      { timeout: 5_000, interval: 10 },
    );

    const codeRes = await harness.app.request(`/api/applications/${GREENHOUSE.app}/submit-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "  ABCD1234  " }),
    });
    expect(codeRes.status).toBe(200);
    expect(SubmitVerificationCodeResponseSchema.parse(await codeRes.json())).toEqual({
      accepted: true,
    });

    const done = await harness.settled(GREENHOUSE.app);
    expect(done.application).toMatchObject({ status: "submitted", needsInputReason: null });
    expect(finished(done).outcome).toBe("submitted");
    expect(harness.browser.submittedCodes).toEqual([{ prompt, code: "ABCD1234" }]);
  });

  it("auto-fills the security code from Gmail polling when Gmail is enabled", async () => {
    const prompt: VerificationCodePrompt = {
      detail: "The page asks for an emailed security code",
      inputCount: 8,
      inputSelectors: Array.from({ length: 8 }, (_, i) => `#security-input-${i}`),
      submitSelector: 'form#application-form button[type="submit"]',
    };
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    cleanups.push(() => handle.close());
    updateAppSettings(handle.db, {
      connections: {
        ...getAppSettings(handle.db).connections,
        gmail: {
          ...getAppSettings(handle.db).connections.gmail,
          enabled: true,
          email: "alex@gmail.com",
          imapHost: "127.0.0.1",
          imapPort: 1993,
        },
      },
    });
    setConnectionSecret(handle.db, "gmail_app_password", "abcd efgh ijkl mnop");

    const harness = createHarness({
      handle,
      page: {
        confirmationSequence: [{ kind: "verification_code", prompt }, { kind: "confirmed" }],
      },
      pollVerificationCode: async () => "MAIL9876",
      verificationCodeTimeoutMs: 5_000,
    });

    expect((await harness.submit(GREENHOUSE.app)).status).toBe(202);
    const done = await harness.settled(GREENHOUSE.app);
    expect(done.application.status).toBe("submitted");
    expect(finished(done).outcome).toBe("submitted");
    expect(harness.browser.submittedCodes).toEqual([{ prompt, code: "MAIL9876" }]);
  });

  it("times out waiting for a security code and settles as blocker_verification_code", async () => {
    const prompt: VerificationCodePrompt = {
      detail: "The page asks for an emailed security code",
      inputCount: 8,
      inputSelectors: Array.from({ length: 8 }, (_, i) => `#security-input-${i}`),
      submitSelector: 'form#application-form button[type="submit"]',
    };
    const harness = createHarness({
      page: {
        confirmationSequence: [{ kind: "verification_code", prompt }],
      },
      verificationCodeTimeoutMs: 60,
    });

    expect((await harness.submit(GREENHOUSE.app)).status).toBe(202);
    const done = await harness.settled(GREENHOUSE.app);
    expect(done.application).toMatchObject({
      status: "needs_input",
      needsInputReason: "blocker_verification_code",
    });
    expect(finished(done).outcome).toBe("verification_code_timeout");
  });

  it("recovers awaiting_verification_code runs on restart as verification_code_timeout", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    cleanups.push(() => handle.close());
    enqueueSubmit(handle.db, GREENHOUSE.app, "user");
    const runId = claimNextSubmitRun(handle.db);
    if (!runId) {
      throw new Error("Expected claimed run");
    }
    markSubmitting(handle.db, runId);
    markAwaitingVerificationCode(handle.db, runId, "The page asks for an emailed security code");

    const harness = createHarness({ handle });
    const recovered = await harness.detail(GREENHOUSE.app);
    expect(recovered.application).toMatchObject({
      status: "needs_input",
      needsInputReason: "blocker_verification_code",
    });
    expect(finished(recovered)).toMatchObject({
      outcome: "verification_code_timeout",
      detail: "The server stopped while waiting for an emailed security code",
    });
  });

  it("claims freshly discovered postings ahead of older queued submit runs", () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    cleanups.push(() => handle.close());

    handle.db
      .update(jobPostings)
      .set({ discoveredAt: "2026-04-01T00:00:00.000Z" })
      .where(eq(jobPostings.id, WORKABLE.posting))
      .run();
    handle.db
      .update(jobPostings)
      .set({ discoveredAt: "2026-04-10T12:00:00.000Z" })
      .where(eq(jobPostings.id, GREENHOUSE.posting))
      .run();

    const oldRun = enqueueSubmit(handle.db, WORKABLE.app, "user", new Date("2026-04-10T12:00:00Z"));
    const newRun = enqueueSubmit(
      handle.db,
      GREENHOUSE.app,
      "user",
      new Date("2026-04-10T12:01:00Z"),
    );
    expect(oldRun.kind).toBe("enqueued");
    expect(newRun.kind).toBe("enqueued");
    if (oldRun.kind !== "enqueued" || newRun.kind !== "enqueued") return;

    expect(claimNextSubmitRun(handle.db)).toBe(newRun.run.id);
    expect(claimNextSubmitRun(handle.db)).toBe(oldRun.run.id);
  });
});
