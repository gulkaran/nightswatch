import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { loadConfig } from "../config.js";

const CHECKPOINT_NAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

export interface CheckpointInfo {
  name: string;
  path: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface RestoreCheckpointResult {
  name: string;
  path: string;
  restoredTo: string;
}

export function validateCheckpointName(name: string): string {
  if (name.length === 0 || name === "." || name === ".." || !CHECKPOINT_NAME_PATTERN.test(name)) {
    throw new Error(
      `Invalid checkpoint name "${name}". Use only letters, numbers, dots, underscores, and hyphens.`,
    );
  }
  return name;
}

function resolveCheckpointPath(checkpointsDir: string, name: string): string {
  const safeName = validateCheckpointName(name);
  const resolvedDir = path.resolve(checkpointsDir);
  const candidate = path.resolve(resolvedDir, `${safeName}.sqlite`);
  if (!candidate.startsWith(`${resolvedDir}${path.sep}`)) {
    throw new Error(`Checkpoint path escapes directory: ${name}`);
  }
  return candidate;
}

export async function saveCheckpoint(options: {
  dbPath: string;
  checkpointsDir: string;
  name: string;
}): Promise<CheckpointInfo> {
  if (options.dbPath === ":memory:") {
    throw new Error("Cannot save a file checkpoint from an in-memory database.");
  }

  const safeName = validateCheckpointName(options.name);
  const resolvedDbPath = path.resolve(options.dbPath);
  if (!fs.existsSync(resolvedDbPath)) {
    throw new Error(`Database file does not exist: ${resolvedDbPath}`);
  }

  fs.mkdirSync(options.checkpointsDir, { recursive: true });
  const targetPath = resolveCheckpointPath(options.checkpointsDir, safeName);
  const tmpPath = path.join(
    options.checkpointsDir,
    `.${safeName}.${process.pid}.${Date.now()}.tmp`,
  );

  const source = new Database(resolvedDbPath, { readonly: true });
  try {
    source.pragma("busy_timeout = 5000");
    // VACUUM INTO takes one read snapshot in WAL mode without restarting on concurrent writers.
    source.exec(`VACUUM INTO '${tmpPath.replaceAll("'", "''")}'`);
  } catch (error) {
    fs.rmSync(tmpPath, { force: true });
    throw error;
  } finally {
    source.close();
  }

  fs.renameSync(tmpPath, targetPath);
  const stat = fs.statSync(targetPath);

  return {
    name: safeName,
    path: targetPath,
    sizeBytes: stat.size,
    updatedAt: stat.mtime.toISOString(),
  };
}

export function restoreCheckpoint(options: {
  dbPath: string;
  checkpointsDir: string;
  name: string;
}): RestoreCheckpointResult {
  if (options.dbPath === ":memory:") {
    throw new Error("Cannot restore a file checkpoint into an in-memory database.");
  }

  const safeName = validateCheckpointName(options.name);
  const checkpointPath = resolveCheckpointPath(options.checkpointsDir, safeName);
  if (!fs.existsSync(checkpointPath)) {
    throw new Error(`Checkpoint "${safeName}" does not exist at ${checkpointPath}`);
  }

  const resolvedDbPath = path.resolve(options.dbPath);
  fs.mkdirSync(path.dirname(resolvedDbPath), { recursive: true });
  const tmpPath = `${resolvedDbPath}.restore.${process.pid}.${Date.now()}.tmp`;

  try {
    fs.copyFileSync(checkpointPath, tmpPath);
    fs.rmSync(`${resolvedDbPath}-wal`, { force: true });
    fs.rmSync(`${resolvedDbPath}-shm`, { force: true });
    fs.renameSync(tmpPath, resolvedDbPath);
  } catch (error) {
    fs.rmSync(tmpPath, { force: true });
    throw error;
  }

  return {
    name: safeName,
    path: checkpointPath,
    restoredTo: resolvedDbPath,
  };
}

export function listCheckpoints(options: { checkpointsDir: string }): CheckpointInfo[] {
  if (!fs.existsSync(options.checkpointsDir)) {
    return [];
  }

  const entries = fs.readdirSync(options.checkpointsDir, { withFileTypes: true });
  const checkpoints: CheckpointInfo[] = [];

  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith(".") || !entry.name.endsWith(".sqlite")) {
      continue;
    }
    const name = entry.name.slice(0, -".sqlite".length);
    if (!CHECKPOINT_NAME_PATTERN.test(name)) {
      continue;
    }
    const fullPath = path.join(options.checkpointsDir, entry.name);
    const stat = fs.statSync(fullPath);
    checkpoints.push({
      name,
      path: fullPath,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
    });
  }

  return checkpoints.sort((a, b) => a.name.localeCompare(b.name));
}

function isDirectExecution(): boolean {
  const invoked = process.argv[1];
  if (!invoked) {
    return false;
  }
  return path.resolve(invoked) === path.resolve(fileURLToPath(import.meta.url));
}

if (isDirectExecution()) {
  const args = process.argv.slice(2).filter((arg) => arg !== "--");
  const action = args[0];
  const name = args[1];
  const config = loadConfig();

  if (action === "save") {
    if (!name) {
      throw new Error("Usage: db:checkpoint -- save <name>");
    }
    const saved = await saveCheckpoint({
      dbPath: config.dbPath,
      checkpointsDir: config.checkpointsDir,
      name,
    });
    process.stdout.write(
      `${JSON.stringify({ status: "ok", action: "save", checkpoint: saved })}\n`,
    );
  } else if (action === "restore") {
    if (!name) {
      throw new Error("Usage: db:checkpoint -- restore <name>");
    }
    const restored = restoreCheckpoint({
      dbPath: config.dbPath,
      checkpointsDir: config.checkpointsDir,
      name,
    });
    process.stdout.write(`${JSON.stringify({ status: "ok", action: "restore", ...restored })}\n`);
  } else if (action === "list") {
    const checkpoints = listCheckpoints({ checkpointsDir: config.checkpointsDir });
    process.stdout.write(`${JSON.stringify({ status: "ok", action: "list", checkpoints })}\n`);
  } else {
    throw new Error("Usage: db:checkpoint -- save <name> | restore <name> | list");
  }
}
