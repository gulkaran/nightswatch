import path from "node:path";
import { fileURLToPath } from "node:url";
import { SeedScenarioSchema } from "@nightswatch/shared";
import { loadConfig } from "../config.js";
import { openDatabase } from "./client.js";
import { seedScenario } from "./fixtures/scenarios.js";

function parseScenarioArg(argv: string[]): string {
  const cleaned = argv.filter((arg) => arg !== "--");
  const candidate = cleaned[0];
  if (!candidate) {
    throw new Error(
      `Missing seed scenario argument. Expected one of: ${SeedScenarioSchema.options.join(", ")}`,
    );
  }
  return candidate;
}

function isDirectExecution(): boolean {
  const invoked = process.argv[1];
  if (!invoked) {
    return false;
  }
  return path.resolve(invoked) === path.resolve(fileURLToPath(import.meta.url));
}

if (isDirectExecution()) {
  const scenario = SeedScenarioSchema.parse(parseScenarioArg(process.argv.slice(2)));
  const config = loadConfig();
  const handle = openDatabase(config.dbPath);
  try {
    const result = seedScenario(handle.db, handle.sqlite, scenario);
    process.stdout.write(`${JSON.stringify({ status: "ok", dbPath: config.dbPath, ...result })}\n`);
  } finally {
    handle.close();
  }
}
