import { createHash, randomBytes } from "node:crypto";
import type { LinqConnectionConfig } from "@nightswatch/shared";
import { and, eq, gt } from "drizzle-orm";
import { remember } from "../assistant/history.js";
import { answer } from "../assistant/service.js";
import type { AppDatabase } from "../db/client.js";
import { linqPairingCodes as codes } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import type { DeliveryChannel } from "../notifications/types.js";
import type { StructuredProviderRunner } from "../providers/types.js";
import { getAppSettings, updateAppSettings } from "../settings/index.js";
import { getConnectionSecret, setConnectionSecret } from "../settings/secrets.js";
import { createLinqClient } from "./client.js";
import { type Inbound, runListener } from "./listener.js";

const hash = (code: string) => createHash("sha256").update(code).digest("hex");
const unpaired = { pairedAt: null, chatId: null };
const disconnected = { ...unpaired, status: "disconnected", error: null } as const;
const welcome = "Hi, I’m Raven from Nightswatch. Save my contact and ask me about your job search.";

export function createLinqService(
  db: AppDatabase,
  bus: EventBus,
  options: {
    request?: typeof fetch;
    runner?: StructuredProviderRunner;
    listen?: typeof runListener;
  } = {},
) {
  const config = () => getAppSettings(db).connections.linq;
  const token = () => getConnectionSecret(db, "linq_api_key");
  const client = (key: string) => createLinqClient(key, options.request);
  let activeKey: string | null = null;
  let shutdown: (() => Promise<void>) | undefined;
  let running = false;
  let turns = Promise.resolve();
  const closing = new Set<Promise<void>>();
  function update(patch: Partial<LinqConnectionConfig>) {
    const { connections } = updateAppSettings(db, { connections: { linq: patch } });
    bus.publish({ type: "linq.updated" });
    return connections.linq;
  }
  function saveKey(key: string | null) {
    if (key === token()) return;
    db.transaction((tx) => {
      setConnectionSecret(tx, "linq_api_key", key);
      tx.delete(codes).run();
      updateAppSettings(tx, {
        connections: {
          linq: {
            ...disconnected,
            senderPhoneNumber: null,
            lastTestedAt: null,
            ...(!key ? { enabled: false } : {}),
          },
        },
      });
    });
    refresh();
  }
  async function test() {
    const key = token();
    if (!key) return null;
    const lastTestedAt = new Date().toISOString();
    let senderPhoneNumber: string;
    try {
      senderPhoneNumber = await client(key).testConnection(config().senderPhoneNumber);
    } catch {
      if (key !== token()) return null;
      return update({
        lastTestedAt,
        status: "error",
        error: "Could not verify an active Linq iMessage line.",
      });
    }
    if (key !== token()) return null;
    const changed = senderPhoneNumber !== config().senderPhoneNumber;
    if (changed) db.delete(codes).run();
    return update({
      lastTestedAt,
      senderPhoneNumber,
      status: "connected",
      error: null,
      ...(changed ? unpaired : {}),
    });
  }
  function pairingCode() {
    const { senderPhoneNumber, enabled, chatId } = config();
    if (!enabled || !token() || !senderPhoneNumber || chatId) return null;
    const symbols = Array.from(
      randomBytes(8),
      (n) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[n % 32],
    ).join("");
    const code = `${symbols.slice(0, 4)}-${symbols.slice(4)}`;
    const expiresAt = new Date(Date.now() + 600000).toISOString();
    const row = { id: 1, hash: hash(code), expiresAt };
    db.insert(codes).values(row).onConflictDoUpdate({ target: codes.id, set: row }).run();
    return { code, expiresAt, senderPhoneNumber };
  }
  function delivery(name: string): DeliveryChannel | null {
    const { chatId, pairedAt, enabled } = config();
    const key = token();
    if (name !== "linq" || !key || !enabled || !chatId || !pairedAt) return null;
    return {
      pairedAt,
      afterSent(tx, row, text) {
        remember(tx, { channel: "linq", chatId }, "assistant", text, {
          notificationId: row.id,
          applicationId: row.applicationId,
          ...row.metadata,
        });
      },
      send: async (text, id) => {
        await client(key).sendMessage(chatId, text, id);
      },
    };
  }
  async function receive(message: Inbound) {
    const state = config();
    const key = token();
    if (
      !state.enabled ||
      !key ||
      message.line !== state.senderPhoneNumber ||
      (state.recipientHandle && message.sender !== state.recipientHandle)
    )
      return;
    const api = client(key);
    const chat = { channel: "linq", chatId: message.chatId } as const;
    const isCode = /^[a-z0-9]{4}-[a-z0-9]{4}$/i.test(message.text);
    if (!state.chatId) {
      if (!isCode) return;
      const pairedAt = new Date().toISOString();
      const paired = db.transaction((tx) => {
        const used = tx
          .delete(codes)
          .where(
            and(eq(codes.hash, hash(message.text.toUpperCase())), gt(codes.expiresAt, pairedAt)),
          )
          .run();
        if (!used.changes) return false;
        updateAppSettings(tx, {
          connections: {
            linq: {
              recipientHandle: message.sender,
              chatId: chat.chatId,
              pairedAt,
              status: "connected",
              error: null,
            },
          },
        });
        return true;
      });
      if (!paired) return;
      bus.publish({ type: "linq.updated" });
      await api.sendVCard(chat.chatId, message.line, welcome);
      remember(db, chat, "assistant", welcome);
      return;
    }
    if (
      isCode ||
      message.chatId !== state.chatId ||
      message.sender !== state.recipientHandle ||
      !state.assistantEnabled
    )
      return;
    if (!remember(db, chat, "user", message.text, {}, message.id)) return;
    const current = () => {
      const now = config();
      return (
        now.enabled &&
        now.assistantEnabled &&
        now.chatId === chat.chatId &&
        now.pairedAt === state.pairedAt &&
        key === token()
      );
    };
    void api.sendTypingIndicator(chat.chatId).catch(() => {});
    const response = await answer(db, chat, options.runner).catch(() => ({
      text: "I couldn’t answer that. Check the Raven provider in Nightswatch.",
      metadata: {},
    }));
    if (!current()) return;
    await api.sendMessage(chat.chatId, response.text, message.id);
    remember(db, chat, "assistant", response.text, response.metadata);
  }
  function refresh() {
    const next = running && config().enabled ? token() : null;
    if (activeKey === next) return;
    if (shutdown) {
      const pending = shutdown();
      closing.add(pending);
      void pending.then(
        () => closing.delete(pending),
        () => closing.delete(pending),
      );
      shutdown = undefined;
    }
    activeKey = next;
    if (!next) return;
    shutdown = (options.listen ?? runListener)(
      next,
      (message) => {
        turns = turns
          .then(async () => {
            if (activeKey === next) await receive(message);
          })
          .catch(() => {
            if (activeKey === next) update({ status: "error", error: "Raven delivery failed." });
          });
      },
      (ok) =>
        update(
          ok
            ? { status: "connected", error: null }
            : { status: "error", error: "Linq listener unavailable. Retrying." },
        ),
    );
  }
  return {
    refresh,
    saveKey,
    test,
    pairingCode,
    receive,
    delivery,
    start() {
      running = true;
      refresh();
    },
    async stop() {
      running = false;
      refresh();
      await Promise.all([...closing, turns]);
    },
  };
}
