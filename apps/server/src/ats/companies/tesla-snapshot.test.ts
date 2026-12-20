import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { teslaAdapter } from "./tesla.js";

const board = {
  source: "tesla",
  boardToken: "tesla",
  company: "Tesla",
  companyLogoUrl: null,
} as const;
const root = "https://storage.stapply.ai/jobs/v1";
const header =
  "company,ats_type,ats_id,url,title,location,country_iso,description,fetched_at,is_stale";
function row(id: string, country = "US", date = new Date()) {
  return `Tesla,tesla,${id},https://www.tesla.com/careers/search/job/role-${id},"Engineer, SI",Remote,${country},"Build ""robots"".\nExpected Compensation\n$210,000 - $280,000/annual salary",${date.toISOString()},false`;
}

function mock(rows: string[], metadata: Record<string, unknown> = {}, stale = false) {
  const csv = [header, ...rows].join("\n");
  const info = {
    rows: rows.length,
    sha256: createHash("sha256").update(csv).digest("hex"),
    size_bytes: Buffer.byteLength(csv),
    ...metadata,
  };
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === `${root}/manifest.json`)
      return Response.json({
        by_ats: { tesla: info },
        stale_sources: stale ? { tesla: "yesterday" } : {},
      });
    if (url === `${root}/tesla/jobs.csv`) return new Response(csv);
    return new Response(null, { status: 403 });
  };
  return { calls, fetchImpl };
}

describe("Tesla daily export on denied access", () => {
  it("preserves official identities and pay, validates the manifest on repeat and reuses the file", async () => {
    const { calls, fetchImpl } = mock([row("1"), row("2", "CA"), row("3", "DE")]);
    const first = await teslaAdapter.pollBoard(board, {
      fetchImpl,
      seenExternalIds: new Set(["1"]),
    });
    expect(first).toMatchObject({
      completedCleanly: true,
      seenExternalIds: ["1"],
      unreadableExternalIds: [],
      postings: [
        {
          source: "tesla",
          externalId: "2",
          url: "https://www.tesla.com/careers/search/job/role-2",
          title: "Engineer, SI",
          location: "Remote, Canada",
          salaryRange: "$210,000 - $280,000/annual salary",
          publishedAt: null,
          description: expect.stringContaining('Build "robots".'),
        },
      ],
    });
    const paste = await teslaAdapter.fetchPosting({ ...board, externalId: "2" }, { fetchImpl });
    expect(paste).toEqual(first.postings[0]);
    expect(calls).toEqual([
      "https://www.tesla.com/cua-api/apps/careers/state",
      `${root}/manifest.json`,
      `${root}/tesla/jobs.csv`,
      "https://www.tesla.com/cua-api/careers/job/2",
      `${root}/manifest.json`,
    ]);
  });
  it("uses the direct list when only detail access fails and shares a single export", async () => {
    const { calls, fetchImpl } = mock([row("1"), row("2"), row("4")]);
    const result = await teslaAdapter.pollBoard(board, {
      seenExternalIds: new Set(),
      fetchImpl: async (input) => {
        if (String(input).endsWith("/state"))
          return Response.json({
            lookup: { locations: { a: "Toronto, Ontario" } },
            listings: ["1", "2", "3"].map((id) => ({ id, l: "a" })),
          });
        return fetchImpl(input);
      },
    });
    expect(result.postings.map((p) => p.externalId).sort()).toEqual(["1", "2"]);
    expect(result.unreadableExternalIds).toEqual(["3"]);
    expect(calls.filter((c) => c.endsWith("manifest.json"))).toHaveLength(1);
  });
  it.each([
    ["incorrect count", [row("1")], { rows: 2 }],
    ["incorrect checksum", [row("1")], { sha256: "0".repeat(64) }],
    ["truncated file", [row("1")], { size_bytes: 10000 }],
    ["duplicate", [row("1"), row("1")], {}],
    ["stale row", [row("1").replace(",false", ",true")], {}],
    ["old export", [row("1", "US", new Date(0))], {}],
    ["wrong identity", [row("1").replace("role-1", "role-2")], {}],
    ["wrong host", [row("1").replace("www.tesla.com", "example.org")], {}],
    ["other source", [row("1").replace(",tesla,", ",other,")], {}],
    ["no eligible jobs", [row("1", "DE")], {}],
  ] as const)("rejects a snapshot with %s", async (_, rows, metadata) => {
    const { fetchImpl } = mock([...rows], metadata);
    await expect(
      teslaAdapter.pollBoard(board, { fetchImpl, seenExternalIds: new Set() }),
    ).rejects.toBeInstanceOf(AtsRequestError);
  });
  it("checks the source's stale flag before downloading", async () => {
    const { calls, fetchImpl } = mock([row("1")], {}, true);
    await expect(
      teslaAdapter.pollBoard(board, { fetchImpl, seenExternalIds: new Set() }),
    ).rejects.toThrow(/flagged stale/);
    expect(calls).toHaveLength(2);
  });
  it("does not use an export to override an explicit closure or prove a missing job closed", async () => {
    let count = 0;
    const params = { ...board, externalId: "2" };
    await expect(
      teslaAdapter.fetchPosting(params, {
        fetchImpl: async () => {
          count++;
          return new Response(null, { status: 410 });
        },
      }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);
    expect(count).toBe(1);
    await expect(teslaAdapter.fetchPosting(params, mock([row("1")]))).rejects.toThrow(
      /absent from the daily snapshot/,
    );
  });
});
