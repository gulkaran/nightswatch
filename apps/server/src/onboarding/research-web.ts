import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { decodeHtmlEntities, htmlToPlainText } from "../ats/html.js";

export function publicResearchUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (
      value.length > 2048 ||
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
      !/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
      /(?:^|\.)(localhost|local|internal|test|invalid|example|onion)$/i.test(url.hostname)
    ) {
      return null;
    }
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_.+|fbclid|gclid|_ga)$/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    return url;
  } catch {
    return null;
  }
}

export function publicResearchAddress(address: string): boolean {
  if (isIP(address) === 6) {
    return (
      /^[23][a-f\d]{3}:/i.test(address) &&
      !/^(?:2001:db8:|2002:|3fff:)/i.test(address) &&
      !(
        address.toLowerCase().startsWith("2001:") &&
        Number.parseInt(address.split(":")[1] || "0", 16) < 0x200
      )
    );
  }
  if (isIP(address) !== 4) {
    return false;
  }
  const [a, b, c] = address.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a ?? 0) >= 224 ||
    (a === 100 && (b ?? 0) >= 64 && (b ?? 0) <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && (b ?? 0) >= 16 && (b ?? 0) <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

export interface ResearchPage {
  url: string;
  title?: string;
  text: string;
  links: string[];
  blogLinks?: string[];
  linkHints?: Record<string, { label: string; heading: string }>;
}

function stripTags(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function extractResearchHtml(html: string, url: string): ResearchPage {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch?.[1] ? stripTags(titleMatch[1]).slice(0, 140) : undefined;

  const cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, "");

  const links = new Set<string>();
  const blogLinks = new Set<string>();
  const linkHints: NonNullable<ResearchPage["linkHints"]> = {};

  let currentHeading = "";
  const tokenPattern = /<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>|<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

  for (const match of cleaned.matchAll(tokenPattern)) {
    if (match[1]) {
      currentHeading = stripTags(match[2] ?? "").slice(0, 256);
      continue;
    }
    const attrs = match[3] ?? "";
    const inner = match[4] ?? "";
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const rawHref = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3];
    if (!rawHref) {
      continue;
    }
    const ariaMatch = /\baria-label\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const ariaLabel = ariaMatch?.[1] ?? ariaMatch?.[2] ?? "";

    try {
      const candidate = publicResearchUrl(new URL(decodeHtmlEntities(rawHref), url).href);
      if (!candidate) {
        continue;
      }
      links.add(candidate.href);
      const label = (stripTags(inner) || decodeHtmlEntities(ariaLabel)).trim().slice(0, 256);
      if (/^(?:my |personal )?(?:blog|writing|journal|newsletter)$/i.test(label)) {
        blogLinks.add(candidate.href);
      }
      if (label || !linkHints[candidate.href]) {
        linkHints[candidate.href] = {
          label,
          heading: currentHeading,
        };
      }
    } catch {
      // Ignore malformed relative hrefs.
    }
  }

  const text = htmlToPlainText(cleaned);

  return {
    url,
    title,
    text,
    links: [...links],
    blogLinks: [...blogLinks],
    linkHints,
  };
}

interface DownloadResult {
  url: string;
  body: string;
  contentType: string;
}

export async function downloadPublicResource(
  value: string,
  options: {
    accept: string;
    contentType: RegExp;
    byteLimit: number;
    allowRedirect?: (url: URL) => boolean;
    signal?: AbortSignal;
  },
): Promise<{ url: string; body: Buffer; contentType: string }> {
  const timeout = AbortSignal.timeout(12_000);
  const bounded = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let target = value;

  for (let redirects = 0; redirects <= 3; redirects += 1) {
    bounded.throwIfAborted();
    const url = publicResearchUrl(target);
    if (!url || (redirects > 0 && options.allowRedirect && !options.allowRedirect(url))) {
      throw new Error("Public page unavailable");
    }

    const addresses = await Promise.race([
      lookup(url.hostname, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => {
        bounded.addEventListener("abort", () => reject(new Error("Public page unavailable")), {
          once: true,
        });
      }),
    ]);

    if (!addresses.length || addresses.some(({ address }) => !publicResearchAddress(address))) {
      throw new Error("Public page unavailable");
    }

    const selected = addresses[0];
    if (!selected) {
      throw new Error("Public page unavailable");
    }

    const result = await new Promise<
      { url: string; body: Buffer; contentType: string } | { redirect: string }
    >((resolve, reject) => {
      const req = request(
        url,
        {
          signal: bounded,
          agent: false,
          family: selected.family,
          lookup: (_hostname, lookupOptions, callback) => {
            if (lookupOptions.all) {
              callback(null, [selected]);
            } else {
              callback(null, selected.address, selected.family);
            }
          },
          headers: {
            "User-Agent": "Nightswatch-Profile/2.0",
            Accept: options.accept,
            "Accept-Encoding": "identity",
          },
        },
        (response) => {
          if (
            response.statusCode &&
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            response.headers.location
          ) {
            response.destroy();
            try {
              resolve({ redirect: new URL(response.headers.location, url).href });
            } catch {
              reject(new Error("Public page unavailable"));
            }
            return;
          }

          const contentType = response.headers["content-type"] ?? "";
          if (response.statusCode !== 200 || !options.contentType.test(contentType)) {
            response.destroy();
            reject(new Error("Public page unavailable"));
            return;
          }

          const chunks: Buffer[] = [];
          let bytes = 0;
          response.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > options.byteLimit) {
              response.destroy();
              reject(new Error("Public page unavailable"));
            } else {
              chunks.push(chunk);
            }
          });
          response.once("error", () => reject(new Error("Public page unavailable")));
          response.once("end", () =>
            resolve({
              url: url.href,
              body: Buffer.concat(chunks),
              contentType,
            }),
          );
        },
      );
      req.once("error", () => reject(new Error("Public page unavailable")));
      req.end();
    });

    if (!("redirect" in result)) {
      return result;
    }
    target = result.redirect;
  }

  throw new Error("Public page unavailable");
}

export async function downloadResearchPage(
  value: string,
  signal?: AbortSignal,
  allowRedirect?: (url: URL) => boolean,
): Promise<DownloadResult> {
  const result = await downloadPublicResource(value, {
    accept: "text/html, application/xml, text/xml, application/json, text/plain",
    contentType: /^(?:text\/(?:html|plain|xml)|application\/(?:xml|json|[^;]+\+json))(?:;|$)/i,
    byteLimit: 1024 * 1024,
    allowRedirect,
    signal,
  });
  return { ...result, body: result.body.toString("utf8") };
}

export async function readResearchPage(
  url: string,
  signal?: AbortSignal,
  allowRedirect?: (url: URL) => boolean,
): Promise<ResearchPage> {
  const result = await downloadResearchPage(url, signal, allowRedirect);

  if (
    /^(?:application|text)\/xml/i.test(result.contentType) ||
    /<(?:sitemapindex|urlset)\b/i.test(result.body.slice(0, 500))
  ) {
    const links = new Set<string>();
    for (const match of result.body.matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc>/gi)) {
      const loc = decodeHtmlEntities((match[1] ?? "").trim());
      const candidate = publicResearchUrl(loc);
      if (candidate) {
        links.add(candidate.href);
      }
    }
    return { url: result.url, text: "", links: [...links] };
  }

  if (/^text\/html/i.test(result.contentType)) {
    return extractResearchHtml(result.body, result.url);
  }

  if (new URL(result.url).hostname === "api.github.com") {
    const data = JSON.parse(result.body) as
      | Record<string, unknown>
      | Array<Record<string, unknown>>;
    let relevant: unknown;
    if (Array.isArray(data)) {
      relevant = data.map((repository) => ({
        name: repository.name,
        description: repository.description,
        language: repository.language,
        topics: repository.topics,
        html_url: repository.html_url,
        owner: {
          login:
            typeof repository.owner === "object" &&
            repository.owner !== null &&
            "login" in repository.owner
              ? (repository.owner as { login?: unknown }).login
              : undefined,
        },
        fork: repository.fork,
        archived: repository.archived,
      }));
    } else if (data.encoding === "base64" && typeof data.content === "string") {
      relevant = {
        encoding: "utf8",
        content: Buffer.from(data.content, "base64").toString("utf8"),
      };
    } else {
      relevant = {
        login: data.login,
        type: data.type,
        name: data.name,
        bio: data.bio,
        location: data.location,
        blog: data.blog,
        html_url: data.html_url,
        company: data.company,
      };
    }
    return { url: result.url, text: JSON.stringify(relevant), links: [] };
  }

  return {
    url: result.url,
    text: result.body,
    links: [],
  };
}
