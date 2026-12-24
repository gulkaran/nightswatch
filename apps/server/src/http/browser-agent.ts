import {
  BrowserApplyRunResponseSchema,
  BrowserBridgeResultSchema,
  BrowserBridgeStatusResponseSchema,
  ResumeBrowserApplyRequestSchema,
  StartBrowserApplyRequestSchema,
} from "@nightswatch/shared";
import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { BrowserApplyManager } from "../browser/apply-agent.js";
import type { BrowserSessionHub } from "../browser/session-hub.js";
import { parseJsonBody } from "./browser-forms.js";

export interface BrowserAgentApiDependencies {
  hub: BrowserSessionHub;
  applyManager: BrowserApplyManager;
  shutdownSignal?: AbortSignal;
}

export function mountBrowserAgentApi(app: Hono, deps: BrowserAgentApiDependencies): void {
  const { hub, applyManager, shutdownSignal } = deps;

  app.get("/api/browser/bridge/status", (c) => {
    return c.json(
      BrowserBridgeStatusResponseSchema.parse({
        connected: hub.isConnected(),
        clientCount: hub.clientCount(),
      }),
      200,
    );
  });

  app.get("/api/browser/bridge/commands", (c) => {
    c.header("Cache-Control", "no-cache");
    c.header("X-Accel-Buffering", "no");

    const response = streamSSE(c, async (stream) => {
      let writeQueue = Promise.resolve();
      const send = (event: string, data: unknown) => {
        if (stream.aborted || stream.closed) return;
        const serialized = JSON.stringify(data);
        writeQueue = writeQueue.then(async () => {
          if (stream.aborted || stream.closed) return;
          try {
            await stream.writeSSE({ event, data: serialized });
          } catch {
            // Stream closed.
          }
        });
      };

      send("connected", { ok: true });
      const unsubscribe = hub.subscribe(
        (command) => {
          send("command", command);
        },
        (blocker) => {
          send("blocker", blocker);
        },
      );
      const heartbeat = setInterval(() => {
        send("heartbeat", { timestamp: new Date().toISOString() });
      }, 20_000);
      heartbeat.unref();

      try {
        await writeQueue;
        await new Promise<void>((resolve) => {
          if (shutdownSignal?.aborted || stream.aborted) return resolve();
          const done = () => {
            shutdownSignal?.removeEventListener("abort", done);
            resolve();
          };
          shutdownSignal?.addEventListener("abort", done);
          stream.onAbort(done);
        });
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
      }
    });
    response.headers.set("Connection", "close");
    return response;
  });

  app.post("/api/browser/bridge/results/:commandId", async (c) => {
    const body = await parseJsonBody(c, BrowserBridgeResultSchema);
    if (!body.ok) return body.response;
    const resolved = hub.resolveCommand(c.req.param("commandId"), body.data);
    if (!resolved) {
      return c.json({ error: "Unknown or expired browser command" }, 404);
    }
    return c.json({ ok: true }, 200);
  });

  app.get("/api/applications/:id/browser-apply", (c) => {
    const run = applyManager.getRun(c.req.param("id"));
    return c.json(BrowserApplyRunResponseSchema.parse({ run }), 200);
  });

  app.post("/api/applications/:id/browser-apply", async (c) => {
    let raw: unknown = {};
    const contentLength = c.req.header("Content-Length");
    const contentType = c.req.header("Content-Type") ?? "";
    if (contentType.includes("application/json") && contentLength !== "0") {
      try {
        const text = await c.req.text();
        if (text.trim().length > 0) raw = JSON.parse(text);
      } catch {
        return c.json({ error: "Invalid JSON body" }, 400);
      }
    }
    const parsed = StartBrowserApplyRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Invalid browser-apply request", issues: parsed.error.issues }, 400);
    }
    const started = applyManager.start(c.req.param("id"), parsed.data);
    if (!started.ok) {
      return c.json({ error: started.error }, started.status);
    }
    return c.json(
      BrowserApplyRunResponseSchema.parse({ run: started.run }),
      started.created ? 202 : 200,
    );
  });

  app.post("/api/applications/:id/browser-apply/stop", (c) => {
    const run = applyManager.stop(c.req.param("id"));
    return c.json(BrowserApplyRunResponseSchema.parse({ run }), 200);
  });

  app.post("/api/applications/:id/browser-apply/resume", async (c) => {
    let raw: unknown = {};
    const contentLength = c.req.header("Content-Length");
    const contentType = c.req.header("Content-Type") ?? "";
    if (contentType.includes("application/json") && contentLength !== "0") {
      try {
        const text = await c.req.text();
        if (text.trim().length > 0) raw = JSON.parse(text);
      } catch {
        return c.json({ error: "Invalid JSON body" }, 400);
      }
    }
    const parsed = ResumeBrowserApplyRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Invalid resume request", issues: parsed.error.issues }, 400);
    }
    const resumed = applyManager.resume(c.req.param("id"), parsed.data);
    if (!resumed.ok) {
      return c.json({ error: resumed.error }, resumed.status);
    }
    return c.json(
      BrowserApplyRunResponseSchema.parse({ run: resumed.run }),
      resumed.created ? 202 : 200,
    );
  });
}
