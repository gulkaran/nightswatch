import { randomUUID } from "node:crypto";
import {
  type ApplicationStatus,
  ApplicationStatusSchema,
  GmailFeedSchema,
  type GmailReview,
  type SseApplicationUpdatedEvent,
  deriveCompanyDomain,
} from "@nightswatch/shared";
import { asc, desc, eq, isNotNull } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { applications, gmailEvents, gmailMessages, jobPostings } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { gmailAlert } from "../notifications/format.js";
import { enqueue } from "../notifications/service.js";
import { getAppSettings } from "../settings/index.js";
import { type analyze, canMatchSubmission, classifyEmailText } from "./rules.js";

export function accountKey(db: AppDatabase) {
  const { email, imapHost, imapPort } = getAppSettings(db).connections.gmail;
  return JSON.stringify([imapHost.trim().toLowerCase(), imapPort, email.trim().toLowerCase()]);
}

export function candidates(db: AppDatabase) {
  return db
    .select({
      id: applications.id,
      status: applications.status,
      submittedAt: applications.submittedAt,
      company: jobPostings.company,
      companyLogoUrl: jobPostings.companyLogoUrl,
      title: jobPostings.title,
      url: jobPostings.url,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(jobPostings.id, applications.jobPostingId))
    .where(isNotNull(applications.submittedAt))
    .orderBy(desc(applications.submittedAt))
    .all()
    .flatMap((row) =>
      row.submittedAt
        ? [
            {
              ...row,
              postingUrl: row.url,
              submittedAt: row.submittedAt,
              status: ApplicationStatusSchema.parse(row.status),
              domain: deriveCompanyDomain(row.company, row.url),
            },
          ]
        : [],
    );
}

function history(db: AppDatabase, account?: string) {
  const rows = db
    .select({ message: gmailMessages, event: gmailEvents })
    .from(gmailMessages)
    .innerJoin(gmailEvents, eq(gmailEvents.messageId, gmailMessages.id))
    .where(account === undefined ? undefined : eq(gmailMessages.account, account))
    .orderBy(asc(gmailEvents.id))
    .all();
  const latest = new Map<string, (typeof rows)[number]>();
  const initial = new Map<string, ApplicationStatus>();
  for (const row of rows) {
    latest.set(row.message.id, row);
    const { applicationId, priorStatus } = row.event;
    if (applicationId && priorStatus && !initial.has(applicationId))
      initial.set(applicationId, priorStatus);
  }
  return { latest, initial };
}

export function gmailFeed(db: AppDatabase) {
  const { latest } = history(db, accountKey(db));
  const messages = [...latest.values()]
    .map(({ message, event }) => ({
      ...message,
      applicationId: event.applicationId,
      category: event.category,
      hidden: event.decision === "dismiss",
    }))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  return GmailFeedSchema.parse({ messages, applications: candidates(db) });
}

export function getGmailUpdates(db: AppDatabase, limit: number) {
  const { messages, applications } = gmailFeed(db);
  const byId = new Map(applications.map((a) => [a.id, a]));
  return messages
    .filter((m) => !m.hidden)
    .slice(0, limit)
    .map((m) => ({ ...m, application: m.applicationId ? byId.get(m.applicationId) : null }));
}

export function threadLinks(db: AppDatabase, account: string) {
  const links = new Map<string, string | null>();
  for (const { message, event } of history(db, account).latest.values()) {
    if (!event.applicationId || event.decision === "dismiss") continue;
    const previous = links.get(message.threadId);
    links.set(
      message.threadId,
      previous === undefined || previous === event.applicationId ? event.applicationId : null,
    );
  }
  return links;
}

type Event = typeof gmailEvents.$inferSelect;
function stage(current: ApplicationStatus, event: Event): ApplicationStatus {
  if (
    event.decision === "review" ||
    event.decision === "dismiss" ||
    !["submitted", "screening", "interviewing", "post_interview"].includes(current)
  )
    return current;
  switch (event.category) {
    case "assessment":
      return current === "submitted" ? "screening" : current;
    case "interview":
      return current === "post_interview" ? current : "interviewing";
    case "offer":
      return "offer";
    case "rejection":
      return "rejected";
    default:
      return current;
  }
}

function projectedStages(db: AppDatabase) {
  const { initial, latest } = history(db);
  const stages = new Map(initial);
  for (const { event } of [...latest.values()].sort((a, b) =>
    a.message.receivedAt.localeCompare(b.message.receivedAt),
  )) {
    const id = event.applicationId;
    if (!id) continue;
    const current = stages.get(id);
    if (current) stages.set(id, stage(current, event));
  }
  return stages;
}

function record(db: AppDatabase, bus: EventBus, write: (tx: AppDatabase) => void) {
  const updates = db.transaction((tx) => {
    const before = projectedStages(tx);
    write(tx);
    const projected = projectedStages(tx);
    const changes: SseApplicationUpdatedEvent[] = [];
    for (const app of candidates(tx)) {
      const status = projected.get(app.id) ?? app.status;
      if (status === app.status || (before.has(app.id) && before.get(app.id) !== app.status))
        continue;
      const updatedAt = new Date().toISOString();
      tx.update(applications).set({ status, updatedAt }).where(eq(applications.id, app.id)).run();
      changes.push({ type: "application.updated", applicationId: app.id, status, updatedAt });
    }
    return changes;
  });
  for (const update of updates) bus.publish(update);
}

/** Replays the message's last event from before it was hidden, so it links and stages as it did. */
function restoreMessage(db: AppDatabase, bus: EventBus, id: string) {
  const events = db
    .select()
    .from(gmailEvents)
    .where(eq(gmailEvents.messageId, id))
    .orderBy(desc(gmailEvents.id))
    .all();
  if (events[0]?.decision !== "dismiss") return false;
  const before = events.find((event) => event.decision !== "dismiss");
  if (!before) return false;
  const linked = before.applicationId
    ? candidates(db).find((a) => a.id === before.applicationId)
    : null;
  record(db, bus, (tx) => {
    tx.insert(gmailEvents)
      .values({
        messageId: id,
        category: before.category,
        applicationId: linked?.id ?? null,
        decision: before.decision,
        priorStatus: linked?.status ?? null,
        createdAt: new Date().toISOString(),
      })
      .run();
  });
  bus.publish({ type: "gmail.updated" });
  return true;
}

export function reviewMessage(db: AppDatabase, bus: EventBus, id: string, review: GmailReview) {
  const previous = history(db, accountKey(db)).latest.get(id);
  if (!previous) return false;
  if (review.action === "restore") return restoreMessage(db, bus, id);
  if (previous.event.decision === "dismiss") return false;
  const app =
    review.action === "link" && review.applicationId
      ? candidates(db).find((a) => a.id === review.applicationId)
      : null;
  if (review.action === "link" && review.applicationId && !app) return false;
  record(db, bus, (tx) => {
    tx.insert(gmailEvents)
      .values({
        messageId: id,
        category: review.action === "link" ? review.category : previous.event.category,
        applicationId: app?.id ?? null,
        decision: review.action,
        priorStatus: app?.status ?? null,
        createdAt: new Date().toISOString(),
      })
      .run();
  });
  bus.publish({ type: "gmail.updated" });
  return true;
}

export type Incoming = NonNullable<ReturnType<typeof analyze>> & {
  messageId: string;
  threadId: string;
  receivedAt: Date;
};

export function ingest(db: AppDatabase, bus: EventBus, account: string, incoming: Incoming[]) {
  const apps = candidates(db);
  record(db, bus, (tx) => {
    for (const {
      messageId,
      threadId,
      receivedAt,
      sender,
      subject,
      snippet,
      applicationId,
      category,
    } of incoming) {
      const id = randomUUID();
      const inserted = tx
        .insert(gmailMessages)
        .values({
          id,
          account,
          messageId,
          threadId,
          receivedAt: receivedAt.toISOString(),
          sender,
          subject,
          snippet,
        })
        .onConflictDoNothing()
        .run();
      if (!inserted.changes) continue;
      const app = apps.find(
        (a) => a.id === applicationId && canMatchSubmission(a.submittedAt, receivedAt, category),
      );
      const draft = gmailAlert({ messageId, sender, subject, snippet, category }, app);
      if (draft) enqueue(tx, draft);
      const automatic = Boolean(app) && category !== "unknown";
      tx.insert(gmailEvents)
        .values({
          messageId: id,
          applicationId: app?.id ?? null,
          category,
          decision: automatic ? "automatic" : "review",
          priorStatus: app?.status ?? null,
          createdAt: new Date().toISOString(),
        })
        .run();
    }
  });
}

const PROGRESSIVE_CATEGORIES = new Set(["assessment", "interview", "offer", "rejection"]);

/**
 * Re-evaluates previously stored automatic confirmations and unresolved review messages against
 * current classification rules without touching manual user review decisions.
 */
export function reclassifyStoredMessages(db: AppDatabase, bus: EventBus, account: string): number {
  const appsById = new Map(candidates(db).map((app) => [app.id, app]));
  const { latest } = history(db, account);
  const upgrades: {
    messageId: string;
    applicationId: string;
    category: "assessment" | "interview" | "offer" | "rejection";
    priorStatus: ApplicationStatus;
  }[] = [];

  for (const { message, event } of latest.values()) {
    const eligible =
      (event.decision === "automatic" && event.category === "confirmation") ||
      (event.decision === "review" && event.category === "unknown");
    if (!eligible || !event.applicationId) continue;
    const app = appsById.get(event.applicationId);
    if (!app) continue;
    const text = /^(?:re|fw|fwd):/i.test(message.subject)
      ? message.snippet
      : `${message.subject} ${message.snippet}`;
    const nextCategory = classifyEmailText(text);
    if (!PROGRESSIVE_CATEGORIES.has(nextCategory) || nextCategory === event.category) continue;
    if (!canMatchSubmission(app.submittedAt, new Date(message.receivedAt), nextCategory)) continue;
    upgrades.push({
      messageId: message.id,
      applicationId: app.id,
      category: nextCategory as "assessment" | "interview" | "offer" | "rejection",
      priorStatus: app.status,
    });
  }

  if (upgrades.length === 0) return 0;

  const now = new Date().toISOString();
  record(db, bus, (tx) => {
    for (const upgrade of upgrades) {
      tx.insert(gmailEvents)
        .values({
          messageId: upgrade.messageId,
          applicationId: upgrade.applicationId,
          category: upgrade.category,
          decision: "automatic",
          priorStatus: upgrade.priorStatus,
          createdAt: now,
        })
        .run();
    }
  });
  bus.publish({ type: "gmail.updated" });
  return upgrades.length;
}
