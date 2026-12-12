import crypto from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { ServerAuthConfig } from "../config.js";

export const SESSION_COOKIE_NAME = "nightswatch_session";

const LoginRequestSchema = z.object({
  token: z.string().min(1),
});

const PUBLIC_API_PATHS = new Set<string>(["/api/health", "/api/auth/login"]);

/** Routes the browser extension calls. They take an extension token instead, in every mode. */
export const EXTENSION_API_PREFIX = "/api/extension/";

export function tokensEqual(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  return match?.[1]?.trim() ?? null;
}

export function createAuthMiddleware(auth: ServerAuthConfig): MiddlewareHandler {
  return async (c, next) => {
    if (PUBLIC_API_PATHS.has(c.req.path) || c.req.path.startsWith(EXTENSION_API_PREFIX)) {
      await next();
      return;
    }

    if (auth.mode === "local") {
      await next();
      return;
    }

    const bearerToken = extractBearerToken(c.req.header("Authorization"));
    const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
    const candidate = bearerToken ?? cookieToken ?? null;

    if (candidate && tokensEqual(candidate, auth.token)) {
      await next();
      return;
    }

    return c.json({ error: "Unauthorized" }, 401);
  };
}

export async function handleAuthLogin(c: Context, auth: ServerAuthConfig): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const parsed = LoginRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: "Invalid login payload", issues: parsed.error.issues }, 400);
  }

  if (auth.mode === "local") {
    return c.json({ authenticated: true, authMode: "local" }, 200);
  }

  if (!tokensEqual(parsed.data.token, auth.token)) {
    return c.json({ error: "Invalid token" }, 401);
  }

  setCookie(c, SESSION_COOKIE_NAME, auth.token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
  });

  return c.json({ authenticated: true, authMode: "token" }, 200);
}
