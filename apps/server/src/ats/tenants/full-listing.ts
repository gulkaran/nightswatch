import type { AtsSourceId } from "@nightswatch/shared";
import type { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type ConditionalCacheHeaders,
  fetchAtsConditional,
} from "../client.js";

export type FullListingResult<T> =
  | {
      readonly notModified: true;
      readonly etag: string | null;
      readonly lastModified: string | null;
    }
  | {
      readonly notModified: false;
      readonly items: T[];
      readonly etag: string | null;
      readonly lastModified: string | null;
    };

/** A single-response feed must establish coverage before absent postings can be closed. */
export async function fetchFullListingConditional<T>(
  source: AtsSourceId,
  url: string,
  schema: z.ZodType<T[], z.ZodTypeDef, unknown>,
  options?: AtsFetchOptions,
  conditional?: ConditionalCacheHeaders,
): Promise<FullListingResult<T>> {
  const result = await fetchAtsConditional({
    source,
    url,
    options,
    conditional,
    headers: { Accept: "application/json" },
  });
  if (result.notModified) {
    return result;
  }
  const { response, etag, lastModified } = result;
  if (
    response.status !== 200 ||
    response.headers.has("content-range") ||
    /rel="?next\b/i.test(response.headers.get("link") ?? "")
  ) {
    await response.body?.cancel();
    throw new AtsRequestError(source, url, response.status, "Partial listing");
  }
  const parsed = schema.safeParse(await response.json().catch(() => null));
  const total = response.headers.get("x-total-count");
  if (!parsed.success || (total !== null && Number(total) !== parsed.data.length))
    throw new AtsRequestError(source, url, 200, "Invalid or incomplete listing");
  return { notModified: false, items: parsed.data, etag, lastModified };
}

export async function fetchFullListing<T>(
  source: AtsSourceId,
  url: string,
  schema: z.ZodType<T[], z.ZodTypeDef, unknown>,
  options?: AtsFetchOptions,
): Promise<T[]> {
  const result = await fetchFullListingConditional(source, url, schema, options);
  if (result.notModified) {
    throw new AtsRequestError(source, url, 304, "Unexpected 304 Not Modified");
  }
  return result.items;
}
