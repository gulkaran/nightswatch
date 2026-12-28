import {
  ExtensionPrepCaptureRequestSchema,
  ExtensionPrepCaptureResponseSchema,
  ExtensionPrepLookupRequestSchema,
  ExtensionPrepLookupResponseSchema,
  ExtensionStatusResponseSchema,
  MatchTabRequestSchema,
  PairExtensionRequestSchema,
  PairExtensionResponseSchema,
} from "@nightswatch/shared";
import type { Context, Hono, MiddlewareHandler } from "hono";
import type { ServerConfig } from "../config.js";
import type { AppDatabase } from "../db/client.js";
import type { EventBus } from "../events/bus.js";
import { loadExtensionProfileSnapshot, matchTab } from "../extension/match.js";
import {
  authenticateExtension,
  pairExtension,
  pairedExtensionForToken,
} from "../extension/pairing.js";
import {
  PrepValidationError,
  captureExtensionPrepProblem,
  lookupExtensionPrepProblem,
} from "../prep/index.js";
import type { PrepareDependencies } from "../prepare/run.js";
import { EXTENSION_API_PREFIX } from "./auth.js";
import { mountApplicationFormRoutes, parseJsonBody } from "./browser-forms.js";
import { tailoredResumePdfResponse } from "./resume-pdf.js";

const PAIR_PATH = `${EXTENSION_API_PREFIX}pair`;
const ANY_EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

export interface ExtensionApiDependencies {
  db: AppDatabase;
  config: ServerConfig;
  prepareDeps: PrepareDependencies;
  eventBus: EventBus;
  fetchImpl?: typeof fetch;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export function directEngineUrl(c: Context, config: ServerConfig): string | undefined {
  if (!LOOPBACK.has(config.host)) return;
  const host = c.req.header("Host") ?? new URL(c.req.url).host;
  const forwarded = c.req.header("X-Forwarded-Host");
  const addresses = [host, ...(forwarded?.split(",") ?? [])].map((value) =>
    URL.parse(`http://${value.trim()}`),
  );
  if (addresses.some((url) => !url || !LOOPBACK.has(url.hostname))) return;
  const port = addresses.at(-1)?.port;
  if (!port || Number(port) === config.port) return;
  return `http://${config.host === "::1" ? "[::1]" : config.host}:${config.port}`;
}

function isAllowedOrigin(origin: string, extensionId: string | null): boolean {
  return extensionId === null
    ? ANY_EXTENSION_ORIGIN.test(origin)
    : origin === `chrome-extension://${extensionId}`;
}

function bearerToken(header: string | undefined): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "");
  return match?.[1] ?? null;
}

function extensionGuard(db: AppDatabase, extensionId: string | null): MiddlewareHandler {
  return async (c, next) => {
    const origin = c.req.header("Origin");
    if (origin !== undefined && !isAllowedOrigin(origin, extensionId)) {
      return c.json({ error: "This origin can't call the extension API" }, 403);
    }
    const allowOrigin = () => {
      if (origin !== undefined) {
        c.header("Access-Control-Allow-Origin", origin);
        c.header("Vary", "Origin");
      }
    };
    if (c.req.method === "OPTIONS") {
      allowOrigin();
      c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      c.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
      c.header("Access-Control-Max-Age", "600");
      return c.body(null, 204);
    }
    if (c.req.path !== PAIR_PATH) {
      const token = bearerToken(c.req.header("Authorization"));
      if (token === null || !authenticateExtension(db, token)) {
        allowOrigin();
        return c.json(
          {
            error:
              token === null ? "Pair the extension first" : "This extension token isn't paired",
          },
          401,
        );
      }
    }
    await next();
    allowOrigin();
  };
}

export function mountExtensionApi(app: Hono, deps: ExtensionApiDependencies): void {
  const { db, config, prepareDeps } = deps;

  app.use(`${EXTENSION_API_PREFIX}*`, extensionGuard(db, config.extensionId));

  app.post(PAIR_PATH, async (c) => {
    const body = await parseJsonBody(c, PairExtensionRequestSchema);
    if (!body.ok) {
      return body.response;
    }
    const paired = pairExtension(db, body.data);
    if (!paired) {
      return c.json({ error: "This pairing code is wrong, used, or expired" }, 401);
    }
    return c.json(
      PairExtensionResponseSchema.parse({ ...paired, engineUrl: directEngineUrl(c, config) }),
      201,
    );
  });

  app.get(`${EXTENSION_API_PREFIX}status`, (c) => {
    const extension = pairedExtensionForToken(db, bearerToken(c.req.header("Authorization")) ?? "");
    if (!extension) {
      return c.json({ error: "This extension token isn't paired" }, 401);
    }
    return c.json(
      ExtensionStatusResponseSchema.parse({ extension, engineUrl: directEngineUrl(c, config) }),
      200,
    );
  });

  app.get(`${EXTENSION_API_PREFIX}profile`, (c) => {
    return c.json(loadExtensionProfileSnapshot(db), 200);
  });

  app.post(`${EXTENSION_API_PREFIX}match`, async (c) => {
    const body = await parseJsonBody(c, MatchTabRequestSchema);
    if (!body.ok) {
      return body.response;
    }
    return c.json(
      await matchTab(
        db,
        config.dataDir,
        [body.data.tabUrl, ...body.data.frameUrls],
        body.data.applicationId,
        { fetchImpl: deps.fetchImpl },
      ),
      200,
    );
  });

  mountApplicationFormRoutes(app, `${EXTENSION_API_PREFIX}applications/:id`, {
    db,
    config,
    prepareDeps,
  });

  app.get(`${EXTENSION_API_PREFIX}applications/:id/resume.pdf`, (c) => {
    return (
      tailoredResumePdfResponse(db, config.dataDir, c.req.param("id")) ??
      c.json({ error: "Tailored resume PDF not found" }, 404)
    );
  });

  app.post(`${EXTENSION_API_PREFIX}prep/lookup`, async (c) => {
    const body = await parseJsonBody(c, ExtensionPrepLookupRequestSchema);
    if (!body.ok) {
      return body.response;
    }
    return c.json(
      ExtensionPrepLookupResponseSchema.parse(lookupExtensionPrepProblem(db, body.data)),
      200,
    );
  });

  app.post(`${EXTENSION_API_PREFIX}prep/capture`, async (c) => {
    const body = await parseJsonBody(c, ExtensionPrepCaptureRequestSchema);
    if (!body.ok) {
      return body.response;
    }
    try {
      const result = await captureExtensionPrepProblem(db, body.data, deps.fetchImpl);
      deps.eventBus.publish({
        type: "prep.updated",
        pageId: result.response.pageId,
        track: result.track,
        updatedAt: result.updatedAt,
      });
      return c.json(
        ExtensionPrepCaptureResponseSchema.parse(result.response),
        result.response.created ? 201 : 200,
      );
    } catch (error) {
      if (error instanceof PrepValidationError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });
}
