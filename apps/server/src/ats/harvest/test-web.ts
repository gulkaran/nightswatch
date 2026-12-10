/**
 * An in-memory Common Crawl index and ATS web for harvest tests. Every URL not routed
 * answers 404, the way a missing board does.
 */

export const TEST_SNAPSHOTS = ["CC-MAIN-2026-47", "CC-MAIN-2026-43", "CC-MAIN-2026-39"] as const;

export type CdxPageBody = string | Response | (() => Response);

export interface FakeWebSpec {
  /** CDX pages per snapshot id, keyed by the decoded `url=` pattern. */
  cdx?: Partial<Record<string, Record<string, readonly CdxPageBody[]>>>;
  /** Exact-URL routes for ATS APIs and storefronts. */
  routes?: Record<string, () => Response>;
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function cdxLines(urls: readonly string[]): string {
  return urls.map((url) => JSON.stringify({ url })).join("\n");
}

/** A 200 whose body stream breaks after `text`, the way a cut connection does. */
export function cutResponse(text: string): Response {
  const bytes = new TextEncoder().encode(text);
  let sent = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent) {
        controller.error(new Error("socket hang up"));
        return;
      }
      sent = true;
      controller.enqueue(bytes);
    },
  });
  return new Response(stream, { status: 200 });
}

function toResponse(body: CdxPageBody): Response {
  if (typeof body === "string") {
    return new Response(body, { status: 200 });
  }
  return typeof body === "function" ? body() : body.clone();
}

export interface FakeWeb {
  readonly fetch: typeof fetch;
  /** Every URL requested, in order. */
  readonly requests: string[];
}

export function createFakeWeb(spec: FakeWebSpec): FakeWeb {
  const requests: string[] = [];
  const fetchImpl = async (input: Parameters<typeof fetch>[0]) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push(href);
    const url = new URL(href);

    if (href === "https://index.commoncrawl.org/collinfo.json") {
      return json(
        TEST_SNAPSHOTS.map((id) => ({
          id,
          "cdx-api": `https://index.commoncrawl.org/${id}-index`,
        })),
      );
    }

    const snapshot = url.pathname.match(/^\/(CC-MAIN-[\d-]+)-index$/)?.[1];
    if (url.hostname === "index.commoncrawl.org" && snapshot) {
      const pattern = url.searchParams.get("url") ?? "";
      const pages = spec.cdx?.[snapshot]?.[pattern];
      if (!pages) {
        return new Response("<html>504 Gateway Time-out</html>", { status: 504 });
      }
      if (url.searchParams.get("showNumPages") === "true") {
        return json({ pages: pages.length, pageSize: 1, blocks: pages.length });
      }
      const page = pages[Number(url.searchParams.get("page"))];
      return page === undefined ? new Response("", { status: 400 }) : toResponse(page);
    }

    const route = spec.routes?.[href];
    return route ? route() : new Response("Not Found", { status: 404 });
  };
  return { fetch: fetchImpl as typeof fetch, requests };
}

export function greenhouseJobs(token: string, company: string, locations: readonly string[]) {
  return {
    [`https://boards-api.greenhouse.io/v1/boards/${token}/jobs`]: () =>
      json({
        jobs: locations.map((name, index) => ({
          id: index + 1,
          location: { name },
          company_name: company,
        })),
      }),
  };
}

export function ashbyJobs(token: string, title: string, locations: readonly string[]) {
  return {
    [`https://api.ashbyhq.com/posting-api/job-board/${token}`]: () =>
      json({ jobs: locations.map((location, index) => ({ id: `${index}`, location })) }),
    [`https://jobs.ashbyhq.com/${token}`]: () =>
      new Response(`<html><head><title>${title} Jobs</title></head></html>`, { status: 200 }),
  };
}

export function leverJobs(
  token: string,
  title: string,
  postings: ReadonlyArray<{ location: string; country: string | null }>,
) {
  return {
    [`https://api.lever.co/v0/postings/${token}?mode=json`]: () =>
      json(
        postings.map((posting, index) => ({
          id: `${index}`,
          country: posting.country,
          categories: { location: posting.location },
        })),
      ),
    [`https://jobs.lever.co/${token}`]: () =>
      new Response(`<title>${title}</title>`, { status: 200 }),
  };
}
