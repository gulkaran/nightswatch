import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { companyLogos } from "../db/schema.js";
import { getConnectionSecret } from "../settings/secrets.js";
import { type LogoDomain, type LogoImage, resolveLogo } from "./resolve.js";

export { LogoDomainSchema, type LogoDomain, type LogoImage } from "./resolve.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const FOUND_TTL_MS = 30 * DAY_MS;
const MISSING_TTL_MS = 7 * DAY_MS;

export interface LogoService {
  /** The cached or freshly resolved logo, or null when no provider has one. */
  get(domain: LogoDomain): Promise<LogoImage | null>;
  /** Forgets cached logos and in-flight resolutions so the next request walks the providers again. */
  clearCache(): void;
}

export function createLogoService(deps: {
  db: AppDatabase;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): LogoService {
  const { db } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  // One resolution per domain at a time, because the sidebar requests many logos at once.
  const inFlight = new Map<LogoDomain, Promise<LogoImage | null>>();
  // clearCache bumps this so a resolution that started under the old providers is not stored.
  let generation = 0;

  async function resolveAndStore(domain: LogoDomain): Promise<LogoImage | null> {
    const startedIn = generation;
    const resolution = await resolveLogo(
      domain,
      { logoDevKey: getConnectionSecret(db, "logo_dev") },
      fetchImpl,
    );
    if (resolution.kind === "unreachable") {
      return null;
    }
    const image = resolution.kind === "found" ? resolution.image : null;
    if (startedIn === generation) {
      const row = {
        provider: resolution.kind === "found" ? resolution.provider : null,
        contentType: image?.contentType ?? null,
        bytes: image?.bytes ?? null,
        fetchedAt: new Date(now()).toISOString(),
      };
      db.insert(companyLogos)
        .values({ domain, ...row })
        .onConflictDoUpdate({ target: companyLogos.domain, set: row })
        .run();
    }
    return image;
  }

  return {
    async get(domain) {
      const row = db.select().from(companyLogos).where(eq(companyLogos.domain, domain)).get();
      const ttlMs = row?.bytes === null ? MISSING_TTL_MS : FOUND_TTL_MS;
      if (row && now() - Date.parse(row.fetchedAt) < ttlMs) {
        return row.bytes === null || row.contentType === null
          ? null
          : { contentType: row.contentType, bytes: row.bytes };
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
    },
    clearCache() {
      generation += 1;
      inFlight.clear();
      db.delete(companyLogos).run();
    },
  };
}
