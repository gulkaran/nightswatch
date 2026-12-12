import {
  ApplicationStatusSchema,
  DraftPageFieldsRequestSchema,
  DraftPageFieldsResponseSchema,
  ExtensionStatusResponseSchema,
  type FormField,
  MarkSubmittedRequestSchema,
  MarkSubmittedResponseSchema,
  MatchTabRequestSchema,
  PairExtensionRequestSchema,
  PairExtensionResponseSchema,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import type { Context, Hono, MiddlewareHandler } from "hono";
import type { z } from "zod";
import type { ServerConfig } from "../config.js";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields, upsertFormFields } from "../db/fields-repo.js";
import { applications } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { loadExtensionApplication, matchTab } from "../extension/match.js";
import {
  authenticateExtension,
  pairExtension,
  pairedExtensionForToken,
} from "../extension/pairing.js";
import { DraftProfileMissingError } from "../prepare/draft-answers.js";
import {
  type PrepareDependencies,
  draftApplicationAnswers,
  publishApplicationState,
  refreshPreparedNeedsInput,
} from "../prepare/run.js";
import {
  ProviderExecutionError,
  ProviderNotInstalledError,
  ProviderTimeoutError,
} from "../providers/index.js";
import { recordSubmission } from "../submit/record.js";
import { EXTENSION_API_PREFIX } from "./auth.js";
import { readJsonBody } from "./json-body.js";
import { tailoredResumePdfResponse } from "./resume-pdf.js";

const PAIR_PATH = `${EXTENSION_API_PREFIX}pair`;
const ANY_EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

export interface ExtensionApiDependencies {
  db: AppDatabase;
  config: ServerConfig;
  eventBus: EventBus;
  prepareDeps: PrepareDependencies;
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

/** The engine API the browser extension calls: pairing, tab matching, drafting, and submitting. */
export function mountExtensionApi(app: Hono, deps: ExtensionApiDependencies): void {
  const { db, config, eventBus, prepareDeps } = deps;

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
    return c.json(PairExtensionResponseSchema.parse(paired), 201);
  });

  // The extension polls this to show a live connection: the guard has already checked the token.
  app.get(`${EXTENSION_API_PREFIX}status`, (c) => {
    const extension = pairedExtensionForToken(db, bearerToken(c.req.header("Authorization")) ?? "");
    if (!extension) {
      return c.json({ error: "This extension token isn't paired" }, 401);
    }
    return c.json(ExtensionStatusResponseSchema.parse({ extension }), 200);
  });

  app.post(`${EXTENSION_API_PREFIX}match`, async (c) => {
    const body = await parseBody(c, MatchTabRequestSchema);
    if (!body.ok) {
      return body.response;
    }
    return c.json(matchTab(db, config.dataDir, [body.data.tabUrl, ...body.data.frameUrls]), 200);
  });

  app.post(`${EXTENSION_API_PREFIX}applications/:id/draft`, async (c) => {
    const applicationId = c.req.param("id");
    const body = await parseBody(c, DraftPageFieldsRequestSchema);
    if (!body.ok) {
      return body.response;
    }
    const status = applicationStatus(db, applicationId);
    if (status === null) {
      return c.json({ error: "Application not found" }, 404);
    }
    if (isApplicationReadOnly(status)) {
      return c.json({ error: `Application in status "${status}" is read-only`, status }, 409);
    }

    const pageFields: FormField[] = body.data.fields;
    const keys = pageFields.map((field) => field.key);
    upsertFormFields(db, applicationId, pageFields, {
      replace: false,
      now: new Date().toISOString(),
    });
    // A field someone already answered keeps its answer, so asking again spends nothing.
    const requested = new Set(keys);
    const unanswered = listApplicationFields(db, applicationId)
      .filter((entry) => requested.has(entry.field.key) && entry.answer.origin === null)
      .map((entry) => entry.field.key);
    try {
      if (unanswered.length > 0) {
        await draftApplicationAnswers(prepareDeps, applicationId, unanswered);
      }
    } catch (error) {
      if (error instanceof DraftProfileMissingError) {
        return c.json({ error: error.message }, 409);
      }
      if (error instanceof ProviderNotInstalledError) {
        return c.json({ error: error.message }, 503);
      }
      if (error instanceof ProviderTimeoutError) {
        return c.json({ error: error.message }, 504);
      }
      if (error instanceof ProviderExecutionError) {
        return c.json({ error: error.message }, 502);
      }
      throw error;
    } finally {
      refreshPreparedNeedsInput(db, applicationId);
      publishApplicationState(prepareDeps, applicationId);
    }

    const byKey = new Map(
      listApplicationFields(db, applicationId).map((entry) => [entry.field.key, entry]),
    );
    return c.json(
      DraftPageFieldsResponseSchema.parse({ fields: keys.map((key) => byKey.get(key)) }),
      200,
    );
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
    const result = recordSubmission(db, applicationId, body.data.reports);
    switch (result.kind) {
      case "not_found":
        return c.json({ error: "Application not found" }, 404);
      case "not_prepared":
        return c.json(
          {
            error: `Application in status "${result.status}" can't be marked submitted`,
            status: result.status,
          },
          409,
        );
      case "submitted":
        publishApplicationState(prepareDeps, applicationId);
        if (result.restoredPostingId !== null) {
          eventBus.publish({
            type: "postings.dismissal_changed",
            postingIds: [result.restoredPostingId],
            dismissedAt: null,
          });
        }
        break;
      case "already_submitted":
        break;
      default: {
        const _exhaustive: never = result;
        return _exhaustive;
      }
    }
    return c.json(
      MarkSubmittedResponseSchema.parse({
        application: loadExtensionApplication(db, config.dataDir, applicationId),
      }),
      200,
    );
  });
}
