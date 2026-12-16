import {
  type TestGmailConnectionResponse,
  TestGmailConnectionResponseSchema,
} from "@nightswatch/shared";
import type { AppDatabase } from "../db/client.js";
import { getAppSettings, updateGmailConnectionStatus } from "../settings/index.js";
import { getConnectionSecret } from "../settings/secrets.js";
import { ImapClient } from "./imap.js";
import { findVerificationCode } from "./verification-code.js";

const DEFAULT_POLL_INTERVAL_MS = 3_000;
const MAX_FETCH_MESSAGES = 15;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export interface PollGmailVerificationCodeInput {
  email: string;
  appPassword: string;
  imapHost: string;
  imapPort: number;
  tls?: boolean;
  requestedAt: Date;
  company?: string;
  board?: string;
  source?: string;
  pollIntervalMs?: number;
  signal: AbortSignal;
}

export function normalizeGmailAppPassword(value: string): string {
  return value.replace(/\s+/g, "");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function testGmailConnection(db: AppDatabase): Promise<TestGmailConnectionResponse> {
  const checkedAt = new Date().toISOString();
  const gmail = getAppSettings(db).connections.gmail;
  const email = gmail.email.trim();
  const rawPassword = getConnectionSecret(db, "gmail_app_password");
  const appPassword = rawPassword ? normalizeGmailAppPassword(rawPassword) : "";

  if (!email || !appPassword) {
    const message = !email
      ? "Enter a Gmail address before testing the connection"
      : "Save a Gmail App Password before testing the connection";
    updateGmailConnectionStatus(db, {
      status: "error",
      lastSyncAt: checkedAt,
      error: message,
    });
    return TestGmailConnectionResponseSchema.parse({
      ok: false,
      message,
      checkedAt,
    });
  }

  const client = new ImapClient({
    host: gmail.imapHost,
    port: gmail.imapPort,
  });

  try {
    await client.connect();
    await client.login(email, appPassword);
    await client.selectInbox();
    await client.logout();
    const message = `Connected to ${gmail.imapHost}`;
    updateGmailConnectionStatus(db, {
      status: "connected",
      lastSyncAt: checkedAt,
      error: null,
    });
    return TestGmailConnectionResponseSchema.parse({
      ok: true,
      message,
      checkedAt,
    });
  } catch (error) {
    await client.logout().catch(() => {});
    const secrets = [rawPassword, appPassword].filter((s): s is string => Boolean(s));
    const message = secrets.reduce(
      (text, secret) => text.split(secret).join("[redacted]"),
      errorMessage(error),
    );
    updateGmailConnectionStatus(db, {
      status: "error",
      lastSyncAt: checkedAt,
      error: message,
    });
    return TestGmailConnectionResponseSchema.parse({
      ok: false,
      message,
      checkedAt,
    });
  }
}

export async function pollGmailVerificationCode(
  input: PollGmailVerificationCodeInput,
): Promise<string | null> {
  const pollIntervalMs = input.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const appPassword = normalizeGmailAppPassword(input.appPassword);
  if (!input.email.trim() || !appPassword) {
    return null;
  }

  while (!input.signal.aborted) {
    const client = new ImapClient({
      host: input.imapHost,
      port: input.imapPort,
      tls: input.tls,
    });
    try {
      await client.connect();
      if (input.signal.aborted) {
        await client.logout();
        return null;
      }
      await client.login(input.email, appPassword);
      await client.selectInbox();
      const since = new Date(input.requestedAt.getTime() - ONE_DAY_MS);
      const seqs = await client.searchSince(since);
      const recentSeqs = seqs.slice(-MAX_FETCH_MESSAGES);
      const fetched = await client.fetchMessages(recentSeqs);
      await client.logout();

      const matched = findVerificationCode(
        fetched.map((msg) => ({ raw: msg.raw, receivedAt: msg.internalDate })),
        {
          requestedAt: input.requestedAt,
          company: input.company,
          board: input.board,
          source: input.source,
        },
      );
      if (matched) {
        return matched.code;
      }
    } catch {
      await client.logout().catch(() => {});
    }

    await sleepAbortable(pollIntervalMs, input.signal);
  }

  return null;
}
