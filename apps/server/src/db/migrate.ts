import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import {
  applyMigrations,
  getSchemaVersion,
  openDatabase,
  resolveMigrationsFolder,
} from "./client.js";

export { applyMigrations, resolveMigrationsFolder };

function isDirectExecution(): boolean {
  const invoked = process.argv[1];
  if (!invoked) {
    return false;
  }
  return path.resolve(invoked) === path.resolve(fileURLToPath(import.meta.url));
}

if (isDirectExecution()) {
  const config = loadConfig();
  const handle = openDatabase(config.dbPath);
  try {
    const schemaVersion = getSchemaVersion(handle.sqlite);
    process.stdout.write(
      `${JSON.stringify({ status: "ok", dbPath: config.dbPath, schemaVersion })}\n`,
    );
  } finally {
    handle.close();
  }
}
