import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { type BetterSQLite3Database, drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { z } from "zod";
import { ensureStarterBoards } from "../boards/repo.js";
import { tagPendingPostings } from "../skills/match.js";
import { schema } from "./schema.js";

export type SqliteDatabase = Database.Database;
export type AppDatabase = BetterSQLite3Database<typeof schema>;

export function resolveMigrationsFolder(): string {
  return fileURLToPath(new URL("../../drizzle", import.meta.url));
}

export function applyMigrations(db: AppDatabase): void {
  migrate(db, { migrationsFolder: resolveMigrationsFolder() });
}

export interface DatabaseHandle {
  sqlite: SqliteDatabase;
  db: AppDatabase;
  close: () => void;
}

const MigrationCountRowSchema = z.object({
  count: z.number().int().nonnegative(),
});

export function openDatabase(dbPath: string): DatabaseHandle {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const sqlite = new Database(dbPath);
  if (dbPath !== ":memory:") {
    sqlite.pragma("journal_mode = WAL");
  }
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  const db = drizzle(sqlite, { schema });
  applyMigrations(db);
  ensureStarterBoards(db);
  tagPendingPostings(db);

  let closed = false;
  const close = () => {
    if (!closed) {
      closed = true;
      sqlite.close();
    }
  };

  return { sqlite, db, close };
}

export function getSchemaVersion(sqlite: SqliteDatabase): number {
  const tableExists = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'",
    )
    .get();
  if (!tableExists) {
    return 0;
  }

  const row = sqlite.prepare("SELECT COUNT(*) AS count FROM __drizzle_migrations").get();
  return MigrationCountRowSchema.parse(row).count;
}
