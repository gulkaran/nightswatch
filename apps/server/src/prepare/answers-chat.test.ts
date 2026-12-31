import {
  AnswersChatResponseSchema,
  ApplicationDetailSchema,
  type SseEvent,
} from "@nightswatch/shared";
import { afterEach, describe, expect, it } from "vitest";
import { listAnswersChatTurns } from "../db/answers-chat-repo.js";
import type { DatabaseHandle } from "../db/client.js";
import { listApplicationFields, upsertFormFields } from "../db/fields-repo.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createApp } from "../http/app.js";
import type { StructuredProviderRunner } from "../providers/index.js";

const handles: DatabaseHandle[] = [];

afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.close();
  }
});

function createHarness(
  runStructured: StructuredProviderRunner["runStructured"],
  scenario: "manual-review" | "ready-to-submit" = "manual-review",
) {
  const handle = openTestDatabase();
  handles.push(handle);
  seedTestScenario(handle.db, handle.sqlite, scenario);
  const eventBus = new EventBus();
  const events: SseEvent[] = [];
  eventBus.subscribe((event) => events.push(event));

  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    eventBus,
    config: {
      host: "127.0.0.1",
      port: 0,
      dataDir: "/tmp/nw-test-answers-chat",
      dbPath: "/tmp/nw-test-answers-chat/nightswatch.sqlite",
      checkpointsDir: "/tmp/nw-test-answers-chat/checkpoints",
      auth: { mode: "local" },
      webDistDir: "/tmp/nw-test-web-dist",
      extensionId: null,
      submitUrlRewrites: [],
    },
    structuredRunner: { runStructured },
  });

  return { app, db: handle.db, events };
}

describe("POST /api/applications/:id/answers/chat", () => {
  it("edits answers, persists the turn, emits progress and application.updated SSE events", async () => {
    const { app, db, events } = createHarness(async ({ schema }) => ({
      provider: "claude",
      model: "claude-sonnet-4-6",
      durationMs: 120,
      retries: 0,
      rawOutput: "{}",
      data: schema.parse({
        reply: "Tightened the motivation answer and set relocation to Yes.",
        edits: [
          {
            key: "why_ramp",
            value: {
              kind: "text",
              text: "I build fast financial workflows and want to scale Ramp's spend platform.",
            },
          },
          {
            key: "relocate",
            value: { kind: "boolean", value: true },
          },
        ],
      }),
    }));

    const appId = "app-ramp-senior-fe";
    const now = new Date().toISOString();
    upsertFormFields(
      db,
      appId,
      [
        {
          key: "why_ramp",
          label: "Why Ramp?",
          kind: "textarea",
          required: true,
          source: "api",
          options: null,
        },
        {
          key: "relocate",
          label: "Willing to relocate?",
          kind: "boolean",
          required: true,
          source: "api",
          options: null,
        },
      ],
      { replace: true, now },
    );

    const before = ApplicationDetailSchema.parse(
      await (await app.request(`/api/applications/${appId}`)).json(),
    );
    expect(before.answersChatTurns).toEqual([]);

    const res = await app.request(`/api/applications/${appId}/answers/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "Make Why Ramp concise and answer Yes to relocation.",
        expectedUpdatedAt: before.application.updatedAt,
      }),
    });
    expect(res.status).toBe(200);
    const body = AnswersChatResponseSchema.parse(await res.json());
    expect(body.turn.reply).toBe("Tightened the motivation answer and set relocation to Yes.");
    expect(body.turn.changes).toHaveLength(2);
    expect(body.turn.changes.map((c) => c.fieldKey)).toEqual(["why_ramp", "relocate"]);

    const persisted = new Map(
      listApplicationFields(db, appId).map((entry) => [entry.field.key, entry.answer]),
    );
    expect(persisted.get("why_ramp")).toEqual({
      status: "ready",
      origin: "ai",
      value: {
        kind: "text",
        text: "I build fast financial workflows and want to scale Ramp's spend platform.",
      },
    });
    expect(persisted.get("relocate")).toEqual({
      status: "ready",
      origin: "ai",
      value: { kind: "boolean", value: true },
    });

    const turns = listAnswersChatTurns(db, appId);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.id).toBe(body.turn.id);

    const progressPhases = events
      .filter((e) => e.type === "answers_chat.progress" && e.applicationId === appId)
      .map((e) => (e.type === "answers_chat.progress" ? e.phase : null));
    expect(progressPhases).toEqual(["selecting_evidence", "editing", "saving"]);
    expect(events.some((e) => e.type === "application.updated" && e.applicationId === appId)).toBe(
      true,
    );

    const after = ApplicationDetailSchema.parse(
      await (await app.request(`/api/applications/${appId}`)).json(),
    );
    expect(after.answersChatTurns).toHaveLength(1);
    expect(after.application.updatedAt).toBe(body.updatedAt);
  });

  it("restricts edits to targetFieldKey when a single field is targeted", async () => {
    const { app, db } = createHarness(async ({ schema }) => ({
      provider: "codex",
      model: "gpt-5.3-codex",
      durationMs: 90,
      retries: 0,
      rawOutput: "{}",
      data: schema.parse({
        reply: "Updated only the targeted question.",
        edits: [
          { key: "why_ramp", value: { kind: "text", text: "Targeted rewrite." } },
          { key: "other_note", value: { kind: "text", text: "Should be ignored." } },
        ],
      }),
    }));

    const appId = "app-ramp-senior-fe";
    const now = new Date().toISOString();
    upsertFormFields(
      db,
      appId,
      [
        {
          key: "why_ramp",
          label: "Why Ramp?",
          kind: "textarea",
          required: true,
          source: "api",
          options: null,
        },
        {
          key: "other_note",
          label: "Anything else?",
          kind: "textarea",
          required: false,
          source: "api",
          options: null,
        },
      ],
      { replace: true, now },
    );
    const before = ApplicationDetailSchema.parse(
      await (await app.request(`/api/applications/${appId}`)).json(),
    );

    const res = await app.request(`/api/applications/${appId}/answers/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "Rewrite concisely.",
        targetFieldKey: "why_ramp",
        expectedUpdatedAt: before.application.updatedAt,
      }),
    });
    expect(res.status).toBe(200);
    const body = AnswersChatResponseSchema.parse(await res.json());
    expect(body.turn.targetFieldKey).toBe("why_ramp");
    expect(body.turn.changes.map((c) => c.fieldKey)).toEqual(["why_ramp"]);

    const fields = new Map(body.fields.map((entry) => [entry.field.key, entry.answer]));
    expect(fields.get("why_ramp")?.value).toEqual({ kind: "text", text: "Targeted rewrite." });
    expect(fields.get("other_note")?.value).toBeNull();
  });

  it("refuses read-only apps, stale expectedUpdatedAt, and private/file target fields", async () => {
    const { app, db } = createHarness(async ({ schema }) => ({
      provider: "claude",
      model: "claude-sonnet-4-6",
      durationMs: 10,
      retries: 0,
      rawOutput: "{}",
      data: schema.parse({ reply: "No-op", edits: [] }),
    }));

    const readOnlyRes = await app.request("/api/applications/app-vercel-design-eng/answers/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "Shorten this",
        expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
      }),
    });
    expect(readOnlyRes.status).toBe(409);

    const appId = "app-ramp-senior-fe";
    const now = new Date().toISOString();
    upsertFormFields(
      db,
      appId,
      [
        {
          key: "resume",
          label: "Resume",
          kind: "file",
          required: true,
          source: "api",
          options: null,
        },
        {
          key: "ssn",
          label: "Social Security Number",
          kind: "text",
          required: false,
          source: "api",
          options: null,
        },
      ],
      { replace: true, now },
    );
    const detail = ApplicationDetailSchema.parse(
      await (await app.request(`/api/applications/${appId}`)).json(),
    );

    const staleRes = await app.request(`/api/applications/${appId}/answers/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "Edit",
        expectedUpdatedAt: "2020-01-01T00:00:00.000Z",
      }),
    });
    expect(staleRes.status).toBe(409);
    expect(await staleRes.json()).toMatchObject({ code: "stale" });

    const fileRes = await app.request(`/api/applications/${appId}/answers/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "Edit resume",
        targetFieldKey: "resume",
        expectedUpdatedAt: detail.application.updatedAt,
      }),
    });
    expect(fileRes.status).toBe(400);

    const ssnRes = await app.request(`/api/applications/${appId}/answers/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        instruction: "Fill SSN",
        targetFieldKey: "ssn",
        expectedUpdatedAt: detail.application.updatedAt,
      }),
    });
    expect(ssnRes.status).toBe(400);
  });
});
