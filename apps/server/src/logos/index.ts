import { deriveCompanyDomain } from "@nightswatch/shared";
import { and, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { boards, companyLogos } from "../db/schema.js";
import { getConnectionSecret } from "../settings/secrets.js";
import {
  type LogoDomain,
  LogoDomainSchema,
  type LogoImage,
  type LogoResolution,
  extractAshbyBoardBrand,
  fetchLogoImage,
  resolveLogo,
} from "./resolve.js";

export { LogoDomainSchema, type LogoDomain, type LogoImage } from "./resolve.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const FOUND_TTL_MS = 30 * DAY_MS;
const MISSING_TTL_MS = 7 * DAY_MS;
const MEMORY_CACHE_LIMIT = 500;

export type LogoLookupResult =
  | { kind: "found"; image: LogoImage }
  | { kind: "missing" }
  | { kind: "unreachable" };

export interface LogoService {
  /** The cached or freshly resolved logo, or null when no provider has one. */
  get(domain: LogoDomain): Promise<LogoImage | null>;
  /** Like `get`, distinguishing a remembered miss from an unreachable lookup. */
  lookup(domain: LogoDomain): Promise<LogoLookupResult>;
  /** Forgets cached logos and in-flight resolutions so the next request walks the providers again. */
  clearCache(): void;
}

interface MemoryCacheEntry {
  image: LogoImage | null;
  expiresAt: number;
}

export function createLogoService(deps: {
  db: AppDatabase;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): LogoService {
  const { db } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  // One resolution per domain at a time, because Mission Control requests many logos at once.
  const inFlight = new Map<LogoDomain, Promise<LogoLookupResult>>();
  const memoryCache = new Map<LogoDomain, MemoryCacheEntry>();
  let cachedLogoDevKey: string | null | undefined;
  // clearCache bumps this so a resolution that started under the old providers is not stored.
  let generation = 0;

  function setMemoryCache(domain: LogoDomain, image: LogoImage | null, expiresAt: number): void {
    memoryCache.delete(domain);
    memoryCache.set(domain, { image, expiresAt });
    if (memoryCache.size > MEMORY_CACHE_LIMIT) {
      const oldest = memoryCache.keys().next().value;
      if (oldest !== undefined) {
        memoryCache.delete(oldest);
      }
    }
  }

  function readLogoDevKey(): string | null {
    if (cachedLogoDevKey === undefined) {
      cachedLogoDevKey = getConnectionSecret(db, "logo_dev");
    }
    return cachedLogoDevKey;
  }

  async function resolveAshbyFallback(
    domain: LogoDomain,
    credentials: { logoDevKey: string | null },
  ): Promise<LogoResolution | null> {
    const ashbyBoards = db
      .select({
        id: boards.id,
        boardToken: boards.boardToken,
        company: boards.company,
        companyLogoUrl: boards.companyLogoUrl,
      })
      .from(boards)
      .where(and(eq(boards.source, "ashby"), eq(boards.status, "active")))
      .all();
    const match = ashbyBoards.find((board) => deriveCompanyDomain(board.company) === domain);
    if (!match) {
      return null;
    }
    if (match.companyLogoUrl) {
      const existing = await fetchLogoImage(match.companyLogoUrl, fetchImpl);
      if (existing.kind === "found") {
        return { kind: "found", provider: "ashby", image: existing.image };
      }
    }
    const brand = await extractAshbyBoardBrand(match.boardToken, fetchImpl);
    if (brand.logoUrl) {
      const fetched = await fetchLogoImage(brand.logoUrl, fetchImpl);
      if (fetched.kind === "found") {
        db.update(boards)
          .set({ companyLogoUrl: brand.logoUrl })
          .where(eq(boards.id, match.id))
          .run();
        return { kind: "found", provider: "ashby", image: fetched.image };
      }
    }
    if (brand.websiteDomain && brand.websiteDomain !== domain) {
      const websiteResolution = await resolveLogo(brand.websiteDomain, credentials, fetchImpl);
      if (websiteResolution.kind === "found") {
        return websiteResolution;
      }
    }
    return null;
  }

  function startupAliasDomain(domain: LogoDomain): LogoDomain | null {
    const bareComMatch = /^([a-z0-9-]{3,})\.com$/.exec(domain);
    if (!bareComMatch?.[1] || bareComMatch[1].startsWith("get")) {
      return null;
    }
    const parsed = LogoDomainSchema.safeParse(`get${bareComMatch[1]}.com`);
    return parsed.success ? parsed.data : null;
  }

  async function resolveWithFallbacks(domain: LogoDomain): Promise<LogoResolution> {
    const credentials = { logoDevKey: readLogoDevKey() };
    const primary = await resolveLogo(domain, credentials, fetchImpl);
    if (primary.kind !== "missing") {
      return primary;
    }
    const ashby = await resolveAshbyFallback(domain, credentials);
    if (ashby?.kind === "found") {
      return ashby;
    }
    const aliasDomain = startupAliasDomain(domain);
    if (aliasDomain) {
      const alt = await resolveLogo(aliasDomain, credentials, fetchImpl);
      if (alt.kind === "found") {
        return alt;
      }
    }
    return primary;
  }

  async function resolveAndStore(domain: LogoDomain): Promise<LogoLookupResult> {
    const startedIn = generation;
    const resolution = await resolveWithFallbacks(domain);
    if (resolution.kind === "unreachable") {
      return { kind: "unreachable" };
    }
    const image = resolution.kind === "found" ? resolution.image : null;
    if (startedIn === generation) {
      const fetchedAtMs = now();
      const row = {
        provider: resolution.kind === "found" ? resolution.provider : null,
        contentType: image?.contentType ?? null,
        bytes: image?.bytes ?? null,
        fetchedAt: new Date(fetchedAtMs).toISOString(),
      };
      db.insert(companyLogos)
        .values({ domain, ...row })
        .onConflictDoUpdate({ target: companyLogos.domain, set: row })
        .run();
      setMemoryCache(domain, image, fetchedAtMs + (image === null ? MISSING_TTL_MS : FOUND_TTL_MS));
    }
    return image ? { kind: "found", image } : { kind: "missing" };
  }

  async function lookup(domain: LogoDomain): Promise<LogoLookupResult> {
    const currentMs = now();
    const mem = memoryCache.get(domain);
    if (mem) {
      if (currentMs < mem.expiresAt) {
        memoryCache.delete(domain);
        memoryCache.set(domain, mem);
        return mem.image ? { kind: "found", image: mem.image } : { kind: "missing" };
      }
      memoryCache.delete(domain);
    }

    const row = db.select().from(companyLogos).where(eq(companyLogos.domain, domain)).get();
    const ttlMs = row?.bytes === null ? MISSING_TTL_MS : FOUND_TTL_MS;
    if (row) {
      const expiresAt = Date.parse(row.fetchedAt) + ttlMs;
      if (currentMs < expiresAt) {
        const image =
          row.bytes === null || row.contentType === null
            ? null
            : { contentType: row.contentType, bytes: row.bytes };
        setMemoryCache(domain, image, expiresAt);
        return image ? { kind: "found", image } : { kind: "missing" };
      }
    }

    const pending = inFlight.get(domain);
    if (pending) {
      return pending;
    }
    const task = resolveAndStore(domain).finally(() => {
      if (inFlight.get(domain) === task) {
        inFlight.delete(domain);
      }
    });
    inFlight.set(domain, task);
    return task;
  }

  return {
    lookup,
    async get(domain) {
      const result = await lookup(domain);
      return result.kind === "found" ? result.image : null;
    },
    clearCache() {
      generation += 1;
      inFlight.clear();
      memoryCache.clear();
      cachedLogoDevKey = undefined;
      db.delete(companyLogos).run();
    },
  };
}
