import type { NormalizedAtsPosting } from "@nightswatch/shared";
import {
  AtsJobNotFoundError,
  AtsRequestError,
  type BoardPollOutcome,
  type PollBoardContext,
  isEnterpriseThrottle,
} from "./client.js";
import { runPool } from "./pool.js";

/**
 * Builds a poll outcome for a source whose listing names postings but whose bodies need one
 * detail request each. Seen postings are never fetched. A detail that answers not found is
 * gone, so it is dropped; any other failure leaves the posting unreadable. Refs still queued
 * when `signal` aborts count as unreadable too, since the listing did show them.
 *
 * A ref may carry the publish date its listing row shows. Seen postings report it, so a
 * stored posting without a date gets one without a detail request.
 *
 * `fetchDetail` must return a posting whose `externalId` equals the ref's.
 */
export async function hydrateListing<
  TRef extends { readonly externalId: string; readonly publishedAt?: string | null },
>(params: {
  listed: readonly TRef[];
  seenExternalIds: PollBoardContext["seenExternalIds"];
  concurrency: number;
  signal?: AbortSignal;
  fetchDetail: (ref: TRef) => Promise<NormalizedAtsPosting>;
}): Promise<BoardPollOutcome> {
  const listedIds = new Set<string>();
  const seen: string[] = [];
  const seenPublishedAt = new Map<string, string>();
  const toFetch: TRef[] = [];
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
    } else {
      toFetch.push(ref);
    }
  }

  const postings: NormalizedAtsPosting[] = [];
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
  };
}
