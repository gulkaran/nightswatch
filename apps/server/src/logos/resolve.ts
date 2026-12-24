import type { LogoTheme } from "@nightswatch/shared";
import { z } from "zod";

const RESERVED_TLDS = new Set([
  "arpa",
  "home",
  "internal",
  "invalid",
  "lan",
  "local",
  "localdomain",
  "localhost",
  "test",
]);

/**
 * A lowercase public hostname with an alphabetic TLD. The favicon provider fetches this host, so
 * IP literals, ports, paths, and LAN or reserved TLDs never parse.
 */
export const LogoDomainSchema = z
  .string()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
  .refine((domain) => !RESERVED_TLDS.has(domain.slice(domain.lastIndexOf(".") + 1)))
  .brand<"LogoDomain">();
export type LogoDomain = z.infer<typeof LogoDomainSchema>;

export type LogoProviderId = "logo_dev" | "board" | "hunter" | "favicon" | "ashby";
export type DirectLogoProviderId = Exclude<LogoProviderId, "ashby" | "board">;

export interface LogoCredentials {
  logoDevKey: string | null;
}

interface LogoProvider {
  id: DirectLogoProviderId;
  /** The image URL for the domain, or null when the provider cannot be used. */
  url(domain: LogoDomain, theme: LogoTheme, credentials: LogoCredentials): string | null;
  timeoutMs: number;
}

const LOGO_FETCH_TIMEOUT_MS = 5_000;
const FAVICON_FETCH_TIMEOUT_MS = 2_500;
const HTML_SCAN_MAX_BYTES = 128 * 1024;
const ASHBY_HTML_MAX_BYTES = 256 * 1024;
const LOGO_MAX_BYTES = 512 * 1024;

/** Tried in order. The first provider that serves an acceptable image wins. */
const LOGO_PROVIDERS: readonly LogoProvider[] = [
  {
    id: "logo_dev",
    // fallback=404 turns logo.dev's generated monogram into a miss. png keeps transparency.
    url: (domain, theme, { logoDevKey }) =>
      logoDevKey === null
        ? null
        : `https://img.logo.dev/${domain}?${new URLSearchParams({ token: logoDevKey, format: "png", theme, fallback: "404" })}`,
    timeoutMs: LOGO_FETCH_TIMEOUT_MS,
  },
  // Hunter answers 404 text/plain for a domain it has no logo for.
  {
    id: "hunter",
    url: (domain) => `https://logos.hunter.io/${domain}`,
    timeoutMs: LOGO_FETCH_TIMEOUT_MS,
  },
  {
    id: "favicon",
    url: (domain) => `https://${domain}/favicon.ico`,
    timeoutMs: FAVICON_FETCH_TIMEOUT_MS,
  },
];

export interface LogoImage {
  contentType: string;
  bytes: Buffer;
}

/**
 * `missing` means at least one provider answered without a usable image. `unreachable` means no
 * provider answered at all, as when the host is offline, so the miss is not worth remembering.
 */
export type LogoResolution =
  | { kind: "found"; provider: LogoProviderId; image: LogoImage }
  | { kind: "missing" }
  | { kind: "unreachable" };

/** The media type of a raster image. SVG is refused because it can carry script. */
function rasterImageType(header: string | null): string | null {
  const mediaType = header?.split(";")[0]?.trim().toLowerCase() ?? "";
  return mediaType.startsWith("image/") && mediaType !== "image/svg+xml" ? mediaType : null;
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Buffer | null> {
  if (response.body === null || Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      return null;
    }
    chunks.push(chunk);
  }
  return size === 0 ? null : Buffer.concat(chunks);
}

async function readPrefixText(response: Response, maxBytes: number): Promise<string> {
  if (response.body === null) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body) {
      const remaining = maxBytes - size;
      if (remaining <= 0) break;
      chunks.push(chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk);
      size += Math.min(chunk.byteLength, remaining);
      if (size >= maxBytes) break;
    }
  } finally {
    await response.body.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    if (parsed.username || parsed.password) return false;
    return LogoDomainSchema.safeParse(parsed.hostname.toLowerCase()).success;
  } catch {
    return false;
  }
}

type FetchImageOutcome =
  | { kind: "found"; image: LogoImage }
  | { kind: "rejected"; status: number }
  | { kind: "unreachable" };

export async function fetchLogoImage(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs = LOGO_FETCH_TIMEOUT_MS,
): Promise<FetchImageOutcome> {
  if (!isSafePublicHttpUrl(url)) {
    return { kind: "rejected", status: 400 };
  }
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: "image/*" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const contentType = rasterImageType(response.headers.get("content-type"));
    if (!response.ok || contentType === null) {
      await response.body?.cancel();
      return { kind: "rejected", status: response.status };
    }
    const bytes = await readBoundedBytes(response, LOGO_MAX_BYTES);
    return bytes === null
      ? { kind: "rejected", status: response.status }
      : { kind: "found", image: { contentType, bytes } };
  } catch {
    return { kind: "unreachable" };
  }
}

function parseIconLinksFromHtml(html: string, baseUrl: string): string[] {
  const candidates: Array<{ href: string; priority: number }> = [];
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of linkTags) {
    const rel = /\brel\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    if (!/\bicon\b/.test(rel)) continue;
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.trim();
    if (!href || href.startsWith("data:")) continue;
    const type = /\btype\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    if (type.includes("svg") || /\.svg(?:[?#]|$)/i.test(href)) continue;
    if (!URL.canParse(href, baseUrl)) continue;
    const resolved = new URL(href, baseUrl).toString();
    if (!isSafePublicHttpUrl(resolved)) continue;
    const priority = rel.includes("apple-touch-icon")
      ? 0
      : type.includes("png") || /\.png(?:[?#]|$)/i.test(resolved)
        ? 1
        : 2;
    candidates.push({ href: resolved, priority });
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return [...new Set(candidates.map((c) => c.href))].slice(0, 3);
}

async function fetchHtmlFavicon(
  domain: LogoDomain,
  fetchImpl: typeof fetch,
): Promise<LogoImage | null> {
  try {
    const response = await fetchImpl(`https://${domain}`, {
      headers: { Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(FAVICON_FETCH_TIMEOUT_MS),
    });
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (!response.ok || !contentType.includes("text/html")) {
      await response.body?.cancel();
      return null;
    }
    const html = await readPrefixText(response, HTML_SCAN_MAX_BYTES);
    const links = parseIconLinksFromHtml(html, response.url || `https://${domain}`);
    for (const iconUrl of links) {
      const outcome = await fetchLogoImage(iconUrl, fetchImpl, FAVICON_FETCH_TIMEOUT_MS);
      if (outcome.kind === "found") {
        return outcome.image;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export interface AshbyBoardBrand {
  logoUrl: string | null;
  websiteDomain: LogoDomain | null;
}

function unescapeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}

export async function extractAshbyBoardBrand(
  boardToken: string,
  fetchImpl: typeof fetch,
): Promise<AshbyBoardBrand> {
  try {
    const response = await fetchImpl(`https://jobs.ashbyhq.com/${encodeURIComponent(boardToken)}`, {
      headers: { Accept: "text/html" },
      signal: AbortSignal.timeout(3_500),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { logoUrl: null, websiteDomain: null };
    }
    const html = await readPrefixText(response, ASHBY_HTML_MAX_BYTES);
    const square = /"logoSquareImageUrl"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(html)?.[1];
    const wordmark = /"logoWordmarkImageUrl"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(html)?.[1];
    const rawLogoUrl = square
      ? unescapeJsonString(square)
      : wordmark
        ? unescapeJsonString(wordmark)
        : null;
    const logoUrl = rawLogoUrl && isSafePublicHttpUrl(rawLogoUrl) ? rawLogoUrl : null;

    const websiteMatch =
      /"publicWebsite"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(html)?.[1] ??
      /"website"\s*:\s*"((?:[^"\\]|\\.)+)"/.exec(html)?.[1];
    let websiteDomain: LogoDomain | null = null;
    if (websiteMatch) {
      try {
        const parsedUrl = new URL(unescapeJsonString(websiteMatch));
        const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, "");
        const domainResult = LogoDomainSchema.safeParse(host);
        if (domainResult.success) {
          websiteDomain = domainResult.data;
        }
      } catch {
        websiteDomain = null;
      }
    }
    return { logoUrl, websiteDomain };
  } catch {
    return { logoUrl: null, websiteDomain: null };
  }
}

export async function resolveLogo(
  domain: LogoDomain,
  theme: LogoTheme,
  credentials: LogoCredentials,
  fetchImpl: typeof fetch,
  providerIds?: readonly DirectLogoProviderId[],
): Promise<LogoResolution> {
  const providers = providerIds
    ? LOGO_PROVIDERS.filter((provider) => providerIds.includes(provider.id))
    : LOGO_PROVIDERS;
  let answered = false;
  for (const provider of providers) {
    const url = provider.url(domain, theme, credentials);
    if (url === null) {
      continue;
    }
    const outcome = await fetchLogoImage(url, fetchImpl, provider.timeoutMs);
    if (outcome.kind === "unreachable") {
      continue;
    }
    if (outcome.kind === "rejected") {
      answered = true;
      if (provider.id === "favicon" && outcome.status === 404) {
        const htmlIcon = await fetchHtmlFavicon(domain, fetchImpl);
        if (htmlIcon) {
          return { kind: "found", provider: "favicon", image: htmlIcon };
        }
      }
      continue;
    }
    return { kind: "found", provider: provider.id, image: outcome.image };
  }
  return answered ? { kind: "missing" } : { kind: "unreachable" };
}
