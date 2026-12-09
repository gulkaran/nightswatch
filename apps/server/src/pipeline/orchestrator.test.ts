import type { ExtractedKeyword } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/client.js";
import { seedScenario } from "../db/fixtures/scenarios.js";
import { getApplicationDetail, getRuntimeState, listApplications } from "../db/queries.js";
import { EventBus } from "../events/bus.js";
import type { StructuredProviderRunner } from "../providers/index.js";
import { resetStagePrompt, upsertStagePrompt } from "../settings/index.js";
import {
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
  it("indexes without queueing on first sync, then queues passed & skipped postings on subsequent polls", async () => {
    const handle = openDatabase(":memory:");
    const eventBus = new EventBus();
    try {
      seedScenario(handle.db, handle.sqlite, "onboarded");
      expect(getRuntimeState(handle.db).firstSyncCompleted).toBe(false);

      const boardCatalog = [
        {
          ats: "greenhouse" as const,
          boardToken: "stripe",
          company: "Stripe",
          companyLogoUrl: null,
        },
      ];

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

      const first = await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        catalog: boardCatalog,
        fetchImpl: firstPollFetch,
      });

      expect(first.isFirstSync).toBe(true);
      expect(first.discoveredCount).toBe(1);
      expect(first.createdApplicationIds).toHaveLength(0);
      expect(listApplications(handle.db)).toHaveLength(0);
      expect(getRuntimeState(handle.db).firstSyncCompleted).toBe(true);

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
        catalog: boardCatalog,
        fetchImpl: secondPollFetch,
        extractKeywords: {
          enabled: true,
          provider: "claude",
          runner: createStubRunner([
            { keyword: "TypeScript", category: "technology", importance: "required" },
            { keyword: "React", category: "technology", importance: "required" },
            { keyword: "WebAssembly", category: "technology", importance: "preferred" },
          ]),
        },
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

      const detail = getApplicationDetail(handle.db, passedApp.id);
      expect(detail?.jobPosting.keywordSpans.map((s) => s.text)).toEqual([
        "TypeScript",
        "React",
        "WebAssembly",
      ]);
      expect(detail?.traceSteps.map((s) => `${s.stage}:${s.status}`)).toEqual([
        "discover:succeeded",
        "filter:succeeded",
        "extract_keywords:succeeded",
      ]);
    } finally {
      handle.close();
    }
  });

  it("ingests a single job URL idempotently and supports re-running keyword extraction", async () => {
    const handle = openDatabase(":memory:");
    const eventBus = new EventBus();
    const published: string[] = [];
    eventBus.subscribe((event) => published.push(event.type));

    try {
      seedScenario(handle.db, handle.sqlite, "onboarded");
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
      expect(first.detail.jobPosting.keywordSpans).toHaveLength(0);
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
        sqlite: handle.sqlite,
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
    const handle = openDatabase(":memory:");
    try {
      seedScenario(handle.db, handle.sqlite, "onboarded");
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
        sqlite: handle.sqlite,
        applicationId: ingested.detail.application.id,
        provider: "codex",
        runner: capturingRunner,
      });
      expect(seenPrompts[0]).toBe(customPrompt);

      resetStagePrompt(handle.db, "extract_keywords");
      await runKeywordExtractionForApplication({
        db: handle.db,
        sqlite: handle.sqlite,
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
