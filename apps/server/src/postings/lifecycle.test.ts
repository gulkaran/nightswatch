import type { BoardTarget } from "@nightswatch/shared";
import { eq, inArray, isNotNull } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { addBoard, applyBoardSafetyNets, findBoard, setBoardStatus } from "../boards/repo.js";
import type { AppDatabase } from "../db/client.js";
import { getApplicationDetail, listApplications } from "../db/queries.js";
import { applications, boards, jobPostings, tailoredResumes, traceSteps } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { runBoardPoll } from "../pipeline/orchestrator.js";
import { updateAppSettings } from "../settings/index.js";
import { dismissPosting } from "./dismissal.js";
import { deleteExpiredPostings, pollProvesCoverage, reconcileBoardListing } from "./lifecycle.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const STRIPE_BOARD: BoardTarget = {
  source: "greenhouse",
  boardToken: "stripe",
  company: "Stripe",
  companyLogoUrl: null,
};
const STRIPE_LISTING_URL = "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true";

function stripeJob(id: number) {
  return {
    id,
    title: "Senior Product Engineer",
    absolute_url: `https://boards.greenhouse.io/stripe/jobs/${id}`,
    location: { name: "Remote - US" },
    content: "<p>Craft TypeScript and React workflows.</p>",
    updated_at: "2026-04-15T18:00:00Z",
  };
}

/** Answers the Stripe listing with these job IDs, or HTTP 503 for `null`. */
function stripeListing(ids: number[] | null): typeof fetch {
  return (async () =>
    ids === null
      ? new Response("unavailable", { status: 503 })
      : new Response(JSON.stringify({ jobs: ids.map(stripeJob) }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch;
}

function openStripeOnly() {
  const handle = openTestDatabase();
  seedTestScenario(handle.db, handle.sqlite, "onboarded");
  handle.db.delete(boards).run();
  addBoard(handle.db, STRIPE_BOARD, "seed");
  const poll = (ids: number[] | null) =>
    runBoardPoll({ db: handle.db, sqlite: handle.sqlite, fetchImpl: stripeListing(ids) });
  return { handle, poll };
}

function posting(db: AppDatabase, externalId: string) {
  return db.select().from(jobPostings).where(eq(jobPostings.externalId, externalId)).get();
}

function ageMissingPostings(db: AppDatabase, days: number): void {
  db.update(jobPostings)
    .set({ missingSince: new Date(Date.now() - days * DAY_MS).toISOString() })
    .where(isNotNull(jobPostings.missingSince))
    .run();
}

describe("unseen sweep", () => {
  it("closes a posting a healthy board stopped listing past the grace window, and reopens it without re-ingesting", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([1, 2]);
      expect(posting(handle.db, "1")?.missingSince).toBeNull();
      expect(posting(handle.db, "2")?.missingSince).toBeNull();

      // First proven poll omitting posting 2 records missingSince and leaves it open.
      expect((await poll([1])).closedCount).toBe(0);
      expect(posting(handle.db, "1")?.missingSince).toBeNull();
      expect(posting(handle.db, "2")?.closedAt).toBeNull();
      expect(posting(handle.db, "2")?.missingSince).not.toBeNull();

      ageMissingPostings(handle.db, 3);
      const sweep = await poll([1]);
      expect(sweep.closedCount).toBe(1);
      expect(posting(handle.db, "2")).toMatchObject({
        closedReason: "unseen",
        missingSince: null,
      });
      expect(posting(handle.db, "1")).toMatchObject({
        closedAt: null,
        closedReason: null,
        missingSince: null,
      });

      const back = await poll([1, 2]);
      expect(back).toMatchObject({ reopenedCount: 1, discoveredCount: 0 });
      expect(posting(handle.db, "2")).toMatchObject({
        closedAt: null,
        closedReason: null,
        missingSince: null,
      });
      expect(handle.db.select().from(jobPostings).all()).toHaveLength(2);
    } finally {
      handle.close();
    }
  });

  it("clears missingSince when a transiently omitted posting reappears before the grace window", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([1, 2]);

      expect((await poll([1])).closedCount).toBe(0);
      expect(posting(handle.db, "2")?.missingSince).not.toBeNull();

      const recovered = await poll([1, 2]);
      expect(recovered).toMatchObject({ reopenedCount: 0, closedCount: 0 });
      expect(posting(handle.db, "2")).toMatchObject({
        closedAt: null,
        closedReason: null,
        missingSince: null,
      });
    } finally {
      handle.close();
    }
  });

  it("clears missingSince for unreadable open postings without reopening closed rows", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([1, 2, 3]);
      const stripe = findBoard(handle.db, "greenhouse", "stripe");
      const boardId = stripe?.id as string;
      const now = new Date();
      const oneDayAgo = new Date(now.getTime() - DAY_MS).toISOString();

      handle.db
        .update(jobPostings)
        .set({ missingSince: oneDayAgo })
        .where(eq(jobPostings.externalId, "2"))
        .run();
      handle.db
        .update(jobPostings)
        .set({ closedAt: oneDayAgo, closedReason: "unseen", missingSince: null })
        .where(eq(jobPostings.externalId, "3"))
        .run();

      const result = reconcileBoardListing(handle.db, {
        boardId,
        source: "greenhouse",
        listedExternalIds: ["1"],
        unreadableExternalIds: ["2", "3"],
        provesCoverage: true,
        closedExternalIds: new Set(["3"]),
        now,
      });
      expect(result).toMatchObject({ reopenedCount: 0, closedCount: 0 });
      expect(posting(handle.db, "2")).toMatchObject({ closedAt: null, missingSince: null });
      expect(posting(handle.db, "3")).toMatchObject({ closedReason: "unseen" });
    } finally {
      handle.close();
    }
  });

  it("performs zero SQLite writes on a steady-state reconcile with unchanged open postings", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([1, 2]);
      const stripe = findBoard(handle.db, "greenhouse", "stripe");
      const boardId = stripe?.id as string;

      const totalChanges = () =>
        (handle.sqlite.prepare("SELECT total_changes() AS count").get() as { count: number }).count;

      const before = totalChanges();
      const result = reconcileBoardListing(handle.db, {
        boardId,
        source: "greenhouse",
        listedExternalIds: ["1", "2"],
        unreadableExternalIds: [],
        provesCoverage: true,
        closedExternalIds: new Set(),
        now: new Date(),
      });
      const after = totalChanges();

      expect(result).toMatchObject({ reopenedCount: 0, closedCount: 0 });
      expect(after - before).toBe(0);
    } finally {
      handle.close();
    }
  });

  it("withholds the sweep when the poll fails or the listing comes back empty", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([1, 2]);
      await poll([1]);
      ageMissingPostings(handle.db, 3);

      const failed = await poll(null);
      expect(failed.boardErrors).toHaveLength(1);
      expect(failed.closedCount).toBe(0);

      expect((await poll([])).closedCount).toBe(0);
      expect(
        handle.db
          .select()
          .from(jobPostings)
          .all()
          .every((row) => row.closedAt === null),
      ).toBe(true);
    } finally {
      handle.close();
    }
  });

  it("treats a listing as proof only when it completed and read at least 95% of what it listed", () => {
    const listing = (listed: number, unreadable: number, completedCleanly = true) => ({
      postings: [],
      seenExternalIds: Array.from({ length: listed - unreadable }, (_, i) => `s${i}`),
      seenPublishedAt: new Map<string, string>(),
      unreadableExternalIds: Array.from({ length: unreadable }, (_, i) => `u${i}`),
      completedCleanly,
    });
    expect(pollProvesCoverage(listing(100, 5))).toBe(true);
    expect(pollProvesCoverage(listing(100, 6))).toBe(false);
    expect(pollProvesCoverage(listing(100, 0, false))).toBe(false);
    expect(pollProvesCoverage(listing(0, 0))).toBe(false);
  });
});

describe("board safety nets", () => {
  function setHealth(
    db: AppDatabase,
    boardToken: string,
    health: Partial<typeof boards.$inferInsert>,
  ) {
    db.update(boards).set(health).where(eq(boards.boardToken, boardToken)).run();
  }

  it("closes a retired board's open postings", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([1]);
      const stripe = findBoard(handle.db, "greenhouse", "stripe");
      setBoardStatus(handle.db, stripe?.id as string, "retired");
      expect(posting(handle.db, "1")).toMatchObject({ closedReason: "board_retired" });
    } finally {
      handle.close();
    }
  });

  it("closes and retires a board gone for a week only while a sibling board on its source works", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([1]);
      const now = new Date();
      setHealth(handle.db, "stripe", {
        consecutiveFailures: 3,
        goneFailures: 3,
        goneSince: new Date(now.getTime() - 8 * DAY_MS).toISOString(),
        lastPolledAt: now.toISOString(),
      });

      expect(applyBoardSafetyNets(handle.db, now)).toBe(0);

      addBoard(handle.db, { ...STRIPE_BOARD, boardToken: "figma", company: "Figma" }, "seed");
      setHealth(handle.db, "figma", { lastSuccessAt: now.toISOString() });
      expect(applyBoardSafetyNets(handle.db, now)).toBe(1);
      expect(posting(handle.db, "1")).toMatchObject({ closedReason: "board_gone" });
      expect(findBoard(handle.db, "greenhouse", "stripe")?.status).toBe("retired");
    } finally {
      handle.close();
    }
  });

  it("closes postings of a board unreachable for 30 days or answering an empty feed for 30 days", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([1]);
      const now = new Date();
      const longAgo = new Date(now.getTime() - 31 * DAY_MS).toISOString();

      setHealth(handle.db, "stripe", { consecutiveFailures: 4, lastSuccessAt: longAgo });
      expect(applyBoardSafetyNets(handle.db, now)).toBe(1);
      expect(posting(handle.db, "1")).toMatchObject({ closedReason: "board_unreachable" });

      await poll([1]);
      expect(posting(handle.db, "1")?.closedAt).toBeNull();
      setHealth(handle.db, "stripe", { lastYieldAt: longAgo });
      expect(applyBoardSafetyNets(handle.db, now)).toBe(1);
      expect(posting(handle.db, "1")).toMatchObject({ closedReason: "feed_empty" });
    } finally {
      handle.close();
    }
  });
});

describe("retention", () => {
  it("deletes closed postings past retention unless an application past the filter stage protects them", () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "active-autopilot");
      expect(getApplicationDetail(handle.db, "app-figma-ios-lead")).not.toBeNull();
      const visibleIds = listApplications(handle.db).map((app) => app.id);
      expect(visibleIds).not.toContain("app-figma-ios-lead");
      expect(visibleIds).toContain("app-datadog-rust-kernel");
      expect(visibleIds).toContain("app-airbnb-staff-infra");

      const appIds = () => handle.db.select({ id: applications.id }).from(applications).all();
      const before = appIds().length;

      expect(deleteExpiredPostings(handle.db, 7, new Date())).toBe(1);

      // The long-closed posting with only a filter verdict goes, with its filtered application.
      expect(posting(handle.db, "gh-figma-40311")).toBeUndefined();
      expect(getApplicationDetail(handle.db, "app-figma-ios-lead")).toBeNull();
      expect(
        handle.db
          .select()
          .from(traceSteps)
          .where(eq(traceSteps.applicationId, "app-figma-ios-lead"))
          .all(),
      ).toHaveLength(0);
      expect(appIds()).toHaveLength(before - 1);

      // The rejected application keeps its long-closed posting, and the posting cannot be
      // deleted out from under it.
      expect(getApplicationDetail(handle.db, "app-airbnb-staff-infra")?.jobPosting.closure).toEqual(
        { closedAt: "2026-04-14T09:30:00.000Z", reason: "unseen" },
      );
      let fkError: unknown;
      try {
        handle.db.delete(jobPostings).where(eq(jobPostings.id, "job-airbnb-staff-infra")).run();
      } catch (error) {
        fkError = error;
      }
      // SQLite enforces ON DELETE RESTRICT via an internal constraint trigger.
      expect(fkError).toMatchObject({ code: "SQLITE_CONSTRAINT_TRIGGER" });
      expect(
        handle.db
          .select()
          .from(jobPostings)
          .where(eq(jobPostings.id, "job-airbnb-staff-infra"))
          .get(),
      ).toBeDefined();
    } finally {
      handle.close();
    }
  });

  it("treats a dismissed posting like any other posting with no application, and keeps a dismissed posting's application", () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "manual-review");
      dismissPosting(handle.db, "job-notion-editor-swe");
      dismissPosting(handle.db, "job-notion-staff-pe");
      const longAgo = new Date(Date.now() - 30 * DAY_MS).toISOString();
      handle.db
        .update(jobPostings)
        .set({ closedAt: longAgo, closedReason: "unseen" })
        .where(
          inArray(jobPostings.id, [
            "job-notion-editor-swe",
            "job-notion-ai-pe",
            "job-notion-staff-pe",
          ]),
        )
        .run();

      // The expired postings with no application go whether or not they were dismissed.
      expect(deleteExpiredPostings(handle.db, 7, new Date())).toBe(2);
      expect(posting(handle.db, "8822")).toBeUndefined();
      expect(posting(handle.db, "8823")).toBeUndefined();
      // An open dismissed posting waits for its own closure, like any open posting.
      const openDismissed = posting(handle.db, "8824");
      expect(openDismissed).toBeDefined();
      expect(openDismissed?.dismissedAt).toEqual(expect.any(String));
      expect(openDismissed?.closedAt).toBeNull();

      // The application row keeps its dismissed posting, with its fields and tailored resume.
      const kept = getApplicationDetail(handle.db, "app-notion-staff-pe");
      expect(kept?.jobPosting.dismissedAt).not.toBeNull();
      expect(kept?.application.status).toBe("needs_input");
      expect(kept?.fields).toHaveLength(2);
      expect(kept?.tailoredResume).not.toBeNull();
    } finally {
      handle.close();
    }
  });

  it("applies the retention setting on the next scan", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([1, 2]);
      const threeDaysAgo = new Date(Date.now() - 3 * DAY_MS).toISOString();
      handle.db
        .update(jobPostings)
        .set({ closedAt: threeDaysAgo, closedReason: "unseen" })
        .where(eq(jobPostings.externalId, "2"))
        .run();

      expect((await poll([1])).deletedCount).toBe(0);
      updateAppSettings(handle.db, { deleteClosedPostingsAfterDays: 2 });
      expect((await poll([1])).deletedCount).toBe(1);
      expect(posting(handle.db, "2")).toBeUndefined();
      expect(posting(handle.db, "1")?.closedAt).toBeNull();
    } finally {
      handle.close();
    }
  });
});

it("requires readable details to reopen a previously closed tenant job", async () => {
  const handle = openTestDatabase();
  try {
    seedTestScenario(handle.db, handle.sqlite, "onboarded");
    handle.db.delete(boards).run();
    addBoard(
      handle.db,
      { source: "rippling", boardToken: "acme", company: "Acme", companyLogoUrl: null },
      "manual",
    );
    const poll = (ids: string[], unreadable = false) =>
      runBoardPoll({
        db: handle.db,
        sqlite: handle.sqlite,
        fetchImpl: async (input) => {
          if (String(input).endsWith("/jobs"))
            return Response.json(ids.map((uuid) => ({ uuid, name: "Engineer" })));
          if (unreadable) return new Response(null, { status: 503 });
          return Response.json({ name: "Engineer", description: { role: "Build apps" } });
        },
      });
    await poll(["one", "two"]);
    expect((await poll(["one"])).closedCount).toBe(0);
    ageMissingPostings(handle.db, 3);
    expect((await poll(["one"])).closedCount).toBe(1);
    expect(await poll(["one", "two"], true)).toMatchObject({
      unreadableCount: 1,
      reopenedCount: 0,
      existingCount: 1,
    });
    expect((await poll(["one", "two"])).reopenedCount).toBe(1);
  } finally {
    handle.close();
  }
});

describe("publish dates", () => {
  it("fills a stored posting's missing publish date from the next listing", async () => {
    const { handle, poll } = openStripeOnly();
    try {
      await poll([101]);
      handle.db
        .update(jobPostings)
        .set({ publishedAt: null })
        .where(eq(jobPostings.externalId, "101"))
        .run();

      await poll([101]);
      expect(posting(handle.db, "101")?.publishedAt).toBe("2026-04-15T18:00:00.000Z");
    } finally {
      handle.close();
    }
  });
});

describe("retention protection for manually tailored filtered applications", () => {
  it("preserves an expired filtered application that has a tailored resume while deleting unworked filtered ones", () => {
    const handle = openTestDatabase();
    try {
      seedTestScenario(handle.db, handle.sqlite, "active-autopilot");
      const now = new Date("2026-12-20T00:00:00.000Z");
      const oldClosed = new Date(now.getTime() - 30 * DAY_MS).toISOString();

      handle.db
        .insert(jobPostings)
        .values({
          id: "job-tailored-filtered",
          source: "greenhouse",
          boardId: null,
          externalId: "tailored-filtered-1",
          company: "Anthropic",
          title: "Research Engineer",
          location: "San Francisco, CA",
          remotePolicy: "Hybrid",
          url: "https://boards.greenhouse.io/anthropic/jobs/1",
          filterVerdict: "skipped",
          filterReason: "Title mismatch",
          keywordSpansJson: "[]",
          discoveredAt: oldClosed,
          closedAt: oldClosed,
          closedReason: "unseen",
          baselined: true,
        })
        .run();
      handle.db
        .insert(applications)
        .values({
          id: "app-tailored-filtered",
          jobPostingId: "job-tailored-filtered",
          status: "filtered",
          createdAt: oldClosed,
          updatedAt: oldClosed,
        })
        .run();
      handle.db
        .insert(tailoredResumes)
        .values({
          id: "res-tailored-filtered",
          applicationId: "app-tailored-filtered",
          latexSource: "\\documentclass{article}",
          pdfPath: "resumes/app-tailored-filtered/resume.pdf",
          diffHunksJson: "[]",
          updatedAt: oldClosed,
        })
        .run();

      const deleted = deleteExpiredPostings(handle.db, 7, now);
      expect(deleted).toBeGreaterThanOrEqual(1);
      expect(
        handle.db
          .select()
          .from(applications)
          .where(eq(applications.id, "app-tailored-filtered"))
          .get(),
      ).toBeDefined();
      expect(
        handle.db
          .select()
          .from(jobPostings)
          .where(eq(jobPostings.id, "job-tailored-filtered"))
          .get(),
      ).toBeDefined();
      expect(
        handle.db
          .select()
          .from(applications)
          .where(eq(applications.id, "app-figma-ios-lead"))
          .get(),
      ).toBeUndefined();
    } finally {
      handle.close();
    }
  });
});
