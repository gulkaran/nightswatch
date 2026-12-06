import {
  type BoardCatalogEntry,
  BoardCatalogEntrySchema,
  NormalizedAtsPostingSchema,
} from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  AtsJobNotFoundError,
  AtsRequestError,
  BUILT_IN_BOARD_CATALOG,
  DEV_SEED_BOARD_CATALOG,
  UnsupportedJobUrlError,
  decodeHtmlEntities,
  fetchPostingByUrl,
  findCatalogEntry,
  htmlToPlainText,
  parseJobUrl,
  pollBoard,
  pollCatalog,
} from "./index.js";

function jsonResponse(body: unknown, status = 200, statusText = "OK"): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });
}

function createMockFetch(
  routes: Record<string, () => Response | Promise<Response>>,
  requestedUrls: string[] = [],
): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    const handler = routes[url];
    if (!handler) {
      return new Response("Not Found", { status: 404, statusText: "Not Found" });
    }
    return handler();
  }) as typeof fetch;
}

const GREENHOUSE_STRIPE_BOARD_PAYLOAD = {
  jobs: [
    {
      id: 6123456,
      title: "Staff Distributed Systems Engineer",
      absolute_url: "https://boards.greenhouse.io/stripe/jobs/6123456",
      location: { name: "San Francisco, CA / Remote - US" },
      first_published: "2026-04-01T12:00:00-04:00",
      updated_at: "2026-04-10T18:30:00-04:00",
      company_name: "Stripe",
      content:
        "&lt;div class=&quot;intro&quot;&gt;&lt;p&gt;Build high-throughput payments &amp;amp; ledger services.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;&lt;p&gt;TypeScript, Go, and SQLite&lt;/p&gt;&lt;/li&gt;&lt;li&gt;Own reliability SLOs&lt;/li&gt;&lt;/ul&gt;&lt;/div&gt;",
      pay_input_ranges: [
        {
          min_cents: 21000000,
          max_cents: 26000000,
          currency_type: "USD",
        },
      ],
    },
    {
      id: 6123999,
      title: "Product Designer",
      absolute_url: "https://boards.greenhouse.io/stripe/jobs/6123999",
      location: { name: "New York, NY" },
      updated_at: "2026-04-11T09:15:00Z",
      metadata: [{ name: "Workplace Type", value: "Hybrid" }],
      content: "<p>Design financial interfaces for global businesses.</p>",
    },
  ],
};

const ASHBY_LINEAR_BOARD_PAYLOAD = {
  apiVersion: "1",
  jobs: [
    {
      id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      title: "Senior Product Engineer",
      location: "Remote (North America / Europe)",
      publishedAt: "2026-04-12T15:00:00.000+00:00",
      isListed: true,
      isRemote: true,
      workplaceType: "Remote",
      jobUrl: "https://jobs.ashbyhq.com/linear/a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      applyUrl: "https://jobs.ashbyhq.com/linear/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application",
      descriptionHtml:
        "<h2>About Linear</h2><p>Craft fast software with React &amp; TypeScript.</p><ul><li>Ship weekly improvements</li><li>Care deeply about latency</li></ul>",
      compensation: {
        compensationTierSummary: "$200K – $240K",
      },
    },
    {
      id: "unlisted-role-42",
      title: "Confidential Principal Engineer",
      location: "San Francisco, CA",
      publishedAt: "2026-04-14T10:00:00.000Z",
      isListed: false,
      isRemote: false,
      workplaceType: "OnSite",
      jobUrl: "https://jobs.ashbyhq.com/linear/unlisted-role-42",
      descriptionPlain: "Lead core architecture.\r\n\r\n\r\nCollaborate directly with founders.",
      compensation: {
        summaryComponents: [
          {
            compensationType: "Salary",
            minValue: 260000,
            maxValue: 310000,
            currencyCode: "USD",
          },
        ],
      },
    },
  ],
};

const LEVER_PLAID_BOARD_PAYLOAD = [
  {
    id: "12345678-1234-1234-1234-1234567890ab",
    text: "Senior Infrastructure Engineer",
    hostedUrl: "https://jobs.lever.co/plaid/12345678-1234-1234-1234-1234567890ab",
    applyUrl: "https://jobs.lever.co/plaid/12345678-1234-1234-1234-1234567890ab/apply",
    createdAt: 1775865600000,
    workplaceType: "hybrid",
    categories: {
      location: "San Francisco, CA",
      allLocations: ["San Francisco, CA", "New York, NY"],
    },
    description: "<p>Build reliable API infrastructure powering fintech.</p>",
    lists: [
      {
        text: "What excites you",
        content: "<li>Scaling Kubernetes clusters</li><li>Zero-downtime migrations</li>",
      },
    ],
    additional: "<p>Plaid is an equal opportunity employer.</p>",
    salaryRange: {
      min: 190000,
      max: 235000,
      currency: "USD",
      interval: "per-year-salary",
    },
  },
];

describe("parseJobUrl", () => {
  it("parses Greenhouse board and query-parameter URLs", () => {
    expect(parseJobUrl("https://boards.greenhouse.io/stripe/jobs/6123456")).toEqual({
      ats: "greenhouse",
      boardToken: "stripe",
      externalId: "6123456",
    });

    expect(
      parseJobUrl("https://job-boards.greenhouse.io/anthropic/jobs/4020304008/?utm_source=hn"),
    ).toEqual({
      ats: "greenhouse",
      boardToken: "anthropic",
      externalId: "4020304008",
    });

    expect(parseJobUrl("https://boards.greenhouse.io/stripe?gh_jid=6123456")).toEqual({
      ats: "greenhouse",
      boardToken: "stripe",
      externalId: "6123456",
    });

    expect(
      parseJobUrl("https://job-boards.greenhouse.io/vercel/jobs?gh_jid=987654&src=careers"),
    ).toEqual({
      ats: "greenhouse",
      boardToken: "vercel",
      externalId: "987654",
    });
  });

  it("parses Ashby URLs with optional /application suffix and query params", () => {
    expect(
      parseJobUrl("https://jobs.ashbyhq.com/linear/a1b2c3d4-e5f6-7890-abcd-ef1234567890"),
    ).toEqual({
      ats: "ashby",
      boardToken: "linear",
      externalId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    });

    expect(
      parseJobUrl(
        "https://jobs.ashbyhq.com/ramp/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application?utm_medium=referral",
      ),
    ).toEqual({
      ats: "ashby",
      boardToken: "ramp",
      externalId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    });
  });

  it("parses Lever URLs with optional /apply suffix and query params", () => {
    expect(parseJobUrl("https://jobs.lever.co/plaid/12345678-1234-1234-1234-1234567890ab")).toEqual(
      {
        ats: "lever",
        boardToken: "plaid",
        externalId: "12345678-1234-1234-1234-1234567890ab",
      },
    );

    expect(
      parseJobUrl(
        "https://jobs.lever.co/netflix/12345678-1234-1234-1234-1234567890ab/apply?lever-source=web",
      ),
    ).toEqual({
      ats: "lever",
      boardToken: "netflix",
      externalId: "12345678-1234-1234-1234-1234567890ab",
    });
  });

  it("parses custom-domain Greenhouse embeds with ?gh_jid= when the board is in the catalog", () => {
    expect(parseJobUrl("https://stripe.com/jobs/search?gh_jid=8257354")).toEqual({
      ats: "greenhouse",
      boardToken: "stripe",
      externalId: "8257354",
    });
  });

  it("throws UnsupportedJobUrlError for unsupported ATS hosts and malformed URLs", () => {
    const invalidUrls = [
      "",
      "   ",
      "not-a-url",
      "ftp://boards.greenhouse.io/stripe/jobs/123",
      "https://www.linkedin.com/jobs/view/123456",
      "https://careers.workday.com/acme/job/123",
      "https://boards.greenhouse.io/stripe",
      "https://boards.greenhouse.io/stripe/jobs",
      "https://jobs.ashbyhq.com/linear",
      "https://jobs.ashbyhq.com/linear/abc/unknown",
      "https://jobs.lever.co/plaid",
      "https://jobs.lever.co/plaid/abc/details",
    ];

    for (const url of invalidUrls) {
      expect(() => parseJobUrl(url)).toThrow(UnsupportedJobUrlError);
    }
  });
});

describe("board catalogs", () => {
  it("validates every built-in catalog entry and covers all three ATS providers", () => {
    expect(BUILT_IN_BOARD_CATALOG.length).toBeGreaterThanOrEqual(10);

    const seen = new Set<string>();
    const providers = new Set<string>();

    for (const entry of BUILT_IN_BOARD_CATALOG) {
      expect(() => BoardCatalogEntrySchema.parse(entry)).not.toThrow();
      const key = `${entry.ats}:${entry.boardToken.toLowerCase()}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      providers.add(entry.ats);
    }

    expect(providers).toEqual(new Set(["greenhouse", "ashby", "lever"]));
  });

  it("exposes a 3-board dev seed subset with one board per ATS", () => {
    expect(DEV_SEED_BOARD_CATALOG).toHaveLength(3);
    expect(new Set(DEV_SEED_BOARD_CATALOG.map((entry) => entry.ats))).toEqual(
      new Set(["greenhouse", "ashby", "lever"]),
    );

    for (const entry of DEV_SEED_BOARD_CATALOG) {
      expect(findCatalogEntry(entry.ats, entry.boardToken.toUpperCase())).toEqual(entry);
    }
    expect(findCatalogEntry("greenhouse", "nonexistent-board")).toBeUndefined();
  });
});

describe("htmlToPlainText", () => {
  it("strips tags, scripts, styles, and comments while preserving structure and entities", () => {
    const html = `
      <!-- internal note -->
      <style>.hidden { display: none; }</style>
      <script>alert("xss")</script>
      <h2>About the Role</h2>
      <p>Build <strong>TypeScript &amp; Rust</strong> pipelines with <code>Map&lt;K, V&gt;</code> &mdash; fast!</p>
      <ul>
        <li><p>Own API&nbsp;design &amp; reliability&#39;s SLOs</p></li>
        <li>Mentor engineers &#x2022; ship weekly</li>
      </ul>
      <p>Line one<br/>Line two</p>
    `;

    expect(htmlToPlainText(html)).toBe(
      [
        "About the Role",
        "",
        "Build TypeScript & Rust pipelines with Map<K, V> — fast!",
        "",
        "- Own API design & reliability's SLOs",
        "- Mentor engineers • ship weekly",
        "",
        "Line one",
        "Line two",
      ].join("\n"),
    );
  });

  it("decodes named, decimal, and hex entities cleanly", () => {
    expect(decodeHtmlEntities("A &amp; B &#65; &#x42; &ldquo;hi&rdquo; &unknown;")).toBe(
      "A & B A B “hi” &unknown;",
    );
  });
});

describe("ATS adapters and client registry", () => {
  it("polls and normalizes a Greenhouse board", async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = createMockFetch(
      {
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true": () =>
          jsonResponse(GREENHOUSE_STRIPE_BOARD_PAYLOAD),
      },
      requestedUrls,
    );

    const entry: BoardCatalogEntry = {
      ats: "greenhouse",
      boardToken: "stripe",
      company: "Stripe",
      companyLogoUrl: null,
    };

    const postings = await pollBoard(entry, { fetchImpl });

    expect(requestedUrls).toEqual([
      "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true",
    ]);
    expect(postings).toHaveLength(2);

    for (const posting of postings) {
      expect(() => NormalizedAtsPostingSchema.parse(posting)).not.toThrow();
    }

    expect(postings[0]).toEqual({
      ats: "greenhouse",
      externalId: "6123456",
      company: "Stripe",
      companyLogoUrl: null,
      title: "Staff Distributed Systems Engineer",
      location: "San Francisco, CA / Remote - US",
      remotePolicy: "Remote",
      salaryRange: "$210,000 - $260,000",
      url: "https://boards.greenhouse.io/stripe/jobs/6123456",
      description: [
        "Build high-throughput payments & ledger services.",
        "",
        "- TypeScript, Go, and SQLite",
        "- Own reliability SLOs",
      ].join("\n"),
      publishedAt: "2026-04-01T16:00:00.000Z",
    });

    expect(postings[1]?.remotePolicy).toBe("Hybrid");
    expect(postings[1]?.salaryRange).toBeNull();
  });

  it("polls and normalizes an Ashby board while skipping unlisted jobs", async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = createMockFetch(
      {
        "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true": () =>
          jsonResponse(ASHBY_LINEAR_BOARD_PAYLOAD),
      },
      requestedUrls,
    );

    const postings = await pollBoard(
      { ats: "ashby", boardToken: "linear", company: "Linear", companyLogoUrl: null },
      { fetchImpl },
    );

    expect(requestedUrls).toEqual([
      "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true",
    ]);
    expect(postings).toHaveLength(1);
    expect(postings[0]).toEqual({
      ats: "ashby",
      externalId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      company: "Linear",
      companyLogoUrl: null,
      title: "Senior Product Engineer",
      location: "Remote (North America / Europe)",
      remotePolicy: "Remote",
      salaryRange: "$200K – $240K",
      url: "https://jobs.ashbyhq.com/linear/a1b2c3d4-e5f6-7890-abcd-ef1234567890",
      description: [
        "About Linear",
        "",
        "Craft fast software with React & TypeScript.",
        "",
        "- Ship weekly improvements",
        "- Care deeply about latency",
      ].join("\n"),
      publishedAt: "2026-04-12T15:00:00.000Z",
    });
  });

  it("polls and normalizes a Lever board combining description, lists, and additional HTML", async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = createMockFetch(
      {
        "https://api.lever.co/v0/postings/plaid?mode=json": () =>
          jsonResponse(LEVER_PLAID_BOARD_PAYLOAD),
      },
      requestedUrls,
    );

    const postings = await pollBoard(
      { ats: "lever", boardToken: "plaid", company: "Plaid", companyLogoUrl: null },
      { fetchImpl },
    );

    expect(requestedUrls).toEqual(["https://api.lever.co/v0/postings/plaid?mode=json"]);
    expect(postings).toHaveLength(1);
    expect(postings[0]).toEqual({
      ats: "lever",
      externalId: "12345678-1234-1234-1234-1234567890ab",
      company: "Plaid",
      companyLogoUrl: null,
      title: "Senior Infrastructure Engineer",
      location: "San Francisco, CA",
      remotePolicy: "Hybrid",
      salaryRange: "$190,000 - $235,000",
      url: "https://jobs.lever.co/plaid/12345678-1234-1234-1234-1234567890ab",
      description: [
        "Build reliable API infrastructure powering fintech.",
        "",
        "What excites you",
        "- Scaling Kubernetes clusters",
        "- Zero-downtime migrations",
        "",
        "Plaid is an equal opportunity employer.",
      ].join("\n"),
      publishedAt: new Date(1775865600000).toISOString(),
    });
  });

  it("fetches single postings by URL across Greenhouse, Ashby, and Lever", async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = createMockFetch(
      {
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/6123456?content=true": () =>
          jsonResponse(GREENHOUSE_STRIPE_BOARD_PAYLOAD.jobs[0]),
        "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true": () =>
          jsonResponse(ASHBY_LINEAR_BOARD_PAYLOAD),
        "https://api.lever.co/v0/postings/plaid/12345678-1234-1234-1234-1234567890ab": () =>
          jsonResponse(LEVER_PLAID_BOARD_PAYLOAD[0]),
      },
      requestedUrls,
    );

    const ghPosting = await fetchPostingByUrl(
      "https://boards.greenhouse.io/stripe?gh_jid=6123456",
      { fetchImpl },
    );
    expect(ghPosting.ats).toBe("greenhouse");
    expect(ghPosting.company).toBe("Stripe");
    expect(ghPosting.externalId).toBe("6123456");

    const ashbyPosting = await fetchPostingByUrl(
      "https://jobs.ashbyhq.com/linear/unlisted-role-42/application",
      { fetchImpl },
    );
    expect(ashbyPosting.ats).toBe("ashby");
    expect(ashbyPosting.company).toBe("Linear");
    expect(ashbyPosting.remotePolicy).toBe("Onsite");
    expect(ashbyPosting.salaryRange).toBe("$260,000 - $310,000");

    const leverPosting = await fetchPostingByUrl(
      "https://jobs.lever.co/plaid/12345678-1234-1234-1234-1234567890ab/apply",
      { fetchImpl },
    );
    expect(leverPosting.ats).toBe("lever");
    expect(leverPosting.company).toBe("Plaid");
    expect(leverPosting.externalId).toBe("12345678-1234-1234-1234-1234567890ab");

    expect(requestedUrls).toEqual([
      "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/6123456?content=true",
      "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true",
      "https://api.lever.co/v0/postings/plaid/12345678-1234-1234-1234-1234567890ab",
    ]);
  });

  it("throws AtsJobNotFoundError when a single posting is missing on any ATS", async () => {
    const fetchImpl = createMockFetch({
      "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true": () =>
        jsonResponse(ASHBY_LINEAR_BOARD_PAYLOAD),
    });

    await expect(
      fetchPostingByUrl("https://boards.greenhouse.io/stripe/jobs/999999", { fetchImpl }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);

    await expect(
      fetchPostingByUrl("https://jobs.ashbyhq.com/linear/missing-id", { fetchImpl }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);

    await expect(
      fetchPostingByUrl("https://jobs.lever.co/plaid/missing-id", { fetchImpl }),
    ).rejects.toBeInstanceOf(AtsJobNotFoundError);

    await expect(
      fetchPostingByUrl("https://example.com/jobs/123", { fetchImpl }),
    ).rejects.toBeInstanceOf(UnsupportedJobUrlError);
  });

  it("isolates per-board failures in pollCatalog without crashing successful boards", async () => {
    const fetchImpl = createMockFetch({
      "https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true": () =>
        jsonResponse(GREENHOUSE_STRIPE_BOARD_PAYLOAD),
      "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true": () =>
        new Response("Upstream unavailable", { status: 503, statusText: "Service Unavailable" }),
      "https://api.lever.co/v0/postings/palantir?mode=json": () =>
        jsonResponse(LEVER_PLAID_BOARD_PAYLOAD),
      "https://boards-api.greenhouse.io/v1/boards/broken-network/jobs?content=true": () => {
        throw new TypeError("fetch failed: ECONNRESET");
      },
    });

    const entries: BoardCatalogEntry[] = [
      ...DEV_SEED_BOARD_CATALOG,
      {
        ats: "greenhouse",
        boardToken: "broken-network",
        company: "Broken Network",
        companyLogoUrl: null,
      },
    ];

    const summary = await pollCatalog(entries, { fetchImpl, concurrency: 2 });

    expect(summary.results.map((item) => item.entry.boardToken)).toEqual(["stripe", "palantir"]);
    expect(summary.postings).toHaveLength(3);
    expect(summary.errors).toHaveLength(2);

    expect(summary.errors[0]?.entry.boardToken).toBe("linear");
    expect(summary.errors[0]?.error).toBeInstanceOf(AtsRequestError);
    expect((summary.errors[0]?.error as AtsRequestError).statusCode).toBe(503);

    expect(summary.errors[1]?.entry.boardToken).toBe("broken-network");
    expect(summary.errors[1]?.error).toBeInstanceOf(AtsRequestError);
    expect((summary.errors[1]?.error as AtsRequestError).statusCode).toBeNull();
  });
});
