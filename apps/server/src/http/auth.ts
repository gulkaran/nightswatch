import crypto from "node:crypto";
import type { PairedMobileDevice } from "@nightswatch/shared";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { ServerAuthConfig } from "../config.js";
import { isLoopbackAddress, peerAddress } from "./reveal.js";

export const SESSION_COOKIE_NAME = "nightswatch_session";

const LoginRequestSchema = z.object({
  token: z.string().min(1),
});

const PUBLIC_API_PATHS = new Set<string>(["/api/health", "/api/auth/login", "/api/mobile/pair"]);

/** Routes the browser extension calls. They take an extension token instead, in every mode. */
export const EXTENSION_API_PREFIX = "/api/extension/";

export interface AuthMiddlewareOptions {
  authenticateMobile?: (token: string) => PairedMobileDevice | null;
}

export function tokensEqual(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  return match?.[1]?.trim() ?? null;
}

function normalizeIpToken(raw: string): string {
  let value = raw.trim().toLowerCase();
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = value.slice(1, -1).trim();
  }
  if (value.startsWith("[")) {
    const closeIdx = value.indexOf("]");
    if (closeIdx === -1) {
      return "";
    }
    return value.slice(1, closeIdx);
  }
  const firstColon = value.indexOf(":");
  if (firstColon !== -1 && value.indexOf(":", firstColon + 1) === -1) {
    return value.slice(0, firstColon);
  }
  return value;
}

function isLoopbackForwardedFor(header: string): boolean {
  const entries = header.split(",");
  return entries.length > 0 && entries.every((entry) => isLoopbackAddress(normalizeIpToken(entry)));
}

function isLoopbackForwardedHeader(header: string): boolean {
  const elements = header.split(",");
  if (elements.length === 0) {
    return false;
  }
  return elements.every((element) => {
    let sawFor = false;
    for (const param of element.split(";")) {
      const eqIndex = param.indexOf("=");
      if (eqIndex === -1) {
        continue;
      }
      if (param.slice(0, eqIndex).trim().toLowerCase() !== "for") {
        continue;
      }
      sawFor = true;
      if (!isLoopbackAddress(normalizeIpToken(param.slice(eqIndex + 1)))) {
        return false;
      }
    }
    return sawFor;
  });
}

function isDirectLoopbackRequest(c: Context): boolean {
  const peer = peerAddress(c);
  if (peer !== undefined && !isLoopbackAddress(peer)) {
    return false;
  }
  const forwardedFor = c.req.header("X-Forwarded-For");
  if (forwardedFor !== undefined && !isLoopbackForwardedFor(forwardedFor)) {
    return false;
  }
  const forwarded = c.req.header("Forwarded");
  if (forwarded !== undefined && !isLoopbackForwardedHeader(forwarded)) {
    return false;
  }
  return true;
}

export function createAuthMiddleware(
  auth: ServerAuthConfig,
  options?: AuthMiddlewareOptions,
): MiddlewareHandler {
  return async (c, next) => {
    if (PUBLIC_API_PATHS.has(c.req.path) || c.req.path.startsWith(EXTENSION_API_PREFIX)) {
      await next();
      return;
    }

    const authHeader = c.req.header("Authorization");
    const bearerToken = extractBearerToken(authHeader);
    if (bearerToken && options?.authenticateMobile?.(bearerToken)) {
      await next();
      return;
    }

    if (auth.mode === "local") {
      // Reject explicitly presented invalid/revoked credentials even on loopback (e.g. iOS Simulator).
      if (authHeader !== undefined) {
        return c.json({ error: "Unauthorized" }, 401);
      }
      if (isDirectLoopbackRequest(c)) {
        await next();
        return;
      }
      return c.json({ error: "Unauthorized" }, 401);
    }

    const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
    const candidate = authHeader !== undefined ? bearerToken : (cookieToken ?? null);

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
