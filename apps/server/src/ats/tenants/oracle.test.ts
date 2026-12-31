import { describe, expect, it } from "vitest";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import { SOURCE_ADAPTERS, fetchPostingByUrl } from "../registry.js";
import { oracleAdapter } from "./oracle.js";

const host = "acme.fa.ocs.oraclecloud.com";
const boardToken = `${host}/CX_1`;
const board = { source: "oracle", boardToken, company: "Acme", companyLogoUrl: null } as const;
const postingUrl = `https://${host}/hcmUI/CandidateExperience/en/sites/CX_1/job/42`;
const role = {
  Id: "42",
  Title: "Developer",
  PrimaryLocation: "Toronto",
  WorkplaceTypeCode: "ORA_HYBRID",
  PostedDate: "2026-03-04",
};
const detail = {
  ...role,
  ExternalDescriptionStr: "<p>Build</p>",
  ExternalResponsibilitiesStr: "<p>Test</p>",
  ExternalQualificationsStr: "<p>SQL</p>",
};
function response(item: unknown) {
  return Response.json({ items: [item] });
}

describe("Oracle Recruiting Cloud", () => {
  it("keeps pagination inside finder, recovers missing IDs by facet, and skips stored details", async () => {
    const requests: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const finder = url.searchParams.get("finder") ?? "";
      requests.push(finder);
      if (finder.startsWith("ById;")) return response(detail);
      expect(url.searchParams.get("expand")).toContain("requisitionList.secondaryLocations");
      if (finder.includes('selectedTitlesFacet="Research, Design & UX"'))
        return response({ TotalJobsCount: 1, requisitionList: [role] });
      if (finder.includes("offset=1,")) return response({ TotalJobsCount: 2, requisitionList: [] });
      return response({
        TotalJobsCount: 2,
        requisitionList: [{ ...role, Id: "41" }],
        titlesFacet: [{ Id: "Research, Design & UX", TotalCount: 1 }],
      });
    };
    const seenExternalIds = new Set(["41"]);
    const result = await oracleAdapter.pollBoard(board, { fetchImpl, seenExternalIds });
    expect(result.completedCleanly).toBe(true);
    expect(result.seenExternalIds).toEqual(["41"]);
    expect(result.postings).toMatchObject([
      {
        url: postingUrl,
        externalId: "42",
        description: "Build\n\nTest\n\nSQL",
        remotePolicy: "Hybrid",
        publishedAt: "2026-03-04T00:00:00.000Z",
      },
    ]);
    expect(requests.filter((r) => r.startsWith("ById;"))).toEqual(['ById;Id="42",siteNumber=CX_1']);
    seenExternalIds.add("42");
    requests.length = 0;
    await oracleAdapter.pollBoard(board, { fetchImpl, seenExternalIds });
    expect(requests).toHaveLength(3);
    expect(requests.every((r) => r.startsWith("findReqs;siteNumber=CX_1"))).toBe(true);
    const probe = await oracleAdapter.probeListing(boardToken, { fetchImpl });
    expect(probe.postings.some(isNorthAmericaPosting)).toBe(true);
  });

  it("never treats a partial listing as proof and separates unreadable jobs from removals", async () => {
    const result = await oracleAdapter.pollBoard(board, {
      seenExternalIds: new Set(),
      fetchImpl: async (input) => {
        const finder = new URL(String(input)).searchParams.get("finder") ?? "";
        if (finder.startsWith("findReqs"))
          return response({
            TotalJobsCount: 10,
            requisitionList: [1, 2, 3, 4, 5].map((Id) => ({ Id })),
          });
        if (finder.includes('"1"')) return new Response(null, { status: 410 });
        if (finder.includes('"2"')) return response({ ExternalDescriptionStr: "<br>" });
        if (finder.includes('"3"')) return Response.json({ items: [] });
        if (finder.includes('"4"'))
          return response({ Id: "4", Title: "Engineer", CorporateDescriptionStr: "Build" });
        return new Response(null, { status: 429, headers: { "Retry-After": "90" } });
      },
    });
    expect(result.completedCleanly).toBe(false);
    expect(result.postings).toMatchObject([{ externalId: "4", description: "Build" }]);
    expect(result.unreadableExternalIds.sort()).toEqual(["2", "3", "5"]);
  });

  it("uses the site name for pasted jobs and keeps identical requisition numbers separate across sites", async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.startsWith("/hcmUI/"))
        return new Response('<meta property="og:site_name" content="Acme Corp">');
      return url.pathname.endsWith("Details")
        ? response(detail)
        : response({ TotalJobsCount: 1, requisitionList: [role] });
    };
    const { posting } = await fetchPostingByUrl(postingUrl.replace("/en/", "/fr-CA/"), {
      fetchImpl,
    });
    expect(posting).toMatchObject({ company: "Acme Corp", url: postingUrl });
    const seenExternalIds = new Set([posting.externalId]);
    const poll = (token: string) =>
      SOURCE_ADAPTERS.oracle.pollBoard(
        { ...board, boardToken: token },
        { fetchImpl, seenExternalIds },
      );
    expect((await poll(boardToken)).seenExternalIds).toEqual([posting.externalId]);
    const other = await poll(`${host}/CX_2`);
    expect(other.postings).toHaveLength(1);
    expect(other.postings[0]?.externalId).not.toBe(posting.externalId);
  });
});

it("stops scheduling Oracle details when the server asks for a long delay", async () => {
  let details = 0;
  const result = await oracleAdapter.pollBoard(board, {
    seenExternalIds: new Set(),
    fetchImpl: async (input) => {
      if (String(input).includes("findReqs"))
        return response({
          TotalJobsCount: 20,
          requisitionList: Array.from({ length: 20 }, (_, i) => ({ Id: i + 1 })),
        });
      details++;
      return new Response(null, { status: 429, headers: { "Retry-After": "600" } });
    },
  });
  expect(details).toBeGreaterThan(0);
  expect(details).toBeLessThanOrEqual(3);
  expect(result.unreadableExternalIds).toHaveLength(20);
  expect(result.completedCleanly).toBe(false);
});

it("accepts special requisition IDs with URL encoding, preserves valid IDs with malformed metadata, and skips rows missing Id", async () => {
  const requests: string[] = [];
  const specialId = "EXL_R&D+7(2)";
  const result = await oracleAdapter.pollBoard(board, {
    seenExternalIds: new Set(),
    fetchImpl: async (input) => {
      const rawUrl = String(input);
      const url = new URL(rawUrl);
      const finder = url.searchParams.get("finder") ?? "";
      requests.push(rawUrl);
      if (finder.startsWith("ById;")) {
        if (rawUrl.includes(encodeURIComponent(specialId))) {
          return response({ ...detail, Id: specialId });
        }
        return response({ ...detail, Id: "99", Title: "Recovered Title" });
      }
      return response({
        TotalJobsCount: 3,
        requisitionList: [
          { ...role, Id: specialId },
          // Valid Id with malformed optional metadata must be preserved, not dropped.
          { Id: "99", Title: 12345, secondaryLocations: "bad" },
          { Title: "Broken row without Id" },
        ],
      });
    },
  });
  expect(result.postings).toMatchObject([
    {
      externalId: specialId,
      url: `https://${host}/hcmUI/CandidateExperience/en/sites/CX_1/job/EXL_R%26D%2B7(2)`,
    },
    {
      externalId: "99",
      title: "Recovered Title",
    },
  ]);
  const encodedPostingUrl = result.postings[0]?.url;
  expect(encodedPostingUrl).toBeDefined();
  expect(oracleAdapter.parseUrl(new URL(encodedPostingUrl as string))).toEqual({
    boardToken,
    externalId: specialId,
  });
  expect(requests.some((u) => u.includes(`Id=%22${encodeURIComponent(specialId)}%22`))).toBe(true);
});

it("treats minor TotalJobsCount drift as complete without hammering facets", async () => {
  const finders: string[] = [];
  const seen = new Set(Array.from({ length: 117 }, (_, i) => String(i + 1)));
  const result = await oracleAdapter.pollBoard(board, {
    seenExternalIds: seen,
    fetchImpl: async (input) => {
      const finder = new URL(String(input)).searchParams.get("finder") ?? "";
      finders.push(finder);
      if (finder.includes("offset=0,")) {
        return response({
          TotalJobsCount: 119,
          requisitionList: Array.from({ length: 100 }, (_, i) => ({ ...role, Id: String(i + 1) })),
          categoriesFacet: [{ Id: 1, TotalCount: 50 }],
        });
      }
      if (finder.includes("offset=100,")) {
        return response({
          TotalJobsCount: 119,
          requisitionList: Array.from({ length: 17 }, (_, i) => ({
            ...role,
            Id: String(i + 101),
          })),
        });
      }
      return response({ TotalJobsCount: 119, requisitionList: [] });
    },
  });
  expect(result.completedCleanly).toBe(true);
  expect(result.seenExternalIds).toHaveLength(117);
  // Should not have queried any facet slices since 117/119 is within index-drift tolerance.
  expect(finders.some((f) => f.includes("selectedCategoriesFacet"))).toBe(false);
});

it("uses lightweight newest-first delta polling without facets and skips Stage-A rejected details", async () => {
  const finders: string[] = [];
  const result = await oracleAdapter.pollBoard(board, {
    mode: "delta",
    seenExternalIds: new Set(["41"]),
    shouldHydrate: (stub) => stub.title.includes("Developer"),
    fetchImpl: async (input) => {
      const finder = new URL(String(input)).searchParams.get("finder") ?? "";
      finders.push(finder);
      if (finder.includes("offset=0,")) {
        return response({
          TotalJobsCount: 500,
          requisitionList: [
            { ...role, Id: "41" },
            { ...role, Id: "43", Title: "Store Manager" },
          ],
        });
      }
      return response({
        TotalJobsCount: 500,
        requisitionList: [{ ...role, Id: "41" }],
      });
    },
  });
  expect(finders.every((f) => !f.includes("facetsList="))).toBe(true);
  expect(finders.some((f) => f.startsWith("ById;"))).toBe(false);
  expect(result.provesCoverage).toBe(false);
  expect(result.postings).toMatchObject([
    { externalId: "43", title: "Store Manager", description: "" },
  ]);
});
