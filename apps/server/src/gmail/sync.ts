import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { getRuntimeState } from "../db/queries.js";
import { gmailSync } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { getAppSettings, updateGmailConnectionStatus } from "../settings/index.js";
import { getConnectionSecret } from "../settings/secrets.js";
import { type Incoming, accountKey, candidates, ingest, threadLinks } from "./feed.js";
import { ImapClient } from "./imap.js";
import { analyze, shouldFetch } from "./rules.js";
import { normalizeGmailAppPassword } from "./service.js";

const SYNC_CHUNK_SIZE = 25;
const TRANSIENT_RETRY_DELAY_MS = 1_500;
const TRANSIENT_ERROR_PATTERN =
  /\b(?:timed out|econnreset|etimedout|epipe|enotfound|eai_again|closed unexpectedly|closed while reading|closed during connect|unavailable|throttled|try again|too many simultaneous|system error)\b/i;

function sanitizeErrorMessage(error: unknown, secrets: readonly string[]): string {
  const raw = error instanceof Error ? error.message : String(error);
  const redacted = secrets.reduce(
    (text, secret) => (secret ? text.split(secret).join("[redacted]") : text),
    raw,
  );
  if (/authentication failed|invalid credentials|application-specific password/i.test(redacted)) {
    return "Gmail authentication failed. Check your address and App Password in Connections.";
  }
  if (/timed out/i.test(redacted)) {
    return "Gmail sync timed out talking to IMAP. Try again in a moment.";
  }
  if (/too many simultaneous/i.test(redacted)) {
    return "Gmail has too many active IMAP connections right now. Try again shortly.";
  }
  if (/closed unexpectedly|econnreset|closed while reading|closed during connect/i.test(redacted)) {
    return "Gmail closed the IMAP connection mid-sync. Try again.";
  }
  const trimmed = redacted.trim();
  return trimmed.length > 0
    ? `Gmail sync failed: ${trimmed.slice(0, 180)}`
    : "Gmail sync failed. Check your connection and try again.";
}

function isTransientSyncError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return TRANSIENT_ERROR_PATTERN.test(message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSyncAttempt(
  db: AppDatabase,
  bus: EventBus,
  params: {
    account: string;
    email: string;
    imapHost: string;
    imapPort: number;
    password: string;
    current: () => boolean;
  },
): Promise<string | null> {
  const client = new ImapClient({ host: params.imapHost, port: params.imapPort });
  try {
    await client.connect();
    await client.login(params.email, normalizeGmailAppPassword(params.password));
    const { uidValidity } = await client.selectInbox();
    if (!uidValidity) throw new Error("Missing UIDVALIDITY");

    const cursor = db.select().from(gmailSync).where(eq(gmailSync.account, params.account)).get();
    let lastUid = cursor?.uidValidity === uidValidity ? cursor.lastUid : 0;
    const uids = await client.searchNewUids(lastUid, new Date(Date.now() - 30 * 86400000));
    const apps = candidates(db);
    const tracked = threadLinks(db, params.account);

    for (let offset = 0; offset < uids.length; offset += SYNC_CHUNK_SIZE) {
      const batchUids = uids.slice(offset, offset + SYNC_CHUNK_SIZE);
      const headers = await client.fetchHeaders(batchUids);
      const incoming: Incoming[] = [];
      for (const header of headers) {
        if (!shouldFetch(header.raw, apps, tracked.has(header.threadId))) continue;
        const raw = await client.fetchBody(header.uid);
        if (!raw) continue;
        const { messageId, threadId, receivedAt } = header;
        const result = analyze(receivedAt, raw, apps, tracked.get(threadId) ?? null);
        if (!result) continue;
        incoming.push({ ...result, messageId, threadId, receivedAt });
        if (result.applicationId && !tracked.has(threadId)) {
          tracked.set(threadId, result.applicationId);
        }
      }
      if (!params.current()) return "Gmail settings changed during sync.";
      if (incoming.length) ingest(db, bus, params.account, incoming);
      lastUid = batchUids.at(-1) ?? lastUid;
      const next = { account: params.account, uidValidity, lastUid };
      db.insert(gmailSync)
        .values(next)
        .onConflictDoUpdate({ target: gmailSync.account, set: next })
        .run();
    }

    if (!params.current()) return "Gmail settings changed during sync.";
    if (uids.length === 0) {
      const next = { account: params.account, uidValidity, lastUid };
      db.insert(gmailSync)
        .values(next)
        .onConflictDoUpdate({ target: gmailSync.account, set: next })
        .run();
    }
    updateGmailConnectionStatus(db, {
      status: "connected",
      lastSyncAt: new Date().toISOString(),
      error: null,
    });
    bus.publish({ type: "gmail.updated" });
    return null;
  } finally {
    await client.logout();
  }
}

async function syncInbox(db: AppDatabase, bus: EventBus, retryDelayMs = TRANSIENT_RETRY_DELAY_MS) {
  const gmail = getAppSettings(db).connections.gmail;
  const account = accountKey(db);
  const password = getConnectionSecret(db, "gmail_app_password");
  if (!gmail.enabled || !gmail.email.trim() || !password)
    return "Enable Gmail and save an address and app password in Connections.";

  const current = () =>
    accountKey(db) === account &&
    getAppSettings(db).connections.gmail.enabled &&
    getConnectionSecret(db, "gmail_app_password") === password;
  const normalizedPassword = normalizeGmailAppPassword(password);
  const secrets = [password, normalizedPassword];

  const attemptParams = {
    account,
    email: gmail.email,
    imapHost: gmail.imapHost,
    imapPort: gmail.imapPort,
    password,
    current,
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await runSyncAttempt(db, bus, attemptParams);
    } catch (err) {
      if (attempt === 0 && isTransientSyncError(err) && current()) {
        if (retryDelayMs > 0) await sleep(retryDelayMs);
        continue;
      }
      console.error("[gmail-sync]", err);
      const error = sanitizeErrorMessage(err, secrets);
      if (current()) {
        updateGmailConnectionStatus(db, { status: "error", error });
        bus.publish({ type: "gmail.updated" });
      }
      return error;
    }
  }
  return null;
}

export function createGmailSync(
  db: AppDatabase,
  bus: EventBus,
  options?: { retryDelayMs?: number },
) {
  let pending: Promise<string | null> | undefined;
  let timer: NodeJS.Timeout | undefined;
  function sync() {
    pending ??= syncInbox(db, bus, options?.retryDelayMs).finally(() => {
      pending = undefined;
    });
    return pending;
  }
  function tick() {
    if (getRuntimeState(db).daemonState === "running") void sync();
  }
  return {
    sync,
    start() {
      tick();
      timer = setInterval(tick, 5 * 60_000);
    },
    stop() {
      clearInterval(timer);
      return pending;
    },
  };
}
