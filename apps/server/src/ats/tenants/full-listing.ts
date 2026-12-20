import type { AtsSourceId } from "@nightswatch/shared";
import type { z } from "zod";
import { type AtsFetchOptions, AtsRequestError, fetchAtsResponse } from "../client.js";

/** A single-response feed must establish coverage before absent postings can be closed. */
export async function fetchFullListing<T>(
  source: AtsSourceId,
  url: string,
  schema: z.ZodType<T[], z.ZodTypeDef, unknown>,
  options?: AtsFetchOptions,
): Promise<T[]> {
  const response = await fetchAtsResponse({
    source,
    url,
    options,
    headers: { Accept: "application/json" },
  });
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
  return parsed.data;
}
