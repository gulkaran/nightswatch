import { type HttpMethod, Impit, type RequestInit as ImpitRequestInit } from "impit";

/** Statuses whose `Response` must have a null body. */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

let client: Impit | null = null;

/**
 * `fetch` over a Chrome TLS and HTTP/2 fingerprint, for career sites whose edge rejects
 * Node's own. One client is shared, so its connection pool is reused across requests.
 */
export const impitFetch: typeof fetch = async (input, init) => {
  client ??= new Impit({ browser: "chrome" });
  const response = await client.fetch(input, {
    method: (init?.method?.toUpperCase() ?? "GET") as HttpMethod,
    headers: new Headers(init?.headers),
    body: (init?.body ?? undefined) as ImpitRequestInit["body"],
    signal: init?.signal ?? undefined,
  });
  return new Response(NULL_BODY_STATUSES.has(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
};
