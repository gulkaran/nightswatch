import type { BoardTarget, SourceId } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  ashbyJobs,
  cdxLines,
  createFakeWeb,
  cutResponse,
  greenhouseJobs,
  leverJobs,
} from "../ats/harvest/test-web.js";
import { openDatabase } from "../db/client.js";
import {
  createHarvestRun,
  executeHarvestRun,
  getLatestHarvestRun,
  harvestBoards,
} from "./harvest.js";
import { findBoard, setBoardStatus } from "./repo.js";

const FAST = { probeIntervalMs: 0, crawl: { retryDelaysMs: [] } } as const;

function memoryCatalog(known: Partial<Record<SourceId, string[]>> = {}) {
  const inserted: BoardTarget[] = [];
  return {
    inserted,
    catalog: {
      knownTokens: (source: SourceId) =>
        new Set((known[source] ?? []).map((token) => token.toLowerCase())),
      insert: (target: BoardTarget) => {
        inserted.push(target);
        return true;
      },
    },
  };
}

/** Greenhouse boards spread over two hosts and three snapshots, with overlap and noise. */
function greenhouseWeb() {
  return createFakeWeb({
    cdx: {
      "CC-MAIN-2026-47": {
        "boards.greenhouse.io/*": [
          cdxLines([
            "https://boards.greenhouse.io/acme/jobs/1",
            "https://boards.greenhouse.io/euroco",
            "https://boards.greenhouse.io/embed/job_board?for=embedded",
          ]),
        ],
        "job-boards.greenhouse.io/*": [
          cdxLines([
            "https://job-boards.greenhouse.io/ACME",
            "https://job-boards.greenhouse.io/gone",
          ]),
        ],
      },
      "CC-MAIN-2026-43": {
        "boards.greenhouse.io/*": [cdxLines(["https://boards.greenhouse.io/known-co/jobs/9"])],
        "job-boards.greenhouse.io/*": [cdxLines(["https://job-boards.greenhouse.io/emptyco"])],
      },
      "CC-MAIN-2026-39": {
        "boards.greenhouse.io/*": [cdxLines(["https://boards.greenhouse.io/flaky"])],
        "job-boards.greenhouse.io/*": [cdxLines([])],
      },
    },
    routes: {
      ...greenhouseJobs("acme", "Acme Robotics", ["London, UK", "Austin, TX"]),
      ...greenhouseJobs("embedded", "Embedded Inc", ["Remote"]),
      ...greenhouseJobs("euroco", "EuroCo", ["Berlin, Germany", "Paris, France"]),
      ...greenhouseJobs("emptyco", "EmptyCo", []),
      "https://boards-api.greenhouse.io/v1/boards/flaky/jobs": () =>
        new Response("busy", { status: 503 }),
    },
  });
}

describe("harvestBoards", () => {
  it("keeps live North American boards and reports every stage", async () => {
    const web = greenhouseWeb();
    const { catalog, inserted } = memoryCatalog({ greenhouse: ["Known-Co"] });

    const [report] = await harvestBoards(catalog, {
      ...FAST,
      sources: ["greenhouse"],
      dryRun: false,
      fetchImpl: web.fetch,
    });

    expect(report).toEqual({
      source: "greenhouse",
      candidateCount: 7,
      knownCount: 1,
      probedCount: 6,
      liveCount: 3,
      northAmericaCount: 2,
      insertedCount: 2,
      probeFailureCount: 1,
      crawlFailures: [],
      error: null,
    });
    expect(inserted).toEqual([
      { source: "greenhouse", boardToken: "acme", company: "Acme Robotics", companyLogoUrl: null },
      {
        source: "greenhouse",
        boardToken: "embedded",
        company: "Embedded Inc",
        companyLogoUrl: null,
      },
    ]);
    // ACME and acme are one board, so it is probed once.
    expect(web.requests.filter((url) => /boards\/acme\/jobs$/i.test(url))).toHaveLength(1);
  });

  it("writes nothing on a dry run", async () => {
    const { catalog, inserted } = memoryCatalog();
    const [report] = await harvestBoards(catalog, {
      ...FAST,
      sources: ["greenhouse"],
      dryRun: true,
      fetchImpl: greenhouseWeb().fetch,
    });
    expect(report?.northAmericaCount).toBe(2);
    expect(report?.insertedCount).toBe(0);
    expect(inserted).toEqual([]);
  });

  it("salvages a cut page and skips a failed one", async () => {
    const web = createFakeWeb({
      cdx: {
        "CC-MAIN-2026-47": {
          "jobs.ashbyhq.com/*": [
            () =>
              cutResponse(
                `${cdxLines(["https://jobs.ashbyhq.com/kept", "https://jobs.ashbyhq.com/also-kept"])}\n{"url": "https://jobs.ash`,
              ),
            () => new Response("Gateway Time-out", { status: 504 }),
          ],
        },
        "CC-MAIN-2026-43": {
          "jobs.ashbyhq.com/*": [cdxLines(["https://jobs.ashbyhq.com/later/abc"])],
        },
      },
      routes: {
        ...ashbyJobs("kept", "Kept", ["Toronto, ON"]),
        ...ashbyJobs("also-kept", "Also Kept", ["Sydney, Australia"]),
        ...ashbyJobs("later", "Later Labs", ["New York, NY"]),
      },
    });
    const { catalog, inserted } = memoryCatalog();

    const [report] = await harvestBoards(catalog, {
      ...FAST,
      sources: ["ashby"],
      dryRun: false,
      fetchImpl: web.fetch,
    });

    expect(report?.candidateCount).toBe(3);
    expect(report?.error).toBeNull();
    expect(report?.crawlFailures).toEqual([
      "CC-MAIN-2026-47-index page 0: body cut, kept the complete records before it",
      "CC-MAIN-2026-39-index: page count: HTTP 504",
      "CC-MAIN-2026-47-index page 1: HTTP 504",
    ]);
    expect(inserted.map((board) => [board.boardToken, board.company])).toEqual([
      ["kept", "Kept"],
      ["later", "Later Labs"],
    ]);
  });

  it("reports a source error and probes nothing when every snapshot fails", async () => {
    const web = createFakeWeb({});
    const { catalog } = memoryCatalog();

    const [report] = await harvestBoards(catalog, {
      ...FAST,
      sources: ["lever"],
      dryRun: false,
      fetchImpl: web.fetch,
    });

    expect(report?.error).toBe("jobs.lever.co/*: Common Crawl unavailable: all 3 snapshots failed");
    expect(report?.probedCount).toBe(0);
    expect(web.requests.some((url) => url.includes("api.lever.co"))).toBe(false);
  });

  it("uses the Lever country code to gate North America", async () => {
    const web = createFakeWeb({
      cdx: {
        "CC-MAIN-2026-47": {
          "jobs.lever.co/*": [
            cdxLines(["https://jobs.lever.co/northco/1", "https://jobs.lever.co/sgco"]),
          ],
        },
      },
      routes: {
        ...leverJobs("northco", "NorthCo", [{ location: "Remote", country: "CA" }]),
        ...leverJobs("sgco", "SG Co", [{ location: "Remote", country: "SG" }]),
      },
    });
    const { catalog, inserted } = memoryCatalog();

    await harvestBoards(catalog, {
      ...FAST,
      sources: ["lever"],
      dryRun: false,
      fetchImpl: web.fetch,
    });

    expect(inserted.map((board) => [board.boardToken, board.company])).toEqual([
      ["northco", "NorthCo"],
    ]);
  });
});

describe("executeHarvestRun", () => {
  it("records the run and never duplicates or reactivates boards on a second run", async () => {
    const handle = openDatabase(":memory:");
    try {
      const firstRun = createHarvestRun(handle.db, {
        trigger: "cli",
        sources: ["greenhouse"],
        dryRun: false,
      });
      const first = await executeHarvestRun(handle.db, firstRun, {
        ...FAST,
        fetchImpl: greenhouseWeb().fetch,
      });
      expect(first.status).toBe("succeeded");
      expect(first.reports[0]?.insertedCount).toBe(2);
      expect(findBoard(handle.db, "greenhouse", "acme")).toMatchObject({
        company: "Acme Robotics",
        status: "active",
        discoverySource: "common_crawl",
      });

      setBoardStatus(handle.db, "board-greenhouse-acme", "retired");
      const secondRun = createHarvestRun(handle.db, {
        trigger: "cli",
        sources: ["greenhouse"],
        dryRun: false,
      });
      const second = await executeHarvestRun(handle.db, secondRun, {
        ...FAST,
        fetchImpl: greenhouseWeb().fetch,
      });

      expect(second.reports[0]).toMatchObject({ knownCount: 2, insertedCount: 0 });
      expect(findBoard(handle.db, "greenhouse", "acme")?.status).toBe("retired");
      expect(getLatestHarvestRun(handle.db)?.id).toBe(second.id);
    } finally {
      handle.close();
    }
  });

  it("marks the run failed when it is aborted", async () => {
    const handle = openDatabase(":memory:");
    try {
      const run = createHarvestRun(handle.db, {
        trigger: "cli",
        sources: ["ashby"],
        dryRun: false,
      });
      const controller = new AbortController();
      controller.abort(new Error("Interrupted"));
      const finished = await executeHarvestRun(handle.db, run, {
        ...FAST,
        signal: controller.signal,
        fetchImpl: createFakeWeb({}).fetch,
      });
      expect(finished).toMatchObject({ status: "failed", error: "Interrupted before it finished" });
      expect(finished.finishedAt).not.toBeNull();
    } finally {
      handle.close();
    }
  });
});

it("harvests distinct Workday sites and gates each on its own location evidence", async () => {
  const host = "acme.wd5.myworkdayjobs.com";
  const page = (locationsText: string) =>
    Response.json({
      total: 1,
      jobPostings: [{ externalPath: "/job/engineer_JR1", locationsText }],
    });
  const web = createFakeWeb({
    cdx: {
      "CC-MAIN-2026-47": {
        "*.myworkdayjobs.com": [
          cdxLines(
            [
              "en-US/External/job/Seattle/Engineer_JR1",
              "External",
              "fr-CA/Canada",
              "Europe",
              "sitemap.xml",
              "wday",
              "static",
              "api",
              "en-US/assets",
              "robots.txt",
            ].map((p) => `https://${host}/${p}`),
          ),
        ],
      },
    },
    routes: {
      [`https://${host}/wday/cxs/acme/External/jobs`]: () => page("Seattle, WA"),
      [`https://${host}/wday/cxs/acme/Canada/jobs`]: () => page("Toronto, ON"),
      [`https://${host}/wday/cxs/acme/Europe/jobs`]: () => page("Berlin, Germany"),
    },
  });
  const { catalog, inserted } = memoryCatalog();
  const [report] = await harvestBoards(catalog, {
    ...FAST,
    sources: ["workday"],
    dryRun: false,
    fetchImpl: web.fetch,
  });
  expect(report).toMatchObject({
    candidateCount: 3,
    probedCount: 3,
    liveCount: 3,
    northAmericaCount: 2,
    insertedCount: 2,
  });
  expect(inserted.map((b) => b.boardToken).sort()).toEqual([`${host}/Canada`, `${host}/External`]);
});
