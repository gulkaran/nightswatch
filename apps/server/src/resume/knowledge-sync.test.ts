import fs from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db/client.js";
import { seedScenario } from "../db/fixtures/scenarios.js";
import { knowledgeDocs } from "../db/schema.js";
import { syncKnowledgeToDisk } from "./knowledge-sync.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("syncKnowledgeToDisk", () => {
  it("syncs profile, base_resume, stories, uploads, and portfolio docs into <dataDir>/knowledge and prunes stale files", async () => {
    const dataDir = await makeTempDir("nw-knowledge-sync-");
    const handle = openDatabase(":memory:");
    try {
      seedScenario(handle.db, handle.sqlite, "active-autopilot");
      handle.db
        .insert(knowledgeDocs)
        .values({
          id: "doc-upload-notes",
          kind: "uploaded_doc",
          title: "Distributed Systems Architecture Notes",
          content: "Detailed notes on idempotent payment queues and Kafka consumers.",
          sourceUrl: null,
          updatedAt: "2026-04-15T12:00:00.000Z",
        })
        .run();

      const staleDir = path.join(dataDir, "knowledge", "stories");
      fs.mkdirSync(staleDir, { recursive: true });
      const staleFile = path.join(staleDir, "obsolete-story.md");
      await writeFile(staleFile, "stale content", "utf8");

      const firstSync = await syncKnowledgeToDisk({ db: handle.db, dataDir });
      expect(firstSync.knowledgeDir).toBe(path.join(dataDir, "knowledge"));
      expect(fs.existsSync(staleFile)).toBe(false);

      const relPaths = firstSync.files.map((f) => f.relativePath);
      expect(relPaths).toContain("profile.md");
      expect(relPaths).toContain("base-resume.tex");
      expect(relPaths.some((p) => p.startsWith("stories/"))).toBe(true);
      expect(relPaths.some((p) => p.startsWith("uploads/"))).toBe(true);
      expect(relPaths.some((p) => p.startsWith("portfolio/"))).toBe(true);

      const profileText = await readFile(path.join(firstSync.knowledgeDir, "profile.md"), "utf8");
      expect(profileText).toContain("Work Authorization:");

      // Running a second sync is idempotent and produces identical file set.
      const secondSync = await syncKnowledgeToDisk({ db: handle.db, dataDir });
      expect(secondSync.files).toEqual(firstSync.files);

      // Deleting all story docs removes the stories/ directory on next sync.
      handle.db.delete(knowledgeDocs).where(eq(knowledgeDocs.kind, "story")).run();
      const thirdSync = await syncKnowledgeToDisk({ db: handle.db, dataDir });
      expect(thirdSync.files.some((f) => f.relativePath.startsWith("stories/"))).toBe(false);
      expect(fs.existsSync(path.join(dataDir, "knowledge", "stories"))).toBe(false);
    } finally {
      handle.close();
    }
  });
});
