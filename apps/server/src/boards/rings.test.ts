import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BoardTarget } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { SOURCE_ADAPTERS, pollBoards } from "../ats/index.js";
import { DomainRateLimiter } from "../ats/rate-limit.js";
import { boards, jobPostings } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { compileListingHydrationPredicate } from "../pipeline/filter.js";
import { runBoardPoll } from "../pipeline/orchestrator.js";
import { acquirePollerLock, releasePollerLock } from "../pipeline/poller-lock.js";
import { addBoard, findBoard, listDueBoards } from "./repo.js";
import {
  boardPollIntervalMs,
  choosePollMode,
  deduplicateOracleSubsetSites,
  isPeakBusinessHours,
  recomputeBoardRings,
} from "./rings.js";

describe("adaptive poll rings and cadence", () => {
  it("distinguishes ET peak business hours from evenings and weekends", () => {
    // Wednesday 14:30 UTC = 10:30 AM EDT (peak)
    expect(isPeakBusinessHours(new Date("2026-06-10T14:30:00.000Z"))).toBe(true);
    // Wednesday 04:00 UTC = 00:00 AM EDT (off-peak)
    expect(isPeakBusinessHours(new Date("2026-06-10T04:00:00.000Z"))).toBe(false);
    // Saturday 15:00 UTC = 11:00 AM EDT (weekend -> off-peak)
    expect(isPeakBusinessHours(new Date("2026-06-13T15:00:00.000Z"))).toBe(false);
  });

  it("assigns sub-5m Ring-0 peak cadences and stretches off-peak rings cleanly", () => {
    const peak = new Date("2026-06-10T15:00:00.000Z");
    const offPeak = new Date("2026-06-10T04:00:00.000Z");

    expect(boardPollIntervalMs({ source: "ashby", pollRing: 0, pinned: false }, peak)).toBe(90_000);
    expect(boardPollIntervalMs({ source: "greenhouse", pollRing: 0, pinned: false }, peak)).toBe(
      120_000,
    );
    expect(boardPollIntervalMs({ source: "workday", pollRing: 0, pinned: false }, peak)).toBe(
      120_000,
    );
    expect(boardPollIntervalMs({ source: "workday", pollRing: 3, pinned: true }, peak)).toBe(
      120_000,
    );
    expect(boardPollIntervalMs({ source: "greenhouse", pollRing: 0, pinned: false }, offPeak)).toBe(
      240_000,
    );
    expect(boardPollIntervalMs({ source: "greenhouse", pollRing: 1, pinned: false }, peak)).toBe(
      10 * 60_000,
    );
    expect(
      boardPollIntervalMs({ source: "greenhouse", pollRing: 3, pinned: false }, peak),
    ).toBeGreaterThan(
      boardPollIntervalMs({ source: "greenhouse", pollRing: 2, pinned: false }, peak),
    );
  });

  it("chooses reconcile on first sync or stale reconciliation, and delta in between", () => {
    const now = new Date("2026-06-10T15:00:00.000Z");
    const recent = new Date(now.getTime() - 10 * 60_000).toISOString();
    const stale = new Date(now.getTime() - 13 * 60 * 60_000).toISOString();

    expect(
      choosePollMode(
        { source: "workday", lastSuccessAt: null, lastReconciledAt: null },
        SOURCE_ADAPTERS.workday,
        now,
      ),
    ).toBe("reconcile");
    expect(
      choosePollMode(
        { source: "workday", lastSuccessAt: recent, lastReconciledAt: recent },
        SOURCE_ADAPTERS.workday,
        now,
      ),
    ).toBe("delta");
    expect(
      choosePollMode(
        { source: "workday", lastSuccessAt: recent, lastReconciledAt: stale },
        SOURCE_ADAPTERS.workday,
        now,
      ),
    ).toBe("reconcile");
    expect(
      choosePollMode(
        { source: "ashby", lastSuccessAt: recent, lastReconciledAt: recent },
        SOURCE_ADAPTERS.ashby,
        now,
      ),
    ).toBe("reconcile");
  });

  it("recomputes rings from match history, activity, and yield and orders due boards by ring + oldest poll", () => {
    const handle = openTestDatabase();
    const now = new Date("2026-06-10T15:00:00.000Z");
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      handle.db.delete(boards).run();

      const matched = addBoard(
        handle.db,
        { source: "greenhouse", boardToken: "hotco", company: "HotCo", companyLogoUrl: null },
        "common_crawl",
        now,
      );
      const active = addBoard(
        handle.db,
        { source: "greenhouse", boardToken: "activeco", company: "ActiveCo", companyLogoUrl: null },
        "common_crawl",
        now,
      );
      const quiet = addBoard(
        handle.db,
        { source: "greenhouse", boardToken: "quietco", company: "QuietCo", companyLogoUrl: null },
        "common_crawl",
        now,
      );
      const dead = addBoard(
        handle.db,
        { source: "greenhouse", boardToken: "deadco", company: "DeadCo", companyLogoUrl: null },
        "common_crawl",
        now,
      );

      const recentIso = new Date(now.getTime() - 2 * 24 * 60 * 60_000).toISOString();
      const oldIso = new Date(now.getTime() - 120 * 24 * 60 * 60_000).toISOString();
      for (const b of [matched, active, quiet, dead]) {
        handle.db
          .update(boards)
          .set({
            lastSuccessAt: recentIso,
            lastYieldAt: b.id === dead.id ? oldIso : recentIso,
            lastPostingCount: b.id === dead.id ? 0 : 10,
            lastPolledAt: b.id === active.id ? oldIso : recentIso,
          })
          .where(eq(boards.id, b.id))
          .run();
      }

      handle.db
        .insert(jobPostings)
        .values([
          {
            id: "job-hot",
            source: "greenhouse",
            boardId: matched.id,
            externalId: "h1",
            company: "HotCo",
            companyLogoUrl: null,
            title: "Staff Engineer",
            location: "Toronto",
            remotePolicy: "Remote",
            salaryRange: null,
            url: "https://boards.greenhouse.io/hotco/jobs/h1",
            filterVerdict: "passed",
            filterReason: null,
            keywordSpansJson: "[]",
            publishedAt: recentIso,
            discoveredAt: recentIso,
            baselined: false,
            hasDescription: true,
          },
          {
            id: "job-active",
            source: "greenhouse",
            boardId: active.id,
            externalId: "a1",
            company: "ActiveCo",
            companyLogoUrl: null,
            title: "Account Executive",
            location: "Toronto",
            remotePolicy: "Onsite",
            salaryRange: null,
            url: "https://boards.greenhouse.io/activeco/jobs/a1",
            filterVerdict: "skipped",
            filterReason: "Title mismatch",
            keywordSpansJson: "[]",
            publishedAt: recentIso,
            discoveredAt: recentIso,
            baselined: false,
            hasDescription: false,
          },
        ])
        .run();

      const summary = recomputeBoardRings(handle.db, now);
      expect(summary).toMatchObject({ ring0: 1, ring1: 1, ring2: 1, ring3: 1 });
      expect(findBoard(handle.db, "greenhouse", "hotco")?.pollRing).toBe(0);
      expect(findBoard(handle.db, "greenhouse", "activeco")?.pollRing).toBe(1);
      expect(findBoard(handle.db, "greenhouse", "quietco")?.pollRing).toBe(2);
      expect(findBoard(handle.db, "greenhouse", "deadco")?.pollRing).toBe(3);

      const ordered = listDueBoards(handle.db, now, "greenhouse").map((b) => b.boardToken);
      expect(ordered).toEqual(["hotco", "activeco", "quietco", "deadco"]);
    } finally {
      handle.close();
    }
  });

  it("pauses duplicate Oracle site aliases whose requisitions are a >=98% subset on the same host", () => {
    const handle = openTestDatabase();
    const now = new Date("2026-06-10T15:00:00.000Z");
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      handle.db.delete(boards).run();

      const primary = addBoard(
        handle.db,
        {
          source: "oracle",
          boardToken: "acme.fa.ocs.oraclecloud.com/CX_1",
          company: "Acme",
          companyLogoUrl: null,
        },
        "common_crawl",
        now,
      );
      const alias = addBoard(
        handle.db,
        {
          source: "oracle",
          boardToken: "acme.fa.ocs.oraclecloud.com/CX",
          company: "Acme",
          companyLogoUrl: null,
        },
        "common_crawl",
        now,
      );

      const rows = [
        ...["1", "2", "3"].map((req) => ({
          id: `job-p-${req}`,
          source: "oracle" as const,
          boardId: primary.id,
          externalId: `${primary.boardToken}:${req}`,
          company: "Acme",
          companyLogoUrl: null,
          title: "Engineer",
          location: "Toronto",
          remotePolicy: "Hybrid",
          salaryRange: null,
          url: `https://acme.fa.ocs.oraclecloud.com/job/${req}`,
          filterVerdict: "skipped" as const,
          filterReason: null,
          keywordSpansJson: "[]",
          publishedAt: now.toISOString(),
          discoveredAt: now.toISOString(),
          baselined: true,
          hasDescription: false,
        })),
        ...["1", "2"].map((req) => ({
          id: `job-a-${req}`,
          source: "oracle" as const,
          boardId: alias.id,
          externalId: `${alias.boardToken}:${req}`,
          company: "Acme",
          companyLogoUrl: null,
          title: "Engineer",
          location: "Toronto",
          remotePolicy: "Hybrid",
          salaryRange: null,
          url: `https://acme.fa.ocs.oraclecloud.com/job/${req}`,
          filterVerdict: "skipped" as const,
          filterReason: null,
          keywordSpansJson: "[]",
          publishedAt: now.toISOString(),
          discoveredAt: now.toISOString(),
          baselined: true,
          hasDescription: false,
        })),
      ];
      handle.db.insert(jobPostings).values(rows).run();

      expect(deduplicateOracleSubsetSites(handle.db, now)).toBe(1);
      expect(findBoard(handle.db, "oracle", primary.boardToken)?.status).toBe("active");
      expect(findBoard(handle.db, "oracle", alias.boardToken)?.status).toBe("paused");
    } finally {
      handle.close();
    }
  });
});

describe("Stage-A hydration predicate, shard parallelism, 304 caching, and poller lock", () => {
  it("keeps ambiguous multi-location stubs eligible for hydration while rejecting title mismatches", () => {
    const predicate = compileListingHydrationPredicate({
      targetRoles: ["Software Engineer"],
      excludedTitleKeywords: ["Intern"],
      targetLocations: ["Toronto"],
      allowedRemotePolicies: ["remote", "hybrid", "onsite"],
      minSalaryUsd: null,
      maxRequiredExperienceYears: null,
    });
    expect(predicate).toBeDefined();
    expect(
      predicate?.({
        title: "Account Executive",
        location: "Multiple Cities",
        remotePolicy: "Unknown",
        salaryRange: null,
      }),
    ).toBe(false);
    expect(
      predicate?.({
        title: "Software Engineer",
        location: "2 Locations",
        remotePolicy: "Unknown",
        salaryRange: null,
      }),
    ).toBe(true);
    expect(
      predicate?.({
        title: "Software Engineer",
        location: "Berlin, Germany",
        remotePolicy: "Onsite",
        salaryRange: null,
      }),
    ).toBe(false);
  });

  it("serializes Workday boards across shards under one shared bucket and skips remaining boards on long 429 pauses", async () => {
    let inflight = 0;
    let peak = 0;
    const boardsToPoll: BoardTarget[] = [
      {
        source: "workday",
        boardToken: "a.wd1.myworkdayjobs.com/careers",
        company: "A",
        companyLogoUrl: null,
      },
      {
        source: "workday",
        boardToken: "b.wd3.myworkdayjobs.com/careers",
        company: "B",
        companyLogoUrl: null,
      },
      {
        source: "workday",
        boardToken: "c.wd5.myworkdayjobs.com/careers",
        company: "C",
        companyLogoUrl: null,
      },
    ];
    const fetchImpl: typeof fetch = async () => {
      inflight += 1;
      peak = Math.max(peak, inflight);
      await new Promise((r) => setTimeout(r, 25));
      inflight -= 1;
      return Response.json({ total: 0, jobPostings: [] });
    };
    const seen: string[] = [];
    await pollBoards(boardsToPoll, {
      fetchImpl,
      seenExternalIdsFor: () => new Set(),
      onAttempt: (a) => {
        seen.push(a.board.boardToken);
      },
    });
    expect(seen).toEqual([
      "a.wd1.myworkdayjobs.com/careers",
      "b.wd3.myworkdayjobs.com/careers",
      "c.wd5.myworkdayjobs.com/careers",
    ]);
    expect(peak).toBe(1);

    // Long Retry-After on a shared gateway skips remaining boards cleanly without sleeping or poisoning them.
    const workableLimiter = new DomainRateLimiter({ sleep: async () => {} });
    let workableCalls = 0;
    const workableOutcomes: Array<{ token: string; ok: boolean }> = [];
    const workableBoards: BoardTarget[] = [
      { source: "workable", boardToken: "co-a", company: "Co A", companyLogoUrl: null },
      { source: "workable", boardToken: "co-b", company: "Co B", companyLogoUrl: null },
      { source: "workable", boardToken: "co-c", company: "Co C", companyLogoUrl: null },
    ];
    await pollBoards(workableBoards, {
      rateLimiter: workableLimiter,
      fetchImpl: async () => {
        workableCalls += 1;
        return new Response("Too Many Requests", {
          status: 429,
          headers: { "Retry-After": "86400" },
        });
      },
      seenExternalIdsFor: () => new Set(),
      onAttempt: (a) => {
        workableOutcomes.push({ token: a.board.boardToken, ok: a.ok });
      },
    });
    expect(workableCalls).toBe(1);
    expect(workableOutcomes).toEqual([{ token: "co-a", ok: false }]);
    expect(workableLimiter.canAdmitSource("workable")).toBe(false);

    // Canary circuit opens after 5 distinct network failures on icims and skips remaining boards.
    const limiter = new DomainRateLimiter({ sleep: async () => {} });
    let icimsCalls = 0;
    const icimsBoards: BoardTarget[] = Array.from({ length: 8 }, (_, i) => ({
      source: "icims" as const,
      boardToken: `co${i}`,
      company: `Co ${i}`,
      companyLogoUrl: null,
    }));
    await pollBoards(icimsBoards, {
      rateLimiter: limiter,
      fetchImpl: async () => {
        icimsCalls += 1;
        throw new TypeError("fetch failed: ENOTFOUND");
      },
      seenExternalIdsFor: () => new Set(),
      onAttempt: () => {},
    });
    expect(limiter.isSourceCircuitOpen("icims")).toBe(true);
    expect(icimsCalls).toBeLessThan(8);
  });

  it("persists etag and skips writes on HTTP 304 across consecutive runBoardPoll cycles", async () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      handle.db.delete(boards).run();
      addBoard(
        handle.db,
        { source: "ashby", boardToken: "linear", company: "Linear", companyLogoUrl: null },
        "seed",
      );

      let status304Count = 0;
      const fetchImpl: typeof fetch = async (_input, init) => {
        if (new Headers(init?.headers).get("if-none-match") === '"v1"') {
          status304Count += 1;
          return new Response(null, { status: 304, headers: { ETag: '"v1"' } });
        }
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: "j1",
                title: "Senior Product Engineer",
                location: "Remote - US",
                isListed: true,
                isRemote: true,
                workplaceType: "Remote",
                jobUrl: "https://jobs.ashbyhq.com/linear/j1",
                descriptionPlain: "Build software.",
                publishedAt: "2026-06-10T10:00:00.000Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json", ETag: '"v1"' } },
        );
      };

      const first = await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl,
      });
      expect(first.discoveredCount).toBe(1);
      expect(findBoard(handle.db, "ashby", "linear")?.etag).toBe('"v1"');

      const second = await runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl,
      });
      expect(status304Count).toBe(1);
      expect(second.boardsPolled).toBe(1);
      expect(second.boardErrors).toEqual([]);
      expect(findBoard(handle.db, "ashby", "linear")?.lastPostingCount).toBe(1);
    } finally {
      handle.close();
    }
  });

  it("acquires, reclaims stale, and releases the per-dataDir poller lockfile", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nw-lock-"));
    try {
      const lockPath = path.join(dir, "poller.lock");
      // Stale PID (999999) gets reclaimed automatically.
      fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999, startedAt: "" }));
      const acquired = acquirePollerLock(dir);
      expect(acquired.acquired).toBe(true);
      expect(fs.existsSync(lockPath)).toBe(true);
      releasePollerLock(dir);
      expect(fs.existsSync(lockPath)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
