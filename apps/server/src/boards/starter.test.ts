import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BoardTarget } from "@nightswatch/shared";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db/client.js";
import { boards } from "../db/schema.js";
import { addBoard, ensureStarterBoards, findBoard, searchBoards, setBoardStatus } from "./repo.js";
import {
  BoardSnapshotSchema,
  CURATED_STARTER_BOARDS,
  buildBoardSnapshot,
  loadStarterBoards,
  writeBoardSnapshot,
} from "./starter.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-starter-test-"));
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

describe("board starter catalog & snapshot", () => {
  it("merges curated and snapshot boards, deduplicating case-insensitively with curated winning", () => {
    const dir = createTempDir();
    const snapshotPath = path.join(dir, "boards-snapshot.json");
    fs.writeFileSync(
      snapshotPath,
      JSON.stringify({
        generatedAt: "2026-04-19T00:00:00.000Z",
        boards: [
          { source: "greenhouse", boardToken: "STRIPE", company: "Stripe Snapshot Override" },
          { source: "greenhouse", boardToken: "acme", company: "Acme Corp" },
          { source: "greenhouse", boardToken: "ACME", company: "Acme Duplicate" },
          { source: "ashby", boardToken: "acme", company: "Acme Ashby" },
        ],
      }),
      "utf8",
    );

    const loaded = loadStarterBoards(snapshotPath);
    expect(loaded).toHaveLength(CURATED_STARTER_BOARDS.length + 2);
    expect(
      loaded.find((b) => b.source === "greenhouse" && b.boardToken.toLowerCase() === "stripe")
        ?.company,
    ).toBe("Stripe");
    expect(
      loaded.find((b) => b.source === "greenhouse" && b.boardToken.toLowerCase() === "acme")
        ?.company,
    ).toBe("Acme Corp");
    expect(
      loaded.find((b) => b.source === "ashby" && b.boardToken.toLowerCase() === "acme")?.company,
    ).toBe("Acme Ashby");

    const missingFallback = loadStarterBoards(path.join(dir, "missing.json"));
    expect(missingFallback).toEqual(CURATED_STARTER_BOARDS);
  });

  it("inserts 1,200+ starter boards in batches and leaves paused/retired boards untouched", () => {
    const handle = openDatabase(":memory:");
    try {
      handle.db.delete(boards).run();

      const largeCatalog: BoardTarget[] = Array.from({ length: 1_250 }, (_, index) => ({
        source: index % 2 === 0 ? "greenhouse" : "ashby",
        boardToken: `company-${String(index).padStart(4, "0")}`,
        company: `Company ${index}`,
        companyLogoUrl: null,
      }));

      ensureStarterBoards(handle.db, new Date("2026-04-19T00:00:00.000Z"), largeCatalog);
      expect(searchBoards(handle.db, {}).total).toBe(1_250);

      const paused = findBoard(handle.db, "greenhouse", "company-0000");
      const retired = findBoard(handle.db, "ashby", "company-0001");
      if (!paused || !retired) {
        throw new Error("Expected seeded boards to exist");
      }
      setBoardStatus(handle.db, paused.id, "paused");
      setBoardStatus(handle.db, retired.id, "retired");

      // Re-running ensureStarterBoards is idempotent and preserves status overrides.
      ensureStarterBoards(handle.db, new Date("2026-04-19T01:00:00.000Z"), largeCatalog);
      expect(searchBoards(handle.db, {}).total).toBe(1_250);
      expect(findBoard(handle.db, "greenhouse", "company-0000")?.status).toBe("paused");
      expect(findBoard(handle.db, "ashby", "company-0001")?.status).toBe("retired");
    } finally {
      handle.close();
    }
  });

  it("exports active multi-tenant ATS boards deterministically, excluding company and non-active boards", () => {
    const handle = openDatabase(":memory:");
    const dir = createTempDir();
    try {
      handle.db.delete(boards).run();

      addBoard(handle.db, {
        source: "lever",
        boardToken: "zeta",
        company: "Zeta",
        companyLogoUrl: null,
      });
      addBoard(handle.db, {
        source: "greenhouse",
        boardToken: "Beta",
        company: "Beta Co",
        companyLogoUrl: null,
      });
      addBoard(handle.db, {
        source: "greenhouse",
        boardToken: "alpha",
        company: "Alpha Co",
        companyLogoUrl: null,
      });
      addBoard(handle.db, {
        source: "ashby",
        boardToken: "paused-co",
        company: "Paused Co",
        companyLogoUrl: null,
      });
      addBoard(handle.db, {
        source: "ashby",
        boardToken: "retired-co",
        company: "Retired Co",
        companyLogoUrl: null,
      });
      addBoard(handle.db, {
        source: "amazon",
        boardToken: "amazon",
        company: "Amazon",
        companyLogoUrl: null,
      });

      const pausedId = findBoard(handle.db, "ashby", "paused-co")?.id as string;
      const retiredId = findBoard(handle.db, "ashby", "retired-co")?.id as string;
      setBoardStatus(handle.db, pausedId, "paused");
      setBoardStatus(handle.db, retiredId, "retired");

      const fixedNow = new Date("2026-04-19T12:00:00.000Z");
      const snapshot = buildBoardSnapshot(handle.db, fixedNow);
      expect(snapshot.generatedAt).toBe("2026-04-19T12:00:00.000Z");
      expect(snapshot.boards.map((b) => `${b.source}/${b.boardToken}`)).toEqual([
        "greenhouse/alpha",
        "greenhouse/Beta",
        "lever/zeta",
      ]);

      const outPath = path.join(dir, "snapshot.json");
      const summary = writeBoardSnapshot(snapshot, outPath);
      expect(summary).toEqual({
        path: outPath,
        total: 3,
        bySource: { greenhouse: 2, lever: 1 },
      });
      expect(fs.existsSync(`${outPath}.tmp`)).toBe(false);

      const parsed = BoardSnapshotSchema.parse(JSON.parse(fs.readFileSync(outPath, "utf8")));
      expect(parsed).toEqual(snapshot);
    } finally {
      handle.close();
    }
  });
});
