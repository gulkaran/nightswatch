import type { NormalizedAtsPosting } from "@nightswatch/shared";
import {
  AtsJobNotFoundError,
  AtsRequestError,
  type BoardPollOutcome,
  type PollBoardContext,
  isEnterpriseThrottle,
} from "./client.js";
import { runPool } from "./pool.js";
import { DomainRateLimitPausedError } from "./rate-limit.js";

/**
 * Builds a poll outcome for a source whose listing names postings but whose bodies need one
 * detail request each. Seen postings are never fetched. When `shouldHydrate` is supplied and a
 * ref can construct a metadata-only posting via `skippedPosting`, refs rejected by Stage-A
 * metadata rules skip the detail HTTP fetch completely.
 */
export async function hydrateListing<
  TRef extends { readonly externalId: string; readonly publishedAt?: string | null },
>(params: {
  listed: readonly TRef[];
  seenExternalIds: PollBoardContext["seenExternalIds"];
  concurrency: number;
  signal?: AbortSignal;
  shouldHydrate?: PollBoardContext["shouldHydrate"];
  skippedPosting?: (ref: TRef) => NormalizedAtsPosting | null;
  fetchDetail: (ref: TRef) => Promise<NormalizedAtsPosting>;
  provesCoverage?: boolean;
  etag?: string | null;
  lastModified?: string | null;
}): Promise<BoardPollOutcome> {
  const listedIds = new Set<string>();
  const seen: string[] = [];
  const seenPublishedAt = new Map<string, string>();
  const toFetch: TRef[] = [];
  const postings: NormalizedAtsPosting[] = [];
  for (const ref of params.listed) {
    if (listedIds.has(ref.externalId)) {
      continue;
    }
    listedIds.add(ref.externalId);
    if (params.seenExternalIds.has(ref.externalId)) {
      seen.push(ref.externalId);
      if (ref.publishedAt) {
        seenPublishedAt.set(ref.externalId, ref.publishedAt);
      }
      continue;
    }
    if (params.shouldHydrate && params.skippedPosting) {
      const stub = params.skippedPosting(ref);
      if (stub !== null && !params.shouldHydrate(stub)) {
        postings.push(stub);
        continue;
      }
    }
    toFetch.push(ref);
  }

  const unreadable: string[] = [];
  let throttled = false;
  await runPool(toFetch, params.concurrency, async (ref) => {
    if (throttled || params.signal?.aborted) {
      unreadable.push(ref.externalId);
      return;
    }
    try {
      postings.push(await params.fetchDetail(ref));
    } catch (error) {
      if (error instanceof DomainRateLimitPausedError) {
        throttled = true;
        throw error;
      }
      if (error instanceof AtsRequestError && isEnterpriseThrottle(error.source, error.statusCode))
        throttled = true;
      if (!(error instanceof AtsJobNotFoundError)) {
        unreadable.push(ref.externalId);
      }
    }
  });

  return {
    postings,
    seenExternalIds: seen,
    seenPublishedAt,
    unreadableExternalIds: unreadable,
    completedCleanly: !throttled && params.signal?.aborted !== true,
    ...(params.provesCoverage !== undefined ? { provesCoverage: params.provesCoverage } : {}),
    ...(params.etag !== undefined ? { etag: params.etag } : {}),
    ...(params.lastModified !== undefined ? { lastModified: params.lastModified } : {}),
  };
}
