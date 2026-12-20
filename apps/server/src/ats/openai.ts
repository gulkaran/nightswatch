import { parse } from "node-html-parser";
import { type AtsFetchOptions, AtsRequestError, fetchAtsResponse } from "./client.js";

// Localized OpenAI pages link to the same Ashby postings as their English versions.
export function openAiCareersPath(url: URL): string | null {
  if (
    !/^https?:$/.test(url.protocol) ||
    !/^(?:www\.)?openai\.com$/.test(url.host) ||
    url.username ||
    url.password
  )
    return null;
  const match = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?careers(?:\/([a-z0-9_()+-]+))?\/?$/i.exec(
    url.pathname,
  );
  return match ? (match[1] ?? "search") : null;
}

/** The branded slug is mutable. Use the unique Ashby application link as identity. */
export async function resolveOpenAiPosting(url: URL, options: AtsFetchOptions): Promise<URL> {
  const slug = openAiCareersPath(url);
  if (!slug || slug === "search") return url;
  const page = `https://openai.com/careers/${slug}/`;
  const response = await fetchAtsResponse({
    source: "ashby",
    url: page,
    options,
    notFoundContext: { boardToken: "openai", externalId: slug },
  });
  const links = parse(await response.text()).querySelectorAll("a[href]");
  const ids = new Set<string>();
  for (const link of links) {
    const href = URL.parse(link.getAttribute("href") ?? "");
    if (href?.origin !== "https://jobs.ashbyhq.com") continue;
    const id = /^\/openai\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\/application\/?$/i.exec(
      href.pathname,
    )?.[1];
    if (id) ids.add(id);
  }
  if (ids.size !== 1) {
    throw new AtsRequestError(
      "ashby",
      page,
      response.status,
      "Expected one OpenAI application link",
    );
  }
  return new URL(`https://jobs.ashbyhq.com/openai/${[...ids][0]}`);
}
