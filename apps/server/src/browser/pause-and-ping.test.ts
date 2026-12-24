import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BrowserApplyRunResponseSchema } from "@nightswatch/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../config.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createApp } from "../http/app.js";
import { createLinqService, extractReplyVerificationCode } from "../linq/service.js";
import type { AgenticProviderRunner } from "../providers/index.js";
import { updateAppSettings } from "../settings/index.js";
import { setConnectionSecret } from "../settings/secrets.js";
import { VerificationCodeBroker } from "../submit/verification-codes.js";
import { createBrowserMcpHandler } from "./browser-mcp.js";
import type { BlockerNotificationPayload } from "./session-hub.js";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

describe("Pause-and-Ping blockers and verification code handoff", () => {
  it("extracts plausible verification codes from Linq replies and ignores years and pairing codes", () => {
    expect(extractReplyVerificationCode("847291")).toBe("847291");
    expect(extractReplyVerificationCode("code: A9B42C")).toBe("A9B42C");
    expect(extractReplyVerificationCode("2026")).toBeNull();
    expect(extractReplyVerificationCode("ABCD-1234")).toBeNull();
    expect(extractReplyVerificationCode("how many interviews do I have")).toBeNull();
  });

  it("pauses on CAPTCHA, pings desktop bridge, updates needs_input reason, and resumes with context", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nw-pause-ping-"));
    cleanups.push(() => {
      handle.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    });

    const seenPrompts: string[] = [];
    let callCount = 0;
    const agenticRunner: AgenticProviderRunner = {
      async runAgentic(req) {
        callCount += 1;
        seenPrompts.push(req.userPrompt);
        const mcp = createBrowserMcpHandler({
          controlUrl: req.mcpServer.env?.NIGHTSWATCH_BROWSER_MCP_URL ?? "",
          controlToken: req.mcpServer.env?.NIGHTSWATCH_BROWSER_MCP_TOKEN ?? "",
        });
        if (callCount === 1) {
          await mcp({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "browser_pause_for_human",
              arguments: { kind: "captcha", detail: "Cloudflare Turnstile challenge" },
            },
          });
          return {
            provider: req.provider,
            model: req.model ?? "mock",
            finalText: "Paused for CAPTCHA.",
            toolTrace: [],
            rawStdout: "",
            rawStderr: "",
            durationMs: 5,
            exitCode: 0,
          };
        }
        return {
          provider: req.provider,
          model: req.model ?? "mock",
          finalText: "Resumed and finished review.",
          toolTrace: [],
          rawStdout: "",
          rawStderr: "",
          durationMs: 5,
          exitCode: 0,
        };
      },
    };

    const config: ServerConfig = {
      host: "127.0.0.1",
      port: 3000,
      dataDir,
      dbPath: ":memory:",
      checkpointsDir: path.join(dataDir, "checkpoints"),
      webDistDir: path.join(dataDir, "web-dist"),
      auth: { mode: "local" },
      extensionId: null,
      submitUrlRewrites: [],
    };
    const app = createApp({
      db: handle.db,
      sqlite: handle.sqlite,
      config,
      eventBus: new EventBus(),
      startScheduler: false,
      agenticRunner,
      providerWhichImpl: () => null,
    });
    cleanups.push(() => app.drainQueues());

    const blockers: BlockerNotificationPayload[] = [];
    const unsub = app.browserHub.subscribe(
      () => {},
      (blocker) => blockers.push(blocker),
    );
    cleanups.push(unsub);

    await app.request("/api/applications/app-discord-data-eng/browser-apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    await app.drainQueues();

    expect(blockers).toHaveLength(1);
    expect(blockers[0]?.kind).toBe("captcha");

    const detail = await (await app.request("/api/applications/app-discord-data-eng")).json();
    expect(detail.application.needsInputReason).toBe("blocker_captcha");

    const resumeRes = await app.request(
      "/api/applications/app-discord-data-eng/browser-apply/resume",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: "Solved Turnstile" }),
      },
    );
    expect(resumeRes.status).toBe(202);
    await app.drainQueues();

    expect(seenPrompts[1]).toContain("Cloudflare Turnstile challenge");
    expect(seenPrompts[1]).toContain("Solved Turnstile");
    const finalRes = await app.request("/api/applications/app-discord-data-eng/browser-apply");
    const { run } = BrowserApplyRunResponseSchema.parse(await finalRes.json());
    expect(run?.status).toBe("completed");
  });

  it("delivers manual submit-code directly into a waiting browser_wait_verification_code tool call", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nw-vc-handoff-"));
    cleanups.push(() => {
      handle.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    });

    let receivedFromMcp: { code?: string; source?: string } = {};
    const agenticRunner: AgenticProviderRunner = {
      async runAgentic(req) {
        const mcp = createBrowserMcpHandler({
          controlUrl: req.mcpServer.env?.NIGHTSWATCH_BROWSER_MCP_URL ?? "",
          controlToken: req.mcpServer.env?.NIGHTSWATCH_BROWSER_MCP_TOKEN ?? "",
        });
        const res = await mcp({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "browser_wait_verification_code",
            arguments: { detail: "Enter the 6-digit Greenhouse security code", timeoutSeconds: 15 },
          },
        });
        receivedFromMcp = JSON.parse(
          (res?.result as { content: { text: string }[] }).content[0]?.text ?? "{}",
        ) as { code?: string; source?: string };
        return {
          provider: req.provider,
          model: req.model ?? "mock",
          finalText: `Entered code ${receivedFromMcp.code}`,
          toolTrace: [],
          rawStdout: "",
          rawStderr: "",
          durationMs: 10,
          exitCode: 0,
        };
      },
    };

    const config: ServerConfig = {
      host: "127.0.0.1",
      port: 3000,
      dataDir,
      dbPath: ":memory:",
      checkpointsDir: path.join(dataDir, "checkpoints"),
      webDistDir: path.join(dataDir, "web-dist"),
      auth: { mode: "local" },
      extensionId: null,
      submitUrlRewrites: [],
    };
    const app = createApp({
      db: handle.db,
      sqlite: handle.sqlite,
      config,
      eventBus: new EventBus(),
      startScheduler: false,
      agenticRunner,
      providerWhichImpl: () => null,
    });
    cleanups.push(() => app.drainQueues());

    let blockerSeen = false;
    const unsub = app.browserHub.subscribe(
      () => {},
      () => {
        blockerSeen = true;
      },
    );
    cleanups.push(unsub);

    await app.request("/api/applications/app-discord-data-eng/browser-apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    for (let i = 0; i < 40 && !blockerSeen; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(blockerSeen).toBe(true);

    const codeRes = await app.request("/api/applications/app-discord-data-eng/submit-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "918273" }),
    });
    expect(codeRes.status).toBe(200);
    await app.drainQueues();

    expect(receivedFromMcp).toEqual({ code: "918273", source: "manual" });
  });

  it("routes a paired Linq iMessage reply directly into VerificationCodeBroker", async () => {
    const handle = openTestDatabase();
    seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
    cleanups.push(() => handle.close());

    setConnectionSecret(handle.db, "linq_api_key", "linq-test-key");
    updateAppSettings(handle.db, {
      connections: {
        linq: {
          enabled: true,
          status: "connected",
          senderPhoneNumber: "+15550001111",
          recipientHandle: "+15550002222",
          chatId: "chat-1",
          pairedAt: new Date().toISOString(),
        },
      },
    });

    const sent: string[] = [];
    const broker = new VerificationCodeBroker();
    const linq = createLinqService(handle.db, new EventBus(), {
      request: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          message?: { parts?: Array<{ value?: string }> };
        };
        const text = body.message?.parts?.[0]?.value ?? "";
        if (text) sent.push(text);
        return new Response(
          JSON.stringify({
            chat_id: "chat-1",
            message: { id: "msg-reply", delivery_status: "sent" },
          }),
          { status: 200 },
        );
      },
      verificationCodes: broker,
      describeApplication: () => ({ company: "Discord", title: "Data Engineer" }),
    });

    const ac = new AbortController();
    const waitPromise = broker.waitForCode("app-discord-data-eng", "run-1", ac.signal);
    await linq.receive({
      id: "in-1",
      chatId: "chat-1",
      line: "+15550001111",
      sender: "+15550002222",
      text: "649201",
    });

    expect(await waitPromise).toBe("649201");
    expect(sent[0]).toContain("Discord");
  });
});
