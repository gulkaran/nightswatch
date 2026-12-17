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

async function syncInbox(db: AppDatabase, bus: EventBus) {
  const gmail = getAppSettings(db).connections.gmail;
  const account = accountKey(db);
  const password = getConnectionSecret(db, "gmail_app_password");
  if (!gmail.enabled || !gmail.email.trim() || !password)
    return "Enable Gmail and save an address and app password in Connections.";
  const client = new ImapClient({ host: gmail.imapHost, port: gmail.imapPort });
  const current = () =>
    accountKey(db) === account &&
    getAppSettings(db).connections.gmail.enabled &&
    getConnectionSecret(db, "gmail_app_password") === password;
  try {
    await client.connect();
    await client.login(gmail.email, normalizeGmailAppPassword(password));
    const { uidValidity } = await client.selectInbox();
    if (!uidValidity) throw new Error("Missing UIDVALIDITY");
    const cursor = db.select().from(gmailSync).where(eq(gmailSync.account, account)).get();
    const lastUid = cursor?.uidValidity === uidValidity ? cursor.lastUid : 0;
    const uids = await client.searchNewUids(lastUid, new Date(Date.now() - 30 * 86400000));
    const headers = await client.fetchHeaders(uids);
    const incoming: Incoming[] = [];
    if (headers.length) {
      const apps = candidates(db);
      const tracked = threadLinks(db, account);
      for (const header of headers) {
        if (!shouldFetch(header.raw, apps, tracked.has(header.threadId))) continue;
        const raw = await client.fetchBody(header.uid);
        if (!raw) continue;
        const { messageId, threadId, receivedAt } = header;
        const eligible = apps.filter((a) => Date.parse(a.submittedAt) <= receivedAt.getTime());
        const result = analyze(raw, eligible, tracked.get(threadId) ?? null);
        if (!result) continue;
        incoming.push({ ...result, messageId, threadId, receivedAt });
        if (result.applicationId && !tracked.has(threadId))
          tracked.set(threadId, result.applicationId);
      }
    }
    if (!current()) return "Gmail settings changed during sync.";
    if (incoming.length) ingest(db, bus, account, incoming);
    const next = { account, uidValidity, lastUid: uids.at(-1) ?? lastUid };
    db.insert(gmailSync)
      .values(next)
      .onConflictDoUpdate({ target: gmailSync.account, set: next })
      .run();
    updateGmailConnectionStatus(db, {
      status: "connected",
      lastSyncAt: new Date().toISOString(),
      error: null,
    });
    bus.publish({ type: "gmail.updated" });
    return null;
  } catch {
    const error = "Gmail sync failed. Check your connection and try again.";
    if (current()) {
      updateGmailConnectionStatus(db, { status: "error", error });
      bus.publish({ type: "gmail.updated" });
    }
    return error;
  } finally {
    await client.logout();
  }
}

export function createGmailSync(db: AppDatabase, bus: EventBus) {
  let pending: Promise<string | null> | undefined;
  let timer: NodeJS.Timeout | undefined;
  function sync() {
    pending ??= syncInbox(db, bus).finally(() => {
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
