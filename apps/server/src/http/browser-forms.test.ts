import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ApplicationDetailSchema,
  BrowserApplicationContextSchema,
  DraftPageFieldsResponseSchema,
  FieldChatResponseSchema,
  type FillReport,
  type FormField,
  MarkSubmittedResponseSchema,
  ResolveProfileResponseSchema,
  ReviseFieldResponseSchema,
  type SseEvent,
  UnsubmitExtensionApplicationResponseSchema,
  fieldKeyForShape,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../config.js";
import { tailoredResumes } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createMobilePairingCode, pairMobileDevice } from "../mobile/pairing.js";
import type { ProviderRunRequest, StructuredProviderRunner } from "../providers/index.js";
import { buildTestPdf } from "../resume/test-pdf.js";
import { createApp } from "./app.js";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function createHarness(options: { auth?: ServerConfig["auth"] } = {}) {
  const handle = openTestDatabase();
  seedTestScenario(handle.db, handle.sqlite, "manual-review");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-browser-api-test-"));
  cleanups.push(() => {
    handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const structuredRunner: StructuredProviderRunner = {
    async runStructured<T>(request: ProviderRunRequest<T>) {
      if (request.userPrompt.includes("## Revision")) {
        return {
          data: request.schema.parse({ text: "Tighter revised response." }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      if (request.userPrompt.includes("## Draft answers to humanize")) {
        const keys = [...request.userPrompt.matchAll(/### key ("(?:[^"\\]|\\.)*")/g)].map(
          (m) => JSON.parse(m[1] as string) as string,
        );
        return {
          data: request.schema.parse({
            answers: keys.map((key) => ({ key, text: "Built reliable systems at scale." })),
          }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      if (request.userPrompt.includes("## Questions to write")) {
        const keys = [...request.userPrompt.matchAll(/^- key ("(?:[^"\\]|\\.)*"):/gm)].map(
          (m) => JSON.parse(m[1] as string) as string,
        );
        return {
          data: request.schema.parse({
            answers: keys.map((key) => ({ key, text: "Built reliable systems at scale." })),
          }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      if (!request.userPrompt.includes("## Application form")) {
        return {
          data: request.schema.parse({ brief: "- Builds distributed systems." }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      const keys = [
        ...request.userPrompt.matchAll(/^- key ("(?:[^"\\]|\\.)*"):[^\n]*\n {2}TO DRAFT/gm),
      ].map((m) => JSON.parse(m[1] as string) as string);
      return {
        data: request.schema.parse({
          answers: keys.map((key) => ({
            key,
            answer: "value",
            kind: "text",
            text: "Built reliable systems at scale.",
          })),
        }),
        provider: request.provider,
        model: request.model ?? null,
        durationMs: 1,
        retries: 0,
        rawOutput: "",
      };
    },
  };

  const events: SseEvent[] = [];
  const eventBus = new EventBus();
  eventBus.subscribe((event) => events.push(event));

  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 3000,
    dataDir,
    dbPath: ":memory:",
    checkpointsDir: path.join(dataDir, "checkpoints"),
    webDistDir: path.join(dataDir, "web-dist"),
    auth: options.auth ?? { mode: "local" },
    extensionId: null,
    submitUrlRewrites: [],
  };

  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus,
    startScheduler: false,
    structuredRunner,
    providerWhichImpl: () => null,
  });
  cleanups.push(() => app.drainQueues());

  const pairMobile = () => {
    const { code } = createMobilePairingCode(handle.db);
    const paired = pairMobileDevice(handle.db, {
      code,
      deviceName: "iPhone 16 Pro",
      platform: "ios",
    });
    if (!paired) throw new Error("Failed to pair test mobile device");
    return paired.token;
  };

  const writeResumePdf = (applicationId: string) => {
    const rel = path.join("resumes", applicationId, "Alex-Chen-Resume.pdf");
    const abs = path.join(dataDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buildTestPdf([[{ x: 72, y: 720, text: "Alex Chen" }]]));
    handle.db
      .update(tailoredResumes)
      .set({ pdfPath: rel })
      .where(eq(tailoredResumes.applicationId, applicationId))
      .run();
  };

  return { app, events, pairMobile, writeResumePdf };
}

function pageField(label: string, kind: "text" | "textarea" = "text"): FormField {
  const shape = { label, kind, options: null } as const;
  return {
    ...shape,
    key: fieldKeyForShape(shape),
    required: true,
    source: "page",
  };
}

describe("in-app browser form API", () => {
  it("serves application context with resume URL and profile in local mode", async () => {
    const { app, writeResumePdf } = createHarness();
    writeResumePdf("app-acme-senior-swe");

    const res = await app.request("/api/applications/app-acme-senior-swe/browser/context");
    expect(res.status).toBe(200);
    const context = BrowserApplicationContextSchema.parse(await res.json());
    expect(context.application.id).toBe("app-acme-senior-swe");
    expect(context.source).toBe("workday");
    expect(context.resumeUrl).toBe("/api/applications/app-acme-senior-swe/resume.pdf");
    expect(context.application.resumePath).toBe("/api/applications/app-acme-senior-swe/resume.pdf");
    expect(context.resumeFileName).toMatch(/\.pdf$/);
    expect(context.profile?.email).toBeTruthy();

    const missing = await app.request("/api/applications/does-not-exist/browser/context");
    expect(missing.status).toBe(404);
  });

  it("enforces token auth and accepts paired iOS bearer tokens", async () => {
    const { app, pairMobile } = createHarness({
      auth: { mode: "token", token: "secret-instance-token" },
    });

    const denied = await app.request("/api/applications/app-acme-senior-swe/browser/context");
    expect(denied.status).toBe(401);

    const mobileToken = pairMobile();
    const allowed = await app.request("/api/applications/app-acme-senior-swe/browser/context", {
      headers: { Authorization: `Bearer ${mobileToken}` },
    });
    expect(allowed.status).toBe(200);
    const context = BrowserApplicationContextSchema.parse(await allowed.json());
    expect(context.application.id).toBe("app-acme-senior-swe");
  });

  it("resolves profile fields, drafts custom questions, revises text, and records submission", async () => {
    const { app, events } = createHarness();
    const emailField = pageField("Email");
    const essayField = pageField("Why do you want to join Acme?", "textarea");

    const resolvedRes = await app.request(
      "/api/applications/app-acme-senior-swe/browser/resolve-profile",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: [emailField, essayField] }),
      },
    );
    expect(resolvedRes.status).toBe(200);
    const resolved = ResolveProfileResponseSchema.parse(await resolvedRes.json());
    expect(resolved.fields).toHaveLength(2);
    expect(resolved.pendingAiKeys).toEqual([essayField.key]);

    const draftRes = await app.request("/api/applications/app-acme-senior-swe/browser/draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: [essayField] }),
    });
    expect(draftRes.status).toBe(200);
    const drafted = DraftPageFieldsResponseSchema.parse(await draftRes.json());
    expect(drafted.fields[0]?.answer.status).toBe("ready");

    const reviseRes = await app.request(
      `/api/applications/app-acme-senior-swe/browser/fields/${encodeURIComponent(essayField.key)}/revise`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instruction: "Make it shorter",
          currentText: "Built reliable systems at scale.",
        }),
      },
    );
    expect(reviseRes.status).toBe(200);
    const revised = ReviseFieldResponseSchema.parse(await reviseRes.json());
    expect(revised.text).toBe("Tighter revised response.");
    expect(revised.messages).toHaveLength(2);

    const chatRes = await app.request(
      `/api/applications/app-acme-senior-swe/browser/fields/${encodeURIComponent(essayField.key)}/chat`,
    );
    expect(chatRes.status).toBe(200);
    expect(FieldChatResponseSchema.parse(await chatRes.json()).messages).toHaveLength(2);

    const report: FillReport = {
      frameUrl: "https://acme.wd5.myworkdayjobs.com/apply",
      passes: 1,
      stable: true,
      fields: [
        {
          field: essayField,
          status: "verified",
          expected: { kind: "text", text: "Tighter revised response." },
          observed: { kind: "text", text: "Tighter revised response." },
          detail: null,
        },
      ],
    };

    const submitRes = await app.request("/api/applications/app-acme-senior-swe/browser/submitted", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reports: [report],
        confirmationUrl: "https://acme.wd5.myworkdayjobs.com/apply/confirmation",
      }),
    });
    expect(submitRes.status).toBe(200);
    const submitted = MarkSubmittedResponseSchema.parse(await submitRes.json());
    expect(submitted.application.status).toBe("submitted");

    const detailRes = await app.request("/api/applications/app-acme-senior-swe");
    const detail = ApplicationDetailSchema.parse(await detailRes.json());
    expect(detail.readOnly).toBe(true);
    expect(
      events.some(
        (event) =>
          event.type === "application.updated" &&
          event.applicationId === "app-acme-senior-swe" &&
          event.status === "submitted",
      ),
    ).toBe(true);

    const draftAfterSubmit = await app.request(
      "/api/applications/app-acme-senior-swe/browser/draft",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: [essayField] }),
      },
    );
    expect(draftAfterSubmit.status).toBe(409);

    const unsubmitRes = await app.request(
      "/api/applications/app-acme-senior-swe/browser/unsubmit",
      { method: "POST" },
    );
    expect(unsubmitRes.status).toBe(200);
    const unsubmitted = UnsubmitExtensionApplicationResponseSchema.parse(await unsubmitRes.json());
    expect(unsubmitted.application.status).toBe("needs_input");
  });
});
