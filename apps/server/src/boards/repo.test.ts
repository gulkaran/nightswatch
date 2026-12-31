import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { describe, expect, it } from "vitest";
import { applyMigrations } from "../db/client.js";
import { jobPostings, schema } from "../db/schema.js";
import { addBoard, getBoard, recordBoardPoll } from "./repo.js";

describe("recordBoardPoll", () => {
  it("updates health without triggering a job_postings foreign-key scan on failed polls", () => {
    const executedSql: string[] = [];
    let recording = false;
    const sqlite = new Database(":memory:", {
      verbose: (message) => {
        if (recording && typeof message === "string") {
          executedSql.push(message);
        }
      },
    });

    try {
      sqlite.pragma("foreign_keys = ON");
      const db = drizzle(sqlite, { schema });
      applyMigrations(db);

      const createdAt = new Date("2026-12-01T00:00:00.000Z");
      const board = addBoard(
        db,
        {
          source: "greenhouse",
          boardToken: "acme",
          company: "Acme Corp",
          companyLogoUrl: "https://acme.example/logo.png",
        },
        "manual",
        createdAt,
      );

      db.insert(jobPostings)
        .values({
          id: "job-acme-1",
          source: "greenhouse",
          boardId: board.id,
          externalId: "acme-1",
          company: "Acme Corp",
          title: "Staff Software Engineer",
          location: "Remote - US",
          remotePolicy: "Remote",
          url: "https://boards.greenhouse.io/acme/jobs/1",
          filterVerdict: "passed",
          keywordSpansJson: "[]",
          discoveredAt: createdAt.toISOString(),
        })
        .run();

      const failedAt = new Date("2026-12-09T12:00:00.000Z");
      recording = true;
      try {
        recordBoardPoll(
          db,
          board,
          { kind: "failed", failure: { kind: "transient", error: "HTTP 503" } },
          failedAt,
        );
      } finally {
        recording = false;
      }

      expect(getBoard(db, board.id)).toEqual({
        id: board.id,
        source: "greenhouse",
        boardToken: "acme",
        company: "Acme Corp",
        companyLogoUrl: "https://acme.example/logo.png",
        status: "active",
        discoverySource: "manual",
        createdAt: createdAt.toISOString(),
        updatedAt: failedAt.toISOString(),
        consecutiveFailures: 1,
        cooldownUntil: null,
        lastPolledAt: failedAt.toISOString(),
        lastSuccessAt: null,
        lastYieldAt: null,
        lastPostingCount: null,
        lastError: "HTTP 503",
        lastFailureKind: "transient",
        goneFailures: 0,
        goneSince: null,
        etag: null,
        lastModified: null,
        lastReconciledAt: null,
        pollRing: 1,
        pinned: false,
      });

      const updates = executedSql.filter((statement) => /^\s*update\b/i.test(statement));
      expect(updates).toHaveLength(1);

      for (const updateSql of updates) {
        const planDetails = (
          sqlite.prepare(`EXPLAIN QUERY PLAN ${updateSql}`).all() as Array<{ detail: string }>
        ).map((row) => row.detail);

        expect(planDetails.join("\n")).not.toContain("SCAN job_postings");
        expect(planDetails).toEqual(["SEARCH boards USING INDEX sqlite_autoindex_boards_1 (id=?)"]);
      }
    } finally {
      sqlite.close();
    }
  });
});
