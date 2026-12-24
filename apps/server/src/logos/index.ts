import { type LogoTheme, deriveCompanyDomain } from "@nightswatch/shared";
import { and, eq, isNotNull } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { boards, companyLogos, jobPostings } from "../db/schema.js";
import { getConnectionSecret } from "../settings/secrets.js";
import { ensureLogoContrast } from "./contrast.js";
import {
  type LogoDomain,
  type LogoImage,
  type LogoResolution,
  extractAshbyBoardBrand,
  fetchLogoImage,
  isSafePublicHttpUrl,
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
  get(domain: LogoDomain, theme?: LogoTheme): Promise<LogoImage | null>;
  /** Like `get`, distinguishing a remembered miss from an unreachable lookup. */
  lookup(domain: LogoDomain, theme?: LogoTheme): Promise<LogoLookupResult>;
  /** Forgets cached logos and in-flight resolutions so the next request walks the providers again. */
  clearCache(): void;
}

interface MemoryCacheEntry {
  image: LogoImage | null;
  expiresAt: number;
}

function cacheKey(domain: LogoDomain, theme: LogoTheme): string {
  return `${domain}\0${theme}`;
}

export function createLogoService(deps: {
  db: AppDatabase;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): LogoService {
  const { db } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const inFlight = new Map<string, Promise<LogoLookupResult>>();
  const memoryCache = new Map<string, MemoryCacheEntry>();
  let cachedLogoDevKey: string | null | undefined;
  // clearCache bumps this so a resolution that started under the old providers is not stored.
  let generation = 0;

  function setMemoryCache(key: string, image: LogoImage | null, expiresAt: number): void {
    memoryCache.delete(key);
    memoryCache.set(key, { image, expiresAt });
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

  async function resolveBoardLogoFallback(
    domain: LogoDomain,
  ): Promise<{ resolution: LogoResolution | null; answered: boolean }> {
    const candidateUrls = new Set<string>();

    const activeBoards = db
      .select({
        company: boards.company,
        companyLogoUrl: boards.companyLogoUrl,
      })
      .from(boards)
      .where(and(eq(boards.status, "active"), isNotNull(boards.companyLogoUrl)))
      .all();
    for (const board of activeBoards) {
      const url = board.companyLogoUrl?.trim();
      if (url && isSafePublicHttpUrl(url) && deriveCompanyDomain(board.company) === domain) {
        candidateUrls.add(url);
      }
    }

    const postingRows = db
      .select({
        company: jobPostings.company,
        url: jobPostings.url,
        companyLogoUrl: jobPostings.companyLogoUrl,
      })
      .from(jobPostings)
      .where(isNotNull(jobPostings.companyLogoUrl))
      .all();
    for (const row of postingRows) {
      const url = row.companyLogoUrl?.trim();
      if (url && isSafePublicHttpUrl(url) && deriveCompanyDomain(row.company, row.url) === domain) {
        candidateUrls.add(url);
      }
    }

    let answered = false;
    for (const url of candidateUrls) {
      const outcome = await fetchLogoImage(url, fetchImpl);
      if (outcome.kind === "found") {
        return {
          resolution: { kind: "found", provider: "board", image: outcome.image },
          answered: true,
        };
      }
      if (outcome.kind === "rejected") {
        answered = true;
      }
    }
    return { resolution: null, answered };
  }

  async function resolveAshbyFallback(
    domain: LogoDomain,
    theme: LogoTheme,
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
    const brand = await extractAshbyBoardBrand(match.boardToken, fetchImpl);
    if (brand.logoUrl && brand.logoUrl !== match.companyLogoUrl) {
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
      const websiteResolution = await resolveLogo(
        brand.websiteDomain,
        theme,
        credentials,
        fetchImpl,
      );
      if (websiteResolution.kind === "found") {
        return websiteResolution;
      }
    }
    return null;
  }

  async function resolveWithFallbacks(
    domain: LogoDomain,
    theme: LogoTheme,
  ): Promise<LogoResolution> {
    const credentials = { logoDevKey: readLogoDevKey() };
    let answered = false;

    if (credentials.logoDevKey !== null) {
      const logoDev = await resolveLogo(domain, theme, credentials, fetchImpl, ["logo_dev"]);
      if (logoDev.kind === "found") {
        return logoDev;
      }
      if (logoDev.kind === "missing") {
        answered = true;
      }
    }

    const boardLogo = await resolveBoardLogoFallback(domain);
    if (boardLogo.resolution?.kind === "found") {
      return boardLogo.resolution;
    }
    if (boardLogo.answered) {
      answered = true;
    }

    const fallback = await resolveLogo(domain, theme, credentials, fetchImpl, [
      "hunter",
      "favicon",
    ]);
    if (fallback.kind === "found") {
      return fallback;
    }
    if (fallback.kind === "missing") {
      answered = true;
    }

    if (!answered) {
      return { kind: "unreachable" };
    }

    const ashby = await resolveAshbyFallback(domain, theme, credentials);
    if (ashby?.kind === "found") {
      return ashby;
    }
    return { kind: "missing" };
  }

  async function resolveAndStore(domain: LogoDomain, theme: LogoTheme): Promise<LogoLookupResult> {
    const startedIn = generation;
    const resolution = await resolveWithFallbacks(domain, theme);
    if (resolution.kind === "unreachable") {
      return { kind: "unreachable" };
    }
    const image = resolution.kind === "found" ? ensureLogoContrast(resolution.image, theme) : null;
    if (startedIn === generation) {
      const fetchedAtMs = now();
      const row = {
        provider: resolution.kind === "found" ? resolution.provider : null,
        contentType: image?.contentType ?? null,
        bytes: image?.bytes ?? null,
        fetchedAt: new Date(fetchedAtMs).toISOString(),
      };
      db.insert(companyLogos)
        .values({ domain, theme, ...row })
        .onConflictDoUpdate({ target: [companyLogos.domain, companyLogos.theme], set: row })
        .run();
      setMemoryCache(
        cacheKey(domain, theme),
        image,
        fetchedAtMs + (image === null ? MISSING_TTL_MS : FOUND_TTL_MS),
      );
    }
    return image ? { kind: "found", image } : { kind: "missing" };
  }

  async function lookup(domain: LogoDomain, theme: LogoTheme = "light"): Promise<LogoLookupResult> {
    const key = cacheKey(domain, theme);
    const currentMs = now();
    const mem = memoryCache.get(key);
    if (mem) {
      if (currentMs < mem.expiresAt) {
        memoryCache.delete(key);
        memoryCache.set(key, mem);
        return mem.image ? { kind: "found", image: mem.image } : { kind: "missing" };
      }
      memoryCache.delete(key);
    }

    const row = db
      .select()
      .from(companyLogos)
      .where(and(eq(companyLogos.domain, domain), eq(companyLogos.theme, theme)))
      .get();
    const ttlMs = row?.bytes === null ? MISSING_TTL_MS : FOUND_TTL_MS;
    if (row) {
      const expiresAt = Date.parse(row.fetchedAt) + ttlMs;
      if (currentMs < expiresAt) {
        const image =
          row.bytes === null || row.contentType === null
            ? null
            : { contentType: row.contentType, bytes: row.bytes };
        setMemoryCache(key, image, expiresAt);
        return image ? { kind: "found", image } : { kind: "missing" };
      }
    }

    const pending = inFlight.get(key);
    if (pending) {
      return pending;
    }
    const task = resolveAndStore(domain, theme).finally(() => {
      if (inFlight.get(key) === task) {
        inFlight.delete(key);
      }
    });
    inFlight.set(key, task);
    return task;
  }

  return {
    lookup,
    async get(domain, theme = "light") {
      const result = await lookup(domain, theme);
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
