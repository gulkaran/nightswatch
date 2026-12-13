import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const EnvSchema = z.object({
  NIGHTSWATCH_HOST: z.string().min(1).default("127.0.0.1"),
  NIGHTSWATCH_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NIGHTSWATCH_DATA_DIR: z.string().min(1).optional(),
  NIGHTSWATCH_DB_PATH: z.string().min(1).optional(),
  NIGHTSWATCH_AUTH_MODE: z.enum(["local", "token"]).default("local"),
  NIGHTSWATCH_TOKEN: z.string().min(1).optional(),
  NIGHTSWATCH_WEB_DIST: z.string().min(1).optional(),
  /** Pins the extension API to one Chrome extension. Any extension origin is allowed without it. */
  NIGHTSWATCH_EXTENSION_ID: z
    .string()
    .regex(/^[a-p]{32}$/, "A Chrome extension id is 32 letters from a to p")
    .optional(),
  /**
   * Test only. A JSON object from URL prefix to replacement prefix: the Submit Runner opens a
   * posting's apply page at the rewritten URL, and refuses every write the page sends anywhere
   * but loopback. The verify harness points it at saved ATS pages so nothing reaches an employer.
   */
  NIGHTSWATCH_SUBMIT_URL_MAP: z
    .string()
    .transform((raw, ctx) => {
      try {
        return SubmitUrlMapSchema.parse(JSON.parse(raw));
      } catch (error) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Not a URL map: ${String(error)}` });
        return z.NEVER;
      }
    })
    .optional(),
});

const SubmitUrlMapSchema = z.record(z.string().url(), z.string().url());

/** Rewrites the Submit Runner applies to the pages it opens. Empty in production. */
export type SubmitUrlRewrite = { from: string; to: string };

export type ServerAuthConfig = { mode: "local" } | { mode: "token"; token: string };

export interface ServerConfig {
  host: string;
  port: number;
  dataDir: string;
  dbPath: string;
  checkpointsDir: string;
  auth: ServerAuthConfig;
  webDistDir: string;
  /** The only Chrome extension the extension API answers, or null to answer any extension. */
  extensionId: string | null;
  /** Test only: where the Submit Runner opens postings instead of the employer's page. */
  submitUrlRewrites: SubmitUrlRewrite[];
}

export function resolveDefaultWebDistDir(): string {
  return fileURLToPath(new URL("../../web/dist", import.meta.url));
}

function loadOrCreateInstanceToken(dataDir: string): string {
  const tokenPath = path.join(dataDir, "instance.token");
  if (fs.existsSync(tokenPath)) {
    const existing = fs.readFileSync(tokenPath, "utf8").trim();
    if (existing.length > 0) {
      return existing;
    }
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const generated = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(tokenPath, `${generated}\n`, { encoding: "utf8", mode: 0o600 });
  return generated;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const parsed = EnvSchema.parse({
    NIGHTSWATCH_HOST: env.NIGHTSWATCH_HOST || undefined,
    NIGHTSWATCH_PORT: env.NIGHTSWATCH_PORT || undefined,
    NIGHTSWATCH_DATA_DIR: env.NIGHTSWATCH_DATA_DIR || undefined,
    NIGHTSWATCH_DB_PATH: env.NIGHTSWATCH_DB_PATH || undefined,
    NIGHTSWATCH_AUTH_MODE: env.NIGHTSWATCH_AUTH_MODE || undefined,
    NIGHTSWATCH_TOKEN: env.NIGHTSWATCH_TOKEN || undefined,
    NIGHTSWATCH_WEB_DIST: env.NIGHTSWATCH_WEB_DIST || undefined,
    NIGHTSWATCH_EXTENSION_ID: env.NIGHTSWATCH_EXTENSION_ID || undefined,
    NIGHTSWATCH_SUBMIT_URL_MAP: env.NIGHTSWATCH_SUBMIT_URL_MAP || undefined,
  });

  const dataDir = path.resolve(parsed.NIGHTSWATCH_DATA_DIR ?? path.resolve(process.cwd(), "data"));
  const dbPath =
    parsed.NIGHTSWATCH_DB_PATH === ":memory:"
      ? ":memory:"
      : path.resolve(parsed.NIGHTSWATCH_DB_PATH ?? path.join(dataDir, "nightswatch.sqlite"));
  const checkpointsDir = path.join(dataDir, "checkpoints");
  const webDistDir = path.resolve(parsed.NIGHTSWATCH_WEB_DIST ?? resolveDefaultWebDistDir());

  const auth: ServerAuthConfig =
    parsed.NIGHTSWATCH_AUTH_MODE === "token"
      ? {
          mode: "token",
          token: parsed.NIGHTSWATCH_TOKEN ?? loadOrCreateInstanceToken(dataDir),
        }
      : { mode: "local" };

  return {
    host: parsed.NIGHTSWATCH_HOST,
    port: parsed.NIGHTSWATCH_PORT,
    dataDir,
    dbPath,
    checkpointsDir,
    auth,
    webDistDir,
    extensionId: parsed.NIGHTSWATCH_EXTENSION_ID ?? null,
    submitUrlRewrites: Object.entries(parsed.NIGHTSWATCH_SUBMIT_URL_MAP ?? {}).map(
      ([from, to]) => ({ from, to }),
    ),
  };
}
