import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  ApplicationDetailSchema,
  ApplicationFieldSchema,
  ApplicationSummarySchema,
  BoardCatalogSummarySchema,
  BoardHarvestResponseSchema,
  BoardListResponseSchema,
  BoardResponseSchema,
  type BoardTarget,
  HealthResponseSchema,
  IngestJobUrlResponseSchema,
  KnowledgeDocSchema,
  MissionControlResponseSchema,
  MobilePairingCodeSchema,
  MobileStatusResponseSchema,
  OnboardingStateResponseSchema,
  OpenFindingResponseSchema,
  PairMobileResponseSchema,
  PairedMobileDevicesResponseSchema,
  PostingDismissalSchema,
  PrepareCompanyResponseSchema,
  ProvidersHealthResponseSchema,
  RestorePostingsResponseSchema,
  ResumeChatResponseSchema,
  ScanNowResponseSchema,
  SourceIdSchema,
  type SseEvent,
  SseEventSchema,
  TailorResumeResponseSchema,
  TailorTraceResponseSchema,
  UsageResponseSchema,
} from "@nightswatch/shared";
import type { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ashbyJobs, cdxLines, createFakeWeb, greenhouseJobs } from "../ats/harvest/test-web.js";
import { addBoard } from "../boards/repo.js";
import { getStarterBoards } from "../boards/starter.js";
import type { ServerConfig } from "../config.js";
import { getSchemaVersion } from "../db/client.js";
import type { ScenarioCatalogMode } from "../db/fixtures/scenarios.js";
import { getBaseResumeDoc } from "../db/knowledge-repo.js";
import { insertPostingWithDescription } from "../db/posting-storage.js";
import { aiUsage, applications, boards } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import {
  createPairingCode as createExtensionPairingCode,
  pairExtension,
} from "../extension/pairing.js";
import { createMobilePairingCode, pairMobileDevice } from "../mobile/pairing.js";
import type { AgenticProviderRunner, StructuredProviderRunner } from "../providers/index.js";
import type { FinalResumeValidator } from "../resume/index.js";
import { buildTestPdf } from "../resume/test-pdf.js";
import { usageRecorder } from "../usage/record.js";
import { createApp } from "./app.js";
import type { RevealFile } from "./reveal.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-http-test-"));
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

function createTestHarness(
  options: {
    scenario?: "fresh" | "onboarded" | "active-autopilot" | "manual-review";
    catalog?: ScenarioCatalogMode;
    auth?: ServerConfig["auth"];
    dataDir?: string;
    webDistDir?: string;
    fetchImpl?: typeof fetch;
    boards?: readonly BoardTarget[];
    agenticRunner?: AgenticProviderRunner;
    structuredRunner?: StructuredProviderRunner;
    tectonicBin?: string;
    validateFinalTex?: FinalResumeValidator;
    platform?: NodeJS.Platform;
    revealFile?: RevealFile;
  } = {},
) {
  const handle = openTestDatabase();
  if (options.scenario) {
    seedTestScenario(
      handle.db,
      handle.sqlite,
      options.scenario,
      options.catalog ? { catalog: options.catalog } : undefined,
    );
  }
  if (options.boards) {
    handle.db.delete(boards).run();
    for (const target of options.boards) {
      addBoard(handle.db, target, "seed");
    }
  }
  const eventBus = new EventBus();
  const dataDir = options.dataDir ?? "/tmp/nightswatch-test";
  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 3000,
    dataDir,
    dbPath: ":memory:",
    checkpointsDir: path.join(dataDir, "checkpoints"),
    auth: options.auth ?? { mode: "local" },
    webDistDir: options.webDistDir ?? "/tmp/nightswatch-nonexistent-web-dist",
    extensionId: null,
    submitUrlRewrites: [],
  };
  const shutdown = new AbortController();
  const app = createApp({
    shutdownSignal: shutdown.signal,
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus,
    startedAtMs: Date.now() - 5_000,
    heartbeatIntervalMs: 60_000,
    fetchImpl: options.fetchImpl,
    agenticRunner: options.agenticRunner,
    structuredRunner: options.structuredRunner,
    tectonicBin: options.tectonicBin,
    validateFinalTex: options.validateFinalTex,
    platform: options.platform,
    revealFile: options.revealFile,
    providerWhichImpl: () => null,
    harvestOptions: { probeIntervalMs: 0, crawl: { retryDelaysMs: [] }, log: () => {} },
  });

  return { app, handle, eventBus, config, shutdown };
}

function parseSseDataLines(chunk: string): unknown[] {
  return chunk
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => JSON.parse(line.slice("data:".length).trim()));
}

describe("HTTP API & SSE", () => {
  it("groups activity and month totals by the configured calendar across midnight and DST", async () => {
    const { app, handle } = createTestHarness({ scenario: "active-autopilot" });
    const setZone = (timezone: string) =>
      app.request("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timezone }),
      });
    const read = async () =>
      MissionControlResponseSchema.parse(await (await app.request("/api/mission-control")).json());
    try {
      expect((await setZone("Invalid/Zone")).status).toBe(400);
      expect((await setZone("America/Toronto")).status).toBe(200);
      const submit = handle.sqlite.prepare("UPDATE applications SET submitted_at = ? WHERE id = ?");
      submit.run("2026-12-17T02:29:39.730Z", "app-vercel-design-eng");
      submit.run("2026-12-01T04:59:59.999Z", "app-anthropic-fs");
      submit.run("2026-12-01T05:00:00.000Z", "app-airbnb-staff-infra");
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-17T02:30:00Z"));
      const localRaw = (await (await app.request("/api/mission-control")).json()) as Record<
        string,
        unknown
      >;
      const local = MissionControlResponseSchema.parse(localRaw);
      expect(local.activity).toMatchObject({
        timezone: "America/Toronto",
        today: "2026-12-16",
        nextDayAt: "2026-12-17T05:00:00.000Z",
        days: [
          { date: "2026-11-30", count: 1 },
          { date: "2026-12-01", count: 1 },
          { date: "2026-12-16", count: 1 },
        ],
      });
      expect(localRaw.activity).not.toHaveProperty("totalMatched");
      expect(local.thisMonth).toEqual({
        submitted: 2,
        submittedDelta: 1,
        todaySubmitted: 1,
        dailyCap: null,
      });
      expect(localRaw.thisMonth).not.toHaveProperty("matched");
      expect(localRaw.thisMonth).not.toHaveProperty("matchedDelta");
      expect(
        (
          await app.request("/api/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ dailySubmissionCap: 8 }),
          })
        ).status,
      ).toBe(200);
      expect((await read()).thisMonth.dailyCap).toBe(8);
      vi.setSystemTime(new Date("2026-03-08T05:00:00Z"));
      expect((await read()).activity.nextDayAt).toBe("2026-03-09T04:00:00.000Z");
      vi.setSystemTime(new Date("2026-11-01T04:00:00Z"));
      expect((await read()).activity.nextDayAt).toBe("2026-11-02T05:00:00.000Z");
      vi.setSystemTime(new Date("2026-12-17T02:30:00Z"));
      expect((await setZone("UTC")).status).toBe(200);
      const utc = await read();
      expect(utc.activity.timezone).toBe("UTC");
      expect(utc.activity.today).toBe("2026-12-17");
      expect(utc.thisMonth).toMatchObject({
        submitted: 3,
        submittedDelta: 3,
        todaySubmitted: 1,
        dailyCap: 8,
      });
    } finally {
      vi.useRealTimers();
      await app.drainQueues();
      handle.close();
    }
  });

  it("partitions submitted applications into disjoint funnel stages and reports gmailConnected", async () => {
    const { app, handle } = createTestHarness({ scenario: "onboarded" });
    const now = "2026-12-16T12:00:00.000Z";
    const insertApp = (
      id: string,
      status: string,
      opts: { submittedAt?: string | null; dismissedAt?: string | null } = {},
    ) => {
      const postingId = `post-${id}`;
      insertPostingWithDescription(
        handle.db,
        {
          id: postingId,
          source: "greenhouse",
          boardId: null,
          externalId: `ext-${id}`,
          company: `Co ${id}`,
          companyLogoUrl: null,
          title: `Role ${id}`,
          location: "San Francisco, CA",
          remotePolicy: "hybrid",
          salaryRange: "$200k - $240k",
          url: `https://boards.greenhouse.io/co/jobs/${id}`,
          filterVerdict: "passed",
          filterReason: null,
          keywordSpansJson: "[]",
          skillTagsJson: null,
          skillTagsVersion: null,
          publishedAt: now,
          discoveredAt: now,
          missingSince: null,
          closedAt: null,
          closedReason: null,
          dismissedAt: opts.dismissedAt ?? null,
          baselined: false,
        },
        "Build software.",
      );
      handle.db
        .insert(applications)
        .values({
          id,
          jobPostingId: postingId,
          status,
          needsInputReason: status === "needs_input" ? "review_before_submit" : null,
          submittedAt: opts.submittedAt === undefined ? now : opts.submittedAt,
          confirmationUrl: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    };
    const read = async () =>
      MissionControlResponseSchema.parse(await (await app.request("/api/mission-control")).json());
    try {
      insertApp("s-submitted", "submitted");
      insertApp("s-screening", "screening");
      insertApp("s-interviewing", "interviewing");
      insertApp("s-post-interview", "post_interview");
      insertApp("s-offer", "offer");
      insertApp("s-rejected", "rejected");
      insertApp("s-withdrawn", "withdrawn");
      insertApp("s-dismissed", "interviewing", { dismissedAt: now });
      insertApp("s-unsubmitted", "needs_input", { submittedAt: null });

      const initial = await read();
      expect(initial.funnel).toEqual({
        submitted: 7,
        awaiting: 1,
        screening: 1,
        interviewing: 2,
        offer: 1,
        rejected: 2,
        gmailConnected: false,
      });
      expect(
        initial.funnel.awaiting +
          initial.funnel.screening +
          initial.funnel.interviewing +
          initial.funnel.offer +
          initial.funnel.rejected,
      ).toBe(initial.funnel.submitted);

      expect(
        (
          await app.request("/api/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              connections: { gmail: { enabled: true, email: "alex@gmail.com" } },
            }),
          })
        ).status,
      ).toBe(200);
      expect((await read()).funnel.gmailConnected).toBe(false);

      expect(
        (
          await app.request("/api/connections/secrets/gmail_app_password", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ value: "abcd efgh ijkl mnop" }),
          })
        ).status,
      ).toBe(200);
      expect((await read()).funnel.gmailConnected).toBe(true);

      expect(
        (
          await app.request("/api/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              connections: { gmail: { enabled: false, email: "alex@gmail.com" } },
            }),
          })
        ).status,
      ).toBe(200);
      expect((await read()).funnel.gmailConnected).toBe(false);

      expect(
        (
          await app.request("/api/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              connections: { gmail: { enabled: true, email: "alex@gmail.com" } },
            }),
          })
        ).status,
      ).toBe(200);
      expect((await read()).funnel.gmailConnected).toBe(true);
      expect(
        (
          await app.request("/api/connections/secrets/gmail_app_password", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ value: null }),
          })
        ).status,
      ).toBe(200);
      expect((await read()).funnel.gmailConnected).toBe(false);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("buckets 30-day usage.dailySeries by timezone and filters to enabled providers", async () => {
    const { app, handle } = createTestHarness({ scenario: "onboarded" });
    const read = async () =>
      MissionControlResponseSchema.parse(await (await app.request("/api/mission-control")).json());
    try {
      expect(
        (
          await app.request("/api/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ timezone: "America/Toronto" }),
          })
        ).status,
      ).toBe(200);

      handle.db
        .insert(aiUsage)
        .values([
          {
            recordedAt: "2026-11-17T04:59:59.999Z",
            stage: "tailor_resume",
            provider: "codex",
            inputTokens: 9000,
            outputTokens: 1000,
            costUsd: 1.0,
          },
          {
            recordedAt: "2026-11-17T05:00:00.000Z",
            stage: "tailor_resume",
            provider: "codex",
            inputTokens: 1000,
            outputTokens: 200,
            costUsd: 0.05,
          },
          {
            recordedAt: "2026-12-16T04:30:00.000Z",
            stage: "extract_keywords",
            provider: "agy",
            inputTokens: 400,
            outputTokens: 100,
            costUsd: 0.02,
          },
          {
            recordedAt: "2026-12-17T01:00:00.000Z",
            stage: "draft_answers",
            provider: "codex",
            inputTokens: 2000,
            outputTokens: 500,
            costUsd: 0.15,
          },
          {
            recordedAt: "2026-12-17T01:30:00.000Z",
            stage: "tailor_resume",
            provider: "claude",
            inputTokens: 3000,
            outputTokens: 1000,
            costUsd: 0.4,
          },
        ])
        .run();

      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-17T02:30:00.000Z"));

      const allEnabled = await read();
      expect(allEnabled.usage.dailySeries).toHaveLength(30);
      expect(allEnabled.usage.dailySeries[0]).toEqual({
        date: "2026-11-17",
        totalTokens: 1200,
        runs: 1,
        costUsd: 0.05,
        providers: [{ provider: "codex", tokens: 1200, runs: 1, costUsd: 0.05 }],
      });
      expect(allEnabled.usage.dailySeries[1]).toEqual({
        date: "2026-11-18",
        totalTokens: 0,
        runs: 0,
        costUsd: 0,
        providers: [],
      });
      expect(allEnabled.usage.dailySeries.at(-2)).toEqual({
        date: "2026-12-15",
        totalTokens: 500,
        runs: 1,
        costUsd: 0.02,
        providers: [{ provider: "agy", tokens: 500, runs: 1, costUsd: 0.02 }],
      });
      expect(allEnabled.usage.dailySeries.at(-1)).toEqual({
        date: "2026-12-16",
        totalTokens: 6500,
        runs: 2,
        costUsd: 0.55,
        providers: [
          { provider: "codex", tokens: 2500, runs: 1, costUsd: 0.15 },
          { provider: "claude", tokens: 4000, runs: 1, costUsd: 0.4 },
        ],
      });
      expect(allEnabled.usage.totalTokens).toBe(7000);
      expect(allEnabled.usage.totalRuns).toBe(3);
      expect(allEnabled.usage.totalCostUsd).toBeCloseTo(0.57, 6);
      expect(allEnabled.usage.providers.find((p) => p.provider === "claude")?.costUsd).toBeCloseTo(
        0.4,
        6,
      );

      expect(
        (
          await app.request("/api/providers/claude", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ enabled: false }),
          })
        ).status,
      ).toBe(200);

      const claudeDisabled = await read();
      expect(claudeDisabled.usage.providers.map((p) => p.provider)).not.toContain("claude");
      expect(claudeDisabled.usage.totalTokens).toBe(3000);
      expect(claudeDisabled.usage.totalRuns).toBe(2);
      expect(claudeDisabled.usage.totalCostUsd).toBeCloseTo(0.17, 6);
      expect(claudeDisabled.usage.dailySeries.at(-1)).toEqual({
        date: "2026-12-16",
        totalTokens: 2500,
        runs: 1,
        costUsd: 0.15,
        providers: [{ provider: "codex", tokens: 2500, runs: 1, costUsd: 0.15 }],
      });
    } finally {
      vi.useRealTimers();
      await app.drainQueues();
      handle.close();
    }
  });

  it("includes location, remotePolicy, and salaryRange on ApplicationSummary across endpoints", async () => {
    const { app, handle } = createTestHarness({ scenario: "onboarded" });
    const now = "2026-12-16T12:00:00.000Z";
    try {
      insertPostingWithDescription(
        handle.db,
        {
          id: "post-summary-fields",
          source: "ashby",
          boardId: null,
          externalId: "ext-summary-fields",
          company: "Linear",
          companyLogoUrl: null,
          title: "Staff Frontend Engineer",
          location: "New York, NY",
          remotePolicy: "hybrid",
          salaryRange: "$220k - $260k",
          url: "https://jobs.ashbyhq.com/linear/summary-fields",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpansJson: "[]",
          skillTagsJson: null,
          skillTagsVersion: null,
          publishedAt: now,
          discoveredAt: now,
          missingSince: null,
          closedAt: null,
          closedReason: null,
          dismissedAt: null,
          baselined: false,
        },
        "Build Linear.",
      );
      handle.db
        .insert(applications)
        .values({
          id: "app-summary-fields",
          jobPostingId: "post-summary-fields",
          status: "submitted",
          needsInputReason: null,
          submittedAt: now,
          confirmationUrl: null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      const expectedMetadata = {
        location: "New York, NY",
        remotePolicy: "hybrid",
        salaryRange: "$220k - $260k",
      };

      const mc = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      expect(mc.submitted.find((item) => item.id === "app-summary-fields")).toMatchObject(
        expectedMetadata,
      );

      const list = z
        .array(ApplicationSummarySchema)
        .parse(await (await app.request("/api/applications")).json());
      expect(list.find((item) => item.id === "app-summary-fields")).toMatchObject(expectedMetadata);

      const detail = ApplicationDetailSchema.parse(
        await (await app.request("/api/applications/app-summary-fields")).json(),
      );
      expect(detail.application).toMatchObject(expectedMetadata);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("reports cache-adjusted costs and distinguishes missing usage from zero", async () => {
    const { app, handle } = createTestHarness({ scenario: "onboarded" });
    try {
      expect((await app.request("/api/usage?range=invalid")).status).toBe(400);
      const record = usageRecorder(handle.db, "draft_answers");
      const event = {
        provider: "agy" as const,
        model: "gemini-4-neon-high",
        inputTokens: 10000,
        cachedInputTokens: 8000,
        outputTokens: 1000,
        costUsd: null,
      };
      record(event);
      record({ ...event, model: "unknown", costUsd: 0.5 });
      record({ ...event, model: "unknown" });
      record({ ...event, inputTokens: null, cachedInputTokens: null, outputTokens: null });
      const report = UsageResponseSchema.parse(await (await app.request("/api/usage")).json());
      expect(report.totals).toEqual({
        runs: 4,
        tokens: 33000,
        costUsd: 0.5222,
        unmeteredRuns: 1,
        unpricedRuns: 2,
      });
      expect(report.series).toHaveLength(7);
      expect(report.series.at(-1)).toMatchObject(report.totals);
      expect(report.stages.find((row) => row.stage === "draft_answers")).toMatchObject(
        report.totals,
      );
      expect(report.stages).toHaveLength(6);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("serves /api/health and /api/mission-control across fresh and active-autopilot scenarios", async () => {
    const { app, handle } = createTestHarness({ scenario: "fresh" });
    try {
      const healthRes = await app.request("/api/health");
      expect(healthRes.status).toBe(200);
      const health = HealthResponseSchema.parse(await healthRes.json());
      expect(health.status).toBe("ok");
      expect(health.service).toBe("nightswatch-server");
      expect(health.authMode).toBe("local");
      expect(health.schemaVersion).toBe(getSchemaVersion(handle.sqlite));
      expect(health.mobileApiVersion).toBe(1);

      const freshRes = await app.request("/api/mission-control");
      expect(freshRes.status).toBe(200);
      const freshControl = MissionControlResponseSchema.parse(await freshRes.json());
      expect(freshControl.onboarded).toBe(false);
      expect(freshControl.findings).toHaveLength(0);

      seedTestScenario(handle.db, handle.sqlite, "active-autopilot");
      const activeRes = await app.request("/api/mission-control");
      expect(activeRes.status).toBe(200);
      const activeControl = MissionControlResponseSchema.parse(await activeRes.json());
      expect(activeControl.onboarded).toBe(true);
      expect(activeControl.needsInput.length).toBeGreaterThanOrEqual(1);
      expect(activeControl.working.length).toBeGreaterThanOrEqual(1);
      expect(activeControl.submitted.length).toBeGreaterThanOrEqual(1);
      expect(activeControl.findings.length).toBeGreaterThanOrEqual(1);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("reveals a stored resume PDF in Finder only for a request from the server's Mac", async () => {
    const dataDir = createTempDir();
    const revealFile = vi.fn<RevealFile>(async () => {});
    const local = { incoming: { socket: { remoteAddress: "::ffff:127.0.0.1" } } };
    const lan = { incoming: { socket: { remoteAddress: "192.168.1.20" } } };
    const pdf = path.join(dataDir, "resumes", "app-stripe-staff-fe", "Alex-Rivera-Resume.pdf");
    const revealFiles = async (app: Hono, env?: object) =>
      HealthResponseSchema.parse(await (await app.request("/api/health", {}, env)).json())
        .revealFiles;
    const reveal = async (app: Hono, env?: object, headers?: Record<string, string>) =>
      (
        await app.request(
          "/api/applications/app-stripe-staff-fe/resume/reveal",
          { method: "POST", headers },
          env,
        )
      ).status;

    const mac = createTestHarness({
      scenario: "active-autopilot",
      dataDir,
      platform: "darwin",
      revealFile,
    });
    const linux = createTestHarness({
      scenario: "active-autopilot",
      dataDir,
      platform: "linux",
      revealFile,
    });
    const lanCode = createMobilePairingCode(mac.handle.db);
    const lanPaired = pairMobileDevice(mac.handle.db, {
      code: lanCode.code,
      deviceName: "Remote iPhone",
    });
    const lanAuth = { Authorization: `Bearer ${lanPaired?.token ?? ""}` };
    try {
      expect(await revealFiles(mac.app, local)).toBe(true);
      expect(await revealFiles(mac.app, lan)).toBe(false);
      expect(await revealFiles(mac.app)).toBe(false);
      expect(await revealFiles(linux.app, local)).toBe(false);

      expect(await reveal(mac.app, lan)).toBe(401);
      expect(await reveal(mac.app, lan, lanAuth)).toBe(403);
      expect(await reveal(mac.app)).toBe(403);
      expect(await reveal(mac.app, local)).toBe(404);

      fs.mkdirSync(path.dirname(pdf), { recursive: true });
      fs.writeFileSync(pdf, "%PDF-1.4\n");
      expect(await reveal(mac.app, lan, lanAuth)).toBe(403);
      expect(await reveal(linux.app, local)).toBe(403);
      expect(await reveal(mac.app, local)).toBe(204);
      expect(revealFile.mock.calls).toEqual([[pdf]]);
    } finally {
      for (const h of [mac, linux]) {
        await h.app.drainQueues();
        h.handle.close();
      }
    }
  });

  it("ends open event streams when the server shuts down", async () => {
    const { app, handle, eventBus, shutdown } = createTestHarness({ scenario: "manual-review" });
    try {
      const reader = (await app.request("/api/events")).body?.getReader();
      expect((await reader?.read())?.done).toBe(false);
      shutdown.abort();
      expect((await reader?.read())?.done).toBe(true);
      expect(eventBus.listenerCount()).toBe(0);
    } finally {
      handle.close();
    }
  });

  it("persists PATCH /api/runtime and broadcasts daemon.state_changed over /api/events SSE", async () => {
    const { app, handle, eventBus } = createTestHarness({ scenario: "active-autopilot" });
    const abortController = new AbortController();
    try {
      const sseRes = await app.request("/api/events", {
        signal: abortController.signal,
      });
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

      const reader = sseRes.body?.getReader();
      expect(reader).toBeDefined();
      if (!reader) {
        return;
      }
      const decoder = new TextDecoder();

      const firstChunk = await reader.read();
      expect(firstChunk.done).toBe(false);
      const firstEvents = parseSseDataLines(decoder.decode(firstChunk.value)).map((raw) =>
        SseEventSchema.parse(raw),
      );
      expect(firstEvents[0]?.type).toBe("connected");
      expect(eventBus.listenerCount()).toBe(1);

      const patchRes = await app.request("/api/runtime", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ daemonState: "paused" }),
      });
      expect(patchRes.status).toBe(200);
      const updatedControl = MissionControlResponseSchema.parse(await patchRes.json());
      expect(updatedControl.daemonState).toBe("paused");
      expect(updatedControl).not.toHaveProperty("operatingMode");

      const persistedControl = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      expect(persistedControl.daemonState).toBe("paused");

      const modeRes = await app.request("/api/runtime", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ operatingMode: "discover" }),
      });
      expect(modeRes.status).toBe(400);

      const secondChunk = await reader.read();
      expect(secondChunk.done).toBe(false);
      const secondEvents = parseSseDataLines(decoder.decode(secondChunk.value)).map((raw) =>
        SseEventSchema.parse(raw),
      );
      const stateEvent = secondEvents.find((event) => event.type === "daemon.state_changed");
      expect(stateEvent).toBeDefined();
      if (stateEvent?.type === "daemon.state_changed") {
        expect(stateEvent.daemonState).toBe("paused");
      }

      abortController.abort();
      await reader.cancel();
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("filters /api/applications and returns full detail for /api/applications/:id", async () => {
    const { app, handle } = createTestHarness({ scenario: "active-autopilot" });
    try {
      const filteredRes = await app.request("/api/applications?bucket=needs_input&q=stripe");
      expect(filteredRes.status).toBe(200);
      const list = z.array(ApplicationSummarySchema).parse(await filteredRes.json());
      expect(list).toHaveLength(1);
      expect(list[0]?.id).toBe("app-stripe-staff-fe");

      const badBucketRes = await app.request("/api/applications?bucket=not_a_bucket");
      expect(badBucketRes.status).toBe(400);

      const detailRes = await app.request("/api/applications/app-stripe-staff-fe");
      expect(detailRes.status).toBe(200);
      const detail = ApplicationDetailSchema.parse(await detailRes.json());
      expect(detail.readOnly).toBe(false);
      expect(detail.tailoredResume).not.toBeNull();
      expect(detail.fields.length).toBeGreaterThan(0);
      expect(detail.traceSteps.length).toBeGreaterThan(0);
      expect(detail.chatCounts.resume).toBeGreaterThan(0);

      const missingRes = await app.request("/api/applications/nonexistent-id");
      expect(missingRes.status).toBe(404);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("edits typed field answers and keeps submitted applications read-only", async () => {
    const { app, handle, eventBus } = createTestHarness({ scenario: "manual-review" });
    const receivedEvents: string[] = [];
    const unsubscribe = eventBus.subscribe((event) => {
      receivedEvents.push(event.type);
    });
    const patchField = (applicationId: string, fieldKey: string, value: unknown) =>
      app.request(`/api/applications/${applicationId}/fields/${fieldKey}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });
    const readDetail = async (applicationId: string) =>
      ApplicationDetailSchema.parse(
        await (await app.request(`/api/applications/${applicationId}`)).json(),
      );

    try {
      const ramp = "app-ramp-senior-fe";
      expect((await readDetail(ramp)).application.needsInputReason).toBe("unresolved_fields");

      // A value of the wrong kind for the field is rejected.
      const wrongKind = await patchField(ramp, "ramp-senior-fe-salary", {
        kind: "choice",
        optionIds: ["1"],
      });
      expect(wrongKind.status).toBe(400);

      const editRes = await patchField(ramp, "ramp-senior-fe-salary", {
        kind: "text",
        text: "$240k base",
      });
      expect(editRes.status).toBe(200);
      const updated = ApplicationFieldSchema.parse(await editRes.json());
      expect(updated.answer).toEqual({
        status: "ready",
        value: { kind: "text", text: "$240k base" },
        origin: "user",
      });
      expect(receivedEvents).toContain("application.updated");

      // Resolving the last required field moves the application to its board's next action.
      const resolved = await readDetail(ramp);
      expect(resolved.application.needsInputReason).toBe("review_before_submit");
      expect(
        resolved.fields.find((row) => row.field.key === "ramp-senior-fe-salary")?.answer,
      ).toMatchObject({ status: "ready", origin: "user" });

      // Clearing a required field leaves it unresolved again.
      expect((await patchField(ramp, "ramp-senior-fe-salary", null)).status).toBe(200);
      const cleared = await readDetail(ramp);
      expect(cleared.application.needsInputReason).toBe("unresolved_fields");
      expect(
        cleared.fields.find((row) => row.field.key === "ramp-senior-fe-salary")?.answer,
      ).toEqual({ status: "unresolved", value: null, origin: null });

      expect((await patchField(ramp, "no-such-field", null)).status).toBe(404);

      const readOnlyRes = await patchField("app-vercel-design-eng", "question_27182801", {
        kind: "text",
        text: "Should not overwrite a submitted application",
      });
      expect(readOnlyRes.status).toBe(409);
      const submitted = await readDetail("app-vercel-design-eng");
      expect(submitted.readOnly).toBe(true);
      expect(submitted.fields.find((row) => row.field.key === "question_27182801")).toMatchObject({
        answer: { value: { kind: "text", text: "https://alexrivera.dev/systems" } },
        submittedValue: { kind: "text", text: "https://alexrivera.dev/systems" },
      });
    } finally {
      unsubscribe();
      await app.drainQueues();
      handle.close();
    }
  });

  it("searches knowledge docs via /api/knowledge/search", async () => {
    const { app, handle } = createTestHarness({ scenario: "onboarded" });
    try {
      const searchRes = await app.request("/api/knowledge/search?q=OpenTelemetry");
      expect(searchRes.status).toBe(200);
      const parsed = z
        .object({ results: z.array(KnowledgeDocSchema) })
        .parse(await searchRes.json());
      expect(parsed.results.length).toBeGreaterThanOrEqual(1);
      expect(parsed.results[0]?.id).toBe("doc-story-latency");

      const emptyRes = await app.request("/api/knowledge/search?q=");
      expect(emptyRes.status).toBe(200);
      const emptyParsed = z
        .object({ results: z.array(KnowledgeDocSchema) })
        .parse(await emptyRes.json());
      expect(emptyParsed.results).toEqual([]);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("enforces token authentication via Bearer header and HttpOnly session cookie login", async () => {
    const secret = "test-secret-token-12345";
    const { app, handle } = createTestHarness({
      scenario: "active-autopilot",
      auth: { mode: "token", token: secret },
    });

    try {
      const healthRes = await app.request("/api/health");
      expect(healthRes.status).toBe(200);
      const health = HealthResponseSchema.parse(await healthRes.json());
      expect(health.authMode).toBe("token");

      const unauthRes = await app.request("/api/mission-control");
      expect(unauthRes.status).toBe(401);

      const wrongBearerRes = await app.request("/api/mission-control", {
        headers: { Authorization: "Bearer wrong-token" },
      });
      expect(wrongBearerRes.status).toBe(401);

      const bearerRes = await app.request("/api/mission-control", {
        headers: { Authorization: `Bearer ${secret}` },
      });
      expect(bearerRes.status).toBe(200);

      const badLoginRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: "wrong-token" }),
      });
      expect(badLoginRes.status).toBe(401);

      const loginRes = await app.request("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: secret }),
      });
      expect(loginRes.status).toBe(200);
      const setCookieHeader = loginRes.headers.get("set-cookie");
      expect(setCookieHeader).toContain("nightswatch_session=");
      expect(setCookieHeader).toContain("HttpOnly");
      expect(setCookieHeader).toContain("SameSite=Lax");

      const cookiePair = setCookieHeader?.split(";")[0] ?? "";
      const cookieAuthRes = await app.request("/api/mission-control", {
        headers: { Cookie: cookiePair },
      });
      expect(cookieAuthRes.status).toBe(200);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("serves static files and SPA fallback routes while returning 404 JSON for unknown /api/* routes", async () => {
    const webDistDir = createTempDir();
    fs.mkdirSync(path.join(webDistDir, "assets"), { recursive: true });
    fs.writeFileSync(
      path.join(webDistDir, "index.html"),
      '<!doctype html><html><body><div id="root">Nightswatch SPA</div></body></html>',
      "utf8",
    );
    fs.writeFileSync(
      path.join(webDistDir, "assets", "app.js"),
      "console.log('nightswatch');",
      "utf8",
    );

    const { app, handle } = createTestHarness({
      scenario: "fresh",
      webDistDir,
    });

    try {
      const assetRes = await app.request("/assets/app.js");
      expect(assetRes.status).toBe(200);
      expect(assetRes.headers.get("content-type")).toContain("application/javascript");
      expect(await assetRes.text()).toContain("nightswatch");

      for (const spaRoute of [
        "/",
        "/apps/app-stripe-staff-fe",
        "/apps/app-stripe-staff-fe/resume",
        "/apps/app-stripe-staff-fe/answers",
      ]) {
        const spaRes = await app.request(spaRoute);
        expect(spaRes.status).toBe(200);
        expect(spaRes.headers.get("content-type")).toContain("text/html");
        expect(await spaRes.text()).toContain("Nightswatch SPA");
      }

      const api404Res = await app.request("/api/unknown/endpoint");
      expect(api404Res.status).toBe(404);
      expect(await api404Res.json()).toEqual({ error: "Not found" });
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("reports installed CLI provider health via GET /api/providers", async () => {
    const { app, handle } = createTestHarness({ scenario: "onboarded" });
    try {
      const res = await app.request("/api/providers");
      expect(res.status).toBe(200);
      const parsed = ProvidersHealthResponseSchema.parse(await res.json());
      expect(
        parsed.providers.map((p) => ({ provider: p.provider, installed: p.installed })),
      ).toEqual([
        { provider: "codex", installed: false },
        { provider: "claude", installed: false },
        { provider: "agy", installed: false },
      ]);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("ingests a single ATS job URL via POST /api/jobs/ingest-url and rejects unsupported URLs", async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/9001?content=true") {
        return new Response(
          JSON.stringify({
            id: 9001,
            title: "Senior Frontend Engineer",
            absolute_url: "https://boards.greenhouse.io/stripe/jobs/9001",
            location: { name: "San Francisco, CA (Hybrid)" },
            content: "<p>Build TypeScript and React interfaces.</p>",
            updated_at: "2026-04-15T19:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }) as typeof fetch;

    const { app, handle } = createTestHarness({ scenario: "onboarded", fetchImpl });
    try {
      const badRes = await app.request("/api/jobs/ingest-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/jobs/123" }),
      });
      expect(badRes.status).toBe(400);

      const createRes = await app.request("/api/jobs/ingest-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://boards.greenhouse.io/stripe/jobs/9001" }),
      });
      expect(createRes.status).toBe(201);
      const created = IngestJobUrlResponseSchema.parse(await createRes.json());
      expect(created.created).toBe(true);
      expect(created.detail.application.status).toBe("working");
      expect(created.detail.jobPosting.title).toBe("Senior Frontend Engineer");

      const repeatRes = await app.request("/api/jobs/ingest-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://boards.greenhouse.io/stripe/jobs/9001" }),
      });
      expect(repeatRes.status).toBe(200);
      const repeated = IngestJobUrlResponseSchema.parse(await repeatRes.json());
      expect(repeated.created).toBe(false);
      expect(repeated.detail.application.id).toBe(created.detail.application.id);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("tailors a resume via POST /api/applications/:id/tailor and serves it via GET /api/applications/:id/resume.pdf", async () => {
    const dataDir = createTempDir();
    const pdfBytes = buildTestPdf([
      [
        { x: 40, y: 740, text: "Alex Rivera - Tailored HTTP PDF", fontSize: 12 },
        { x: 40, y: 48, text: "Education", fontSize: 11 },
      ],
    ]);

    const mockRunner: AgenticProviderRunner = {
      async runAgentic(req) {
        const jsonPath = path.join(req.runDir, "resume.json");
        const doc = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as {
          experience: Array<{ roles: Array<{ bullets: Array<{ id: string; text: string }> }> }>;
        };
        const firstBullet = doc.experience[0]?.roles[0]?.bullets[0];
        if (firstBullet) {
          firstBullet.text =
            "Built Stripe checkout telemetry serving **450K weekly active engineers**.";
        }
        fs.writeFileSync(jsonPath, JSON.stringify(doc, null, 2), "utf8");
        return {
          provider: req.provider,
          model: req.model ?? "claude-sonnet-4-6",
          finalText:
            "- Changes:\n  - b1 | TAILOR | Added Stripe telemetry\n- Skipped hard skills:\n  - Rust | Not in sources",
          toolTrace: [],
          rawStdout: "",
          rawStderr: "",
          durationMs: 120,
          exitCode: 0,
        };
      },
    };

    const { app, handle } = createTestHarness({
      scenario: "active-autopilot",
      dataDir,
      agenticRunner: mockRunner,
      tectonicBin: "/fake/tectonic",
      validateFinalTex: async ({ runDir }) => {
        fs.writeFileSync(path.join(runDir, "resume.pdf"), pdfBytes);
        return {
          metrics: {
            ok: true,
            pageCount: 1,
            fillPct: 96.5,
            remainingHeightPt: 25.2,
            remainingLines: 1,
            overflowLines: 0,
            overfullBoxes: [],
            marginIssues: [],
            overlappingText: false,
            errors: [],
            hint: "PASS: 1 page, 96.5% filled.",
          },
          attempt: {
            attempt: 1,
            ok: true,
            durationMs: 40,
            pageCount: 1,
            fillPct: 96.5,
            errors: [],
            timestamp: new Date().toISOString(),
          },
        };
      },
    });

    try {
      // Unknown application -> 404
      const notFoundRes = await app.request("/api/applications/nonexistent/tailor", {
        method: "POST",
      });
      expect(notFoundRes.status).toBe(404);

      // Read-only submitted application -> 409
      const readOnlyRes = await app.request("/api/applications/app-vercel-design-eng/tailor", {
        method: "POST",
      });
      expect(readOnlyRes.status).toBe(409);

      // Invalid JSON body -> 400
      const badJsonRes = await app.request("/api/applications/app-linear-senior-pe/tailor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad",
      });
      expect(badJsonRes.status).toBe(400);

      // PDF not generated yet on disk -> 404
      const missingPdfRes = await app.request("/api/applications/app-linear-senior-pe/resume.pdf");
      expect(missingPdfRes.status).toBe(404);

      // Tailor editable application -> 200
      const tailorRes = await app.request("/api/applications/app-linear-senior-pe/tailor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "claude", model: "claude-sonnet-4-6" }),
      });
      expect(tailorRes.status).toBe(200);
      const tailored = TailorResumeResponseSchema.parse(await tailorRes.json());
      expect(tailored.applicationId).toBe("app-linear-senior-pe");
      expect(tailored.metrics.ok).toBe(true);
      expect(tailored.skippedHardSkills).toEqual([{ keyword: "Rust", reason: "Not in sources" }]);

      // Now GET /resume.pdf returns application/pdf with exact bytes
      const pdfRes = await app.request("/api/applications/app-linear-senior-pe/resume.pdf");
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
      expect(pdfRes.headers.get("content-disposition")).toBe(
        'inline; filename="Alex-Rivera-Resume.pdf"',
      );
      const received = Buffer.from(await pdfRes.arrayBuffer());
      expect(received.equals(pdfBytes)).toBe(true);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("extracts keywords before tailoring via POST /api/applications/:id/tailor when keywordSpans is empty", async () => {
    const dataDir = createTempDir();
    const pdfBytes = buildTestPdf([
      [
        { x: 40, y: 740, text: "Alex Rivera - Tailored With Keywords", fontSize: 12 },
        { x: 40, y: 48, text: "Education", fontSize: 11 },
      ],
    ]);

    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/9002?content=true") {
        return new Response(
          JSON.stringify({
            id: 9002,
            title: "Software Engineer, Payments",
            absolute_url: "https://boards.greenhouse.io/stripe/jobs/9002",
            location: { name: "Toronto" },
            content: "<p>Build distributed Ruby and Go services on Kafka.</p>",
            updated_at: "2026-04-15T19:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }) as typeof fetch;

    let structuredCalls = 0;
    const mockStructuredRunner = {
      async runStructured<T>(req: {
        provider: "claude" | "codex" | "agy";
        model?: string;
        schema: { parse: (val: unknown) => T };
      }) {
        structuredCalls += 1;
        return {
          data: req.schema.parse({
            keywords: [
              { keyword: "Ruby", category: "technology", importance: "required" },
              { keyword: "Kafka", category: "technology", importance: "required" },
            ],
          }),
          provider: req.provider,
          model: req.model ?? "claude-haiku-4-5",
          durationMs: 35,
          retries: 0,
          rawOutput: "",
          rawStdout: "",
          rawStderr: "",
        };
      },
    };

    let capturedTailorUserPrompt = "";
    const mockAgenticRunner: AgenticProviderRunner = {
      async runAgentic(req) {
        capturedTailorUserPrompt = req.userPrompt;
        const jsonPath = path.join(req.runDir, "resume.json");
        const doc = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as {
          experience: Array<{ roles: Array<{ bullets: Array<{ id: string; text: string }> }> }>;
        };
        const firstBullet = doc.experience[0]?.roles[0]?.bullets[0];
        if (firstBullet) {
          firstBullet.text =
            "Built Kafka services in Ruby serving **450K weekly active engineers**.";
        }
        fs.writeFileSync(jsonPath, JSON.stringify(doc, null, 2), "utf8");
        return {
          provider: req.provider,
          model: req.model ?? "claude-sonnet-4-6",
          finalText: "- Changes:\n  - b1 | TAILOR | Added Ruby & Kafka",
          toolTrace: [],
          rawStdout: "",
          rawStderr: "",
          durationMs: 90,
          exitCode: 0,
        };
      },
    };

    const { app, handle } = createTestHarness({
      scenario: "onboarded",
      dataDir,
      fetchImpl,
      structuredRunner: mockStructuredRunner,
      agenticRunner: mockAgenticRunner,
      tectonicBin: "/fake/tectonic",
      validateFinalTex: async ({ runDir }) => {
        fs.writeFileSync(path.join(runDir, "resume.pdf"), pdfBytes);
        return {
          metrics: {
            ok: true,
            pageCount: 1,
            fillPct: 96.0,
            remainingHeightPt: 28,
            remainingLines: 1,
            overflowLines: 0,
            overfullBoxes: [],
            marginIssues: [],
            overlappingText: false,
            errors: [],
            hint: "PASS: 1 page, 96% filled.",
          },
          attempt: {
            attempt: 1,
            ok: true,
            durationMs: 30,
            pageCount: 1,
            fillPct: 96.0,
            errors: [],
            timestamp: new Date().toISOString(),
          },
        };
      },
    });

    try {
      const ingestRes = await app.request("/api/jobs/ingest-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://boards.greenhouse.io/stripe/jobs/9002" }),
      });
      expect(ingestRes.status).toBe(201);
      const ingested = IngestJobUrlResponseSchema.parse(await ingestRes.json());
      const appId = ingested.detail.application.id;
      expect(ingested.detail.jobPosting.keywordSpans.length).toBeGreaterThan(0);
      expect(ingested.detail.jobPosting.keywordSpans.every((s) => s.kind === "programmatic")).toBe(
        true,
      );

      const tailorRes = await app.request(`/api/applications/${appId}/tailor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "claude", model: "claude-sonnet-4-6" }),
      });
      expect(tailorRes.status).toBe(200);
      expect(structuredCalls).toBe(1);
      expect(capturedTailorUserPrompt).toContain("- Ruby [technology | required]");
      expect(capturedTailorUserPrompt).toContain("- Kafka [technology | required]");

      const detailRes = await app.request(`/api/applications/${appId}`);
      expect(detailRes.status).toBe(200);
      const detail = ApplicationDetailSchema.parse(await detailRes.json());
      expect(detail.jobPosting.keywordSpans.map((s) => s.text)).toEqual(["Ruby", "Kafka"]);
      expect(
        detail.traceSteps.some((s) => s.stage === "extract_keywords" && s.status === "succeeded"),
      ).toBe(true);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("supports company, status, and source query filters on GET /api/applications", async () => {
    const { app, handle } = createTestHarness({ scenario: "active-autopilot" });
    try {
      const atsRes = await app.request("/api/applications?source=ashby");
      expect(atsRes.status).toBe(200);
      const ashbyApps = z.array(ApplicationSummarySchema).parse(await atsRes.json());
      expect(ashbyApps.length).toBeGreaterThanOrEqual(1);
      expect(ashbyApps.every((item) => item.source === "ashby")).toBe(true);

      const companyRes = await app.request("/api/applications?company=Stripe&status=needs_input");
      expect(companyRes.status).toBe(200);
      const stripeApps = z.array(ApplicationSummarySchema).parse(await companyRes.json());
      expect(stripeApps).toHaveLength(1);
      expect(stripeApps[0]?.id).toBe("app-stripe-staff-fe");

      const wrongStatusRes = await app.request("/api/applications?company=Stripe&status=submitted");
      expect(wrongStatusRes.status).toBe(200);
      expect(z.array(ApplicationSummarySchema).parse(await wrongStatusRes.json())).toEqual([]);

      const wrongCompanyRes = await app.request(
        "/api/applications?company=Vercel&status=needs_input",
      );
      expect(wrongCompanyRes.status).toBe(200);
      expect(z.array(ApplicationSummarySchema).parse(await wrongCompanyRes.json())).toEqual([]);

      expect((await app.request("/api/applications?source=workday")).status).toBe(200);
      const badAtsRes = await app.request("/api/applications?source=unknown");
      expect(badAtsRes.status).toBe(400);

      const badStatusRes = await app.request("/api/applications?status=unknown");
      expect(badStatusRes.status).toBe(400);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("opens a finding as an application once via POST /api/postings/:id/application", async () => {
    const { app, handle } = createTestHarness({ scenario: "active-autopilot" });
    try {
      const postingId = "job-unopened";
      insertPostingWithDescription(
        handle.db,
        {
          id: postingId,
          source: "greenhouse",
          boardId: null,
          externalId: "acme:9001",
          company: "Acme",
          companyLogoUrl: null,
          title: "Software Engineer",
          location: "Remote",
          remotePolicy: "remote",
          salaryRange: "$180k - $220k",
          url: "https://boards.greenhouse.io/acme/jobs/9001",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpansJson: "[]",
          discoveredAt: "2026-04-15T18:00:00.000Z",
          missingSince: null,
        },
        "Build TypeScript services.",
      );

      const readFinding = async () => {
        const control = MissionControlResponseSchema.parse(
          await (await app.request("/api/mission-control")).json(),
        );
        return control.findings.find((finding) => finding.postingId === postingId);
      };
      expect((await readFinding())?.applicationId).toBeNull();

      const first = await app.request(`/api/postings/${postingId}/application`, {
        method: "POST",
      });
      expect(first.status).toBe(201);
      const opened = OpenFindingResponseSchema.parse(await first.json());
      const { applicationId } = opened;
      expect(opened.detail.application.id).toBe(applicationId);
      expect(opened.detail.jobPosting.id).toBe(postingId);
      expect(opened.detail.jobPosting.description).toBe("Build TypeScript services.");

      const again = await app.request(`/api/postings/${postingId}/application`, {
        method: "POST",
      });
      expect(again.status).toBe(200);
      const reopened = OpenFindingResponseSchema.parse(await again.json());
      expect(reopened.applicationId).toBe(applicationId);
      expect(reopened.detail.application.id).toBe(applicationId);

      const finding = await readFinding();
      expect(finding?.applicationId).toBe(applicationId);
      expect(finding?.applicationStatus).toBe("working");
      expect(finding?.prepareStatus).toBeNull();
      expect(finding?.salaryRange).toBe("$180k - $220k");
      expect((await app.request(`/api/applications/${applicationId}`)).status).toBe(200);

      // Merely viewing a finding should NOT place it in the Working bucket.
      const afterOpen = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      expect(afterOpen.working.some((item) => item.id === applicationId)).toBe(false);

      const missing = await app.request("/api/postings/does-not-exist/application", {
        method: "POST",
      });
      expect(missing.status).toBe(404);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("prepares all open preparable findings for a company via POST /api/companies/prepare", async () => {
    const { app, handle } = createTestHarness({ scenario: "onboarded" });
    try {
      insertPostingWithDescription(
        handle.db,
        {
          id: "job-acme-1",
          source: "greenhouse",
          boardId: null,
          externalId: "acme:1",
          company: "Acme Corp",
          companyLogoUrl: null,
          title: "Staff Engineer",
          location: "San Francisco, CA",
          remotePolicy: "Hybrid",
          salaryRange: "$220k - $260k",
          url: "https://boards.greenhouse.io/acme/jobs/1",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpansJson: "[]",
          discoveredAt: "2026-04-15T18:00:00.000Z",
          missingSince: null,
        },
        "Build TypeScript systems.",
      );
      insertPostingWithDescription(
        handle.db,
        {
          id: "job-acme-2",
          source: "greenhouse",
          boardId: null,
          externalId: "acme:2",
          company: "Acme Corp",
          companyLogoUrl: null,
          title: "Senior Engineer",
          location: "New York, NY",
          remotePolicy: "Hybrid",
          salaryRange: "$190k - $230k",
          url: "https://boards.greenhouse.io/acme/jobs/2",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpansJson: "[]",
          discoveredAt: "2026-04-15T18:05:00.000Z",
          missingSince: null,
        },
        "Build React apps.",
      );

      const res = await app.request("/api/companies/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company: "Acme Corp" }),
      });
      expect(res.status).toBe(202);
      const body = PrepareCompanyResponseSchema.parse(await res.json());
      expect(body.applicationIds).toHaveLength(2);

      const control = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      for (const id of body.applicationIds) {
        expect(control.working.some((item) => item.id === id)).toBe(true);
      }

      // Calling again is idempotent and enqueues nothing new.
      const repeat = await app.request("/api/companies/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ company: "Acme Corp" }),
      });
      expect(repeat.status).toBe(200);
      expect(PrepareCompanyResponseSchema.parse(await repeat.json()).applicationIds).toHaveLength(
        0,
      );
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  describe("dismissing postings", () => {
    const post = (app: ReturnType<typeof createTestHarness>["app"], url: string, body?: unknown) =>
      app.request(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const readControl = async (app: ReturnType<typeof createTestHarness>["app"]) =>
      MissionControlResponseSchema.parse(await (await app.request("/api/mission-control")).json());
    const findingIds = async (app: ReturnType<typeof createTestHarness>["app"]) =>
      (await readControl(app)).findings.map((finding) => finding.postingId);

    it("hides a prepared application from needsInput, keeps its preparation, and restores it on undo", async () => {
      const { app, handle, eventBus } = createTestHarness({ scenario: "manual-review" });
      const events: SseEvent[] = [];
      const unsubscribe = eventBus.subscribe((event) => events.push(event));
      try {
        const before = await readControl(app);
        // Needs-action roles belong in needsInput, never duplicated in Recent Findings.
        expect(before.findings.map((finding) => finding.postingId)).not.toContain(
          "job-notion-staff-pe",
        );
        expect(before.needsInput.map((item) => item.id)).toContain("app-notion-staff-pe");

        const res = await post(app, "/api/postings/job-notion-staff-pe/dismiss");
        expect(res.status).toBe(200);
        const dismissal = PostingDismissalSchema.parse(await res.json());
        expect(dismissal.postingIds).toEqual(["job-notion-staff-pe"]);
        expect(events).toEqual([
          {
            type: "postings.dismissal_changed",
            postingIds: ["job-notion-staff-pe"],
            dismissedAt: dismissal.dismissedAt,
          },
        ]);

        const dismissed = await readControl(app);
        expect(dismissed.findings.map((finding) => finding.postingId)).not.toContain(
          "job-notion-staff-pe",
        );
        expect(dismissed.needsInput.map((item) => item.id)).not.toContain("app-notion-staff-pe");
        const closed = z
          .array(ApplicationSummarySchema)
          .parse(await (await app.request("/api/applications?bucket=closed")).json());
        expect(closed.find((item) => item.id === "app-notion-staff-pe")).toMatchObject({
          status: "needs_input",
          dismissedAt: dismissal.dismissedAt,
        });
        const detail = ApplicationDetailSchema.parse(
          await (await app.request("/api/applications/app-notion-staff-pe")).json(),
        );
        expect(detail.jobPosting.dismissedAt).toBe(dismissal.dismissedAt);
        expect(detail.application.status).toBe("needs_input");
        expect(detail.tailoredResume).not.toBeNull();
        expect(detail.fields).toHaveLength(2);

        // A repeat dismiss reports the original dismissal.
        const again = await post(app, "/api/postings/job-notion-staff-pe/dismiss");
        expect(PostingDismissalSchema.parse(await again.json())).toEqual(dismissal);

        events.length = 0;
        const restore = await post(app, "/api/postings/restore", {
          postingIds: ["job-notion-staff-pe"],
        });
        expect(restore.status).toBe(200);
        expect(RestorePostingsResponseSchema.parse(await restore.json()).postingIds).toEqual([
          "job-notion-staff-pe",
        ]);
        expect(events).toEqual([
          {
            type: "postings.dismissal_changed",
            postingIds: ["job-notion-staff-pe"],
            dismissedAt: null,
          },
        ]);
        const restored = await readControl(app);
        expect(restored.findings.map((finding) => finding.postingId)).not.toContain(
          "job-notion-staff-pe",
        );
        expect(restored.needsInput.map((item) => item.id)).toContain("app-notion-staff-pe");

        events.length = 0;
        const repeat = await post(app, "/api/postings/restore", {
          postingIds: ["job-notion-staff-pe"],
        });
        expect(RestorePostingsResponseSchema.parse(await repeat.json()).postingIds).toEqual([]);
        expect(events).toEqual([]);

        expect((await post(app, "/api/postings/missing/dismiss")).status).toBe(404);
        expect((await post(app, "/api/postings/restore", { postingIds: [] })).status).toBe(400);
      } finally {
        unsubscribe();
        await app.drainQueues();
        handle.close();
      }
    });

    it("refuses to dismiss a submitted application with HTTP 409", async () => {
      const { app, handle, eventBus } = createTestHarness({ scenario: "manual-review" });
      const events: SseEvent[] = [];
      const unsubscribe = eventBus.subscribe((event) => events.push(event));
      try {
        const res = await post(app, "/api/postings/job-vercel-design-eng/dismiss");
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ status: "submitted" });
        expect(events).toEqual([]);

        const control = await readControl(app);
        // Submitted applications are already actioned and do not appear in Recent Findings.
        expect(control.findings.map((finding) => finding.postingId)).not.toContain(
          "job-vercel-design-eng",
        );
        expect(control.submitted.map((item) => item.id)).toContain("app-vercel-design-eng");

        // Dismiss company leaves a submitted application's posting in place.
        const company = await post(app, "/api/companies/dismiss", { company: "Vercel" });
        expect(PostingDismissalSchema.parse(await company.json()).postingIds).toEqual([]);
        expect((await readControl(app)).submitted.map((item) => item.id)).toContain(
          "app-vercel-design-eng",
        );
      } finally {
        unsubscribe();
        await app.drainQueues();
        handle.close();
      }
    });

    it("dismisses every open posting of a company, and undo restores exactly those", async () => {
      const { app, handle, eventBus } = createTestHarness({ scenario: "manual-review" });
      insertPostingWithDescription(
        handle.db,
        {
          id: "job-notion-closed",
          source: "ashby",
          boardId: null,
          externalId: "ashby-notion-closed",
          company: "Notion",
          companyLogoUrl: null,
          title: "Support Engineer",
          location: "Remote",
          remotePolicy: "remote",
          salaryRange: null,
          url: "https://jobs.ashbyhq.com/notion/8000",
          filterVerdict: "passed",
          filterReason: null,
          keywordSpansJson: "[]",
          discoveredAt: "2026-04-01T18:00:00.000Z",
          missingSince: null,
          closedAt: "2026-04-05T18:00:00.000Z",
          closedReason: "unseen",
        },
        "Help Notion customers.",
      );
      const events: SseEvent[] = [];
      const unsubscribe = eventBus.subscribe((event) => events.push(event));
      const openNotion = ["job-notion-ai-pe", "job-notion-editor-swe", "job-notion-staff-pe"];
      const unactionedNotionFindings = ["job-notion-ai-pe", "job-notion-editor-swe"];
      try {
        expect(await findingIds(app)).not.toContain("job-notion-design-eng");

        const res = await post(app, "/api/companies/dismiss", { company: "Notion" });
        expect(res.status).toBe(200);
        const dismissal = PostingDismissalSchema.parse(await res.json());
        // Neither the closed posting nor the one dismissed earlier is part of this dismissal.
        expect([...dismissal.postingIds].sort()).toEqual(openNotion);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
          type: "postings.dismissal_changed",
          dismissedAt: dismissal.dismissedAt,
        });

        const control = await readControl(app);
        expect(control.findings.filter((finding) => finding.company === "Notion")).toEqual([]);
        expect(control.needsInput.map((item) => item.id).sort()).toEqual([
          "app-acme-senior-swe",
          "app-ramp-senior-fe",
        ]);

        const restore = await post(app, "/api/postings/restore", {
          postingIds: dismissal.postingIds,
        });
        expect(
          [...RestorePostingsResponseSchema.parse(await restore.json()).postingIds].sort(),
        ).toEqual(openNotion);
        const afterRestore = await readControl(app);
        const notionFindings = afterRestore.findings
          .filter((finding) => finding.company === "Notion")
          .map((finding) => finding.postingId)
          .sort();
        expect(notionFindings).toEqual(unactionedNotionFindings);
        expect(afterRestore.needsInput.map((item) => item.id)).toContain("app-notion-staff-pe");

        expect((await post(app, "/api/companies/dismiss", {})).status).toBe(400);
      } finally {
        unsubscribe();
        await app.drainQueues();
        handle.close();
      }
    });
  });

  it("excludes actioned and needs-input roles from Recent Findings, scores findings locally, and lists newest first", async () => {
    let modelCalls = 0;
    const { app, handle } = createTestHarness({
      scenario: "active-autopilot",
      structuredRunner: {
        async runStructured() {
          modelCalls += 1;
          throw new Error("structured model should not be called while reading Mission Control");
        },
      },
      agenticRunner: {
        async runAgentic() {
          modelCalls += 1;
          throw new Error("agentic model should not be called while reading Mission Control");
        },
      },
    });
    try {
      const res = await app.request("/api/mission-control");
      expect(res.status).toBe(200);
      const body = MissionControlResponseSchema.parse(await res.json());
      expect(modelCalls).toBe(0);

      expect(body.needsInput.length).toBeGreaterThan(0);
      expect(body.working.length).toBeGreaterThan(0);
      expect(body.submitted.length).toBeGreaterThan(0);

      const findingPostingIds = new Set(body.findings.map((finding) => finding.postingId));
      const actionedPostingIds = [
        ...body.needsInput.map((item) => item.jobPostingId),
        ...body.working.map((item) => item.jobPostingId),
        ...body.submitted.map((item) => item.jobPostingId),
      ];
      for (const postingId of actionedPostingIds) {
        expect(findingPostingIds.has(postingId)).toBe(false);
      }
      // Interviewing application is also excluded from findings.
      expect(findingPostingIds.has("job-anthropic-fs")).toBe(false);
      // Newly discovered unactioned postings are present.
      expect(findingPostingIds.has("job-apple-cloudos-swe")).toBe(true);
      expect(findingPostingIds.has("job-apple-devtools-fe")).toBe(true);
      expect(findingPostingIds.has("job-supabase-platform-swe")).toBe(true);

      const timestamps = body.findings.map(
        (finding) => finding.publishedAt ?? finding.discoveredAt,
      );
      expect(timestamps.length).toBeGreaterThan(1);
      expect(timestamps).toEqual([...timestamps].sort((a, b) => b.localeCompare(a)));

      const pinned = body.findings.find((finding) => finding.postingId === "job-apple-devtools-fe");
      expect(pinned).toBeDefined();
      expect(pinned?.match.score).toBeGreaterThan(0);
      expect(pinned?.match.matchedSkills.map((skill) => skill.slug)).toContain("typescript");
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("updates lastVisitedAt checkpoint via POST /api/runtime/visit", async () => {
    const { app, handle } = createTestHarness({ scenario: "active-autopilot" });
    try {
      const before = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      const visitRes = await app.request("/api/runtime/visit", { method: "POST" });
      expect(visitRes.status).toBe(200);
      const after = MissionControlResponseSchema.parse(await visitRes.json());
      expect(after.lastVisitedAt).not.toBeNull();
      expect(after.lastVisitedAt).not.toBe(before.lastVisitedAt);
      expect(after.sinceLastVisited.submitted).toBe(0);
      expect(after.sinceLastVisited.needsInput).toBe(0);
      expect(after.sinceLastVisited.matched).toBe(0);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("triggers board scan via POST /api/scan", async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("boards-api.greenhouse.io/v1/boards/stripe/jobs")) {
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 99123,
                title: "Staff Frontend Engineer",
                absolute_url: "https://boards.greenhouse.io/stripe/jobs/99123",
                location: { name: "San Francisco, CA (Hybrid)" },
                content: "<p>Build TypeScript and React interfaces.</p>",
                updated_at: "2026-04-16T10:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    }) as typeof fetch;

    const { app, handle } = createTestHarness({
      scenario: "onboarded",
      fetchImpl,
      boards: [
        { source: "greenhouse", boardToken: "stripe", company: "Stripe", companyLogoUrl: null },
      ],
    });
    try {
      const scanRes = await app.request("/api/scan", { method: "POST" });
      expect(scanRes.status).toBe(200);
      const scan = ScanNowResponseSchema.parse(await scanRes.json());
      expect(scan.boardsPolled).toBe(1);
      expect(scan.discoveredCount).toBe(1);
      expect(scan.boardErrors).toEqual([]);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("lists, adds, pauses, resumes, and retires catalog boards over HTTP", async () => {
    const starterBoards = getStarterBoards();
    const { app, handle } = createTestHarness({ scenario: "onboarded", catalog: "full" });
    const json = (body: unknown) => ({
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    try {
      const listRes = await app.request("/api/boards");
      expect(listRes.status).toBe(200);
      const listed = BoardListResponseSchema.parse(await listRes.json());
      expect(listed.boards).toHaveLength(starterBoards.length);

      const companyRes = await app.request("/api/boards", {
        method: "POST",
        ...json({ source: "amazon", boardToken: "amazon-two", company: "Amazon" }),
      });
      expect(companyRes.status).toBe(400);

      const createRes = await app.request("/api/boards", {
        method: "POST",
        ...json({ source: "lever", boardToken: "plaid", company: "Plaid" }),
      });
      expect(createRes.status).toBe(201);
      const created = BoardResponseSchema.parse(await createRes.json()).board;
      expect(created).toMatchObject({
        id: "board-lever-plaid",
        status: "active",
        discoverySource: "manual",
        consecutiveFailures: 0,
      });

      const duplicateRes = await app.request("/api/boards", {
        method: "POST",
        ...json({ source: "lever", boardToken: "PLAID", company: "Plaid" }),
      });
      expect(duplicateRes.status).toBe(409);

      const invalidRes = await app.request("/api/boards", {
        method: "POST",
        ...json({ source: "workday", boardToken: "acme", company: "Acme" }),
      });
      expect(invalidRes.status).toBe(400);

      for (const status of ["paused", "active", "retired"] as const) {
        const patchRes = await app.request(`/api/boards/${created.id}`, {
          method: "PATCH",
          ...json({ status }),
        });
        expect(patchRes.status).toBe(200);
        expect(BoardResponseSchema.parse(await patchRes.json()).board.status).toBe(status);
      }

      const missingRes = await app.request("/api/boards/board-lever-missing", {
        method: "PATCH",
        ...json({ status: "paused" }),
      });
      expect(missingRes.status).toBe(404);

      const expectedCounts = new Map<string, number>();
      for (const board of starterBoards) {
        expectedCounts.set(board.source, (expectedCounts.get(board.source) ?? 0) + 1);
      }
      const summaryRes = await app.request("/api/boards/summary");
      expect(summaryRes.status).toBe(200);
      expect(BoardCatalogSummarySchema.parse(await summaryRes.json())).toEqual({
        sources: SourceIdSchema.options.map((source) => ({
          source,
          active: expectedCounts.get(source) ?? 0,
          coolingDown: 0,
          paused: 0,
          retired: source === "lever" ? 1 : 0,
        })),
        latestHarvest: null,
      });

      // Case-insensitive search across boardToken and company (including the newly created "plaid").
      const expectedPlCount =
        starterBoards.filter(
          (board) =>
            board.boardToken.toLowerCase().includes("pl") ||
            board.company.toLowerCase().includes("pl"),
        ).length + 1;
      const searchRes = await app.request("/api/boards?q=PL&limit=1");
      const searched = BoardListResponseSchema.parse(await searchRes.json());
      expect(searched.total).toBe(expectedPlCount);
      expect(searched.boards).toHaveLength(1);
      expect(searched.boards.map((board) => board.boardToken)).toEqual(["apple"]);
      const retiredRes = await app.request("/api/boards?status=retired");
      expect(BoardListResponseSchema.parse(await retiredRes.json()).boards).toHaveLength(1);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("adds a board from a URL and names it from the live board", async () => {
    const web = createFakeWeb({
      routes: {
        ...ashbyJobs("ramp-labs", "Ramp Labs", ["Berlin, Germany"]),
      },
    });
    const { app, handle } = createTestHarness({
      scenario: "onboarded",
      catalog: "full",
      fetchImpl: web.fetch,
    });
    const post = (body: unknown) =>
      app.request("/api/boards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    try {
      const createRes = await post({ url: "https://jobs.ashbyhq.com/ramp-labs/abc-123" });
      expect(createRes.status).toBe(201);
      // Manual boards skip the North America gate, so a Berlin-only board is accepted.
      expect(BoardResponseSchema.parse(await createRes.json()).board).toMatchObject({
        id: "board-ashby-ramp-labs",
        company: "Ramp Labs",
        discoverySource: "manual",
      });

      expect((await post({ url: "https://jobs.ashbyhq.com/RAMP-LABS" })).status).toBe(409);
      expect((await post({ source: "greenhouse", boardToken: "no-such-board" })).status).toBe(404);
      expect((await post({ url: "https://example.com/careers" })).status).toBe(400);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("runs a Settings harvest in the background and reports it in the summary", async () => {
    const web = createFakeWeb({
      cdx: {
        "CC-MAIN-2026-47": {
          "boards.greenhouse.io/*": [
            cdxLines([
              "https://boards.greenhouse.io/newco/jobs/1",
              "https://boards.greenhouse.io/stripe",
            ]),
          ],
        },
      },
      routes: greenhouseJobs("newco", "NewCo", ["Chicago, IL"]),
    });
    const { app, handle } = createTestHarness({
      scenario: "onboarded",
      catalog: "full",
      fetchImpl: web.fetch,
    });
    const startHarvest = () =>
      app.request("/api/boards/harvest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sources: ["greenhouse"] }),
      });
    try {
      const startRes = await startHarvest();
      expect(startRes.status).toBe(202);
      const { run } = BoardHarvestResponseSchema.parse(await startRes.json());
      expect(run).toMatchObject({ trigger: "settings", status: "running", dryRun: false });
      expect((await startHarvest()).status).toBe(409);

      let summary = BoardCatalogSummarySchema.parse(
        await (await app.request("/api/boards/summary")).json(),
      );
      for (let tries = 0; summary.latestHarvest?.status === "running" && tries < 50; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        summary = BoardCatalogSummarySchema.parse(
          await (await app.request("/api/boards/summary")).json(),
        );
      }

      expect(summary.latestHarvest).toMatchObject({ id: run.id, status: "succeeded" });
      expect(summary.latestHarvest?.reports[0]).toMatchObject({
        source: "greenhouse",
        candidateCount: 2,
        knownCount: 1,
        insertedCount: 1,
      });
      const starterGreenhouseCount = getStarterBoards().filter(
        (board) => board.source === "greenhouse",
      ).length;
      expect(summary.sources[0]).toMatchObject({
        source: "greenhouse",
        active: starterGreenhouseCount + 1,
      });
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("reads onboarding state, manages providers, uploads resume & supporting docs, and completes setup", async () => {
    const { app, handle } = createTestHarness({ scenario: "fresh" });
    try {
      const stateRes = await app.request("/api/onboarding");
      expect(stateRes.status).toBe(200);
      const state = OnboardingStateResponseSchema.parse(await stateRes.json());
      expect(state.onboarded).toBe(false);
      expect(state.profile).toBeNull();
      expect(state.baseResume).toBeNull();
      expect(state.supportingDocs).toEqual([]);
      expect(state.providers.map((p) => p.provider)).toEqual(["codex", "claude", "agy"]);

      // Toggle provider enabled + favourite models
      const prefRes = await app.request("/api/providers/codex", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: false,
          favoriteModels: ["gpt-6.2-sol", "gpt-6.1-terra"],
        }),
      });
      expect(prefRes.status).toBe(200);
      const prefBody = (await prefRes.json()) as {
        provider: { enabled: boolean; models: Array<{ id: string; favorite: boolean }> };
      };
      expect(prefBody.provider.enabled).toBe(false);
      expect(prefBody.provider.models.filter((m) => m.favorite).map((m) => m.id)).toEqual([
        "gpt-6.2-sol",
        "gpt-6.1-terra",
      ]);

      // Upload base resume (plain text; LaTeX conversion is deferred)
      const resumeRes = await app.request("/api/onboarding/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Jordan Lee Resume.txt",
          content: "- Built high-throughput TypeScript APIs\n- Led React design system migration",
        }),
      });
      expect(resumeRes.status).toBe(200);

      // Upload and delete a supporting doc, plus keep one supporting doc
      const docRes1 = await app.request("/api/onboarding/supporting-docs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Brag Doc",
          content: "Reduced p99 latency by 42% on payment ingestion.",
        }),
      });
      expect(docRes1.status).toBe(201);
      const doc1 = ((await docRes1.json()) as { doc: { id: string } }).doc;

      const docRes2 = await app.request("/api/onboarding/supporting-docs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Temporary Note",
          content: "Delete me.",
        }),
      });
      expect(docRes2.status).toBe(201);
      const doc2 = ((await docRes2.json()) as { doc: { id: string } }).doc;

      const deleteRes = await app.request(`/api/onboarding/supporting-docs/${doc2.id}`, {
        method: "DELETE",
      });
      expect(deleteRes.status).toBe(200);

      const completeRes = await app.request("/api/onboarding/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          profile: {
            fullName: "Jordan Lee",
            email: "jordan@example.com",
            phone: "+1 415 555 0199",
            location: "New York, NY",
            linkedin: "https://linkedin.com/in/jordanlee",
            github: "https://github.com/jordanlee",
            website: "https://jordanlee.dev",
            summary: "Senior full-stack engineer focused on TypeScript and distributed systems.",
            yearsExperience: 6,
            salaryCurrency: "USD",
            workAuthorization: "yes",
            authorizedCountries: ["United States", "Canada"],
            sponsorshipNow: "no",
            sponsorshipLater: "no",
            willingToRelocate: "yes",
            noticePeriod: "2 weeks",
            targetRoles: ["Senior Software Engineer", "Staff Frontend Engineer"],
            discoveryRules: {
              targetRoles: ["Software Engineer", "Frontend Engineer"],
              excludedTitleKeywords: ["Intern"],
              allowedRemotePolicies: ["remote", "hybrid"],
              targetLocations: ["New York", "US"],
              minSalaryUsd: 190000,
              maxRequiredExperienceYears: 9,
            },
          },
          daemonState: "running",
        }),
      });
      expect(completeRes.status).toBe(200);
      const missionControl = MissionControlResponseSchema.parse(await completeRes.json());
      expect(missionControl.onboarded).toBe(true);
      expect(missionControl.daemonState).toBe("running");

      const afterStateRes = await app.request("/api/onboarding");
      const afterState = OnboardingStateResponseSchema.parse(await afterStateRes.json());
      expect(afterState.onboarded).toBe(true);
      expect(afterState.profile?.fullName).toBe("Jordan Lee");
      expect(afterState.profile?.yearsExperience).toBe(6);
      expect(afterState.profile?.discoveryRules.maxRequiredExperienceYears).toBe(9);
      expect(afterState.profile?.salaryCurrency).toBe("USD");
      expect(afterState.profile?.sponsorshipNow).toBe("no");
      expect(afterState.profile?.willingToRelocate).toBe("yes");
      expect(afterState.profile?.noticePeriod).toBe("2 weeks");
      expect(afterState.baseResume?.content).toContain("high-throughput TypeScript APIs");
      expect(afterState.supportingDocs.map((d) => d.id)).toEqual([doc1.id]);

      // Verify raw plain-text upload stays in onboarding_resume_sources (never overwrites base_resume in knowledge_docs)
      // while supporting docs are indexed in FTS5.
      expect(getBaseResumeDoc(handle.db)).toBeNull();
      const searchRes = await app.request("/api/knowledge/search?q=latency");
      expect(searchRes.status).toBe(200);
      const searchPayload = z
        .object({ results: z.array(KnowledgeDocSchema) })
        .parse(await searchRes.json());
      expect(searchPayload.results.length).toBeGreaterThanOrEqual(1);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });
});

describe("Resume Composer turns", () => {
  const appId = "app-notion-staff-pe";
  const chatUrl = `/api/applications/${appId}/resume/chat`;
  const b4Before =
    "Mentored **9 engineers** across frontend platform, WCAG AA accessibility, and GraphQL API boundaries.";
  const b4After =
    "Mentored **9 engineers** on collaborative editor architecture, WCAG AA accessibility, and GraphQL API boundaries.";
  // Diff hunks show text without Markdown bold.
  const plain = (text: string) => text.replaceAll("**", "");
  const pdfBytes = buildTestPdf([
    [
      { x: 40, y: 740, text: "Alex Rivera - Composer Edit", fontSize: 12 },
      { x: 40, y: 48, text: "Education", fontSize: 11 },
    ],
  ]);
  const passingMetrics = {
    ok: true,
    pageCount: 1,
    fillPct: 96.5,
    remainingHeightPt: 25.2,
    remainingLines: 1,
    overflowLines: 0,
    overfullBoxes: [],
    marginIssues: [],
    overlappingText: false,
    errors: [],
    hint: "PASS: 1 page, 96.5% filled.",
  };

  type ResumeJson = {
    experience: Array<{ roles: Array<{ bullets: Array<{ id: string; text: string }> }> }>;
  };

  /** A fake agent that edits `resume.json` in its run dir and records every request. */
  function fakeAgent(options: {
    edit?: (doc: ResumeJson) => void;
    reply?: string;
    duringRun?: () => void;
  }) {
    const requests: Parameters<AgenticProviderRunner["runAgentic"]>[0][] = [];
    const runner: AgenticProviderRunner = {
      async runAgentic(req) {
        requests.push(req);
        if (req.traceContext) {
          req.onTraceUpdate?.({
            runId: req.traceContext.runId,
            applicationId: req.traceContext.applicationId,
            provider: req.provider,
            model: req.model ?? null,
            status: "running",
            startedAt: req.traceContext.startedAt,
            updatedAt: req.traceContext.startedAt,
            finishedAt: null,
            durationMs: 0,
            inputTokens: 0,
            cachedInputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            llmCalls: 1,
            toolCalls: 0,
            errors: 0,
            spans: [],
            error: null,
          });
        }
        if (options.edit) {
          const jsonPath = path.join(req.runDir, "resume.json");
          const doc = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as ResumeJson;
          options.edit(doc);
          fs.writeFileSync(jsonPath, JSON.stringify(doc, null, 2), "utf8");
        }
        options.duringRun?.();
        return {
          provider: req.provider,
          model: req.model ?? "claude-sonnet-5-5",
          finalText: options.reply ?? "Retargeted the mentoring bullet at collaborative editing.",
          toolTrace: [],
          rawStdout: "",
          rawStderr: "",
          durationMs: 50,
          exitCode: 0,
        };
      },
    };
    return { runner, requests };
  }

  function setBullet(id: string, text: string) {
    return (doc: ResumeJson) => {
      for (const exp of doc.experience) {
        for (const role of exp.roles) {
          for (const bullet of role.bullets) {
            if (bullet.id === id) bullet.text = text;
          }
        }
      }
    };
  }

  function composerHarness(runner: AgenticProviderRunner) {
    const dataDir = createTempDir();
    let compiles = 0;
    const harness = createTestHarness({
      scenario: "manual-review",
      dataDir,
      agenticRunner: runner,
      tectonicBin: "/fake/tectonic",
      validateFinalTex: async ({ runDir }) => {
        compiles += 1;
        fs.writeFileSync(path.join(runDir, "resume.pdf"), pdfBytes);
        return {
          metrics: passingMetrics,
          attempt: {
            attempt: 1,
            ok: true,
            durationMs: 40,
            pageCount: 1,
            fillPct: 96.5,
            errors: [],
            timestamp: new Date().toISOString(),
          },
        };
      },
    });
    const events: SseEvent[] = [];
    const unsubscribe = harness.eventBus.subscribe((event) => events.push(event));
    const detail = async () =>
      ApplicationDetailSchema.parse(
        await (await harness.app.request(`/api/applications/${appId}`)).json(),
      );
    const send = (body: Record<string, unknown>) =>
      harness.app.request(chatUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const close = async () => {
      unsubscribe();
      await harness.app.drainQueues();
      harness.handle.close();
    };
    return { ...harness, dataDir, events, detail, send, close, compiles: () => compiles };
  }

  function bulletText(doc: ResumeJson | null | undefined, id: string): string | undefined {
    return doc?.experience
      .flatMap((exp) => exp.roles.flatMap((role) => role.bullets))
      .find((bullet) => bullet.id === id)?.text;
  }

  it("commits a turn: saves the resume, the turn, and the PDF, and publishes application.updated", async () => {
    const { runner } = fakeAgent({ edit: setBullet("b4", b4After) });
    const h = composerHarness(runner);
    try {
      const before = await h.detail();
      expect(before.resumeChatTurns).toHaveLength(2);
      const expectedUpdatedAt = before.tailoredResume?.updatedAt;

      const res = await h.send({
        instruction: "Point the mentoring bullet at collaborative editing.",
        expectedUpdatedAt,
      });
      expect(res.status).toBe(200);
      const body = ResumeChatResponseSchema.parse(await res.json());
      expect(body.turn.instruction).toBe("Point the mentoring bullet at collaborative editing.");
      expect(body.turn.reply).toBe("Retargeted the mentoring bullet at collaborative editing.");
      expect(body.turn.changes).toEqual([
        expect.objectContaining({ targetId: "b4", before: plain(b4Before), after: plain(b4After) }),
      ]);
      expect(bulletText(body.turn.beforeResumeJson, "b4")).toBe(b4Before);
      expect(bulletText(body.tailoredResume.resumeJson, "b4")).toBe(b4After);
      expect(body.tailoredResume.updatedAt).not.toBe(expectedUpdatedAt);
      expect(body.tailoredResume.pdfPath).toBe(
        path.join(h.dataDir, "resumes", appId, "Alex-Rivera-Resume.pdf"),
      );
      expect(body.tailoredResume.diffHunks).toContainEqual(
        expect.objectContaining({ targetId: "b4", after: plain(b4After) }),
      );

      const after = await h.detail();
      expect(after.tailoredResume).toEqual(body.tailoredResume);
      expect(after.resumeChatTurns.map((turn) => turn.id)).toEqual([
        ...before.resumeChatTurns.map((turn) => turn.id),
        body.turn.id,
      ]);

      const pdfRes = await h.app.request(`/api/applications/${appId}/resume.pdf`);
      expect(pdfRes.status).toBe(200);
      expect(Buffer.from(await pdfRes.arrayBuffer()).equals(pdfBytes)).toBe(true);

      expect(h.events).toContainEqual(
        expect.objectContaining({ type: "application.updated", applicationId: appId }),
      );
      expect(h.events).toContainEqual(
        expect.objectContaining({ type: "resume_chat.progress", applicationId: appId }),
      );
      expect(h.events.some((event) => event.type === "tailor.trace_updated")).toBe(false);
      const traceRes = await h.app.request(`/api/applications/${appId}/tailor/trace`);
      expect(TailorTraceResponseSchema.parse(await traceRes.json()).trace).toBeNull();
    } finally {
      await h.close();
    }
  });

  it("commits a no-op turn with no changes and leaves the resume and PDF untouched", async () => {
    const { runner } = fakeAgent({ reply: "No change needed; the bullet already says that." });
    const h = composerHarness(runner);
    try {
      const before = await h.detail();
      const res = await h.send({
        instruction: "Make sure TypeScript is mentioned.",
        expectedUpdatedAt: before.tailoredResume?.updatedAt,
      });
      expect(res.status).toBe(200);
      const body = ResumeChatResponseSchema.parse(await res.json());
      expect(body.turn.changes).toEqual([]);
      expect(body.tailoredResume).toEqual(before.tailoredResume);
      expect(h.compiles()).toBe(0);

      const after = await h.detail();
      expect(after.tailoredResume).toEqual(before.tailoredResume);
      expect(after.resumeChatTurns).toHaveLength(3);
      expect((await h.app.request(`/api/applications/${appId}/resume.pdf`)).status).toBe(404);
    } finally {
      await h.close();
    }
  });

  it("rejects a stale expectedUpdatedAt with 409 stale before running the agent", async () => {
    const { runner, requests } = fakeAgent({ edit: setBullet("b4", b4After) });
    const h = composerHarness(runner);
    try {
      const res = await h.send({
        instruction: "Tighten the mentoring bullet.",
        expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "stale" });
      expect(requests).toHaveLength(0);
      expect((await h.detail()).resumeChatTurns).toHaveLength(2);
    } finally {
      await h.close();
    }
  });

  it("discards a turn with 409 stale when the resume changes while the agent runs", async () => {
    const { runner } = fakeAgent({
      edit: setBullet("b4", b4After),
      // A concurrent commit lands while the agent runs.
      duringRun: () =>
        h.handle.sqlite
          .prepare("UPDATE tailored_resumes SET updated_at = ? WHERE application_id = ?")
          .run("2026-04-15T19:30:00.000Z", appId),
    });
    const h = composerHarness(runner);
    try {
      const before = await h.detail();
      const res = await h.send({
        instruction: "Tighten the mentoring bullet.",
        expectedUpdatedAt: before.tailoredResume?.updatedAt,
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "stale" });

      const after = await h.detail();
      expect(after.resumeChatTurns).toHaveLength(2);
      expect(after.tailoredResume?.resumeJson).toEqual(before.tailoredResume?.resumeJson);
      expect((await h.app.request(`/api/applications/${appId}/resume.pdf`)).status).toBe(404);
      expect(fs.readdirSync(h.config.dataDir, { recursive: true })).not.toContainEqual(
        expect.stringMatching(/\.tmp$/),
      );
    } finally {
      await h.close();
    }
  });

  it("rejects a turn with 409 tailor_running while a full tailor runs", async () => {
    const { runner, requests } = fakeAgent({ edit: setBullet("b4", b4After) });
    const h = composerHarness(runner);
    try {
      const before = await h.detail();
      h.handle.sqlite
        .prepare(
          "INSERT INTO tailor_traces (application_id, run_id, status, snapshot_json, updated_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run(appId, "tailor-running", "running", "{}", "2026-04-15T19:00:00.000Z");
      const res = await h.send({
        instruction: "Tighten the mentoring bullet.",
        expectedUpdatedAt: before.tailoredResume?.updatedAt,
      });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "tailor_running" });
      expect(requests).toHaveLength(0);
    } finally {
      await h.close();
    }
  });

  it("rejects a turn with 409 on a read-only application", async () => {
    const { runner, requests } = fakeAgent({ edit: setBullet("b4", b4After) });
    const h = composerHarness(runner);
    try {
      const res = await h.app.request("/api/applications/app-vercel-design-eng/resume/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instruction: "Tighten the mentoring bullet.",
          expectedUpdatedAt: "2026-04-15T18:00:00.000Z",
        }),
      });
      expect(res.status).toBe(409);
      expect(requests).toHaveLength(0);
    } finally {
      await h.close();
    }
  });

  it("clears the turns when the resume is tailored again", async () => {
    const { runner } = fakeAgent({
      edit: setBullet("b1", "Led Notion-ready editor architecture."),
    });
    const h = composerHarness(runner);
    try {
      expect((await h.detail()).resumeChatTurns).toHaveLength(2);
      const res = await h.app.request(`/api/applications/${appId}/tailor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "claude", model: "claude-sonnet-5-5" }),
      });
      expect(res.status).toBe(200);
      expect((await h.detail()).resumeChatTurns).toEqual([]);
    } finally {
      await h.close();
    }
  });

  it("saves a turn's attached files and replays them in this and later prompts", async () => {
    const notes = { name: "notes.md", text: "Led the offline sync rewrite for the editor." };
    const { runner, requests } = fakeAgent({ edit: setBullet("b4", b4After) });
    const h = composerHarness(runner);
    try {
      const tooMany = await h.send({
        instruction: "Use my notes.",
        expectedUpdatedAt: (await h.detail()).tailoredResume?.updatedAt,
        attachments: [notes, notes, notes, notes],
      });
      expect(tooMany.status).toBe(400);
      const tooLong = await h.send({
        instruction: "Use my notes.",
        expectedUpdatedAt: (await h.detail()).tailoredResume?.updatedAt,
        attachments: [{ name: "long.txt", text: "x".repeat(20_001) }],
      });
      expect(tooLong.status).toBe(400);
      expect(requests).toHaveLength(0);

      const first = await h.send({
        instruction: "Use my notes for the mentoring bullet.",
        expectedUpdatedAt: (await h.detail()).tailoredResume?.updatedAt,
        attachments: [notes],
      });
      expect(first.status).toBe(200);
      const firstBody = ResumeChatResponseSchema.parse(await first.json());
      expect(firstBody.turn.attachments).toEqual([notes]);
      expect((await h.detail()).resumeChatTurns.at(-1)?.attachments).toEqual([notes]);

      const second = await h.send({
        instruction: "Undo that.",
        expectedUpdatedAt: firstBody.tailoredResume.updatedAt,
      });
      expect(second.status).toBe(200);
      expect(ResumeChatResponseSchema.parse(await second.json()).turn.attachments).toEqual([]);

      const [one, two] = requests.map((req) => req.userPrompt);
      if (!one || !two) throw new Error("expected two agent runs");
      const attached = `<attachment name="notes.md">\n${notes.text}\n</attachment>`;
      expect(one.slice(one.indexOf("## New Instruction"))).toContain(attached);
      const earlierTurns = two.slice(
        two.indexOf("## Earlier Turns"),
        two.indexOf("## New Instruction"),
      );
      expect(earlierTurns).toContain(attached);
      expect(two.slice(two.indexOf("## New Instruction"))).not.toContain("<attachment");
    } finally {
      await h.close();
    }
  });

  it("orders the prompt stable sections first and replays prior turns' exact before and after", async () => {
    const b2After =
      "Built an accessible TypeScript and React design system adopted by **18 product squads**.";
    let edit = setBullet("b4", b4After);
    const { runner, requests } = fakeAgent({ edit: (doc) => edit(doc) });
    const h = composerHarness(runner);
    try {
      const first = await h.send({
        instruction: "Point the mentoring bullet at collaborative editing.",
        expectedUpdatedAt: (await h.detail()).tailoredResume?.updatedAt,
      });
      const firstBody = ResumeChatResponseSchema.parse(await first.json());
      edit = setBullet("b2", b2After);
      const second = await h.send({
        instruction: "Shorten the design system bullet.",
        expectedUpdatedAt: firstBody.tailoredResume.updatedAt,
      });
      expect(second.status).toBe(200);

      const [one, two] = requests.map((req) => req.userPrompt);
      if (!one || !two) throw new Error("expected two agent runs");
      const headings = [
        "## Job Posting",
        "## Skill Coverage Summary",
        "## Base Resume (before tailoring)",
        "## Initial Tailoring",
        "## Current Tailored Resume",
        "## Earlier Turns",
        "## New Instruction",
      ];
      for (const prompt of [one, two]) {
        const positions = headings.map((heading) => prompt.indexOf(heading));
        expect(positions.every((position) => position >= 0)).toBe(true);
        expect([...positions].sort((a, b) => a - b)).toEqual(positions);
      }

      const stablePrefix = (prompt: string) =>
        prompt.slice(0, prompt.indexOf("## Current Tailored Resume"));
      expect(stablePrefix(two)).toBe(stablePrefix(one));
      expect(requests[1]?.systemPrompt).toBe(requests[0]?.systemPrompt);

      const earlierTurns = two.slice(
        two.indexOf("## Earlier Turns"),
        two.indexOf("## New Instruction"),
      );
      expect(earlierTurns).toContain(
        "Instruction: Point the mentoring bullet at collaborative editing.",
      );
      expect(earlierTurns).toContain(`Before: ${b4Before}`);
      expect(earlierTurns).toContain(`After: ${b4After}`);
      expect(two.endsWith("## New Instruction\nShorten the design system bullet.")).toBe(true);
    } finally {
      await h.close();
    }
  });

  it("reports logoVersion on Mission Control and reflects secret changes", async () => {
    const { app, handle } = createTestHarness({ scenario: "onboarded" });
    try {
      const before = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      expect(before.logoVersion).toBe("hunter");

      const save = await app.request("/api/connections/secrets/logo_dev", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: "pk_test_123" }),
      });
      expect(save.status).toBe(200);

      const afterSave = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      expect(afterSave.logoVersion).not.toBe("hunter");

      const clear = await app.request("/api/connections/secrets/logo_dev", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value: null }),
      });
      expect(clear.status).toBe(200);

      const afterClear = MissionControlResponseSchema.parse(
        await (await app.request("/api/mission-control")).json(),
      );
      expect(afterClear.logoVersion).toBe("hunter");
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("returns 404 on /tailor/trace for unknown applications and 200 for existing ones", async () => {
    const { app, handle } = createTestHarness({ scenario: "active-autopilot" });
    try {
      const missing = await app.request("/api/applications/does-not-exist/tailor/trace");
      expect(missing.status).toBe(404);

      const existing = await app.request("/api/applications/app-stripe-staff-fe/tailor/trace");
      expect(existing.status).toBe(200);
      const parsed = TailorTraceResponseSchema.parse(await existing.json());
      expect(parsed).toHaveProperty("trace");
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("sets immutable caching on hashed static assets and no-cache on index.html", async () => {
    const webDistDir = createTempDir();
    fs.mkdirSync(path.join(webDistDir, "assets"), { recursive: true });
    fs.writeFileSync(path.join(webDistDir, "index.html"), "<!doctype html><html></html>");
    fs.writeFileSync(path.join(webDistDir, "assets", "app-abc123.js"), "console.log('ok');");

    const { app, handle } = createTestHarness({ scenario: "onboarded", webDistDir });
    try {
      const asset = await app.request("/assets/app-abc123.js");
      expect(asset.status).toBe(200);
      expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

      const root = await app.request("/");
      expect(root.status).toBe(200);
      expect(root.headers.get("cache-control")).toBe("no-cache");

      const spaRoute = await app.request("/apps/app-123/resume");
      expect(spaRoute.status).toBe(200);
      expect(spaRoute.headers.get("cache-control")).toBe("no-cache");
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("compresses large API JSON for remote peers while leaving loopback and SSE uncompressed", async () => {
    const { app, handle } = createTestHarness({ scenario: "active-autopilot" });
    const lan = { incoming: { socket: { remoteAddress: "192.168.1.20" } } };
    const local = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
    const issued = createMobilePairingCode(handle.db);
    const paired = pairMobileDevice(handle.db, { code: issued.code, deviceName: "LAN iPhone" });
    const authHeader = `Bearer ${paired?.token ?? ""}`;
    try {
      const remoteBr = await app.request(
        "/api/mission-control",
        { headers: { "accept-encoding": "gzip, br", Authorization: authHeader } },
        lan,
      );
      expect(remoteBr.status).toBe(200);
      expect(remoteBr.headers.get("content-encoding")).toBe("br");
      expect(remoteBr.headers.get("vary")).toBe("Accept-Encoding");
      const brJson = JSON.parse(
        zlib.brotliDecompressSync(Buffer.from(await remoteBr.arrayBuffer())).toString("utf8"),
      );
      MissionControlResponseSchema.parse(brJson);

      const remoteGzip = await app.request(
        "/api/mission-control",
        { headers: { "accept-encoding": "gzip", Authorization: authHeader } },
        lan,
      );
      expect(remoteGzip.headers.get("content-encoding")).toBe("gzip");
      const gzJson = JSON.parse(
        zlib.gunzipSync(Buffer.from(await remoteGzip.arrayBuffer())).toString("utf8"),
      );
      MissionControlResponseSchema.parse(gzJson);

      const loopback = await app.request(
        "/api/mission-control",
        { headers: { "accept-encoding": "gzip, br" } },
        local,
      );
      expect(loopback.headers.get("content-encoding")).toBeNull();

      const sse = await app.request(
        "/api/events",
        { headers: { "accept-encoding": "gzip, br", Authorization: authHeader } },
        lan,
      );
      expect(sse.status).toBe(200);
      expect(sse.headers.get("content-encoding")).toBeNull();
      await sse.body?.cancel();
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("pairs mobile devices, authenticates API and SSE in local and token modes, and revokes cleanly", async () => {
    for (const auth of [
      { mode: "local" as const },
      { mode: "token" as const, token: "instance-secret-xyz" },
    ]) {
      const { app, handle, shutdown } = createTestHarness({
        scenario: "active-autopilot",
        auth,
      });
      const adminHeaders: Record<string, string> =
        auth.mode === "token" ? { Authorization: `Bearer ${auth.token}` } : {};
      try {
        const health = HealthResponseSchema.parse(await (await app.request("/api/health")).json());
        expect(health.mobileApiVersion).toBe(1);

        expect(
          (
            await app.request("/api/mobile/pair", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: "{bad json",
            })
          ).status,
        ).toBe(400);
        expect(
          (
            await app.request("/api/mobile/pair", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ code: "", deviceName: "iPhone" }),
            })
          ).status,
        ).toBe(400);

        const issuedRes = await app.request("/api/connections/mobile/pairing-code", {
          method: "POST",
          headers: { ...adminHeaders, Host: "localhost:5173" },
        });
        expect(issuedRes.status).toBe(201);
        const issued = MobilePairingCodeSchema.parse(await issuedRes.json());
        expect(issued.engineUrl).toBe("http://127.0.0.1:3000");

        expect(
          (
            await app.request("/api/mobile/pair", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ code: "AAAA-AAAA", deviceName: "Alex's iPhone" }),
            })
          ).status,
        ).toBe(401);

        const pairRes = await app.request("/api/mobile/pair", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Forwarded-For": "100.64.0.5",
          },
          body: JSON.stringify({
            code: issued.code.toLowerCase().replace("-", " "),
            deviceName: "Alex's iPhone",
          }),
        });
        expect(pairRes.status).toBe(201);
        const paired = PairMobileResponseSchema.parse(await pairRes.json());
        expect(paired.token).toMatch(/^nwm_/);
        expect(paired.device.platform).toBe("ios");
        expect(paired.device.lastUsedAt).toBeNull();

        expect(
          (
            await app.request("/api/mobile/pair", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ code: issued.code, deviceName: "Replay" }),
            })
          ).status,
        ).toBe(401);

        const mobileAuth = { Authorization: `Bearer ${paired.token}` };

        expect((await app.request("/api/mobile/status")).status).toBe(401);
        if (auth.mode === "token") {
          expect((await app.request("/api/mobile/status", { headers: adminHeaders })).status).toBe(
            401,
          );
          const loginRes = await app.request("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: auth.token }),
          });
          const cookiePair = loginRes.headers.get("set-cookie")?.split(";")[0] ?? "";
          expect(
            (await app.request("/api/mobile/status", { headers: { Cookie: cookiePair } })).status,
          ).toBe(401);
        }
        const extCode = createExtensionPairingCode(handle.db);
        const extPaired = pairExtension(handle.db, { code: extCode.code, deviceName: "Chrome" });
        expect(
          (
            await app.request("/api/mobile/status", {
              headers: { Authorization: `Bearer ${extPaired?.token ?? ""}` },
            })
          ).status,
        ).toBe(401);

        const statusRes = await app.request("/api/mobile/status", { headers: mobileAuth });
        expect(statusRes.status).toBe(200);
        const statusBody = MobileStatusResponseSchema.parse(await statusRes.json());
        expect(statusBody.device.id).toBe(paired.device.id);
        expect(statusBody.device.lastUsedAt).not.toBeNull();

        const mcRes = await app.request("/api/mission-control", { headers: mobileAuth });
        expect(mcRes.status).toBe(200);
        MissionControlResponseSchema.parse(await mcRes.json());

        const sseRes = await app.request("/api/events", { headers: mobileAuth });
        expect(sseRes.status).toBe(200);
        expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
        const reader = sseRes.body?.getReader();
        const firstChunk = await reader?.read();
        expect(firstChunk?.done).toBe(false);
        const events = parseSseDataLines(new TextDecoder().decode(firstChunk?.value)).map((raw) =>
          SseEventSchema.parse(raw),
        );
        expect(events[0]?.type).toBe("connected");
        shutdown.abort();
        await reader?.cancel();

        const listRes = await app.request("/api/connections/mobile", { headers: adminHeaders });
        expect(listRes.status).toBe(200);
        const listed = PairedMobileDevicesResponseSchema.parse(await listRes.json());
        expect(listed.devices).toHaveLength(1);
        expect(listed.devices[0]?.lastUsedAt).not.toBeNull();
        expect(JSON.stringify(listed)).not.toContain(paired.token);

        expect(
          (
            await app.request("/api/connections/mobile/mob-unknown", {
              method: "DELETE",
              headers: adminHeaders,
            })
          ).status,
        ).toBe(404);

        const revokeRes = await app.request(`/api/connections/mobile/${paired.device.id}`, {
          method: "DELETE",
          headers: adminHeaders,
        });
        expect(revokeRes.status).toBe(200);
        expect(PairedMobileDevicesResponseSchema.parse(await revokeRes.json()).devices).toEqual([]);

        expect((await app.request("/api/mission-control", { headers: mobileAuth })).status).toBe(
          401,
        );
        expect((await app.request("/api/events", { headers: mobileAuth })).status).toBe(401);
        expect((await app.request("/api/mobile/status", { headers: mobileAuth })).status).toBe(401);
      } finally {
        await app.drainQueues();
        handle.close();
      }
    }
  });

  it("hardens local mode against non-loopback peers and forwarded headers unless authenticated by a mobile token", async () => {
    const { app, handle } = createTestHarness({
      scenario: "active-autopilot",
      auth: { mode: "local" },
    });
    const localPeer = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
    const remotePeer = { incoming: { socket: { remoteAddress: "100.64.0.5" } } };
    try {
      expect((await app.request("/api/mission-control", {}, remotePeer)).status).toBe(401);
      expect(
        (
          await app.request(
            "/api/mission-control",
            { headers: { "X-Forwarded-For": "100.64.0.5" } },
            localPeer,
          )
        ).status,
      ).toBe(401);
      expect(
        (
          await app.request(
            "/api/mission-control",
            { headers: { "X-Forwarded-For": "127.0.0.1, 100.64.0.5" } },
            localPeer,
          )
        ).status,
      ).toBe(401);
      expect(
        (
          await app.request(
            "/api/mission-control",
            { headers: { Forwarded: "for=100.64.0.5;proto=https" } },
            localPeer,
          )
        ).status,
      ).toBe(401);
      expect(
        (
          await app.request(
            "/api/mission-control",
            { headers: { Forwarded: "proto=https;host=mac.ts.net" } },
            localPeer,
          )
        ).status,
      ).toBe(401);

      expect((await app.request("/api/mission-control", {}, localPeer)).status).toBe(200);
      expect(
        (
          await app.request(
            "/api/mission-control",
            { headers: { "X-Forwarded-For": "127.0.0.1, ::1" } },
            localPeer,
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await app.request(
            "/api/mission-control",
            { headers: { Forwarded: 'for="[::1]";proto=http' } },
            localPeer,
          )
        ).status,
      ).toBe(200);

      expect(
        (
          await app.request(
            "/api/health",
            { headers: { "X-Forwarded-For": "100.64.0.5" } },
            localPeer,
          )
        ).status,
      ).toBe(200);

      const issued = createMobilePairingCode(handle.db);
      const paired = pairMobileDevice(handle.db, {
        code: issued.code,
        deviceName: "Tailscale iPhone",
      });
      const authHeaders = { Authorization: `Bearer ${paired?.token ?? ""}` };

      expect(
        (
          await app.request(
            "/api/mission-control",
            { headers: { ...authHeaders, "X-Forwarded-For": "100.64.0.5" } },
            localPeer,
          )
        ).status,
      ).toBe(200);
      expect(
        (await app.request("/api/mission-control", { headers: authHeaders }, remotePeer)).status,
      ).toBe(200);
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });

  it("caches versioned resume PDF responses while leaving unversioned ones no-store", async () => {
    const dataDir = createTempDir();
    const { app, handle } = createTestHarness({ scenario: "active-autopilot", dataDir });
    try {
      const detailRes = await app.request("/api/applications/app-stripe-staff-fe");
      const detail = ApplicationDetailSchema.parse(await detailRes.json());
      const pdfRel = detail.tailoredResume?.pdfPath;
      if (!pdfRel) throw new Error("expected seeded pdfPath");
      const pdfAbs = path.join(dataDir, pdfRel);
      fs.mkdirSync(path.dirname(pdfAbs), { recursive: true });
      fs.writeFileSync(pdfAbs, buildTestPdf([[{ x: 72, y: 720, text: "Alex Rivera" }]]));

      const unversioned = await app.request("/api/applications/app-stripe-staff-fe/resume.pdf");
      expect(unversioned.status).toBe(200);
      expect(unversioned.headers.get("cache-control")).toBe("no-store");

      const versioned = await app.request(
        "/api/applications/app-stripe-staff-fe/resume.pdf?v=2026-12-16T00:00:00Z",
      );
      expect(versioned.status).toBe(200);
      expect(versioned.headers.get("cache-control")).toBe("private, max-age=300");
    } finally {
      await app.drainQueues();
      handle.close();
    }
  });
});
