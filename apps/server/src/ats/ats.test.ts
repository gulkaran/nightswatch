import { type BoardTarget, NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  type BoardPollAttempt,
  SOURCE_ADAPTERS,
  UnsupportedJobUrlError,
  decodeHtmlEntities,
  fetchPostingByUrl,
  htmlToPlainText,
  parseJobUrl,
  pollBoards,
} from "./index.js";
import { parsePostingRef, workdayJobKey } from "./url-parser.js";

async function pollBoard(board: BoardTarget, options: AtsFetchOptions) {
  const outcome = await SOURCE_ADAPTERS[board.source].pollBoard(board, {
    ...options,
    seenExternalIds: new Set(),
  });
  return outcome.postings;
}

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
      source: "greenhouse",
      boardToken: "stripe",
      externalId: "6123456",
    });

    expect(
      parseJobUrl("https://job-boards.greenhouse.io/anthropic/jobs/4020304008/?utm_source=hn"),
    ).toEqual({
      source: "greenhouse",
      boardToken: "anthropic",
      externalId: "4020304008",
    });

    expect(parseJobUrl("https://boards.greenhouse.io/stripe?gh_jid=6123456")).toEqual({
      source: "greenhouse",
      boardToken: "stripe",
      externalId: "6123456",
    });

    expect(
      parseJobUrl("https://job-boards.greenhouse.io/vercel/jobs?gh_jid=987654&src=careers"),
    ).toEqual({
      source: "greenhouse",
      boardToken: "vercel",
      externalId: "987654",
    });
  });

  it("parses Ashby URLs with optional /application suffix and query params", () => {
    expect(
      parseJobUrl("https://jobs.ashbyhq.com/linear/a1b2c3d4-e5f6-7890-abcd-ef1234567890"),
    ).toEqual({
      source: "ashby",
      boardToken: "linear",
      externalId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    });

    expect(
      parseJobUrl(
        "https://jobs.ashbyhq.com/ramp/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application?utm_medium=referral",
      ),
    ).toEqual({
      source: "ashby",
      boardToken: "ramp",
      externalId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    });
  });

  it("parses Lever URLs with optional /apply suffix and query params", () => {
    expect(parseJobUrl("https://jobs.lever.co/plaid/12345678-1234-1234-1234-1234567890ab")).toEqual(
      {
        source: "lever",
        boardToken: "plaid",
        externalId: "12345678-1234-1234-1234-1234567890ab",
      },
    );

    expect(
      parseJobUrl(
        "https://jobs.lever.co/netflix/12345678-1234-1234-1234-1234567890ab/apply?lever-source=web",
      ),
    ).toEqual({
      source: "lever",
      boardToken: "netflix",
      externalId: "12345678-1234-1234-1234-1234567890ab",
    });
  });

  it("parses custom-domain Greenhouse embeds with ?gh_jid= when the board is in the catalog", () => {
    const lookup = (source: string, token: string) =>
      source === "greenhouse" && token === "example" ? "example" : null;
    expect(parseJobUrl("https://example.com/jobs/search?gh_jid=8257354", lookup)).toEqual({
      source: "greenhouse",
      boardToken: "example",
      externalId: "8257354",
    });
    expect(() => parseJobUrl("https://example.com/jobs/search?gh_jid=8257354")).toThrow(
      UnsupportedJobUrlError,
    );
  });

  it("parses the Greenhouse job_app iframe a careers page embeds", () => {
    for (const host of ["boards.greenhouse.io", "job-boards.greenhouse.io"]) {
      expect(
        parseJobUrl(
          `https://${host}/embed/job_app?for=discord&token=8137426002&b=https%3A%2F%2Fdiscord.com`,
        ),
      ).toEqual({ source: "greenhouse", boardToken: "discord", externalId: "8137426002" });
    }
    expect(() => parseJobUrl("https://boards.greenhouse.io/embed/job_app?for=discord")).toThrow(
      UnsupportedJobUrlError,
    );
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
      // Company career hosts whose path names no posting.
      "https://www.amazon.jobs/en/teams",
      "https://www.metacareers.com/jobs",
    ];

    for (const url of invalidUrls) {
      expect(() => parseJobUrl(url)).toThrow(UnsupportedJobUrlError);
    }
  });
});

describe("parsePostingRef", () => {
  it.each([
    ["greenhouse", "boards.greenhouse.io/acme/jobs/101"],
    ["lever", "jobs.lever.co/acme/12345678-1234-1234-1234-1234567890ab"],
    ["ashby", "jobs.ashbyhq.com/acme/104"],
    ["workable", "apply.workable.com/acme/j/ABC"],
    ["rippling", "ats.rippling.com/acme/jobs/ABC"],
    ["gem", "jobs.gem.com/acme/ABC"],
    ["smartrecruiters", "jobs.smartrecruiters.com/Acme/744000166240314-engineer"],
    ["workday", "acme.wd5.myworkdayjobs.com/en-US/Careers/job/Seattle/Engineer_JR123"],
    ["oracle", "acme.fa.us6.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/300"],
    ["icims", "careers-acme.icims.com/jobs/123/engineer/job"],
    ["jobvite", "jobs.jobvite.com/acme/job/ABC"],
    ["jazzhr", "acme.applytojob.com/apply/ABC/Developer"],
    ["microsoft", "apply.careers.microsoft.com/careers/job/1234567"],
    ["tesla", "tesla.avature.net/Careers/ApplicationMethods?jobId=224501"],
    ["tesla", "www.tesla.com/en_CA/careers/search/job/software-engineer--266315"],
    ["intuit", "jobs.intuit.com/job/toronto/software-developer-1/27595/104435986688"],
    ["bloomberg", "bloomberg.avature.net/careers/JobDetail/Senior-Software-Engineer-BQuant/46578"],
    ["bloomberg", "bloomberg.avature.net/careers/Login?jobId=46578"],
    ["ea", "jobs.ea.com/en_US/careers/JobDetail/Software-Engineer/216024"],
    ["ea", "jobs.ea.com/fr_CA/careers/ApplicationMethods?jobId=216024"],
    ["netflix", "explore.jobs.netflix.net/careers/job/123456"],
    ["amazon", "www.amazon.jobs/en/jobs/117/engineer"],
    ["google", "www.google.com/about/careers/applications/jobs/results/118-engineer"],
    ["apple", "jobs.apple.com/en-us/details/200699209/engineer"],
    ["ibm", "careers.ibm.com/en_US/careers/JobDetail?jobId=139813"],
    ["uber", "jobs.uber.com/en/jobs/301984"],
    ["meta", "www.metacareers.com/profile/job_details/1831885231359058"],
  ])("keeps the %s posting identity through a confirmation redirect", (source, path) => {
    const url = new URL(`https://${path}`);
    const posting = parsePostingRef(url.href);
    expect(posting?.source).toBe(source);
    url.pathname += "/application/confirmation/";
    expect(parsePostingRef(url.href)).toEqual(posting);
  });

  it("names a Greenhouse job from a careers page that carries only gh_jid", () => {
    expect(parsePostingRef("https://careers.example.com/open-roles?gh_jid=7954688")).toEqual({
      source: "greenhouse",
      boardToken: null,
      externalId: "7954688",
    });
    expect(parsePostingRef("https://boards.greenhouse.io/stripe/jobs/6123456")).toEqual({
      source: "greenhouse",
      boardToken: "stripe",
      externalId: "6123456",
    });
  });

  it("returns null for pages that show no posting", () => {
    for (const url of [
      "about:blank",
      "chrome://newtab/",
      "https://careers.example.com/open-roles?gh_jid=",
      "https://careers.example.com/open-roles?gh_jid=not-a-job",
      "https://www.linkedin.com/jobs/view/123456",
      "not a url",
    ]) {
      expect(parsePostingRef(url)).toBeNull();
    }
  });

  it("reads a Workday apply step as its posting, whatever its locale and location segment", () => {
    const ref = parsePostingRef(
      "https://acme.wd5.myworkdayjobs.com/en-US/External_Careers/job/Canada-Toronto/Senior-Software-Engineer_JR2041/apply/applyManually?source=LinkedIn",
    );
    expect(ref).toEqual({
      source: "workday",
      boardToken: "acme.wd5.myworkdayjobs.com/External_Careers",
      externalId: "/job/Canada-Toronto/Senior-Software-Engineer_JR2041",
    });
    expect(workdayJobKey(ref?.externalId ?? "")).toBe("Senior-Software-Engineer_JR2041");
    expect(workdayJobKey("/job/San-Francisco-CA/Senior-Software-Engineer_JR2041")).toBe(
      "Senior-Software-Engineer_JR2041",
    );
    expect(workdayJobKey("/job/Canada-Toronto/Senior-Software-Engineer_JR2042")).not.toBe(
      "Senior-Software-Engineer_JR2041",
    );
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
    const lightStripeListing = {
      jobs: GREENHOUSE_STRIPE_BOARD_PAYLOAD.jobs.map(({ content: _c, ...rest }) => rest),
    };
    const fetchImpl = createMockFetch(
      {
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs": () =>
          jsonResponse(lightStripeListing),
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/6123456?content=true": () =>
          jsonResponse(GREENHOUSE_STRIPE_BOARD_PAYLOAD.jobs[0]),
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/6123999?content=true": () =>
          jsonResponse(GREENHOUSE_STRIPE_BOARD_PAYLOAD.jobs[1]),
      },
      requestedUrls,
    );

    const entry: BoardTarget = {
      source: "greenhouse",
      boardToken: "stripe",
      company: "Stripe",
      companyLogoUrl: null,
    };

    const postings = await pollBoard(entry, { fetchImpl });

    expect(requestedUrls).toEqual([
      "https://boards-api.greenhouse.io/v1/boards/stripe/jobs",
      "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/6123456?content=true",
      "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/6123999?content=true",
    ]);
    expect(postings).toHaveLength(2);

    for (const posting of postings) {
      expect(() => NormalizedAtsPostingSchema.parse(posting)).not.toThrow();
    }

    expect(postings[0]).toEqual({
      source: "greenhouse",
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
      { source: "ashby", boardToken: "linear", company: "Linear", companyLogoUrl: null },
      { fetchImpl },
    );

    expect(requestedUrls).toEqual([
      "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true",
    ]);
    expect(postings).toHaveLength(1);
    expect(postings[0]).toEqual({
      source: "ashby",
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
      { source: "lever", boardToken: "plaid", company: "Plaid", companyLogoUrl: null },
      { fetchImpl },
    );

    expect(requestedUrls).toEqual(["https://api.lever.co/v0/postings/plaid?mode=json"]);
    expect(postings).toHaveLength(1);
    expect(postings[0]).toEqual({
      source: "lever",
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

    const { posting: ghPosting } = await fetchPostingByUrl(
      "https://boards.greenhouse.io/stripe?gh_jid=6123456",
      { fetchImpl },
    );
    expect(ghPosting.source).toBe("greenhouse");
    expect(ghPosting.company).toBe("Stripe");
    expect(ghPosting.externalId).toBe("6123456");

    const { posting: ashbyPosting } = await fetchPostingByUrl(
      "https://jobs.ashbyhq.com/linear/unlisted-role-42/application",
      { fetchImpl },
    );
    expect(ashbyPosting.source).toBe("ashby");
    expect(ashbyPosting.company).toBe("Linear");
    expect(ashbyPosting.remotePolicy).toBe("Onsite");
    expect(ashbyPosting.salaryRange).toBe("$260,000 - $310,000");

    const { posting: leverPosting } = await fetchPostingByUrl(
      "https://jobs.lever.co/plaid/12345678-1234-1234-1234-1234567890ab/apply",
      { fetchImpl },
    );
    expect(leverPosting.source).toBe("lever");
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

  it("splits a listing into new postings and seen IDs without refetching seen postings", async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = createMockFetch(
      {
        "https://boards-api.greenhouse.io/v1/boards/stripe/jobs": () =>
          jsonResponse(GREENHOUSE_STRIPE_BOARD_PAYLOAD),
      },
      requestedUrls,
    );

    const outcome = await SOURCE_ADAPTERS.greenhouse.pollBoard(
      { source: "greenhouse", boardToken: "stripe", company: "Stripe", companyLogoUrl: null },
      { fetchImpl, seenExternalIds: new Set(["6123456"]) },
    );

    expect(requestedUrls).toHaveLength(1);
    expect(outcome.seenExternalIds).toEqual(["6123456"]);
    expect(outcome.postings.map((posting) => posting.externalId)).not.toContain("6123456");
    expect(outcome.postings).toHaveLength(1);
    expect(outcome.unreadableExternalIds).toEqual([]);
    expect(outcome.completedCleanly).toBe(true);
  });

  it("skips Greenhouse detail fetches for Stage-A metadata rejects and honors HTTP 304 on Greenhouse and Ashby", async () => {
    const requestedUrls: string[] = [];
    const receivedHeaders: Record<string, string | null>[] = [];
    const lightListing = {
      jobs: GREENHOUSE_STRIPE_BOARD_PAYLOAD.jobs.map(({ content: _c, ...rest }) => rest),
    };
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      const headers = new Headers(init?.headers);
      receivedHeaders.push({
        ifNoneMatch: headers.get("if-none-match"),
      });
      if (url === "https://boards-api.greenhouse.io/v1/boards/stripe/jobs") {
        if (headers.get("if-none-match") === '"gh-v1"') {
          return new Response(null, { status: 304, headers: { ETag: '"gh-v1"' } });
        }
        return new Response(JSON.stringify(lightListing), {
          status: 200,
          headers: { "Content-Type": "application/json", ETag: '"gh-v1"' },
        });
      }
      if (url === "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/6123456?content=true") {
        return jsonResponse(GREENHOUSE_STRIPE_BOARD_PAYLOAD.jobs[0]);
      }
      if (url === "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true") {
        if (headers.get("if-none-match") === '"ashby-v1"') {
          return new Response(null, { status: 304, headers: { ETag: '"ashby-v1"' } });
        }
        return new Response(JSON.stringify(ASHBY_LINEAR_BOARD_PAYLOAD), {
          status: 200,
          headers: { "Content-Type": "application/json", ETag: '"ashby-v1"' },
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const ghBoard: BoardTarget = {
      source: "greenhouse",
      boardToken: "stripe",
      company: "Stripe",
      companyLogoUrl: null,
    };
    const firstGh = await SOURCE_ADAPTERS.greenhouse.pollBoard(ghBoard, {
      fetchImpl,
      seenExternalIds: new Set(),
      shouldHydrate: (stub) => stub.title.includes("Engineer"),
    });
    expect(firstGh.etag).toBe('"gh-v1"');
    expect(firstGh.postings).toHaveLength(2);
    expect(firstGh.postings.find((p) => p.externalId === "6123456")?.description).toContain(
      "payments",
    );
    expect(firstGh.postings.find((p) => p.externalId === "6123999")?.description).toBe("");
    // Product Designer never triggered a detail fetch.
    expect(requestedUrls).toEqual([
      "https://boards-api.greenhouse.io/v1/boards/stripe/jobs",
      "https://boards-api.greenhouse.io/v1/boards/stripe/jobs/6123456?content=true",
    ]);

    const secondGh = await SOURCE_ADAPTERS.greenhouse.pollBoard(ghBoard, {
      fetchImpl,
      seenExternalIds: new Set(["6123456", "6123999"]),
      conditional: { etag: firstGh.etag },
    });
    expect(secondGh.notModified).toBe(true);
    expect(secondGh.etag).toBe('"gh-v1"');

    const ashbyBoard: BoardTarget = {
      source: "ashby",
      boardToken: "linear",
      company: "Linear",
      companyLogoUrl: null,
    };
    const firstAshby = await SOURCE_ADAPTERS.ashby.pollBoard(ashbyBoard, {
      fetchImpl,
      seenExternalIds: new Set(),
    });
    expect(firstAshby.etag).toBe('"ashby-v1"');
    const secondAshby = await SOURCE_ADAPTERS.ashby.pollBoard(ashbyBoard, {
      fetchImpl,
      seenExternalIds: new Set(["a1b2c3d4-e5f6-7890-abcd-ef1234567890"]),
      conditional: { etag: firstAshby.etag },
    });
    expect(secondAshby.notModified).toBe(true);
    expect(receivedHeaders.some((h) => h.ifNoneMatch === '"ashby-v1"')).toBe(true);
  });

  it("isolates per-board failures in pollBoards", async () => {
    const fetchImpl = createMockFetch({
      "https://boards-api.greenhouse.io/v1/boards/stripe/jobs": () =>
        jsonResponse(GREENHOUSE_STRIPE_BOARD_PAYLOAD),
      "https://api.ashbyhq.com/posting-api/job-board/linear?includeCompensation=true": () =>
        new Response("Upstream unavailable", { status: 503, statusText: "Service Unavailable" }),
      "https://api.lever.co/v0/postings/palantir?mode=json": () =>
        jsonResponse(LEVER_PLAID_BOARD_PAYLOAD),
      "https://boards-api.greenhouse.io/v1/boards/broken-network/jobs": () => {
        throw new TypeError("fetch failed: ECONNRESET");
      },
    });

    const boards: BoardTarget[] = [
      { source: "greenhouse", boardToken: "stripe", company: "Stripe", companyLogoUrl: null },
      { source: "ashby", boardToken: "linear", company: "Linear", companyLogoUrl: null },
      { source: "lever", boardToken: "palantir", company: "Palantir", companyLogoUrl: null },
      {
        source: "greenhouse",
        boardToken: "broken-network",
        company: "Broken Network",
        companyLogoUrl: null,
      },
    ];

    const attempts = new Map<string, BoardPollAttempt<BoardTarget>>();
    await pollBoards(boards, {
      fetchImpl,
      seenExternalIdsFor: () => new Set(),
      onAttempt: (attempt) => {
        attempts.set(attempt.board.boardToken, attempt);
      },
    });

    expect(boards.map((board) => [board.boardToken, attempts.get(board.boardToken)?.ok])).toEqual([
      ["stripe", true],
      ["linear", false],
      ["palantir", true],
      ["broken-network", false],
    ]);

    const linear = attempts.get("linear");
    const broken = attempts.get("broken-network");
    expect(linear?.ok === false && linear.error).toBeInstanceOf(AtsRequestError);
    expect(linear?.ok === false && (linear.error as AtsRequestError).statusCode).toBe(503);
    expect(broken?.ok === false && (broken.error as AtsRequestError).statusCode).toBeNull();
  });

  it("does not let a hung provider delay boards of other providers", async () => {
    const completed: string[] = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("greenhouse")) {
        await new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        });
      }
      completed.push(url);
      return jsonResponse(LEVER_PLAID_BOARD_PAYLOAD);
    }) as typeof fetch;

    const settled: Array<[string, boolean]> = [];
    await pollBoards(
      [
        { source: "greenhouse", boardToken: "slow", company: "Slow", companyLogoUrl: null },
        { source: "lever", boardToken: "plaid", company: "Plaid", companyLogoUrl: null },
      ],
      {
        fetchImpl,
        seenExternalIdsFor: () => new Set(),
        signal: AbortSignal.timeout(200),
        onAttempt: (attempt) => {
          settled.push([attempt.board.boardToken, attempt.ok]);
        },
      },
    );

    expect(completed).toEqual(["https://api.lever.co/v0/postings/plaid?mode=json"]);
    // The lever board settles while the greenhouse board is still waiting on its timeout.
    expect(settled).toEqual([
      ["plaid", true],
      ["slow", false],
    ]);
  });
});
