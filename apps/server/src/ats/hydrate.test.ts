import type { NormalizedAtsPosting } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { AtsJobNotFoundError, AtsRequestError } from "./client.js";
import { hydrateListing } from "./hydrate.js";

interface Ref {
  readonly externalId: string;
  readonly publishedAt?: string | null;
}

function posting(externalId: string): NormalizedAtsPosting {
  return {
    source: "apple",
    externalId,
    company: "Apple",
    companyLogoUrl: null,
    title: `Engineer ${externalId}`,
    location: "Cupertino, California, United States",
    remotePolicy: "Onsite",
    salaryRange: null,
    url: `https://jobs.apple.com/en-us/details/${externalId}`,
    description: "Build things.",
    publishedAt: null,
  };
}

function refs(...ids: string[]): Ref[] {
  return ids.map((externalId) => ({ externalId }));
}

describe("hydrateListing", () => {
  it("reports the listing's publish dates for seen postings", async () => {
    const outcome = await hydrateListing({
      listed: [
        { externalId: "dated", publishedAt: "2026-12-09T00:00:00.000Z" },
        { externalId: "undated", publishedAt: null },
        { externalId: "new", publishedAt: "2026-12-11T00:00:00.000Z" },
      ],
      seenExternalIds: new Set(["dated", "undated"]),
      concurrency: 1,
      fetchDetail: async (ref) => posting(ref.externalId),
    });

    expect([...outcome.seenPublishedAt]).toEqual([["dated", "2026-12-09T00:00:00.000Z"]]);
  });

  it("fetches only unseen postings, each once, and reports seen ones without a request", async () => {
    const fetched: string[] = [];
    const outcome = await hydrateListing({
      listed: refs("1", "2", "3", "2", "1"),
      seenExternalIds: new Set(["1"]),
      concurrency: 2,
      fetchDetail: async (ref) => {
        fetched.push(ref.externalId);
        return posting(ref.externalId);
      },
    });

    expect(fetched.sort()).toEqual(["2", "3"]);
    expect(outcome.postings.map((entry) => entry.externalId).sort()).toEqual(["2", "3"]);
    expect(outcome.seenExternalIds).toEqual(["1"]);
    expect(outcome.unreadableExternalIds).toEqual([]);
    expect(outcome.completedCleanly).toBe(true);
  });

  it("drops a posting whose detail is gone and marks a rate-limited one unreadable", async () => {
    const outcome = await hydrateListing({
      listed: refs("live", "gone", "limited"),
      seenExternalIds: new Set(),
      concurrency: 3,
      fetchDetail: async (ref) => {
        if (ref.externalId === "gone") {
          throw new AtsJobNotFoundError("apple", "apple", ref.externalId);
        }
        if (ref.externalId === "limited") {
          throw new AtsRequestError("apple", "https://jobs.apple.com", 429, "Too Many Requests");
        }
        return posting(ref.externalId);
      },
    });

    expect(outcome.postings.map((entry) => entry.externalId)).toEqual(["live"]);
    expect(outcome.seenExternalIds).toEqual([]);
    expect(outcome.unreadableExternalIds).toEqual(["limited"]);
    expect(outcome.completedCleanly).toBe(true);
  });

  it.each(["tesla", "bloomberg", "ea", "intuit"] as const)(
    "stops requesting details from %s when the employer refuses access",
    async (source) => {
      const fetched: string[] = [];
      const outcome = await hydrateListing({
        listed: refs("1", "2", "3"),
        seenExternalIds: new Set(["1"]),
        concurrency: 1,
        fetchDetail: async ({ externalId }) => {
          fetched.push(externalId);
          throw new AtsRequestError(source, "https://example.org/job/2", 403, "Forbidden");
        },
      });
      expect(fetched).toEqual(["2"]);
      expect(outcome.seenExternalIds).toEqual(["1"]);
      expect(outcome.unreadableExternalIds).toEqual(["2", "3"]);
      expect(outcome.completedCleanly).toBe(false);
    },
  );

  it("stops fetching once aborted and reports the listing as incomplete", async () => {
    const controller = new AbortController();
    const fetched: string[] = [];
    const outcome = await hydrateListing({
      listed: refs("1", "2", "3", "4"),
      seenExternalIds: new Set(),
      concurrency: 1,
      signal: controller.signal,
      fetchDetail: async (ref) => {
        fetched.push(ref.externalId);
        if (ref.externalId === "2") {
          controller.abort();
          throw new DOMException("aborted", "AbortError");
        }
        return posting(ref.externalId);
      },
    });

    expect(fetched).toEqual(["1", "2"]);
    expect(outcome.postings.map((entry) => entry.externalId)).toEqual(["1"]);
    expect(outcome.unreadableExternalIds).toEqual(["2", "3", "4"]);
    expect(outcome.completedCleanly).toBe(false);
  });
});
