import { describe, expect, it } from "vitest";
import { cdxUrlPattern, surtPrefix, sweepCommonCrawl } from "./commoncrawl.js";
import { BOARD_PROBERS, parseBoardUrl } from "./probers.js";
import { ashbyJobs, cdxLines, createFakeWeb, greenhouseJobs, json } from "./test-web.js";

describe("Common Crawl sweep", () => {
  it("converts path and subdomain patterns to SURT prefixes", () => {
    expect(surtPrefix({ kind: "path", host: "job-boards.greenhouse.io" })).toBe(
      "io,greenhouse,job-boards)/",
    );
    expect(surtPrefix({ kind: "path", host: "Jobs.Lever.Co" })).toBe("co,lever,jobs)/");
    expect(surtPrefix({ kind: "subdomain", domain: "myworkdayjobs.com" })).toBe(
      "com,myworkdayjobs,",
    );
  });

  it("globs a subdomain platform by host only, never with a trailing path glob", () => {
    expect(cdxUrlPattern({ kind: "path", host: "jobs.lever.co" })).toBe("jobs.lever.co/*");
    expect(cdxUrlPattern({ kind: "subdomain", domain: "myworkdayjobs.com" })).toBe(
      "*.myworkdayjobs.com",
    );
  });

  it("extracts subdomain tokens", async () => {
    const web = createFakeWeb({
      cdx: {
        "CC-MAIN-2026-47": {
          "*.myworkdayjobs.com": [
            cdxLines([
              "https://acme.wd5.myworkdayjobs.com/en-US/careers",
              "https://beta.wd1.myworkdayjobs.com/",
            ]),
          ],
        },
      },
    });
    const sweep = await sweepCommonCrawl(
      { kind: "subdomain", domain: "myworkdayjobs.com" },
      (url) => url.hostname.split(".")[0] ?? null,
      { fetchImpl: web.fetch, retryDelaysMs: [] },
    );
    expect([...sweep.tokens].sort()).toEqual(["acme", "beta"]);
    expect(sweep.snapshotsFailed).toBe(2);
  });

  it("binary-searches a large cluster.idx and filters boundary blocks by SURT prefix", async () => {
    // Build >100 KB of cluster.idx entries so binary search is exercised.
    const fillerBefore = Array.from({ length: 1_100 }, (_, i) => ({
      surtKey: `com,aaa${String(i).padStart(4, "0")})/page`,
      body: cdxLines([`https://aaa${String(i).padStart(4, "0")}.com/page`]),
    }));
    const fillerAfter = Array.from({ length: 1_100 }, (_, i) => ({
      surtKey: `org,zzz${String(i).padStart(4, "0")})/page`,
      body: cdxLines([`https://zzz${String(i).padStart(4, "0")}.org/page`]),
    }));

    const web = createFakeWeb({
      rawSnapshots: {
        "CC-MAIN-2026-47": [
          ...fillerBefore,
          // Preceding block starts before io,greenhouse,boards)/ but ends with a matching record.
          {
            surtKey: "io,greenhouse,api)/v1/status",
            body: cdxLines([
              "https://api.greenhouse.io/v1/status",
              "https://boards.greenhouse.io/in-leading-block/jobs/1",
            ]),
          },
          // Matching block ends with records from a later host that must be filtered out.
          {
            surtKey: "io,greenhouse,boards)/middle/jobs/2",
            body: cdxLines([
              "https://boards.greenhouse.io/middle/jobs/2",
              "https://careers.greenhouse.io/should-be-ignored",
            ]),
          },
          {
            surtKey: "io,greenhouse,careers)/other",
            body: cdxLines(["https://careers.greenhouse.io/other"]),
          },
          ...fillerAfter,
        ],
      },
    });

    const sweep = await sweepCommonCrawl(
      { kind: "path", host: "boards.greenhouse.io" },
      (url) => url.pathname.split("/")[1] ?? null,
      { fetchImpl: web.fetch, retryDelaysMs: [], snapshotCount: 1 },
    );

    expect([...sweep.tokens].sort()).toEqual(["in-leading-block", "middle"]);
    expect(sweep.snapshotsFailed).toBe(0);
    // Binary search should fetch cluster.idx in O(log N) range requests, not read all 2,200 blocks.
    const shardRequests = web.requests.filter((u) => u.endsWith("cdx-00000.gz"));
    expect(shardRequests).toHaveLength(2);
  });

  it("retries a 504 from the index before giving up on a block", async () => {
    let calls = 0;
    const web = createFakeWeb({
      cdx: {
        "CC-MAIN-2026-47": {
          "jobs.ashbyhq.com/*": [
            () => {
              calls += 1;
              return calls < 3
                ? new Response("Gateway Time-out", { status: 504 })
                : new Response(cdxLines(["https://jobs.ashbyhq.com/eventually"]), { status: 200 });
            },
          ],
        },
      },
    });
    const sweep = await sweepCommonCrawl(
      { kind: "path", host: "jobs.ashbyhq.com" },
      (url) => url.pathname.split("/")[1] ?? null,
      { fetchImpl: web.fetch, retryDelaysMs: [0, 0] },
    );
    expect(sweep.tokens).toEqual(["eventually"]);
    expect(calls).toBe(3);
  });

  it("tries a request that failed every retry once more after the other requests", async () => {
    const order: string[] = [];
    let flakyCalls = 0;
    const web = createFakeWeb({
      cdx: {
        "CC-MAIN-2026-47": {
          "jobs.ashbyhq.com/*": [
            () => {
              flakyCalls += 1;
              order.push(`flaky#${flakyCalls}`);
              return flakyCalls === 1
                ? new Response("Gateway Time-out", { status: 504 })
                : new Response(cdxLines(["https://jobs.ashbyhq.com/recovered"]), { status: 200 });
            },
            () => {
              order.push("steady");
              return new Response(cdxLines(["https://jobs.ashbyhq.com/steady"]), { status: 200 });
            },
          ],
        },
      },
    });
    const sweep = await sweepCommonCrawl(
      { kind: "path", host: "jobs.ashbyhq.com" },
      (url) => url.pathname.split("/")[1] ?? null,
      { fetchImpl: web.fetch, retryDelaysMs: [] },
    );
    expect([...sweep.tokens].sort()).toEqual(["recovered", "steady"]);
    expect(order).toEqual(["flaky#1", "steady", "flaky#2"]);
    expect(sweep.failures).toEqual([
      "CC-MAIN-2026-43: cluster.idx: HTTP 504",
      "CC-MAIN-2026-39: cluster.idx: HTTP 504",
    ]);
  });
});

describe("board probers", () => {
  it.each([
    ["https://boards.greenhouse.io/stripe/jobs/123", "greenhouse", "stripe"],
    ["https://job-boards.greenhouse.io/Anthropic", "greenhouse", "Anthropic"],
    ["https://boards.greenhouse.io/embed/job_board?for=figma", "greenhouse", "figma"],
    ["https://jobs.ashbyhq.com/linear/3f1a/application", "ashby", "linear"],
    ["https://jobs.lever.co/palantir", "lever", "palantir"],
  ])("reads the board from %s", (url, source, boardToken) => {
    expect(parseBoardUrl(url)).toEqual({ source, boardToken });
  });

  it.each([
    "https://jobs.ashbyhq.com/abode%20money",
    "https://jobs.ashbyhq.com/",
    "https://jobs.workday.com/acme",
    "not a url",
  ])("rejects %s", (url) => {
    expect(parseBoardUrl(url)).toBeNull();
  });

  it("classifies a probe as live, empty, missing, or failed", async () => {
    const web = createFakeWeb({
      routes: {
        ...greenhouseJobs("live", "Live Co", ["Denver, CO"]),
        ...greenhouseJobs("empty", "Empty Co", []),
        "https://boards-api.greenhouse.io/v1/boards/limited/jobs": () =>
          new Response("slow down", { status: 429 }),
        "https://boards-api.greenhouse.io/v1/boards/odd/jobs": () => json({ unexpected: true }),
      },
    });
    const probe = (token: string) =>
      BOARD_PROBERS.greenhouse.probe(token, { fetchImpl: web.fetch });

    expect(await probe("live")).toEqual({
      kind: "live",
      listedCompany: "Live Co",
      postings: [{ locations: ["Denver, CO"], countryCode: null, remote: false }],
    });
    expect(await probe("empty")).toEqual({ kind: "empty" });
    expect(await probe("nope")).toEqual({ kind: "missing" });
    expect((await probe("limited")).kind).toBe("failed");
    expect((await probe("odd")).kind).toBe("failed");
  });

  it("names an Ashby board from its storefront title", async () => {
    const web = createFakeWeb({ routes: ashbyJobs("linear", "Linear", ["Remote"]) });
    expect(await BOARD_PROBERS.ashby.resolveCompany("linear", { fetchImpl: web.fetch })).toBe(
      "Linear",
    );
    expect(
      await BOARD_PROBERS.ashby.resolveCompany("missing", { fetchImpl: web.fetch }),
    ).toBeNull();
  });
});
