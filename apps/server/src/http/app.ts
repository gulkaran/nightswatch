import fs from "node:fs";
import path from "node:path";
import {
  ApplicationBucketSchema,
  HealthResponseSchema,
  IngestJobUrlRequestSchema,
  IngestJobUrlResponseSchema,
  ProvidersHealthResponseSchema,
  type SseEvent,
  UpdateAnswerRequestSchema,
  UpdateOperatingModeRequestSchema,
} from "@nightswatch/shared";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { AtsJobNotFoundError, AtsRequestError, UnsupportedJobUrlError } from "../ats/index.js";
import type { ServerConfig } from "../config.js";
import { type AppDatabase, type SqliteDatabase, getSchemaVersion } from "../db/client.js";
import { searchKnowledgeDocs } from "../db/knowledge-search.js";
import {
  getApplicationDetail,
  getMissionControl,
  getRuntimeState,
  listApplications,
  updateApplicationAnswer,
  updateRuntimeState,
} from "../db/queries.js";
import type { EventBus } from "../events/bus.js";
import { ingestJobByUrl } from "../pipeline/orchestrator.js";
import { detectInstalledProviders } from "../providers/index.js";
import { createAuthMiddleware, handleAuthLogin } from "./auth.js";

const SERVER_VERSION = "0.1.0";
const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;

const SearchLimitSchema = z.coerce.number().int().min(1).max(100);

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export interface CreateAppDependencies {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  config: ServerConfig;
  eventBus: EventBus;
  startedAtMs?: number;
  heartbeatIntervalMs?: number;
  fetchImpl?: typeof fetch;
}

type JsonParseResult = { ok: true; data: unknown } | { ok: false };

async function readJsonBody(c: Context): Promise<JsonParseResult> {
  try {
    return { ok: true, data: await c.req.json() };
  } catch {
    return { ok: false };
  }
}

function getContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

function serveStaticOrSpa(webDistDir: string, requestPathname: string): Response | null {
  const resolvedRoot = path.resolve(webDistDir);
  const indexHtmlPath = path.join(resolvedRoot, "index.html");
  if (!fs.existsSync(indexHtmlPath)) {
    return null;
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(requestPathname);
  } catch {
    return null;
  }

  const relativePath = decodedPathname.replace(/^\/+/, "");
  if (relativePath.length > 0) {
    const candidatePath = path.resolve(resolvedRoot, relativePath);
    if (candidatePath.startsWith(`${resolvedRoot}${path.sep}`) && fs.existsSync(candidatePath)) {
      const stat = fs.statSync(candidatePath);
      if (stat.isFile()) {
        const body = fs.readFileSync(candidatePath);
        return new Response(body, {
          status: 200,
          headers: { "Content-Type": getContentType(candidatePath) },
        });
      }
    }
  }

  const indexHtml = fs.readFileSync(indexHtmlPath);
  return new Response(indexHtml, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

export function createApp(deps: CreateAppDependencies): Hono {
  const { db, sqlite, config, eventBus } = deps;
  const startedAtMs = deps.startedAtMs ?? Date.now();
  const heartbeatIntervalMs = deps.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;

  const app = new Hono();

  app.use("/api/*", createAuthMiddleware(config.auth));

  app.post("/api/auth/login", (c) => handleAuthLogin(c, config.auth));

  app.get("/api/health", (c) => {
    const payload = HealthResponseSchema.parse({
      status: "ok",
      service: "nightswatch-server",
      version: SERVER_VERSION,
      authMode: config.auth.mode,
      schemaVersion: getSchemaVersion(sqlite),
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)),
    });
    return c.json(payload, 200);
  });

  app.get("/api/mission-control", (c) => {
    return c.json(getMissionControl(db), 200);
  });

  app.patch("/api/runtime", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = UpdateOperatingModeRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid runtime update payload", issues: parsed.error.issues }, 400);
    }

    const updated = updateRuntimeState(db, parsed.data);
    eventBus.publish({
      type: "daemon.state_changed",
      daemonState: updated.daemonState,
      operatingMode: updated.operatingMode,
      updatedAt: updated.updatedAt,
    });

    return c.json(getMissionControl(db), 200);
  });

  app.get("/api/applications", (c) => {
    const rawBucket = c.req.query("bucket");
    const queryText = c.req.query("q");

    let bucket: z.infer<typeof ApplicationBucketSchema> | undefined;
    if (rawBucket !== undefined && rawBucket.length > 0) {
      const parsedBucket = ApplicationBucketSchema.safeParse(rawBucket);
      if (!parsedBucket.success) {
        return c.json({ error: `Invalid bucket filter: ${rawBucket}` }, 400);
      }
      bucket = parsedBucket.data;
    }

    const results = listApplications(db, {
      bucket,
      q: queryText,
    });
    return c.json(results, 200);
  });

  app.get("/api/applications/:id", (c) => {
    const id = c.req.param("id");
    const detail = getApplicationDetail(db, id);
    if (!detail) {
      return c.json({ error: "Application not found" }, 404);
    }
    return c.json(detail, 200);
  });

  app.patch("/api/applications/:id/answers/:answerId", async (c) => {
    const applicationId = c.req.param("id");
    const answerId = c.req.param("answerId");

    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = UpdateAnswerRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid answer update payload", issues: parsed.error.issues }, 400);
    }

    const result = updateApplicationAnswer(db, {
      applicationId,
      answerId,
      answer: parsed.data.answer,
    });

    switch (result.kind) {
      case "not_found":
        return c.json({ error: "Application or answer not found" }, 404);
      case "read_only":
        return c.json(
          { error: `Application in status "${result.status}" is read-only`, status: result.status },
          409,
        );
      case "updated":
        eventBus.publish({
          type: "application.updated",
          applicationId,
          status: result.applicationStatus,
          updatedAt: result.updatedAt,
        });
        return c.json(result.answer, 200);
      default: {
        const _exhaustive: never = result;
        return _exhaustive;
      }
    }
  });

  app.get("/api/knowledge/search", (c) => {
    const queryText = c.req.query("q") ?? "";
    const rawLimit = c.req.query("limit");

    let limit = 20;
    if (rawLimit !== undefined && rawLimit.length > 0) {
      const parsedLimit = SearchLimitSchema.safeParse(rawLimit);
      if (!parsedLimit.success) {
        return c.json({ error: "Invalid limit parameter" }, 400);
      }
      limit = parsedLimit.data;
    }

    const results = searchKnowledgeDocs(sqlite, queryText, limit);
    return c.json({ results }, 200);
  });

  app.get("/api/providers", async (c) => {
    const payload = ProvidersHealthResponseSchema.parse({
      providers: await detectInstalledProviders(),
    });
    return c.json(payload, 200);
  });

  app.post("/api/jobs/ingest-url", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = IngestJobUrlRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid job URL payload", issues: parsed.error.issues }, 400);
    }

    try {
      const result = await ingestJobByUrl({
        db,
        sqlite,
        eventBus,
        url: parsed.data.url,
        fetchImpl: deps.fetchImpl,
      });
      const payload = IngestJobUrlResponseSchema.parse(result);
      return c.json(payload, payload.created ? 201 : 200);
    } catch (error) {
      if (error instanceof UnsupportedJobUrlError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof AtsJobNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      if (error instanceof AtsRequestError) {
        return c.json({ error: error.message }, 502);
      }
      throw error;
    }
  });

  app.get("/api/events", (c) => {
    c.header("Cache-Control", "no-cache");
    c.header("X-Accel-Buffering", "no");

    return streamSSE(c, async (stream) => {
      let writeQueue = Promise.resolve();
      const enqueueEvent = (event: SseEvent) => {
        if (stream.aborted || stream.closed) {
          return;
        }
        const data = JSON.stringify(event);
        writeQueue = writeQueue.then(async () => {
          if (stream.aborted || stream.closed) {
            return;
          }
          try {
            await stream.writeSSE({
              event: event.type,
              data,
            });
          } catch (error) {
            if (!stream.aborted && !stream.closed) {
              const message = error instanceof Error ? error.message : String(error);
              process.stderr.write(
                `${JSON.stringify({ level: "error", event: "sse.write_failed", eventType: event.type, error: message })}\n`,
              );
            }
          }
        });
      };

      const runtime = getRuntimeState(db);
      enqueueEvent({
        type: "connected",
        timestamp: new Date().toISOString(),
        daemonState: runtime.daemonState,
        operatingMode: runtime.operatingMode,
      });

      const unsubscribe = eventBus.subscribe((event) => {
        enqueueEvent(event);
      });

      const heartbeatTimer = setInterval(() => {
        enqueueEvent({
          type: "heartbeat",
          timestamp: new Date().toISOString(),
        });
      }, heartbeatIntervalMs);
      heartbeatTimer.unref();

      try {
        await writeQueue;
        await new Promise<void>((resolve) => {
          stream.onAbort(() => {
            resolve();
          });
        });
      } finally {
        clearInterval(heartbeatTimer);
        unsubscribe();
      }
    });
  });

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

  app.get("*", (c) => {
    const response = serveStaticOrSpa(config.webDistDir, c.req.path);
    if (response) {
      return response;
    }
    return c.json({ error: "Not found" }, 404);
  });

  return app;
}
