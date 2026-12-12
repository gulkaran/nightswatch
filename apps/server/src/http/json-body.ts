import type { Context } from "hono";

export type JsonParseResult = { ok: true; data: unknown } | { ok: false };

export async function readJsonBody(c: Context): Promise<JsonParseResult> {
  try {
    return { ok: true, data: await c.req.json() };
  } catch {
    return { ok: false };
  }
}
