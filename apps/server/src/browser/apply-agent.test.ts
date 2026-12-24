import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BrowserApplyRunResponseSchema,
  BrowserBridgeStatusResponseSchema,
  type SseEvent,
} from "@nightswatch/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../config.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createApp } from "../http/app.js";
import type { AgenticProviderRunner } from "../providers/index.js";
import { BROWSER_MCP_TOOL_NAMES, createBrowserMcpHandler } from "./browser-mcp.js";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function createTestServer(agenticRunner: AgenticProviderRunner) {
  const handle = openTestDatabase();
  seedTestScenario(handle.db, handle.sqlite, "ready-to-submit");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-browser-agent-test-"));
  cleanups.push(() => {
    handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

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
    auth: { mode: "local" },
    extensionId: null,
    submitUrlRewrites: [],
  };

  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus,
    startScheduler: false,
    agenticRunner,
    providerWhichImpl: () => null,
  });
  cleanups.push(() => app.drainQueues());
  return { app, events };
}

describe("Browser MCP hybrid agent", () => {
  it("refuses starting when no desktop browser bridge is connected", async () => {
    const { app } = createTestServer({
      async runAgentic() {
        throw new Error("should not run");
      },
    });
    const statusRes = await app.request("/api/browser/bridge/status");
    expect(BrowserBridgeStatusResponseSchema.parse(await statusRes.json())).toEqual({
      connected: false,
      clientCount: 0,
    });

    const startRes = await app.request("/api/applications/app-discord-data-eng/browser-apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(startRes.status).toBe(409);
  });

  it("drives Tier 1 autofill, Tier 2 snapshot/click, Tier 3 screenshot, and blocks Submit in fill_only mode", async () => {
    const executedActions: string[] = [];
    const seenToolErrors: string[] = [];
    let savedScreenshotPath = "";

    const agenticRunner: AgenticProviderRunner = {
      async runAgentic(req) {
        const controlUrl = req.mcpServer.env?.NIGHTSWATCH_BROWSER_MCP_URL ?? "";
        const controlToken = req.mcpServer.env?.NIGHTSWATCH_BROWSER_MCP_TOKEN ?? "";
        const mcp = createBrowserMcpHandler({ controlUrl, controlToken });

        const list = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" });
        const toolNames = (list?.result as { tools: { name: string }[] }).tools.map((t) => t.name);
        expect(toolNames).toEqual([...BROWSER_MCP_TOOL_NAMES]);

        await mcp({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "browser_autofill_page", arguments: {} },
        });
        await mcp({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "browser_snapshot", arguments: {} },
        });
        const blockedSubmit = await mcp({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "browser_click", arguments: { ref: "e2" } },
        });
        const blockedResult = blockedSubmit?.result as {
          isError?: boolean;
          content: { text: string }[];
        };
        expect(blockedResult.isError).toBe(true);
        seenToolErrors.push(blockedResult.content[0]?.text ?? "");

        await mcp({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "browser_click", arguments: { ref: "e1" } },
        });
        const shot = await mcp({
          jsonrpc: "2.0",
          id: 6,
          method: "tools/call",
          params: { name: "browser_screenshot", arguments: {} },
        });
        const shotPayload = JSON.parse(
          (shot?.result as { content: { text: string }[] }).content[0]?.text ?? "{}",
        ) as { path: string };
        savedScreenshotPath = shotPayload.path;
        expect(fs.existsSync(savedScreenshotPath)).toBe(true);

        return {
          provider: req.provider,
          model: req.model ?? "mock",
          finalText: "Filled 17 fields and stopped before Submit application.",
          toolTrace: [],
          rawStdout: "",
          rawStderr: "",
          durationMs: 12,
          exitCode: 0,
        };
      },
    };

    const { app, events } = createTestServer(agenticRunner);
    const unsub = app.browserHub.subscribe((cmd) => {
      executedActions.push(cmd.action.kind);
      if (cmd.action.kind === "autofill") {
        app.browserHub.resolveCommand(cmd.commandId, {
          ok: true,
          data: { filledCount: 17, totalCount: 17, missingRequiredCount: 0 },
        });
      } else if (cmd.action.kind === "snapshot") {
        app.browserHub.resolveCommand(cmd.commandId, {
          ok: true,
          data: {
            url: "https://job-boards.greenhouse.io/discord/jobs/1",
            elements: [
              { ref: "e1", role: "button", label: "Continue" },
              { ref: "e2", role: "button", label: "Submit application" },
            ],
          },
        });
      } else if (cmd.action.kind === "click") {
        app.browserHub.resolveCommand(cmd.commandId, {
          ok: true,
          data: { clicked: cmd.action.ref },
        });
      } else if (cmd.action.kind === "screenshot") {
        app.browserHub.resolveCommand(cmd.commandId, {
          ok: true,
          data: {
            pngBase64: Buffer.from("fake-png-bytes").toString("base64"),
            width: 800,
            height: 600,
            url: "https://job-boards.greenhouse.io/discord/jobs/1",
          },
        });
      }
    });
    cleanups.push(unsub);

    const startRes = await app.request("/api/applications/app-discord-data-eng/browser-apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allowSubmit: false }),
    });
    expect(startRes.status).toBe(202);
    await app.drainQueues();

    const getRes = await app.request("/api/applications/app-discord-data-eng/browser-apply");
    const { run } = BrowserApplyRunResponseSchema.parse(await getRes.json());
    expect(run?.status).toBe("completed");
    expect(run?.mode).toBe("fill_only");
    expect(run?.stepCount).toBe(4);
    expect(executedActions).toEqual(["autofill", "snapshot", "click", "screenshot"]);
    expect(seenToolErrors[0]).toContain("fill_only");
    expect(events.some((e) => e.type === "browser_agent.updated")).toBe(true);
    expect(savedScreenshotPath).toMatch(/step-1\.png$/);
  });

  it("pauses cleanly when the agent reports a CAPTCHA via browser_pause_for_human", async () => {
    const agenticRunner: AgenticProviderRunner = {
      async runAgentic(req) {
        const mcp = createBrowserMcpHandler({
          controlUrl: req.mcpServer.env?.NIGHTSWATCH_BROWSER_MCP_URL ?? "",
          controlToken: req.mcpServer.env?.NIGHTSWATCH_BROWSER_MCP_TOKEN ?? "",
        });
        await mcp({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "browser_pause_for_human",
            arguments: { kind: "captcha", detail: "Cloudflare Turnstile challenge visible" },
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
      },
    };

    const { app } = createTestServer(agenticRunner);
    const unsub = app.browserHub.subscribe(() => {});
    cleanups.push(unsub);

    const startRes = await app.request("/api/applications/app-discord-data-eng/browser-apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(startRes.status).toBe(202);
    await app.drainQueues();

    const getRes = await app.request("/api/applications/app-discord-data-eng/browser-apply");
    const { run } = BrowserApplyRunResponseSchema.parse(await getRes.json());
    expect(run?.status).toBe("paused");
    expect(run?.pauseReason).toEqual({
      kind: "captcha",
      detail: "Cloudflare Turnstile challenge visible",
    });
  });
});
