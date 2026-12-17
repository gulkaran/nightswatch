import { createHash } from "node:crypto";
import {
  LinqPairingCodeResponseSchema,
  NotificationsResponseSchema,
  SettingsResponseSchema,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { expect, it, onTestFinished, vi } from "vitest";
import { history } from "../assistant/history.js";
import { loadConfig } from "../config.js";
import { searchJobs } from "../db/queries.js";
import { applications, jobPostings, linqPairingCodes } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { type Incoming, accountKey, ingest } from "../gmail/feed.js";
import { createApp } from "../http/app.js";
import { createNotificationService, recentNotifications } from "../notifications/service.js";
import { type CliCommandSpec, createCliProviderRunner } from "../providers/index.js";
import { getAppSettings, patchAppSettings, upsertStageModelRoute } from "../settings/index.js";
import { eventReader } from "./listener.js";
import { createLinqService } from "./service.js";

const line = "+12025550101";
const sender = "+12025550102";
const chat = { channel: "linq", chatId: "private" } as const;
const inbound = { line, sender, id: "inbound", chatId: chat.chatId, text: "what role was that?" };
const appId = "app-vercel-design-eng";
function setup() {
  const handle = openTestDatabase();
  const { db, sqlite } = handle;
  seedTestScenario(db, sqlite, "manual-review");
  const bus = new EventBus();
  const sent: string[] = [];
  let uploaded = "";
  const request = vi.fn<typeof fetch>(async (url, init) => {
    const path = String(url);
    if (path === "https://upload.example/card") {
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
      expect(init?.method).toBe("PUT");
      uploaded = String(init?.body);
      return new Response(null, { status: 200 });
    }
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-key");
    if (path.endsWith("/phone_numbers"))
      return Response.json({
        phone_numbers: [{ phone_number: line, line_status: "ACTIVE", line_type: "iMessage" }],
      });
    if (path.endsWith("/attachments"))
      return Response.json({
        attachment_id: "vcf",
        upload_url: "https://upload.example/card",
        required_headers: { "Content-Type": "text/vcard" },
      });
    if (path.endsWith("/typing")) return new Response(null, { status: 204 });
    expect(path).toMatch(/chats\/private\/messages$/);
    sent.push(String(init?.body));
    return Response.json({
      chat_id: "private",
      message: { id: "sent", delivery_status: "queued" },
    });
  });
  const calls: CliCommandSpec[] = [];
  const outputs: unknown[] = [];
  const runner = createCliProviderRunner({
    executor: async (spec) => {
      calls.push(spec);
      return {
        exitCode: 0,
        durationMs: 1,
        timedOut: false,
        stderr: "",
        stdout: JSON.stringify({
          type: "item.completed",
          item: {
            type: "agent_message",
            text: JSON.stringify(
              outputs.shift() ?? { tool: "reply", text: "Design Engineer at Vercel" },
            ),
          },
        }),
      };
    },
  });
  const stop = vi.fn(async () => {});
  const listen = vi.fn(() => stop);
  const service = createLinqService(db, bus, { request, runner, listen });
  const alerts = createNotificationService(db, service.delivery);
  onTestFinished(async () => {
    await alerts.stop();
    await service.stop();
    handle.close();
  });
  async function configure() {
    patchAppSettings(db, { connections: { linq: { enabled: true, recipientHandle: sender } } });
    service.saveKey("test-key");
    await service.test();
  }
  async function pair() {
    await configure();
    const { code } = LinqPairingCodeResponseSchema.parse(service.pairingCode());
    await service.receive({ ...inbound, text: code });
  }
  function mail(messageId: string, category: Incoming["category"]) {
    ingest(db, bus, accountKey(db), [
      {
        messageId,
        threadId: "7",
        sender: "Recruiting",
        subject: "Status",
        snippet: "An update",
        receivedAt: new Date("2026-12-01"),
        applicationId: appId,
        category,
      },
    ]);
  }
  return {
    db,
    sqlite,
    bus,
    service,
    alerts,
    request,
    sent,
    outputs,
    calls,
    configure,
    pair,
    mail,
    listen,
    stop,
    uploaded: () => uploaded,
  };
}

it("parses CLI pretty JSON amid noise, ignoring groups, outbound and malformed events", () => {
  const receive = vi.fn();
  const read = eventReader(receive);
  const data = {
    id: "inbound",
    direction: "inbound",
    service: "iMessage",
    chat: {
      id: "private",
      is_group: false,
      owner_handle: { handle: "+1 (202) 555-0101", is_me: true },
    },
    sender_handle: { handle: "+1 202.555.0102", is_me: false },
    parts: [{ type: "text", value: inbound.text }],
  };
  const event = { event_type: "message.received", data };
  read("Listening for events...");
  read("{bad json}");
  read(JSON.stringify({ ...event, data: { ...data, service: "SMS" } }));
  read(JSON.stringify({ ...event, data: { ...data, chat: { ...data.chat, is_group: true } } }));
  read(JSON.stringify({ ...event, data: { ...data, direction: "outbound" } }));
  read(JSON.stringify({ ...event, event_type: "message.sent" }));
  JSON.stringify(event, null, 2).split("\n").forEach(read);
  expect(receive.mock.calls).toEqual([[inbound]]);
});

it("keeps the paired line when other Linq entries are unavailable or malformed", async () => {
  const { service, pair, request } = setup();
  await pair();
  request.mockResolvedValueOnce(
    Response.json({
      phone_numbers: [
        { line_status: "INACTIVE" },
        { line_status: "ACTIVE", line_type: "iMessage", phone_number: "invalid" },
        { line_status: "ACTIVE", line_type: "iMessage", phone_number: sender },
        { line_status: "ACTIVE", line_type: "iMessage", phone_number: "+1 (202) 555‑0101" },
      ],
    }),
  );
  expect(await service.test()).toMatchObject({
    status: "connected",
    senderPhoneNumber: line,
    chatId: chat.chatId,
  });
});

it("binds a single active code to the configured private chat, uploads Raven and rejects other senders, lines, chats and replays", async () => {
  const { db, service, configure, sent, calls, uploaded, stop, listen } = setup();
  service.start();
  expect(listen).not.toHaveBeenCalled();
  await configure();
  expect(listen).toHaveBeenCalledOnce();
  const issue = () => LinqPairingCodeResponseSchema.parse(service.pairingCode()).code;
  const expired = issue();
  db.update(linqPairingCodes)
    .set({ expiresAt: new Date(0).toISOString() })
    .run();
  await service.receive({ ...inbound, text: expired });
  const old = issue();
  const code = issue();
  expect(db.select().from(linqPairingCodes).get()?.hash).toBe(
    createHash("sha256").update(code).digest("hex"),
  );
  await service.receive({ ...inbound, text: old });
  await service.receive({ ...inbound, text: code, sender: line });
  await service.receive({ ...inbound, text: code, line: sender });
  expect(sent).toHaveLength(0);
  await service.receive({ ...inbound, text: code.toLowerCase().replace("-", " – ") });
  expect(db.select().from(linqPairingCodes).get()).toBeUndefined();
  expect(uploaded()).toContain("FN:Raven\r\n");
  expect(uploaded()).toContain("PHOTO;ENCODING=b;TYPE=PNG:iVBOR");
  expect(uploaded()).toContain(`TEL;TYPE=CELL:${line}`);
  expect(sent[0]).toContain('"attachment_id":"vcf"');
  expect(service.pairingCode()).toBeNull();
  await service.receive({ ...inbound, text: code });
  await service.receive({ ...inbound, chatId: "other" });
  await service.receive({ ...inbound, sender: line });
  patchAppSettings(db, { connections: { linq: { assistantEnabled: false } } });
  await service.receive(inbound);
  expect(calls).toHaveLength(0);
  expect(sent).toHaveLength(1);
  service.saveKey(null);
  expect(stop).toHaveBeenCalledOnce();
  expect(getAppSettings(db).connections.linq.chatId).toBeNull();
});

it("queues committed Gmail events once, honors preferences and includes sent alerts in the next turn", async () => {
  const { db, mail, pair, service, alerts, sent, calls } = setup();
  await pair();
  mail("1", "interview");
  mail("1", "interview");
  mail("2", "rejection");
  mail("3", "unknown");
  mail("4", "confirmation");
  expect(calls).toHaveLength(0);
  await Promise.all([alerts.drain(), alerts.drain()]);
  expect(sent).toHaveLength(2);
  const rows = recentNotifications(db).notifications;
  expect(rows).toHaveLength(3);
  expect(rows.find((r) => r.dedupeKey === "gmail:1")).toMatchObject({
    kind: "gmail.interview",
    status: "sent",
    applicationId: appId,
  });
  expect(rows.filter((r) => r.status === "skipped")).toHaveLength(2);
  expect(sent[1]).toContain("Vercel");
  expect(sent[1]).toContain("Recruiting");
  await service.receive(inbound);
  await service.receive(inbound);
  expect(calls).toHaveLength(1);
  expect(calls[0]?.stdin).toContain("Interview · Vercel");
  expect(calls[0]?.stdin).toContain(inbound.text);
  expect(history(db, chat).map((m) => m.role)).toEqual([
    "assistant",
    "assistant",
    "user",
    "assistant",
  ]);
  expect(history(db, { ...chat, chatId: "other" })).toEqual([]);
});

it("notifies on entry only, contains send failures and skips stale deliveries after unpairing", async () => {
  const { db, mail, pair, service, alerts, request } = setup();
  await pair();
  const set = () =>
    db
      .update(applications)
      .set({
        status: "needs_input",
        needsInputReason: "blocker_captcha",
        updatedAt: new Date().toISOString(),
      })
      .where(eq(applications.id, appId))
      .run();
  set();
  set();
  request.mockRejectedValueOnce(new Error("sensitive diagnostic"));
  await alerts.drain();
  expect(recentNotifications(db).notifications).toMatchObject([
    { kind: "application.needs_input", status: "failed", error: "Delivery failed" },
  ]);
  mail("other", "assessment");
  patchAppSettings(db, { connections: { linq: { enabled: false } } });
  await alerts.drain();
  expect(
    recentNotifications(db).notifications.find((n) => n.kind === "gmail.assessment")?.status,
  ).toBe("skipped");
});

it("uses the routed CLI to search the last hour by score and remember numbered results", async () => {
  const { db, outputs, calls, pair, service } = setup();
  await pair();
  const template = db.select().from(jobPostings).get();
  if (!template) throw new Error("Missing posting");
  for (let i = 0; i < 8; i++) {
    const id = `test-${i}`;
    db.insert(jobPostings)
      .values({
        ...template,
        id,
        externalId: id,
        title: i % 2 ? "Engineer" : "Designer",
        filterVerdict: "passed",
        closedAt: null,
        dismissedAt: null,
        baselined: false,
        remotePolicy: "remote",
        location: "Toronto",
        discoveredAt: new Date(Date.now() - i * 600000).toISOString(),
      })
      .run();
  }
  const query = {
    tool: "searchJobs",
    discoveredWithinMinutes: 60,
    sortBy: "matchScore",
    limit: 5,
  } as const;
  const matches = searchJobs(db, query);
  expect(matches).toHaveLength(5);
  expect(matches.map((r) => r.matchScore)).toEqual(
    matches.map((r) => r.matchScore).sort((a, b) => b - a),
  );
  expect(matches.some((r) => r.postingId === "test-7")).toBe(false);
  expect(searchJobs(db, { ...query, remote: false })).toEqual([]);
  expect(searchJobs(db, { ...query, location: "ottawa" })).toEqual([]);
  expect(searchJobs(db, { ...query, sortBy: "recent" })[0]?.postingId).toBe("test-0");
  upsertStageModelRoute(db, "assistant", {
    provider: "codex",
    model: "test-model",
    thinkingLevel: "low",
  });
  outputs.push(query, { tool: "reply", text: "1. Engineer\n2. Designer" });
  await service.receive({ ...inbound, id: "first", text: "Top 5 in the last hour?" });
  expect(calls[0]?.args).toContain("test-model");
  expect(calls[1]?.stdin).toContain(JSON.stringify(matches));
  await service.receive({ ...inbound, text: "Send me #2" });
  expect(calls[2]?.stdin).toContain(JSON.stringify(matches));
});

it("protects server-owned settings, tests the saved key and exposes pairing, vCard and notification endpoints", async () => {
  const { db, sqlite, bus, request, service, mail, alerts } = setup();
  const app = createApp({
    db,
    sqlite,
    eventBus: bus,
    config: loadConfig({ NIGHTSWATCH_DB_PATH: ":memory:" }),
    fetchImpl: request,
  });
  try {
    const api = (path: string, method = "GET", body?: unknown) =>
      app.request(`/api/${path}`, {
        method,
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      });
    const post = (path: string) => api(`connections/linq/${path}`, "POST");
    expect((await post("test")).status).toBe(409);
    const key = await api("connections/secrets/linq_api_key", "PUT", { value: "test-key" });
    expect(await key.text()).not.toContain("test-key");
    await api("settings", "PATCH", {
      connections: {
        linq: { enabled: true, chatId: "forged", pairedAt: new Date().toISOString() },
      },
      notifications: { gmailRejection: true },
    });
    expect((await post("send-test")).status).toBe(409);
    expect(await (await post("test")).json()).toMatchObject({
      ok: true,
      linq: { senderPhoneNumber: line, chatId: null },
    });
    const res = await post("pairing-code");
    expect(res.status).toBe(201);
    const { code, expiresAt } = LinqPairingCodeResponseSchema.parse(await res.json());
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(590000);
    const card = await api("connections/linq/raven.vcf");
    expect(card.headers.get("content-type")).toContain("text/vcard");
    expect(await card.text()).toContain("ORG:Nightswatch");
    await service.receive({ ...inbound, text: code });
    const recipient = (recipientHandle: string) =>
      api("settings", "PATCH", { connections: { linq: { recipientHandle } } });
    expect((await recipient("()-")).status).toBe(400);
    expect((await recipient("+1 (202) 555.0102")).status).toBe(200);
    expect((await post("send-test")).status).toBe(200);
    const raw = await (await api("settings")).text();
    expect(raw).not.toContain("test-key");
    expect(raw).not.toContain(code);
    const settings = SettingsResponseSchema.parse(JSON.parse(raw));
    expect(settings.connectionSecrets.linq_api_key).toBe(true);
    expect(settings.settings.notifications).toMatchObject({
      gmailInterview: true,
      gmailRejection: true,
      gmailNeedsReview: false,
    });
    mail("1", "rejection");
    await alerts.drain();
    expect(
      NotificationsResponseSchema.parse(await (await api("notifications")).json()).notifications,
    ).toMatchObject([{ kind: "gmail.rejection", status: "sent" }]);
  } finally {
    await app.scheduler.stop();
  }
});

it("revokes the old pairing on rotation and never forwards a pending offer to a new chat", async () => {
  const { db, mail, service, pair, alerts, sent } = setup();
  await pair();
  mail("offer", "offer");
  expect(recentNotifications(db).notifications[0]?.status).toBe("pending");
  service.saveKey("replacement");
  expect(getAppSettings(db).connections.linq).toMatchObject({
    senderPhoneNumber: null,
    chatId: null,
    pairedAt: null,
  });
  expect(service.pairingCode()).toBeNull();
  await service.receive(inbound);
  await alerts.drain();
  expect(sent).toHaveLength(1);
  expect(recentNotifications(db).notifications[0]?.status).toBe("skipped");
});
