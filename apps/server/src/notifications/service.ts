import { randomUUID } from "node:crypto";
import { NotificationsResponseSchema } from "@nightswatch/shared";
import { asc, desc, eq } from "drizzle-orm";

import type { AppDatabase } from "../db/client.js";
import { notifications as alerts } from "../db/schema.js";
import { getAppSettings, notificationRoute } from "../settings/index.js";
import { type DeliveryChannel, type Draft, preferences } from "./types.js";

// Durable outbox. Inserts participate in the source transaction. Only committed rows are sent.
export function enqueue(db: AppDatabase, draft: Draft) {
  const settings = getAppSettings(db);
  const route = notificationRoute(settings);
  const enabled = settings.notifications[preferences[draft.kind]] && route.pairedAt;
  db.insert(alerts)
    .values({
      ...draft,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      ...route,
      status: enabled ? "pending" : "skipped",
    })
    .onConflictDoNothing()
    .run();
}

export function recentNotifications(db: AppDatabase) {
  return NotificationsResponseSchema.parse({
    notifications: db.select().from(alerts).orderBy(desc(alerts.createdAt)).limit(100).all(),
  });
}

export function createNotificationService(
  db: AppDatabase,
  resolve: (channel: string) => DeliveryChannel | null,
) {
  let pending: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  async function deliver() {
    const batch = db
      .select()
      .from(alerts)
      .where(eq(alerts.status, "pending"))
      .orderBy(asc(alerts.createdAt))
      .limit(25)
      .all();
    for (const row of batch) {
      if (stopped) return;
      const channel = resolve(row.channel);
      const target = eq(alerts.id, row.id);
      if (
        !channel ||
        channel.pairedAt !== row.pairedAt ||
        !getAppSettings(db).notifications[preferences[row.kind]]
      ) {
        db.update(alerts).set({ status: "skipped" }).where(target).run();
        continue;
      }
      const text = `${row.title}\n${row.body}`;
      try {
        await channel.send(text, row.id);
      } catch {
        db.update(alerts).set({ status: "failed", error: "Delivery failed" }).where(target).run();
        continue;
      }
      db.transaction((tx) => {
        tx.update(alerts)
          .set({ status: "sent", sentAt: new Date().toISOString() })
          .where(target)
          .run();
        channel.afterSent?.(tx, row, text);
      });
    }
  }
  function drain() {
    pending ??= deliver().finally(() => {
      pending = undefined;
    });
    return pending;
  }
  function tick() {
    void drain().catch(() => console.error("Notification queue unavailable"));
  }
  return {
    drain,
    start() {
      tick();
      timer = setInterval(tick, 2000).unref();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      return pending;
    },
  };
}
