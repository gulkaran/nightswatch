import { type GmailCategory, GmailMessageSchema, type SseEvent } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { expect, it, onTestFinished } from "vitest";
import { applications, gmailEvents } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { accountKey, gmailFeed, ingest, reclassifyStoredMessages, reviewMessage } from "./feed.js";

const appId = "app-vercel-design-eng";
function setup() {
  const handle = openTestDatabase();
  onTestFinished(handle.close);
  const { db, sqlite } = handle;
  seedTestScenario(db, sqlite, "manual-review");
  const bus = new EventBus();
  const updates: SseEvent[] = [];
  bus.subscribe((e) => updates.push(e));
  return {
    db,
    bus,
    updates,
    feed: () => gmailFeed(db),
    status: () => db.select().from(applications).where(eq(applications.id, appId)).get()?.status,
    receive: (messageId: string, category: GmailCategory, when = "2026-12-01") =>
      ingest(db, bus, accountKey(db), [
        {
          messageId,
          threadId: "777",
          receivedAt: new Date(when),
          sender: "jobs@greenhouse-mail.io",
          subject: "Vercel Design Engineer",
          snippet: "Application update",
          applicationId: appId,
          category,
        },
      ]),
  };
}

it("replays corrections in mail order without duplicating an imported message", () => {
  const { db, bus, receive, status, feed, updates } = setup();
  receive("2", "interview");
  receive("2", "interview");
  expect(status()).toBe("interviewing");
  expect(feed().messages).toHaveLength(1);
  expect(updates.filter((e) => e.type === "application.updated")).toHaveLength(1);
  const interview = GmailMessageSchema.parse(feed().messages[0]);
  receive("1", "assessment", "2026-11-01");
  expect(status()).toBe("interviewing");
  expect(reviewMessage(db, bus, interview.id, { action: "dismiss" })).toBe(true);
  expect(status()).toBe("screening");
  expect(feed().messages).toHaveLength(2);
  expect(feed().messages.find((m) => m.id === interview.id)).toMatchObject({ hidden: true });
  expect(db.select().from(gmailEvents).all()).toHaveLength(3);
  expect(reviewMessage(db, bus, interview.id, { action: "dismiss" })).toBe(false);
  expect(reviewMessage(db, bus, interview.id, { action: "restore" })).toBe(true);
  expect(status()).toBe("interviewing");
  expect(feed().messages.find((m) => m.id === interview.id)).toMatchObject({
    hidden: false,
    applicationId: appId,
    category: "interview",
  });
  expect(reviewMessage(db, bus, interview.id, { action: "restore" })).toBe(false);
});

it("automatically marks a matched rejection as rejected and preserves independent stage changes", () => {
  const { db, bus, receive, status, feed } = setup();
  receive("3", "rejection");
  const rejection = GmailMessageSchema.parse(feed().messages[0]);
  expect(status()).toBe("rejected");
  expect(
    reviewMessage(db, bus, rejection.id, {
      action: "link",
      applicationId: "missing",
      category: "rejection",
    }),
  ).toBe(false);
  expect(
    reviewMessage(db, bus, rejection.id, {
      action: "link",
      applicationId: null,
      category: "rejection",
    }),
  ).toBe(true);
  expect(status()).toBe("submitted");
  reviewMessage(db, bus, rejection.id, {
    action: "link",
    applicationId: appId,
    category: "rejection",
  });
  expect(status()).toBe("rejected");
  db.update(applications).set({ status: "withdrawn" }).where(eq(applications.id, appId)).run();
  reviewMessage(db, bus, rejection.id, { action: "dismiss" });
  expect(status()).toBe("withdrawn");
});

it("keeps mail from before submission unlinked and omits internal IDs", () => {
  const { receive, status, feed } = setup();
  receive("4", "interview", "2026-01-01");
  expect(feed().messages[0]).toMatchObject({ applicationId: null });
  expect(feed().messages[0]).not.toHaveProperty("account");
  expect(feed().messages[0]).not.toHaveProperty("messageId");
  expect(status()).toBe("submitted");
});

it("links a confirmation up to one minute early without advancing the application", () => {
  const { receive, status, feed } = setup();
  receive("1", "confirmation", "2026-04-15T18:54:00Z");
  receive("2", "confirmation", "2026-04-15T18:53:59Z");
  receive("3", "interview", "2026-04-15T18:54:59Z");
  expect(feed().messages.map((m) => m.applicationId)).toEqual([null, appId, null]);
  expect(status()).toBe("submitted");
});

it("reclassifies previously stored confirmations and unknown review mail into interviews without overriding user reviews", () => {
  const { db, bus, status, feed, updates } = setup();
  const account = accountKey(db);

  ingest(db, bus, account, [
    {
      messageId: "1001",
      threadId: "2001",
      receivedAt: new Date("2026-12-30T20:42:03Z"),
      sender: "Christina <christina@vercel.com>",
      subject: "Next Steps at Vercel - Design Engineer",
      snippet:
        "Thank you for your interest! We would like to invite you for an initial 30-minute Zoom interview with me.",
      applicationId: appId,
      category: "confirmation",
    },
    {
      messageId: "1002",
      threadId: "2002",
      receivedAt: new Date("2026-12-31T06:27:50Z"),
      sender: "Kelley <kelley@vercel.com>",
      subject: "Confirmed: Interview(s) with Vercel | Design Engineer",
      snippet: "We are happy to confirm your interview schedule.",
      applicationId: appId,
      category: "unknown",
    },
    {
      messageId: "1003",
      threadId: "2003",
      receivedAt: new Date("2026-12-31T06:28:00Z"),
      sender: "Recruiter <recruiter@vercel.com>",
      subject: "Confirmed: Interview(s) with Vercel | Design Engineer",
      snippet: "We are happy to confirm your interview schedule.",
      applicationId: appId,
      category: "unknown",
    },
  ]);

  const manualMsg = feed().messages.find((m) => m.receivedAt === "2026-12-31T06:28:00.000Z");
  if (!manualMsg) throw new Error("expected manual message");
  expect(
    reviewMessage(db, bus, manualMsg.id, {
      action: "link",
      applicationId: appId,
      category: "confirmation",
    }),
  ).toBe(true);
  expect(status()).toBe("submitted");

  const upgraded = reclassifyStoredMessages(db, bus, account);
  expect(upgraded).toBe(2);
  expect(status()).toBe("interviewing");
  expect(
    updates.some(
      (e) =>
        e.type === "application.updated" &&
        e.applicationId === appId &&
        e.status === "interviewing",
    ),
  ).toBe(true);
  expect(feed().messages.find((m) => m.id === manualMsg.id)?.category).toBe("confirmation");

  expect(reclassifyStoredMessages(db, bus, account)).toBe(0);
});
