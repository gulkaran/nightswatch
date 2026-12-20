import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AtsSourceIdSchema,
  type BoardTarget,
  BoardTargetSchema,
  CompanySourceIdSchema,
  SOURCE_REGISTRY,
  companyBoardToken,
} from "@nightswatch/shared";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { boards } from "../db/schema.js";

export const BoardSnapshotEntrySchema = BoardTargetSchema.extend({
  source: AtsSourceIdSchema,
});
export type BoardSnapshotEntry = z.infer<typeof BoardSnapshotEntrySchema>;

export const BoardSnapshotSchema = z.object({
  generatedAt: z.string().datetime({ offset: true }),
  boards: z.array(BoardSnapshotEntrySchema),
});
export type BoardSnapshot = z.infer<typeof BoardSnapshotSchema>;

export function resolveBoardsSnapshotPath(): string {
  return fileURLToPath(new URL("../../boards-snapshot.json", import.meta.url));
}

/** Curated starter boards always included regardless of the checked-in snapshot. */
export const CURATED_STARTER_BOARDS: readonly BoardTarget[] = Object.freeze(
  z.array(BoardTargetSchema).parse([
    { source: "greenhouse", boardToken: "stripe", company: "Stripe" },
    { source: "greenhouse", boardToken: "anthropic", company: "Anthropic" },
    { source: "greenhouse", boardToken: "vercel", company: "Vercel" },
    { source: "greenhouse", boardToken: "figma", company: "Figma" },
    { source: "greenhouse", boardToken: "datadog", company: "Datadog" },
    { source: "greenhouse", boardToken: "cloudflare", company: "Cloudflare" },
    { source: "greenhouse", boardToken: "airtable", company: "Airtable" },
    { source: "greenhouse", boardToken: "coinbase", company: "Coinbase" },
    { source: "greenhouse", boardToken: "discord", company: "Discord" },
    { source: "greenhouse", boardToken: "brex", company: "Brex" },
    { source: "ashby", boardToken: "linear", company: "Linear" },
    { source: "ashby", boardToken: "notion", company: "Notion" },
    { source: "ashby", boardToken: "ramp", company: "Ramp" },
    { source: "ashby", boardToken: "openai", company: "OpenAI" },
    { source: "ashby", boardToken: "supabase", company: "Supabase" },
    { source: "ashby", boardToken: "posthog", company: "PostHog" },
    { source: "ashby", boardToken: "cursor", company: "Cursor" },
    { source: "ashby", boardToken: "replit", company: "Replit" },
    { source: "lever", boardToken: "palantir", company: "Palantir" },
    { source: "lever", boardToken: "spotify", company: "Spotify" },
    { source: "lever", boardToken: "zoox", company: "Zoox" },
    { source: "lever", boardToken: "wealthfront", company: "Wealthfront" },
    { source: "bamboohr", boardToken: "amii", company: "Alberta Machine Intelligence Institute" },
    { source: "breezyhr", boardToken: "25madison-llc", company: "25madison" },
    { source: "pinpoint", boardToken: "smartthings", company: "SmartThings" },
    { source: "dover", boardToken: "goodday", company: "GoodDay Software" },
    { source: "yc", boardToken: "interfere", company: "Interfere" },
    ...CompanySourceIdSchema.options.map((source) => ({
      source,
      boardToken: companyBoardToken(source),
      company: SOURCE_REGISTRY[source].label,
    })),
  ]),
);

function boardDedupeKey(board: Pick<BoardTarget, "source" | "boardToken">): string {
  return `${board.source}:${board.boardToken.toLowerCase()}`;
}

/**
 * Loads the checked-in board snapshot (if present) and merges it with curated starter boards.
 * Deduplicates case-insensitively by `(source, boardToken)`; curated entries win on company name.
 */
export function loadStarterBoards(
  snapshotPath: string = resolveBoardsSnapshotPath(),
): readonly BoardTarget[] {
  const merged = new Map<string, BoardTarget>();
  for (const board of CURATED_STARTER_BOARDS) {
    merged.set(boardDedupeKey(board), board);
  }

  if (fs.existsSync(snapshotPath)) {
    const raw: unknown = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
    const snapshot = BoardSnapshotSchema.parse(raw);
    for (const board of snapshot.boards) {
      const key = boardDedupeKey(board);
      if (!merged.has(key)) {
        merged.set(key, board);
      }
    }
  }

  return Object.freeze([...merged.values()]);
}

let cachedStarterBoards: readonly BoardTarget[] | null = null;

/**
 * Starter boards inserted into the SQLite `boards` catalog on every boot.
 * Existing rows are never overwritten, so pausing or retiring a starter board sticks.
 */
export function getStarterBoards(): readonly BoardTarget[] {
  if (cachedStarterBoards === null) {
    cachedStarterBoards = loadStarterBoards();
  }
  return cachedStarterBoards;
}

/**
 * Extracts active multi-tenant ATS boards from SQLite into a deterministic, deduplicated,
 * sorted snapshot payload. Single-company boards and paused/retired boards are excluded.
 */
export function buildBoardSnapshot(db: AppDatabase, now: Date = new Date()): BoardSnapshot {
  const rows = db
    .select({
      source: boards.source,
      boardToken: boards.boardToken,
      company: boards.company,
      companyLogoUrl: boards.companyLogoUrl,
    })
    .from(boards)
    .where(and(eq(boards.status, "active"), inArray(boards.source, AtsSourceIdSchema.options)))
    .all();

  const deduped = new Map<string, BoardSnapshotEntry>();
  for (const row of rows) {
    const parsed = BoardSnapshotEntrySchema.parse(row);
    const key = boardDedupeKey(parsed);
    if (!deduped.has(key)) {
      deduped.set(key, parsed);
    }
  }

  const compareAscii = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const sorted = [...deduped.values()].sort((a, b) => {
    const sourceCmp = compareAscii(a.source, b.source);
    if (sourceCmp !== 0) {
      return sourceCmp;
    }
    return compareAscii(a.boardToken.toLowerCase(), b.boardToken.toLowerCase());
  });

  return BoardSnapshotSchema.parse({
    generatedAt: now.toISOString(),
    boards: sorted,
  });
}

export interface BoardSnapshotWriteSummary {
  path: string;
  total: number;
  bySource: Record<string, number>;
}

/** Atomically writes a board snapshot to disk (write to `.tmp` then rename). */
export function writeBoardSnapshot(
  snapshot: BoardSnapshot,
  outPath: string = resolveBoardsSnapshotPath(),
): BoardSnapshotWriteSummary {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const serialized = {
    generatedAt: snapshot.generatedAt,
    boards: snapshot.boards.map(({ source, boardToken, company, companyLogoUrl }) =>
      companyLogoUrl
        ? { source, boardToken, company, companyLogoUrl }
        : { source, boardToken, company },
    ),
  };
  const tmpPath = `${outPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(serialized, null, 2)}\n`, "utf8");
  fs.renameSync(tmpPath, outPath);

  const bySource: Record<string, number> = {};
  for (const board of snapshot.boards) {
    bySource[board.source] = (bySource[board.source] ?? 0) + 1;
  }

  return {
    path: outPath,
    total: snapshot.boards.length,
    bySource,
  };
}
