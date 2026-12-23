import {
  ApplicationStatusSchema,
  DraftPageFieldsRequestSchema,
  DraftPageFieldsResponseSchema,
  ExtensionStatusResponseSchema,
  FieldChatResponseSchema,
  MarkSubmittedRequestSchema,
  MarkSubmittedResponseSchema,
  MatchTabRequestSchema,
  PairExtensionRequestSchema,
  PairExtensionResponseSchema,
  ResolveProfileResponseSchema,
  ReviseFieldRequestSchema,
  ReviseFieldResponseSchema,
  UnsubmitExtensionApplicationResponseSchema,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import type { Context, Hono, MiddlewareHandler } from "hono";
import type { z } from "zod";
import type { ServerConfig } from "../config.js";
import type { AppDatabase } from "../db/client.js";
import { applications } from "../db/schema.js";

import { fieldChat, reviseField } from "../extension/field-chat.js";
import {
  loadExtensionApplication,
  loadExtensionProfileSnapshot,
  matchTab,
} from "../extension/match.js";
import {
  authenticateExtension,
  pairExtension,
  pairedExtensionForToken,
} from "../extension/pairing.js";
import { DraftProfileMissingError } from "../prepare/draft-answers.js";
import { type PrepareDependencies, draftPageFields, resolvePageProfile } from "../prepare/run.js";
import {
  ProviderExecutionError,
  ProviderNotInstalledError,
  ProviderOutputParseError,
  ProviderTimeoutError,
} from "../providers/index.js";
import { EXTENSION_API_PREFIX } from "./auth.js";
import { readJsonBody } from "./json-body.js";
import { tailoredResumePdfResponse } from "./resume-pdf.js";
import { markSubmitted, unsubmit } from "./submitted.js";

const PAIR_PATH = `${EXTENSION_API_PREFIX}pair`;
const ANY_EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

export interface ExtensionApiDependencies {
  db: AppDatabase;
  config: ServerConfig;

  prepareDeps: PrepareDependencies;
  fetchImpl?: typeof fetch;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** Vite preserves Host. A reverse proxy may instead forward the original authority. */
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

/**
 * Guards every extension route. A request from a browser page carries its page's origin and is
 * refused before any handler runs; only a Chrome extension origin gets CORS headers. Every route
 * but pairing needs an extension token, whatever the server's auth mode.
 */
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
    // Set after the handler so a raw Response, such as the resume PDF, carries them too.
    allowOrigin();
  };
}

async function parseBody<T>(
  c: Context,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const body = await readJsonBody(c);
  if (!body.ok) {
    return { ok: false, response: c.json({ error: "Invalid JSON body" }, 400) };
  }
  const parsed = schema.safeParse(body.data);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json({ error: "Invalid request payload", issues: parsed.error.issues }, 400),
    };
  }
  return { ok: true, data: parsed.data };
}

function applicationStatus(db: AppDatabase, applicationId: string) {
  const row = db
    .select({ status: applications.status })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .get();
  return row ? ApplicationStatusSchema.parse(row.status) : null;
}

function answerError(c: Context, error: unknown) {
  if (error instanceof DraftProfileMissingError) {
    return c.json({ error: error.message }, 409);
  }
  if (error instanceof ProviderNotInstalledError) {
    return c.json({ error: error.message }, 503);
  }
  if (error instanceof ProviderTimeoutError) {
    return c.json({ error: error.message }, 504);
  }
  if (error instanceof ProviderExecutionError || error instanceof ProviderOutputParseError) {
    return c.json({ error: error.message }, 502);
  }
  throw error;
}

function checkWritable(c: Context, db: AppDatabase, applicationId: string) {
  const status = applicationStatus(db, applicationId);
  if (status === null) {
    return c.json({ error: "Application not found" }, 404);
  }
  if (isApplicationReadOnly(status)) {
    return c.json({ error: `Application in status "${status}" is read-only`, status }, 409);
  }

  return null;
}

/** The engine API the browser extension calls: pairing, tab matching, drafting, and submitting. */
export function mountExtensionApi(app: Hono, deps: ExtensionApiDependencies): void {
  const { db, config, prepareDeps } = deps;

  app.use(`${EXTENSION_API_PREFIX}*`, extensionGuard(db, config.extensionId));

  app.post(PAIR_PATH, async (c) => {
    const body = await parseBody(c, PairExtensionRequestSchema);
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

  // The extension polls this to show a live connection: the guard has already checked the token.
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
    const body = await parseBody(c, MatchTabRequestSchema);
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

  for (const action of ["resolve-profile", "draft"] as const) {
    app.post(`${EXTENSION_API_PREFIX}applications/:id/${action}`, async (c) => {
      const applicationId = c.req.param("id");
      const body = await parseBody(c, DraftPageFieldsRequestSchema);
      if (!body.ok) return body.response;
      const blocked = checkWritable(c, db, applicationId);
      if (blocked) return blocked;
      try {
        if (action === "resolve-profile") {
          const result = resolvePageProfile(prepareDeps, applicationId, body.data.fields);
          return c.json(ResolveProfileResponseSchema.parse(result));
        }
        const fields = await draftPageFields(prepareDeps, applicationId, body.data.fields);
        return c.json(DraftPageFieldsResponseSchema.parse({ fields }));
      } catch (error) {
        return answerError(c, error);
      }
    });
  }

  const fieldPath = `${EXTENSION_API_PREFIX}applications/:id/fields/:fieldKey`;
  app.get(`${fieldPath}/chat`, (c) => {
    const { id, fieldKey } = c.req.param();
    if (applicationStatus(db, id) === null) return c.json({ error: "Application not found" }, 404);
    return c.json(FieldChatResponseSchema.parse({ messages: fieldChat(db, id, fieldKey) }));
  });
  app.post(`${fieldPath}/revise`, async (c) => {
    const { id, fieldKey } = c.req.param();
    const body = await parseBody(c, ReviseFieldRequestSchema);
    if (!body.ok) return body.response;
    const blocked = checkWritable(c, db, id);
    if (blocked) return blocked;
    try {
      const result = await reviseField(prepareDeps, id, fieldKey, body.data);
      if ("error" in result) return c.json({ error: result.error }, result.status);
      return c.json(ReviseFieldResponseSchema.parse(result));
    } catch (error) {
      return answerError(c, error);
    }
  });

  app.get(`${EXTENSION_API_PREFIX}applications/:id/resume.pdf`, (c) => {
    return (
      tailoredResumePdfResponse(db, config.dataDir, c.req.param("id")) ??
      c.json({ error: "Tailored resume PDF not found" }, 404)
    );
  });

  app.post(`${EXTENSION_API_PREFIX}applications/:id/submitted`, async (c) => {
    const applicationId = c.req.param("id");
    const body = await parseBody(c, MarkSubmittedRequestSchema);
    if (!body.ok) {
      return body.response;
    }
    const error = markSubmitted(
      c,
      prepareDeps,
      applicationId,
      body.data.reports,
      body.data.confirmationUrl,
    );
    if (error) return error;
    return c.json(
      MarkSubmittedResponseSchema.parse({
        application: loadExtensionApplication(db, config.dataDir, applicationId),
      }),
      200,
    );
  });

  app.post(`${EXTENSION_API_PREFIX}applications/:id/unsubmit`, (c) => {
    const applicationId = c.req.param("id");
    const error = unsubmit(c, prepareDeps, applicationId);
    if (error) return error;
    return c.json(
      UnsubmitExtensionApplicationResponseSchema.parse({
        application: loadExtensionApplication(db, config.dataDir, applicationId),
      }),
      200,
    );
  });
}
