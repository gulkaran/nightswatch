import type { RankRun } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { type AppDatabase, openDatabase } from "../db/client.js";
import { seedScenario } from "../db/fixtures/scenarios.js";
import { getMissionControl } from "../db/queries.js";
import { jobPostings } from "../db/schema.js";
import { EventBus } from "../events/bus.js";
import type { StructuredProviderRunner } from "../providers/index.js";
import { DEFAULT_RANK_FINDINGS_PROMPT } from "./prompts.js";
import { type RankRuns, startRankRun } from "./rank.js";

const CACHED_SPANS = JSON.stringify([
  {
    id: "kw-cached-0",
    text: "Go",
    kind: "extracted",
    category: "technology",
    importance: "required",
    startOffset: 6,
    endOffset: 8,
  },
]);

function insertPosting(
  db: AppDatabase,
  id: string,
  options: { title: string; keywordSpansJson?: string; closed?: boolean },
): void {
  db.insert(jobPostings)
    .values({
      id,
      source: "greenhouse",
      boardId: null,
      externalId: `acme:${id}`,
      company: "Acme",
      companyLogoUrl: null,
      title: options.title,
      location: "Remote",
      remotePolicy: "remote",
      salaryRange: null,
      url: `https://boards.greenhouse.io/acme/jobs/${id}`,
      description: "Write Go and TypeScript services.",
      filterVerdict: "passed",
      filterReason: null,
      keywordSpansJson: options.keywordSpansJson ?? "[]",
      discoveredAt: "2026-04-15T18:00:00.000Z",
      lastSeenAt: "2026-04-15T18:00:00.000Z",
      closedAt: options.closed ? "2026-04-16T18:00:00.000Z" : null,
      closedReason: options.closed ? "unseen" : null,
    })
    .run();
}

interface FakeRunner extends StructuredProviderRunner {
  extractedTitles: string[];
  rankPrompts: string[];
}

/** Extracts "TypeScript" from every posting and returns `ranking` from the ranker call. */
function createFakeRunner(
  ranking: () => string[],
  failExtractionFor: ReadonlySet<string> = new Set(),
): FakeRunner {
  const runner: FakeRunner = {
    extractedTitles: [],
    rankPrompts: [],
    async runStructured(request) {
      const result = (data: unknown) => ({
        data: request.schema.parse(data),
        provider: request.provider,
        model: request.model ?? null,
        durationMs: 1,
        retries: 0,
        rawOutput: "{}",
      });
      if (request.systemPrompt === DEFAULT_RANK_FINDINGS_PROMPT) {
        runner.rankPrompts.push(request.userPrompt);
        return result({
          ranking: ranking().map((postingId) => ({ postingId, rationale: `Fit for ${postingId}` })),
        });
      }
      const title = /^Role: (.*)$/m.exec(request.userPrompt)?.[1] ?? "";
      runner.extractedTitles.push(title);
      if (failExtractionFor.has(title)) {
        throw new Error(`provider unavailable for ${title}`);
      }
      return result({
        keywords: [{ keyword: "TypeScript", category: "technology", importance: "required" }],
      });
    },
  };
  return runner;
}

function waitForSettled(eventBus: EventBus, runs: RankRuns, company: string): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe = eventBus.subscribe((event) => {
      if (event.type === "findings.rank_updated" && runs.get(company)?.status !== "running") {
        unsubscribe();
        resolve();
      }
    });
  });
}

function acmeFindings(db: AppDatabase) {
  return getMissionControl(db).findings.filter((finding) => finding.company === "Acme");
}

describe("startRankRun", () => {
  it("extracts uncached postings one call each, then persists the ranker's order", async () => {
    const handle = openDatabase(":memory:");
    const eventBus = new EventBus();
    const runs: RankRuns = new Map();
    try {
      seedScenario(handle.db, handle.sqlite, "onboarded");
      insertPosting(handle.db, "job-a", { title: "Backend Engineer" });
      insertPosting(handle.db, "job-b", { title: "Frontend Engineer" });
      insertPosting(handle.db, "job-c", {
        title: "Platform Engineer",
        keywordSpansJson: CACHED_SPANS,
      });
      insertPosting(handle.db, "job-closed", { title: "Closed Engineer", closed: true });

      let order = ["job-c", "job-unknown", "job-a", "job-a"];
      const runner = createFakeRunner(() => order);
      const settled = waitForSettled(eventBus, runs, "Acme");
      const started = startRankRun({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        runs,
        company: "Acme",
        runner,
      });
      expect(started).toMatchObject({
        kind: "started",
        run: { status: "running", total: 3, extracted: 1 },
      });
      expect(
        startRankRun({ db: handle.db, sqlite: handle.sqlite, runs, company: "Acme", runner }).kind,
      ).toBe("already_running");
      await settled;

      expect(runner.extractedTitles.sort()).toEqual(["Backend Engineer", "Frontend Engineer"]);
      expect(runner.rankPrompts).toHaveLength(1);
      expect(runner.rankPrompts[0]).toContain("[job-b] Frontend Engineer");
      expect(runner.rankPrompts[0]).toContain("required: typescript");
      expect(runner.rankPrompts[0]).not.toContain("job-closed");
      expect(runs.has("Acme")).toBe(false);
      expect(
        acmeFindings(handle.db).map((finding) => [finding.postingId, finding.rank?.position]),
      ).toEqual([
        ["job-c", 1],
        ["job-a", 2],
        ["job-b", undefined],
      ]);

      // A rerun reuses every cached extraction and replaces the previous ranks.
      order = ["job-b", "job-a", "job-c"];
      const rerunSettled = waitForSettled(eventBus, runs, "Acme");
      startRankRun({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        runs,
        company: "Acme",
        runner,
      });
      await rerunSettled;
      expect(runner.extractedTitles).toHaveLength(2);
      expect(acmeFindings(handle.db).map((finding) => finding.postingId)).toEqual([
        "job-b",
        "job-a",
        "job-c",
      ]);
    } finally {
      handle.close();
    }
  });

  it("fails the run when an extraction fails and retries only that posting on the next run", async () => {
    const handle = openDatabase(":memory:");
    const eventBus = new EventBus();
    const runs: RankRuns = new Map();
    try {
      seedScenario(handle.db, handle.sqlite, "onboarded");
      insertPosting(handle.db, "job-a", { title: "Backend Engineer" });
      insertPosting(handle.db, "job-b", { title: "Frontend Engineer" });

      const flaky = createFakeRunner(() => ["job-a", "job-b"], new Set(["Frontend Engineer"]));
      const settled = waitForSettled(eventBus, runs, "Acme");
      startRankRun({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        runs,
        company: "Acme",
        runner: flaky,
      });
      await settled;

      const failed = runs.get("Acme") as Extract<RankRun, { status: "failed" }>;
      expect(failed.status).toBe("failed");
      expect(failed.error).toContain("1 of 2 postings");
      expect(flaky.rankPrompts).toHaveLength(0);
      expect(acmeFindings(handle.db).every((finding) => finding.rank === null)).toBe(true);
      expect(getMissionControl(handle.db, [...runs.values()]).rankRuns).toEqual([failed]);

      const healthy = createFakeRunner(() => ["job-b", "job-a"]);
      const retried = waitForSettled(eventBus, runs, "Acme");
      startRankRun({
        db: handle.db,
        sqlite: handle.sqlite,
        eventBus,
        runs,
        company: "Acme",
        runner: healthy,
      });
      await retried;
      expect(healthy.extractedTitles).toEqual(["Frontend Engineer"]);
      expect(runs.has("Acme")).toBe(false);
      expect(acmeFindings(handle.db).map((finding) => finding.rank?.position)).toEqual([1, 2]);
    } finally {
      handle.close();
    }
  });
});
