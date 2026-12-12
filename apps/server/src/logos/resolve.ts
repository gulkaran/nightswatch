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

export type LogoProviderId = "logo_dev" | "hunter" | "favicon";

export interface LogoCredentials {
  logoDevKey: string | null;
}

interface LogoProvider {
  id: LogoProviderId;
  /** The image URL for the domain, or null when the provider cannot be used. */
  url(domain: LogoDomain, credentials: LogoCredentials): string | null;
}

/** Tried in order. The first provider that serves an acceptable image wins. */
const LOGO_PROVIDERS: readonly LogoProvider[] = [
  {
    id: "logo_dev",
    // fallback=404 turns logo.dev's generated monogram into a miss. png keeps transparency.
    url: (domain, { logoDevKey }) =>
      logoDevKey === null
        ? null
        : `https://img.logo.dev/${domain}?${new URLSearchParams({ token: logoDevKey, format: "png", fallback: "404" })}`,
  },
  // Hunter answers 404 text/plain for a domain it has no logo for.
  { id: "hunter", url: (domain) => `https://logos.hunter.io/${domain}` },
  { id: "favicon", url: (domain) => `https://${domain}/favicon.ico` },
];

const LOGO_FETCH_TIMEOUT_MS = 5_000;
const LOGO_MAX_BYTES = 512 * 1024;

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

/** The body, or null when it is empty or larger than LOGO_MAX_BYTES. */
async function readImageBytes(response: Response): Promise<Buffer | null> {
  if (response.body === null || Number(response.headers.get("content-length")) > LOGO_MAX_BYTES) {
    await response.body?.cancel();
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > LOGO_MAX_BYTES) {
      return null;
    }
    chunks.push(chunk);
  }
  return size === 0 ? null : Buffer.concat(chunks);
}

async function fetchLogoImage(
  url: string,
  fetchImpl: typeof fetch,
): Promise<LogoImage | "rejected" | "unreachable"> {
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: "image/*" },
      signal: AbortSignal.timeout(LOGO_FETCH_TIMEOUT_MS),
    });
    const contentType = rasterImageType(response.headers.get("content-type"));
    if (!response.ok || contentType === null) {
      await response.body?.cancel();
      return "rejected";
    }
    const bytes = await readImageBytes(response);
    return bytes === null ? "rejected" : { contentType, bytes };
  } catch {
    return "unreachable";
  }
}

export async function resolveLogo(
  domain: LogoDomain,
  credentials: LogoCredentials,
  fetchImpl: typeof fetch,
): Promise<LogoResolution> {
  let answered = false;
  for (const provider of LOGO_PROVIDERS) {
    const url = provider.url(domain, credentials);
    if (url === null) {
      continue;
    }
    const outcome = await fetchLogoImage(url, fetchImpl);
    if (outcome === "unreachable") {
      continue;
    }
    if (outcome === "rejected") {
      answered = true;
      continue;
    }
    return { kind: "found", provider: provider.id, image: outcome };
  }
  return answered ? { kind: "missing" } : { kind: "unreachable" };
}
