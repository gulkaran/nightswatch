import type { BoardTarget } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { addBoard, findBoard } from "../boards/repo.js";
import type { AppDatabase } from "../db/client.js";
import { updateRuntimeState } from "../db/queries.js";
import { boards, jobPostings } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { updateAppSettings } from "../settings/index.js";
import { createPollScheduler } from "./scheduler.js";

function useOnlyBoards(db: AppDatabase, targets: BoardTarget[]): void {
  db.delete(boards).run();
  for (const target of targets) {
    addBoard(db, target, "seed");
  }
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for condition");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const STRIPE_BOARD: BoardTarget = {
  source: "greenhouse",
  boardToken: "stripe",
  company: "Stripe",
  companyLogoUrl: null,
};

const WORKDAY_BOARD: BoardTarget = {
  source: "workday",
  boardToken: "acme.wd5.myworkdayjobs.com/careers",
  company: "Acme",
  companyLogoUrl: null,
};

const STRIPE_URL = "https://boards-api.greenhouse.io/v1/boards/stripe/jobs";
const WORKDAY_URL = "https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/careers/jobs";

describe("per-source background poll scheduler", () => {
  it("does nothing while daemonState is paused or user is not onboarded", async () => {
    const handle = openTestDatabase();
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(url);
      return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    }) as typeof fetch;

    try {
      seedTestScenario(handle.db, handle.sqlite, "fresh");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      const scheduler = createPollScheduler({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl,
        checkIntervalMs: 60_000,
        log: () => {},
      });

      // Not onboarded & paused
      scheduler.tick();
      expect(scheduler.getRunningSources().size).toBe(0);
      expect(calls).toEqual([]);

      // Running but not onboarded
      updateRuntimeState(handle.db, { daemonState: "running" });
      scheduler.tick();
      expect(scheduler.getRunningSources().size).toBe(0);
      expect(calls).toEqual([]);

      // Onboarded but paused
      updateRuntimeState(handle.db, { onboarded: true, daemonState: "paused" });
      scheduler.tick();
      expect(scheduler.getRunningSources().size).toBe(0);
      expect(calls).toEqual([]);

      await scheduler.stop();
    } finally {
      handle.close();
    }
  });

  it("lets a fast source complete multiple cycles while a slow source stays blocked", async () => {
    const handle = openTestDatabase();
    const workdayGate = deferred<Response>();
    let greenhousePolls = 0;
    let workdayPolls = 0;
    let currentTime = new Date("2026-04-20T00:00:00.000Z");

    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === WORKDAY_URL) {
        workdayPolls += 1;
        return new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
          });
          void workdayGate.promise.then(resolve, reject);
        });
      }
      if (url === STRIPE_URL) {
        greenhousePolls += 1;
        return new Response(JSON.stringify({ jobs: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD, WORKDAY_BOARD]);
      updateRuntimeState(handle.db, { onboarded: true, daemonState: "running" });
      updateAppSettings(handle.db, { pollingIntervalMinutes: 15 });

      const completedSources: string[] = [];
      const scheduler = createPollScheduler({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl,
        checkIntervalMs: 60_000,
        now: () => currentTime,
        onPollComplete: () => {
          completedSources.push("done");
        },
        log: () => {},
      });

      // Cycle 1: both greenhouse and workday start; greenhouse finishes while workday is blocked.
      scheduler.tick();
      await waitFor(
        () => greenhousePolls === 1 && !scheduler.getRunningSources().has("greenhouse"),
      );
      expect(workdayPolls).toBe(1);
      expect(scheduler.getRunningSources().has("workday")).toBe(true);

      // Advance clock past pollingIntervalMinutes (15m) and backdate Stripe's lastPolledAt so
      // runBoardPoll's internal Date.now() check also sees Stripe as due.
      handle.db
        .update(boards)
        .set({ lastPolledAt: new Date(Date.now() - 20 * 60_000).toISOString() })
        .where(eq(boards.source, "greenhouse"))
        .run();
      currentTime = new Date(Date.now() + 20 * 60_000);

      // Cycle 2: greenhouse runs again even though workday is still blocked.
      scheduler.tick();
      await waitFor(
        () => greenhousePolls === 2 && !scheduler.getRunningSources().has("greenhouse"),
      );
      expect(workdayPolls).toBe(1);
      expect(scheduler.getRunningSources().has("workday")).toBe(true);
      expect(completedSources).toHaveLength(2);

      // Release workday and stop cleanly.
      workdayGate.resolve(
        new Response(JSON.stringify({ total: 0, jobPostings: [], facets: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      await waitFor(() => !scheduler.getRunningSources().has("workday"));
      await scheduler.stop();
    } finally {
      handle.close();
    }
  });

  it("never polls the same source concurrently across ticks", async () => {
    const handle = openTestDatabase();
    const gate = deferred<Response>();
    let greenhouseCalls = 0;

    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === STRIPE_URL) {
        greenhouseCalls += 1;
        return gate.promise;
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateRuntimeState(handle.db, { onboarded: true, daemonState: "running" });

      const scheduler = createPollScheduler({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl,
        checkIntervalMs: 60_000,
        log: () => {},
      });

      scheduler.tick();
      scheduler.tick();
      scheduler.tick();
      await waitFor(() => greenhouseCalls === 1);
      expect(greenhouseCalls).toBe(1);
      expect(scheduler.getRunningSources().has("greenhouse")).toBe(true);

      gate.resolve(
        new Response(JSON.stringify({ jobs: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      await waitFor(() => !scheduler.getRunningSources().has("greenhouse"));
      expect(greenhouseCalls).toBe(1);
      await scheduler.stop();
    } finally {
      handle.close();
    }
  });

  it("aborts in-flight polls and settles cleanly on stop()", async () => {
    const handle = openTestDatabase();
    let aborted = false;
    let started = false;

    const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
      started = true;
      return new Promise<Response>((_resolve, reject) => {
        if (init?.signal?.aborted) {
          aborted = true;
          reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
          return;
        }
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
        });
      });
    }) as typeof fetch;

    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD]);
      updateRuntimeState(handle.db, { onboarded: true, daemonState: "running" });

      const scheduler = createPollScheduler({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl,
        checkIntervalMs: 20,
        log: () => {},
      });

      scheduler.start();
      await waitFor(() => started);
      expect(scheduler.getRunningSources().has("greenhouse")).toBe(true);

      await scheduler.stop();
      expect(aborted).toBe(true);
      expect(scheduler.getRunningSources().size).toBe(0);

      // Intentional shutdown abort must not poison board health with artificial failures.
      const boardRow = handle.db.select().from(boards).get();
      expect(boardRow?.consecutiveFailures).toBe(0);
      expect(boardRow?.lastFailureKind).toBeNull();
    } finally {
      handle.close();
    }
  });

  it("releases fast sources in scanNow() before slow sources finish and returns null when all due sources are running", async () => {
    const handle = openTestDatabase();
    const workdayGate = deferred<Response>();

    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === WORKDAY_URL) {
        return workdayGate.promise;
      }
      if (url === STRIPE_URL) {
        return new Response(JSON.stringify({ jobs: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      useOnlyBoards(handle.db, [STRIPE_BOARD, WORKDAY_BOARD]);

      const scheduler = createPollScheduler({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl,
        log: () => {},
      });

      const scanPromise = scheduler.scanNow();
      await waitFor(() => !scheduler.getRunningSources().has("greenhouse"));
      // Greenhouse released even while Workday is still in flight.
      expect(scheduler.getRunningSources().has("greenhouse")).toBe(false);
      expect(scheduler.getRunningSources().has("workday")).toBe(true);

      // Pause greenhouse so the only due board is Workday (currently in flight); scanNow returns null.
      handle.db
        .update(boards)
        .set({ status: "paused" })
        .where(eq(boards.source, "greenhouse"))
        .run();
      expect(await scheduler.scanNow()).toBeNull();

      workdayGate.resolve(
        new Response(JSON.stringify({ total: 0, jobPostings: [], facets: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      const result = await scanPromise;
      expect(result?.boardsPolled).toBe(2);
      await scheduler.stop();
    } finally {
      handle.close();
    }
  });

  it("recomputes poll rings and pauses duplicate Oracle aliases on startup and every 30m even while a slow source stays in flight", async () => {
    const handle = openTestDatabase();
    const workdayGate = deferred<Response>();
    let currentTime = new Date("2026-06-10T15:00:00.000Z");

    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === WORKDAY_URL) {
        return new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
          });
          void workdayGate.promise.then(resolve, reject);
        });
      }
      return new Response(JSON.stringify({ jobs: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    try {
      seedTestScenario(handle.db, handle.sqlite, "onboarded");
      const oraclePrimary: BoardTarget = {
        source: "oracle",
        boardToken: "acme.fa.ocs.oraclecloud.com/CX_1",
        company: "Acme",
        companyLogoUrl: null,
      };
      const oracleAlias: BoardTarget = {
        source: "oracle",
        boardToken: "acme.fa.ocs.oraclecloud.com/CX",
        company: "Acme",
        companyLogoUrl: null,
      };
      useOnlyBoards(handle.db, [STRIPE_BOARD, WORKDAY_BOARD, oraclePrimary, oracleAlias]);

      const recentIso = new Date(currentTime.getTime() - 60_000).toISOString();
      handle.db
        .update(boards)
        .set({ pollRing: 1, lastPolledAt: recentIso, lastSuccessAt: recentIso })
        .run();
      handle.db
        .update(boards)
        .set({ lastPolledAt: null, lastSuccessAt: null })
        .where(eq(boards.source, "workday"))
        .run();

      const primaryRow = findBoard(handle.db, "oracle", oraclePrimary.boardToken);
      const aliasRow = findBoard(handle.db, "oracle", oracleAlias.boardToken);
      expect(primaryRow).not.toBeNull();
      expect(aliasRow).not.toBeNull();
      handle.db
        .insert(jobPostings)
        .values([
          {
            id: "job-ora-p1",
            source: "oracle",
            boardId: primaryRow?.id ?? null,
            externalId: `${oraclePrimary.boardToken}:100`,
            company: "Acme",
            companyLogoUrl: null,
            title: "Engineer",
            location: "Toronto",
            remotePolicy: "Hybrid",
            salaryRange: null,
            url: "https://acme.fa.ocs.oraclecloud.com/job/100",
            filterVerdict: "skipped",
            filterReason: null,
            keywordSpansJson: "[]",
            publishedAt: recentIso,
            discoveredAt: recentIso,
            baselined: true,
            hasDescription: false,
          },
          {
            id: "job-ora-p2",
            source: "oracle",
            boardId: primaryRow?.id ?? null,
            externalId: `${oraclePrimary.boardToken}:101`,
            company: "Acme",
            companyLogoUrl: null,
            title: "Staff Engineer",
            location: "Toronto",
            remotePolicy: "Hybrid",
            salaryRange: null,
            url: "https://acme.fa.ocs.oraclecloud.com/job/101",
            filterVerdict: "skipped",
            filterReason: null,
            keywordSpansJson: "[]",
            publishedAt: recentIso,
            discoveredAt: recentIso,
            baselined: true,
            hasDescription: false,
          },
          {
            id: "job-ora-a1",
            source: "oracle",
            boardId: aliasRow?.id ?? null,
            externalId: `${oracleAlias.boardToken}:100`,
            company: "Acme",
            companyLogoUrl: null,
            title: "Engineer",
            location: "Toronto",
            remotePolicy: "Hybrid",
            salaryRange: null,
            url: "https://acme.fa.ocs.oraclecloud.com/job/100",
            filterVerdict: "skipped",
            filterReason: null,
            keywordSpansJson: "[]",
            publishedAt: recentIso,
            discoveredAt: recentIso,
            baselined: true,
            hasDescription: false,
          },
        ])
        .run();

      updateRuntimeState(handle.db, { onboarded: true, daemonState: "running" });

      const scheduler = createPollScheduler({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl,
        checkIntervalMs: 60_000,
        now: () => currentTime,
        log: () => {},
      });

      scheduler.tick();
      expect(scheduler.getRunningSources().has("workday")).toBe(true);
      expect(findBoard(handle.db, "greenhouse", "stripe")?.pollRing).toBe(0);
      expect(findBoard(handle.db, "oracle", oraclePrimary.boardToken)?.status).toBe("active");
      expect(findBoard(handle.db, "oracle", oracleAlias.boardToken)?.status).toBe("paused");

      handle.db.update(boards).set({ pollRing: 2 }).where(eq(boards.source, "greenhouse")).run();
      currentTime = new Date(currentTime.getTime() + 31 * 60_000);
      scheduler.tick();
      expect(scheduler.getRunningSources().has("workday")).toBe(true);
      expect(findBoard(handle.db, "greenhouse", "stripe")?.pollRing).toBe(0);

      workdayGate.resolve(
        new Response(JSON.stringify({ total: 0, jobPostings: [], facets: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
      await waitFor(() => !scheduler.getRunningSources().has("workday"));
      await scheduler.stop();
    } finally {
      handle.close();
    }
  });
});
