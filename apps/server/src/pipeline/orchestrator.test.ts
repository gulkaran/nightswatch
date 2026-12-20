import type { BoardTarget, ExtractedKeyword } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  addBoard,
  findBoard,
  listActiveBoardPollTimes,
  loadSeenExternalIdsForBoard,
  searchBoards,
  setBoardStatus,
} from "../boards/repo.js";
import { getStarterBoards } from "../boards/starter.js";
import { type AppDatabase, openDatabase } from "../db/client.js";
import { getPostingDescription } from "../db/posting-storage.js";
import {
  getApplicationDetail,
  getMissionControl,
  getRuntimeState,
  listApplications,
  updateRuntimeState,
} from "../db/queries.js";
import { boards, candidateProfiles, jobPostings } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import type { StructuredProviderRunner } from "../providers/index.js";
import { resetStagePrompt, updateAppSettings, upsertStagePrompt } from "../settings/index.js";
import { EXPERIENCE_PARSER_VERSION } from "./experience.js";
import {
  ensurePostingDescription,
  ingestJobByUrl,
  runBoardPoll,
  runKeywordExtractionForApplication,
} from "./orchestrator.js";
import { DEFAULT_EXTRACT_KEYWORDS_PROMPT } from "./prompts.js";

function createMockFetch(payloads: Record<string, unknown>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!(url in payloads)) {
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }
    return new Response(JSON.stringify(payloads[url]), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

/** Replaces the seeded catalog so a test controls exactly which boards a poll touches. */
function useOnlyBoards(db: AppDatabase, targets: BoardTarget[]): void {
  db.delete(boards).run();
  for (const target of targets) {
    addBoard(db, target, "seed");
  }
}

const STRIPE_BOARD: BoardTarget = {
  source: "greenhouse",
  boardToken: "stripe",
  company: "Stripe",
  companyLogoUrl: null,
};

function createStubRunner(keywords: ExtractedKeyword[]): StructuredProviderRunner {
  return {
    async runStructured(request) {
      const data = request.schema.parse({ keywords });
      return {
        data,
        provider: request.provider,
        model: request.model ?? null,
        durationMs: 142,
        retries: 0,
        rawOutput: JSON.stringify({ keywords }),
      };
    },
  };
}

describe("Phase 1A pipeline orchestrator", () => {
  it("indexes without queueing on first sync, then queues passed & skipped postings with Auto Prepare on", async () => {
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      expect(getRuntimeState(handle.db).firstSyncCompleted).toBe(false);

      useOnlyBoards(handle.db, [STRIPE_BOARD]);

      const firstPollFetch = createMockFetch({
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true": {
          jobs: [
            {
              id: 1001,
              title: "Staff Frontend Engineer",
              absolute_url: "https://boards.greenhouse.io/stripe/jobs/1001",
              location: { name: "San Francisco, CA (Hybrid)" },
              content: "<p>Build TypeScript and React design systems at scale.</p>",
              updated_at: "2026-04-15T18:00:00Z",
            },
          ],
        },
      });

      const events: Array<{ type: string; [key: string]: unknown }> = [];
      eventBus.subscribe((event) => {
        events.push(event);
      });

      const first = await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        fetchImpl: firstPollFetch,
      });

      expect(first.isFirstSync).toBe(true);
      expect(first.discoveredCount).toBe(1);
      expect(first.createdApplicationIds).toHaveLength(0);
      expect(listApplications(handle.db)).toHaveLength(0);
      expect(getRuntimeState(handle.db).firstSyncCompleted).toBe(true);
      expect(events.filter((e) => e.type === "postings.updated")).toHaveLength(1);
      events.length = 0;

      updateAppSettings(handle.db, { autoPrepare: true });
      const secondPollFetch = createMockFetch({
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true": {
          jobs: [
            {
              id: 1001,
              title: "Staff Frontend Engineer",
              absolute_url: "https://boards.greenhouse.io/stripe/jobs/1001",
              location: { name: "San Francisco, CA (Hybrid)" },
              content: "<p>Build TypeScript and React design systems at scale.</p>",
              updated_at: "2026-04-15T18:00:00Z",
            },
            {
              id: 1002,
              title: "Senior Product Engineer",
              absolute_url: "https://boards.greenhouse.io/stripe/jobs/1002",
              location: { name: "Remote - US" },
              content: "<p>Craft TypeScript, React, and GraphQL workflows with WebAssembly.</p>",
              updated_at: "2026-04-15T19:00:00Z",
            },
            {
              id: 1003,
              title: "Embedded Kernel Intern",
              absolute_url: "https://boards.greenhouse.io/stripe/jobs/1003",
              location: { name: "New York, NY" },
              content: "<p>Low-level firmware internship.</p>",
              updated_at: "2026-04-15T19:05:00Z",
            },
          ],
        },
      });

      const second = await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        fetchImpl: secondPollFetch,
      });

      expect(second.isFirstSync).toBe(false);
      expect(second.existingCount).toBe(1);
      expect(second.discoveredCount).toBe(2);
      expect(second.passedCount).toBe(1);
      expect(second.skippedCount).toBe(1);
      expect(second.createdApplicationIds).toHaveLength(2);

      const apps = listApplications(handle.db);
      expect(apps).toHaveLength(2);
      const passedApp = apps.find((app) => app.title === "Senior Product Engineer");
      const skippedApp = apps.find((app) => app.title === "Embedded Kernel Intern");
      expect(passedApp?.status).toBe("working");
      expect(skippedApp?.status).toBe("filtered");
      if (!passedApp) {
        throw new Error("Expected Senior Product Engineer application to be created");
      }

      // Ingest runs only deterministic work (programmatic highlights). LLM keywords wait for Tailor.
      const detail = getApplicationDetail(handle.db, passedApp.id);
      expect(detail?.jobPosting.keywordSpans.map((s) => s.text)).toEqual([
        "TypeScript",
        "React",
        "GraphQL",
      ]);
      expect(detail?.jobPosting.keywordSpans.every((s) => s.kind === "programmatic")).toBe(true);
      expect(detail?.traceSteps.map((s) => `${s.stage}:${s.status}`)).toEqual([
        "discover:succeeded",
        "filter:succeeded",
      ]);

      // A passed posting is skill-tagged at ingest. A skipped one is not.
      const postingRows = handle.db.select().from(jobPostings).all();
      const passedRow = postingRows.find((row) => row.title === "Senior Product Engineer");
      const skippedRow = postingRows.find((row) => row.title === "Embedded Kernel Intern");
      expect(JSON.parse(passedRow?.skillTagsJson ?? "[]")).toEqual(
        expect.arrayContaining(["graphql", "react", "typescript"]),
      );
      expect(passedRow?.publishedAt).toBe("2026-04-15T19:00:00.000Z");
      expect(skippedRow?.skillTagsJson).toBeNull();
    } finally {
      handle.close();
    }
  });

  it("ingests a single job URL idempotently and supports re-running keyword extraction", async () => {
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    const published: string[] = [];
    eventBus.subscribe((event) => published.push(event.type));

    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      const fetchImpl = createMockFetch({
        "https://boards-api.greenhouse.io/v1/boards/vercel/jobs/5500?content=true": {
          id: 5500,
          title: "Senior Frontend Engineer",
          absolute_url: "https://boards.greenhouse.io/vercel/jobs/5500",
          location: { name: "Remote (US)" },
          content: "<p>Build React and Tailwind CSS developer interfaces with SQLite caching.</p>",
          updated_at: "2026-04-15T19:00:00Z",
        },
      });

      const first = await ingestJobByUrl({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        url: "https://boards.greenhouse.io/vercel/jobs/5500",
        fetchImpl,
      });

      expect(first.created).toBe(true);
      expect(first.detail.application.status).toBe("working");
      expect(first.detail.jobPosting.keywordSpans.length).toBeGreaterThan(0);
      expect(first.detail.jobPosting.keywordSpans.every((s) => s.kind === "programmatic")).toBe(
        true,
      );
      expect(published).toContain("application.updated");

      const second = await ingestJobByUrl({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        url: "https://boards.greenhouse.io/vercel/jobs/5500",
        fetchImpl,
      });

      expect(second.created).toBe(false);
      expect(second.detail.application.id).toBe(first.detail.application.id);

      const extraction = await runKeywordExtractionForApplication({
        db: handle.db,
        eventBus,
        applicationId: first.detail.application.id,
        provider: "codex",
        runner: createStubRunner([
          { keyword: "React", category: "technology", importance: "required" },
          { keyword: "Tailwind CSS", category: "technology", importance: "preferred" },
        ]),
      });

      expect(extraction.spans).toHaveLength(2);
      const refreshed = getApplicationDetail(handle.db, first.detail.application.id);
      expect(refreshed?.jobPosting.keywordSpans.map((s) => s.text)).toEqual([
        "React",
        "Tailwind CSS",
      ]);
      expect(refreshed?.traceSteps.some((step) => step.stage === "extract_keywords")).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("uses the saved custom extract_keywords prompt from settings and falls back on reset", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      const fetchImpl = createMockFetch({
        "https://boards-api.greenhouse.io/v1/boards/vercel/jobs/5501?content=true": {
          id: 5501,
          title: "Platform Engineer",
          absolute_url: "https://boards.greenhouse.io/vercel/jobs/5501",
          location: { name: "Remote (US)" },
          content: "<p>Build TypeScript and SQLite services.</p>",
          updated_at: "2026-04-15T19:00:00Z",
        },
      });

      const ingested = await ingestJobByUrl({
        db: handle.db,
        sqlite: handle.sqlite,
        url: "https://boards.greenhouse.io/vercel/jobs/5501",
        fetchImpl,
      });

      const seenPrompts: string[] = [];
      const capturingRunner: StructuredProviderRunner = {
        async runStructured(req) {
          seenPrompts.push(req.systemPrompt);
          return {
            provider: req.provider,
            model: req.model ?? "gpt-5",
            data: req.schema.parse({
              keywords: [{ keyword: "TypeScript", category: "technology", importance: "required" }],
            }),
            rawOutput: "{}",
            durationMs: 10,
            retries: 0,
          };
        },
      };

      const customPrompt = "# Custom Keyword Prompt\nOnly extract TypeScript.";
      upsertStagePrompt(handle.db, "extract_keywords", customPrompt);

      await runKeywordExtractionForApplication({
        db: handle.db,
        applicationId: ingested.detail.application.id,
        provider: "codex",
        runner: capturingRunner,
      });
      expect(seenPrompts[0]).toBe(customPrompt);

      resetStagePrompt(handle.db, "extract_keywords");
      await runKeywordExtractionForApplication({
        db: handle.db,
        applicationId: ingested.detail.application.id,
        provider: "codex",
        runner: capturingRunner,
      });
      expect(seenPrompts[1]).toBe(DEFAULT_EXTRACT_KEYWORDS_PROMPT);
    } finally {
      handle.close();
    }
  });
});

const STRIPE_LISTING_URL = "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true";
const LINEAR_LISTING_URL =
  "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true";

function stripeJob(id: number, content = "<p>Craft TypeScript, React, and GraphQL workflows.</p>") {
  return {
    id,
    title: "Senior Product Engineer",
    absolute_url: `https://boards.greenhouse.io/stripe/jobs/${id}`,
    location: { name: "Remote - US" },
    content,
    updated_at: "2026-04-15T18:00:00Z",
  };
}

/** Counts requests per URL; `null` payloads answer HTTP 503. */
function createCountingFetch(payloads: Record<string, unknown>) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const payload = payloads[url];
    if (payload === undefined || payload === null) {
      return new Response("unavailable", { status: 503, statusText: "Service Unavailable" });
    }
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("board catalog polling", () => {
  it("boots fresh databases with the starter catalog from SQLite", () => {
    const starterBoards = getStarterBoards();
    const handle = openDatabase(":memory:");
    try {
      const catalog = searchBoards(handle.db, {}).boards;
      expect(catalog).toHaveLength(starterBoards.length);
      expect(new Set(catalog.map((board) => board.source))).toEqual(
        new Set(starterBoards.map((board) => board.source)),
      );
      expect(catalog.find((board) => board.source === "ibm")).toMatchObject({
        boardToken: "ibm",
        company: "IBM",
      });
      expect(catalog.every((board) => board.status === "active")).toBe(true);
      expect(catalog.every((board) => board.discoverySource === "seed")).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("polls only active boards, so pause, resume, retire, and add take effect on the next poll", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      const { calls, fetchImpl } = createCountingFetch({
        [STRIPE_LISTING_URL]: { jobs: [stripeJob(1)] },
        [LINEAR_LISTING_URL]: { jobs: [] },
      });
      const poll = () => runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      const stripeId = findBoard(handle.db, "greenhouse", "STRIPE")?.id as string;

      expect((await poll()).boardsPolled).toBe(1);
      expect(calls).toEqual([STRIPE_LISTING_URL]);

      setBoardStatus(handle.db, stripeId, "paused");
      expect((await poll()).boardsPolled).toBe(0);
      expect(calls).toHaveLength(1);

      setBoardStatus(handle.db, stripeId, "active");
      addBoard(handle.db, {
        source: "ashby",
        boardToken: "linear",
        company: "Linear",
        companyLogoUrl: null,
      });
      expect((await poll()).boardsPolled).toBe(2);
      expect(calls.slice(1).sort()).toEqual([LINEAR_LISTING_URL, STRIPE_LISTING_URL].sort());

      setBoardStatus(handle.db, stripeId, "retired");
      expect((await poll()).boardsPolled).toBe(1);
      expect(calls.at(-1)).toBe(LINEAR_LISTING_URL);
    } finally {
      handle.close();
    }
  });

  it("polls a company board only once its source interval has passed", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [
        STRIPE_BOARD,
        { source: "ibm", boardToken: "ibm", company: "IBM", companyLogoUrl: null },
      ]);
      const { fetchImpl } = createCountingFetch({
        [STRIPE_LISTING_URL]: { jobs: [stripeJob(1)] },
      });
      const poll = () => runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      const polledAt = (hoursAgo: number) =>
        handle.db
          .update(boards)
          .set({ lastPolledAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString() })
          .run();
      polledAt(1);
      expect((await poll()).boardsPolled).toBe(1);

      polledAt(3);
      expect((await poll()).boardsPolled).toBe(2);
    } finally {
      handle.close();
    }
  });

  it("cools a board down after 3 transient failures and resets it on the first success after expiry", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      const failing = createCountingFetch({ [STRIPE_LISTING_URL]: null });
      const poll = (fetchImpl: typeof fetch) =>
        runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });

      for (let attempt = 1; attempt <= 3; attempt += 1) {
        const result = await poll(failing.fetchImpl);
        expect(result.boardErrors).toHaveLength(1);
        expect(result.boardErrors[0]?.error).toContain("HTTP 503");
      }
      const cooled = findBoard(handle.db, "greenhouse", "stripe");
      expect(cooled?.consecutiveFailures).toBe(3);
      expect(cooled?.lastError).toContain("HTTP 503");
      expect(cooled?.lastFailureKind).toBe("transient");
      const cooldownMs = Date.parse(cooled?.cooldownUntil ?? "") - Date.now();
      expect(cooldownMs).toBeGreaterThan(14 * 60 * 1000);
      expect(cooldownMs).toBeLessThanOrEqual(15 * 60 * 1000);

      const skipped = await poll(failing.fetchImpl);
      expect(skipped.boardsPolled).toBe(0);
      expect(skipped.boardsCoolingDown).toBe(1);
      expect(failing.calls).toHaveLength(3);

      // Expire the cooldown instead of waiting for it.
      handle.db
        .update(boards)
        .set({ cooldownUntil: new Date(Date.now() - 1000).toISOString() })
        .where(eq(boards.id, cooled?.id as string))
        .run();

      const healthy = createCountingFetch({ [STRIPE_LISTING_URL]: { jobs: [stripeJob(1)] } });
      const recovered = await poll(healthy.fetchImpl);
      expect(recovered.boardsPolled).toBe(1);
      expect(recovered.boardErrors).toEqual([]);
      expect(findBoard(handle.db, "greenhouse", "stripe")).toMatchObject({
        consecutiveFailures: 0,
        cooldownUntil: null,
        lastError: null,
        lastPostingCount: 1,
      });
    } finally {
      handle.close();
    }
  });

  it("cools a missing board for 24h on its first 404 and reports it as gone", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      const missing = (async () =>
        new Response("not found", { status: 404, statusText: "Not Found" })) as typeof fetch;

      const result = await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl: missing,
      });
      expect(result.boardErrors[0]?.failureKind).toBe("gone");
      const board = findBoard(handle.db, "greenhouse", "stripe");
      expect(board?.lastFailureKind).toBe("gone");
      const cooldownMs = Date.parse(board?.cooldownUntil ?? "") - Date.now();
      expect(cooldownMs).toBeGreaterThan(23.9 * 60 * 60 * 1000);

      const next = await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl: missing });
      expect(next.boardsPolled).toBe(0);
      expect(next.boardsCoolingDown).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("re-polls an unchanged board as seen without duplicating rows", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      const { fetchImpl } = createCountingFetch({
        [STRIPE_LISTING_URL]: { jobs: [stripeJob(1), stripeJob(2)] },
      });
      const poll = () => runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });

      updateRuntimeState(handle.db, { firstSyncCompleted: true });
      handle.db.update(boards).set({ lastSuccessAt: "2026-04-15T18:00:00.000Z" }).run();
      const second = await poll();
      expect(second.discoveredCount).toBe(2);
      const afterSecond = findBoard(handle.db, "greenhouse", "stripe");

      const third = await poll();
      expect(third.discoveredCount).toBe(0);
      expect(third.existingCount).toBe(2);
      expect(third.createdApplicationIds).toEqual([]);
      expect(handle.db.select().from(jobPostings).all()).toHaveLength(2);
      const afterThird = findBoard(handle.db, "greenhouse", "stripe");
      expect(afterThird?.lastPostingCount).toBe(2);
      expect(afterThird?.lastYieldAt).not.toBeNull();
      expect(Date.parse(afterThird?.lastYieldAt ?? "")).toBeGreaterThanOrEqual(
        Date.parse(afterSecond?.lastYieldAt ?? ""),
      );
    } finally {
      handle.close();
    }
  });

  it("indexes any new board's backlog on its first poll, then queues its new postings", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateRuntimeState(handle.db, { firstSyncCompleted: true });
      updateAppSettings(handle.db, { autoPrepare: true });
      const payloads: Record<string, unknown> = {
        [STRIPE_LISTING_URL]: { jobs: [stripeJob(1), stripeJob(2)] },
      };
      const { fetchImpl } = createCountingFetch(payloads);
      const poll = () => runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });

      const first = await poll();
      expect(first.discoveredCount).toBe(2);
      expect(first.createdApplicationIds).toEqual([]);

      payloads[STRIPE_LISTING_URL] = { jobs: [stripeJob(1), stripeJob(2), stripeJob(3)] };
      const second = await poll();
      expect(second.discoveredCount).toBe(1);
      expect(second.createdApplicationIds).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  it("keeps new postings as findings until Auto Prepare is on", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateRuntimeState(handle.db, { firstSyncCompleted: true });
      handle.db.update(boards).set({ lastSuccessAt: "2026-04-15T18:00:00.000Z" }).run();
      const payloads: Record<string, unknown> = {
        [STRIPE_LISTING_URL]: { jobs: [stripeJob(1)] },
      };
      const { fetchImpl } = createCountingFetch(payloads);
      const poll = () => runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });

      const off = await poll();
      expect(off.discoveredCount).toBe(1);
      expect(off.createdApplicationIds).toEqual([]);
      expect(off.queuedPrepareIds).toEqual([]);
      expect(listApplications(handle.db)).toEqual([]);

      updateAppSettings(handle.db, { autoPrepare: true });
      payloads[STRIPE_LISTING_URL] = { jobs: [stripeJob(1), stripeJob(2)] };
      const on = await poll();
      expect(on.discoveredCount).toBe(1);
      expect(on.createdApplicationIds).toHaveLength(1);
      // Auto Prepare queues the new finding, which waits under Working.
      expect(on.queuedPrepareIds).toEqual(on.createdApplicationIds);
      expect(listApplications(handle.db)).toMatchObject([
        { id: on.createdApplicationIds[0], status: "working", prepareStatus: "queued" },
      ]);
    } finally {
      handle.close();
    }
  });

  it("links polled postings to their board and claims unlinked stored postings", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      const first = createCountingFetch({ [STRIPE_LISTING_URL]: { jobs: [stripeJob(1)] } });
      await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl: first.fetchImpl });
      expect(handle.db.select().from(jobPostings).get()?.boardId).toBe("board-greenhouse-stripe");

      // A row stored before board tracking has no board until a poll lists it again.
      handle.db.update(jobPostings).set({ boardId: null }).run();
      const second = createCountingFetch({
        [STRIPE_LISTING_URL]: { jobs: [stripeJob(1), stripeJob(2)] },
      });
      const result = await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl: second.fetchImpl,
      });
      expect(result.existingCount).toBe(1);
      expect(result.discoveredCount).toBe(1);
      const rows = handle.db.select().from(jobPostings).all();
      expect(rows.map((row) => row.boardId)).toEqual([
        "board-greenhouse-stripe",
        "board-greenhouse-stripe",
      ]);
    } finally {
      handle.close();
    }
  });

  it("links a pasted URL to its catalog board and leaves unknown boards unlinked", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      const fetchImpl = createMockFetch({
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/7001?content=true": stripeJob(7001),
        "https://boards-api.greenhouse.io/v1/boards/acme/jobs/7002?content=true": {
          ...stripeJob(7002),
          absolute_url: "https://boards.greenhouse.io/acme/jobs/7002",
        },
      });

      const known = await ingestJobByUrl({
        db: handle.db,
        sqlite: handle.sqlite,
        url: "https://boards.greenhouse.io/stripe/jobs/7001",
        fetchImpl,
      });
      expect(known.detail.jobPosting.boardId).toBe("board-greenhouse-stripe");

      const unknown = await ingestJobByUrl({
        db: handle.db,
        sqlite: handle.sqlite,
        url: "https://boards.greenhouse.io/acme/jobs/7002",
        fetchImpl,
      });
      expect(unknown.detail.jobPosting.boardId).toBeNull();
    } finally {
      handle.close();
    }
  });

  it("baselines first-sync and new-board backlogs out of Recent Findings while surfacing genuinely new postings", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateAppSettings(handle.db, { autoPrepare: false });

      const payloads: Record<string, unknown> = {
        [STRIPE_LISTING_URL]: { jobs: [stripeJob(101), stripeJob(102)] },
        [LINEAR_LISTING_URL]: {
          jobs: [
            {
              id: "lin-1",
              title: "Senior Frontend Engineer",
              location: "Remote",
              isRemote: true,
              jobUrl: "https://jobs.ashbyhq.com/linear/lin-1",
              descriptionHtml: "<p>Build TypeScript and React interfaces.</p>",
              publishedAt: "2026-04-15T18:00:00Z",
            },
          ],
        },
      };
      const { fetchImpl } = createCountingFetch(payloads);
      const poll = () => runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });

      // First sync: postings are stored as baselined, hidden from Recent Findings, and not queued.
      const first = await poll();
      expect(first.isFirstSync).toBe(true);
      expect(first.discoveredCount).toBe(2);
      expect(first.queuedPrepareIds).toEqual([]);
      expect(
        handle.db
          .select()
          .from(jobPostings)
          .all()
          .every((row) => row.baselined),
      ).toBe(true);
      expect(getMissionControl(handle.db).findings).toEqual([]);

      // Subsequent poll with autoPrepare = false: genuinely new posting surfaces in Recent Findings
      // while the initial backlog stays hidden and counted as already seen.
      payloads[STRIPE_LISTING_URL] = { jobs: [stripeJob(101), stripeJob(102), stripeJob(103)] };
      const second = await poll();
      expect(second.isFirstSync).toBe(false);
      expect(second.existingCount).toBe(2);
      expect(second.discoveredCount).toBe(1);
      expect(second.queuedPrepareIds).toEqual([]);

      const findingsAfterSecond = getMissionControl(handle.db).findings;
      expect(findingsAfterSecond).toHaveLength(1);
      expect(findingsAfterSecond[0]?.title).toBe("Senior Product Engineer");

      const rowsAfterSecond = handle.db.select().from(jobPostings).all();
      expect(rowsAfterSecond.find((r) => r.externalId === "101")?.baselined).toBe(true);
      expect(rowsAfterSecond.find((r) => r.externalId === "102")?.baselined).toBe(true);
      expect(rowsAfterSecond.find((r) => r.externalId === "103")?.baselined).toBe(false);

      // Adding a new board after first sync baselines its initial backlog too.
      addBoard(handle.db, {
        source: "ashby",
        boardToken: "linear",
        company: "Linear",
        companyLogoUrl: null,
      });
      const third = await poll();
      expect(third.discoveredCount).toBe(1);
      expect(third.queuedPrepareIds).toEqual([]);
      const linearRow = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.source, "ashby"))
        .get();
      expect(linearRow?.baselined).toBe(true);
      // Only the non-baselined Stripe posting appears in Recent Findings.
      expect(getMissionControl(handle.db).findings).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  it("un-baselines a baselined posting when ingested directly via ingestJobByUrl", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateAppSettings(handle.db, { autoPrepare: false });

      const { fetchImpl } = createCountingFetch({
        [STRIPE_LISTING_URL]: { jobs: [stripeJob(201)] },
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/201?content=true": stripeJob(201),
      });

      await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      expect(handle.db.select().from(jobPostings).get()?.baselined).toBe(true);
      expect(getMissionControl(handle.db).findings).toEqual([]);

      const direct = await ingestJobByUrl({
        db: handle.db,
        sqlite: handle.sqlite,
        url: "https://boards.greenhouse.io/stripe/jobs/201",
        fetchImpl,
      });
      expect(direct.created).toBe(true);
      expect(handle.db.select().from(jobPostings).get()?.baselined).toBe(false);
      expect(getMissionControl(handle.db).findings).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  it("keeps a baselined posting hidden when re-hydrated on a later routine poll", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateAppSettings(handle.db, { autoPrepare: false });

      let jobs = [{ ...stripeJob(301), content: "" }];
      const fetchImpl = (async () =>
        new Response(JSON.stringify({ jobs }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch;

      await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      const emptyRow = handle.db.select().from(jobPostings).get();
      expect(emptyRow?.hasDescription).toBe(false);
      expect(getPostingDescription(handle.db, emptyRow?.id as string)).toBe("");
      expect(emptyRow?.baselined).toBe(true);
      expect(getMissionControl(handle.db).findings).toEqual([]);

      // Second routine poll re-hydrates the empty description; must stay baselined.
      jobs = [stripeJob(301)];
      const result = await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      expect(result.discoveredCount).toBe(0);
      expect(handle.db.select().from(jobPostings).all()).toHaveLength(1);
      const row = handle.db.select().from(jobPostings).get();
      expect(row?.hasDescription).toBe(true);
      expect(getPostingDescription(handle.db, row?.id as string)).toBe(
        "Craft TypeScript, React, and GraphQL workflows.",
      );
      expect(row?.baselined).toBe(true);
      expect(getMissionControl(handle.db).findings).toEqual([]);
    } finally {
      handle.close();
    }
  });

  it("parses each posting's experience requirement before filtering, including late bodies", async () => {
    const handle = openTestDatabase();
    try {
      // The onboarded profile has 6 years of experience and allows up to 9.
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateAppSettings(handle.db, { autoPrepare: false });
      let jobs = [] as ReturnType<typeof stripeJob>[];
      const fetchImpl = (async () =>
        new Response(JSON.stringify({ jobs }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch;
      // An empty first sync, so later postings are new rather than baselined backlog.
      await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });

      jobs = [
        stripeJob(601, "<ul><li>12+ years of software engineering experience</li></ul>"),
        stripeJob(602, "<p>Requirements</p><ul><li>3+ years of TypeScript</li></ul>"),
        stripeJob(603, ""),
      ];
      await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      const byExternalId = () =>
        new Map(
          handle.db
            .select()
            .from(jobPostings)
            .all()
            .map((row) => [row.externalId, row]),
        );

      let rows = byExternalId();
      expect(rows.get("601")).toMatchObject({
        filterVerdict: "skipped",
        filterReason: "Requires 12+ years of experience; you allow up to 9",
        requiredExperienceYears: 12,
        requiredExperienceEvidence: "12+ years of software engineering experience",
        experienceParserVersion: EXPERIENCE_PARSER_VERSION,
      });
      expect(rows.get("602")).toMatchObject({
        filterVerdict: "passed",
        requiredExperienceYears: 3,
        experienceParserVersion: EXPERIENCE_PARSER_VERSION,
      });
      expect(rows.get("603")).toMatchObject({
        filterVerdict: "passed",
        requiredExperienceYears: null,
        experienceParserVersion: EXPERIENCE_PARSER_VERSION,
      });

      jobs = [stripeJob(603, "<ul><li>10+ years building payment systems</li></ul>")];
      await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      rows = byExternalId();
      expect(rows.get("603")).toMatchObject({
        filterVerdict: "skipped",
        filterReason: "Requires 10+ years of experience; you allow up to 9",
        requiredExperienceYears: 10,
      });
      expect(getMissionControl(handle.db).findings).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  it("refreshes compiled discovery rules when profile changes mid-poll", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateAppSettings(handle.db, { autoPrepare: false });

      // Complete first sync with an empty listing so the next poll is non-baselined.
      await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl: createMockFetch({ [STRIPE_LISTING_URL]: { jobs: [] } }),
      });

      const fetchImpl = (async () => {
        // Update discovery rules to require Designer while the HTTP fetch is in flight.
        handle.db
          .update(candidateProfiles)
          .set({
            discoveryRulesJson: JSON.stringify({
              targetRoles: ["Product Designer"],
              excludedTitleKeywords: [],
              requiredSeniority: [],
              allowedRemotePolicies: [],
              targetLocations: [],
              minSalaryUsd: null,
            }),
            updatedAt: new Date(Date.now() + 5_000).toISOString(),
          })
          .run();
        return new Response(JSON.stringify({ jobs: [stripeJob(401)] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;

      const result = await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      expect(result.discoveredCount).toBe(1);
      expect(result.passedCount).toBe(0);
      expect(result.skippedCount).toBe(1);
      expect(getMissionControl(handle.db).findings).toEqual([]);
    } finally {
      handle.close();
    }
  });

  it("re-evaluates rules and computes skill tags when ingestJobByUrl un-baselines a previously skipped posting", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateAppSettings(handle.db, { autoPrepare: false });

      const designerJob = {
        ...stripeJob(501),
        title: "Senior Product Designer",
        content: "<p>Design React and TypeScript design systems.</p>",
      };
      const { fetchImpl } = createCountingFetch({
        [STRIPE_LISTING_URL]: { jobs: [designerJob] },
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/501?content=true": designerJob,
      });

      // First sync stores the designer role as baselined + skipped with no skill tags.
      await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      const before = handle.db.select().from(jobPostings).get();
      expect(before?.baselined).toBe(true);
      expect(before?.filterVerdict).toBe("skipped");
      expect(before?.skillTagsVersion).toBeNull();

      // User widens rules to include Product Designer, then pastes the URL before any sweep runs.
      handle.db
        .update(candidateProfiles)
        .set({
          discoveryRulesJson: JSON.stringify({
            targetRoles: ["Product Designer"],
            excludedTitleKeywords: [],
            requiredSeniority: [],
            allowedRemotePolicies: [],
            targetLocations: [],
            minSalaryUsd: null,
          }),
          updatedAt: new Date(Date.now() + 5_000).toISOString(),
        })
        .run();

      const direct = await ingestJobByUrl({
        db: handle.db,
        sqlite: handle.sqlite,
        url: "https://boards.greenhouse.io/stripe/jobs/501",
        fetchImpl,
      });
      expect(direct.detail.application.status).toBe("working");
      expect(direct.detail.jobPosting.filterVerdict).toBe("passed");
      const after = handle.db.select().from(jobPostings).get();
      expect(after?.baselined).toBe(false);
      expect(after?.skillTagsVersion).not.toBeNull();
      expect(JSON.parse(after?.skillTagsJson ?? "[]")).toContain("react");
      expect(getMissionControl(handle.db).findings).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  it("suppresses postings.updated SSE for invisible skipped or baselined-only changes and emits for visible findings", async () => {
    const handle = openTestDatabase();
    const eventBus = new EventBus();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateAppSettings(handle.db, { autoPrepare: false });

      // First sync completes baseline.
      await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl: createMockFetch({ [STRIPE_LISTING_URL]: { jobs: [stripeJob(1)] } }),
      });

      const events: Array<{ type: string; [key: string]: unknown }> = [];
      eventBus.subscribe((event) => events.push(event));

      // Steady-state poll with only a metadata-skipped role should NOT publish postings.updated
      // and should skip experience parsing on the metadata-rejected row.
      const skippedRole = {
        ...stripeJob(2),
        title: "Account Executive",
        content: "<p>Requires 8+ years of enterprise sales experience.</p>",
      };
      await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        fetchImpl: createMockFetch({
          [STRIPE_LISTING_URL]: { jobs: [stripeJob(1), skippedRole] },
        }),
      });
      expect(events.filter((e) => e.type === "postings.updated")).toHaveLength(0);
      const skippedRow = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.externalId, "2"))
        .get();
      expect(skippedRow?.filterVerdict).toBe("skipped");
      expect(skippedRow?.experienceParserVersion).toBeNull();

      // Steady-state poll with a visible passed role MUST publish postings.updated with count 1.
      const passedRole = {
        ...stripeJob(3),
        title: "Senior Product Engineer",
        content: "<p>Requires 2+ years of TypeScript experience.</p>",
      };
      await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        fetchImpl: createMockFetch({
          [STRIPE_LISTING_URL]: { jobs: [stripeJob(1), skippedRole, passedRole] },
        }),
      });
      expect(events.some((e) => e.type === "postings.updated" && e.discoveredCount === 1)).toBe(
        true,
      );
      const passedRow = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.externalId, "3"))
        .get();
      expect(passedRow?.experienceParserVersion).toBe(EXPERIENCE_PARSER_VERSION);
    } finally {
      handle.close();
    }
  });

  it("loads seen external IDs per board and aggregates active poll times per source", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      const linearBoard: BoardTarget = {
        source: "greenhouse",
        boardToken: "linear",
        company: "Linear",
        companyLogoUrl: null,
      };
      useOnlyBoards(handle.db, [STRIPE_BOARD, linearBoard]);

      await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl: createMockFetch({
          [STRIPE_LISTING_URL]: { jobs: [stripeJob(101)] },
          "https://boards-api.greenhouse.io/v1/boards/linear/jobs?content=true": {
            jobs: [
              { ...stripeJob(202), absolute_url: "https://boards.greenhouse.io/linear/jobs/202" },
            ],
          },
        }),
      });

      const stripe = findBoard(handle.db, "greenhouse", "stripe");
      const linear = findBoard(handle.db, "greenhouse", "linear");
      if (!stripe || !linear) throw new Error("expected seeded boards");

      const now = new Date();
      expect([...loadSeenExternalIdsForBoard(handle.db, stripe.id, now)]).toEqual(["101"]);
      expect([...loadSeenExternalIdsForBoard(handle.db, linear.id, now)]).toEqual(["202"]);

      handle.db
        .update(boards)
        .set({ lastPolledAt: "2026-12-10T01:00:00.000Z" })
        .where(eq(boards.id, stripe.id))
        .run();
      handle.db
        .update(boards)
        .set({ lastPolledAt: "2026-12-10T02:00:00.000Z" })
        .where(eq(boards.id, linear.id))
        .run();
      expect(listActiveBoardPollTimes(handle.db, now)).toEqual([
        { source: "greenhouse", lastPolledAt: "2026-12-10T01:00:00.000Z" },
      ]);

      handle.db.update(boards).set({ lastPolledAt: null }).where(eq(boards.id, linear.id)).run();
      expect(listActiveBoardPollTimes(handle.db, now)).toEqual([
        { source: "greenhouse", lastPolledAt: null },
      ]);
    } finally {
      handle.close();
    }
  });

  it("omits descriptions for baselined skipped postings without re-fetching them, and lazy-hydrates on demand", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateAppSettings(handle.db, { autoPrepare: false });

      const skippedJob = {
        ...stripeJob(701),
        title: "Account Executive",
        content: "<p>Lead enterprise account strategy.</p>",
      };
      const detailUrl = "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/701?content=true";
      const { fetchImpl, calls } = createCountingFetch({
        [STRIPE_LISTING_URL]: { jobs: [stripeJob(700), skippedJob] },
        [detailUrl]: skippedJob,
      });

      const first = await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      expect(first.discoveredCount).toBe(2);

      const skippedRow = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.externalId, "701"))
        .get();
      const passedRow = handle.db
        .select()
        .from(jobPostings)
        .where(eq(jobPostings.externalId, "700"))
        .get();
      if (!skippedRow || !passedRow) throw new Error("expected both postings");

      expect(skippedRow.hasDescription).toBe(false);
      expect(skippedRow.filterReason).toBeNull();
      expect(getPostingDescription(handle.db, skippedRow.id)).toBe("");
      expect(passedRow.hasDescription).toBe(true);
      expect(getPostingDescription(handle.db, passedRow.id)).toContain("TypeScript");

      const second = await runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl });
      expect(second.discoveredCount).toBe(0);
      expect(second.existingCount).toBe(2);
      expect(
        handle.db.select().from(jobPostings).where(eq(jobPostings.id, skippedRow.id)).get()
          ?.hasDescription,
      ).toBe(false);

      const hydrated = await ensurePostingDescription({
        db: handle.db,
        postingId: skippedRow.id,
        fetchImpl,
      });
      expect(hydrated).toContain("Lead enterprise account strategy.");
      expect(calls.filter((u) => u === detailUrl)).toHaveLength(1);
      expect(
        handle.db.select().from(jobPostings).where(eq(jobPostings.id, skippedRow.id)).get()
          ?.hasDescription,
      ).toBe(true);

      const cached = await ensurePostingDescription({
        db: handle.db,
        postingId: skippedRow.id,
        fetchImpl,
      });
      expect(cached).toContain("Lead enterprise account strategy.");
      expect(calls.filter((u) => u === detailUrl)).toHaveLength(1);
    } finally {
      handle.close();
    }
  });
});
