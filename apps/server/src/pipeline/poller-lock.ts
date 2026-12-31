import fs from "node:fs";
import path from "node:path";

const LOCK_FILENAME = "poller.lock";

interface LockPayload {
  pid: number;
  startedAt: string;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return code === "EPERM";
  }
}

function readLock(lockPath: string): LockPayload | null {
  try {
    const raw = JSON.parse(fs.readFileSync(lockPath, "utf8")) as Partial<LockPayload>;
    if (typeof raw.pid === "number" && Number.isInteger(raw.pid) && raw.pid > 0) {
      return { pid: raw.pid, startedAt: typeof raw.startedAt === "string" ? raw.startedAt : "" };
    }
  } catch {
    return null;
  }
  return null;
}

export type PollerLockResult =
  | { readonly acquired: true; readonly lockPath: string }
  | { readonly acquired: false; readonly lockPath: string; readonly ownerPid: number };

/**
 * Acquires an advisory PID lockfile in `dataDir` so two server instances pointing at the same
 * SQLite database never poll ATS APIs concurrently from the same IP.
 */
export function acquirePollerLock(dataDir: string): PollerLockResult {
  fs.mkdirSync(dataDir, { recursive: true });
  const lockPath = path.join(dataDir, LOCK_FILENAME);
  const payload = JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      try {
        fs.writeFileSync(fd, `${payload}\n`, "utf8");
      } finally {
        fs.closeSync(fd);
      }
      return { acquired: true, lockPath };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code !== "EEXIST") throw error;
      const existing = readLock(lockPath);
      if (existing && existing.pid === process.pid) {
        return { acquired: true, lockPath };
      }
      if (existing && isPidAlive(existing.pid)) {
        return { acquired: false, lockPath, ownerPid: existing.pid };
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // Another process removed or replaced the stale lock; retry once.
      }
    }
  }

  const existing = readLock(lockPath);
  return { acquired: false, lockPath, ownerPid: existing?.pid ?? -1 };
}

export function releasePollerLock(dataDir: string): void {
  const lockPath = path.join(dataDir, LOCK_FILENAME);
  const existing = readLock(lockPath);
  if (existing && existing.pid !== process.pid) {
    return;
  }
  try {
    fs.unlinkSync(lockPath);
  } catch {
    // Lock already gone.
  }
}
