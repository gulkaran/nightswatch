import type { SeedScenario } from "@nightswatch/shared";
import {
  type AppDatabase,
  type DatabaseHandle,
  type OpenDatabaseOptions,
  type SqliteDatabase,
  openDatabase,
} from "./client.js";
import { type SeedResult, type SeedScenarioOptions, seedScenario } from "./fixtures/scenarios.js";

export function openTestDatabase(options: OpenDatabaseOptions = {}): DatabaseHandle {
  return openDatabase(":memory:", { seedStarterBoards: false, ...options });
}

export function seedTestScenario(
  db: AppDatabase,
  sqlite: SqliteDatabase,
  scenario: SeedScenario,
  options: SeedScenarioOptions = {},
): SeedResult {
  return seedScenario(db, sqlite, scenario, { catalog: "curated", ...options });
}
