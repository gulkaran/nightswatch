import { describe, expect, it } from "vitest";
import { AtsJobNotFoundError, AtsRequestError } from "../client.js";
import { bloombergAdapter, bloombergJobUrl, eaAdapter, eaJobUrl } from "./avature.js";

const bloomberg = {
  source: "bloomberg",
  boardToken: "bloomberg",
  company: "Bloomberg",
  companyLogoUrl: null,
} as const;
const ea = {
  source: "ea",
  boardToken: "ea",
  company: "Electronic Arts",
  companyLogoUrl: null,
} as const;
const bbBase = "https://bloomberg.avature.net/careers";
const eaBase = "https://jobs.ea.com/en_US/careers";

function page(legend: string, ...rows: string[]) {
  return new Response(
    `<div class="list-controls__text__legend">${legend} results</div>${rows.join("")}`,
  );
}

function row(
  base: string,
  id: string,
  location = "New York, United States of America",
  others = "",
) {
  const href = `${base}/JobDetail/Engineer/${id}`;
  return `<article class="article article--result">
      <h3 class="article__header__text__title"><a href="${href}">Engineer</a></h3>
      <span class="list-item-location">${location}</span>
      <span class="list-item-jobPostingLocation">${others}</span>
      <a href="${href}">Apply</a></article>`;
}

function field(label: string, value: string) {
  return `<div><div class="article__content__view__field__label">${label}</div>
    <div class="article__content__view__field__value">${value}</div></div>`;
}

function detail(
  base: string,
  id: string,
  metadata = field("Location", "New York"),
  body = "Build &amp; test",
) {
  return new Response(`<link rel="canonical" href="${base}/JobDetail/Engineer/${id}">
    <meta property="og:title" content="R&amp;amp;D Engineer">
    ${metadata}
    <article class="article--details">
      <h2 class="article__header__text__title">Description &amp; Requirements</h2>
      <div class="article__content"><p>${body}</p></div>
    </article><aside>Apply Now</aside>`);
}

describe("Avature", () => {
  it.each([
    [bloombergJobUrl, bbBase, "Login", eaBase],
    [eaJobUrl, eaBase, "ApplicationMethods", bbBase],
  ] as const)(
    "recognizes only direct and application links on the matching portal %s",
    (jobUrl, base, method, other) => {
      const parse = (url: string) => jobUrl.externalIdFromUrl(new URL(url));
      expect(parse(`${base}/JobDetail/Engineer/135?ref=x`)).toBe("135");
      expect(parse(`${base}/JobDetail/135`)).toBe("135");
      expect(parse(`${base}/${method}?jobId=135`)).toBe("135");
      expect(parse(`${base}/SearchJobs?jobId=135`)).toBeNull();
      expect(parse(`${other}/JobDetail/135`)).toBeNull();
    },
  );

  it("counts international rows in pagination but only hydrates new US and Canadian jobs", async () => {
    const requests: string[] = [];
    const result = await bloombergAdapter.pollBoard(bloomberg, {
      seenExternalIds: new Set(["1"]),
      fetchImpl: async (input) => {
        const url = String(input);
        requests.push(url);
        if (url.endsWith("jobOffset=0"))
          return page("1-2 of 3", row(bbBase, "1"), row(bbBase, "2", "Berlin, Germany"));
        if (url.endsWith("jobOffset=2")) return page("3-3 of 3", row(bbBase, "3"));
        return detail(
          bbBase,
          "3",
          field("Location", "New York") + field("Ref #", "789"),
          "Build &amp; test<br>Salary Range = 160,000&nbsp;- 240,000 USD Annual",
        );
      },
    });
    expect(requests).toEqual([
      `${bbBase}/SearchJobs/?jobOffset=0`,
      `${bbBase}/SearchJobs/?jobOffset=2`,
      `${bbBase}/JobDetail/3`,
    ]);
    expect(result).toMatchObject({
      seenExternalIds: ["1"],
      unreadableExternalIds: [],
      completedCleanly: true,
      postings: [
        {
          source: "bloomberg",
          externalId: "3",
          title: "R&D Engineer",
          location: "New York",
          url: `${bbBase}/JobDetail/Engineer/3`,
          salaryRange: "160,000 - 240,000 USD Annual",
          description: "Build & test\nSalary Range = 160,000 - 240,000 USD Annual",
        },
      ],
    });
  });

  it("uses Bloomberg's search location when the detail page omits the office", async () => {
    const result = await bloombergAdapter.pollBoard(bloomberg, {
      seenExternalIds: new Set(),
      fetchImpl: async (input) =>
        String(input).includes("/SearchJobs/")
          ? page("1-1 of 1", row(bbBase, "17486"))
          : detail(bbBase, "17486", field("Ref #", "10049309")),
    });
    expect(result.postings[0]?.location).toBe("New York, United States of America");
  });

  it("keeps secondary Canadian locations, work model and pay when EA lists a foreign office first", async () => {
    const options = {
      fetchImpl: async (input: Parameters<typeof fetch>[0]) => {
        if (String(input).includes("/SearchJobs/"))
          return page("1-1 of 1", row(eaBase, "9", "Stockholm, Sweden", "Vancouver, Canada"));
        return detail(
          eaBase,
          "9",
          `<div class="field--locations"><div class="article__content__view__field__value">
        <strong>Locations</strong>: Stockholm, Sweden&nbsp;
        <ul class="MultipleDataSetFields"><li>Location: <span class="MultipleDataSetFieldValue">Vancouver</span></li>
        <li>Country: <span class="MultipleDataSetFieldValue">Canada</span></li></ul>
      </div></div>${field("Work Model", "Hybrid")}`,
          "Build games<br>$122,300 - $170,700 CAN Annually<br>$300,000 - $360,000USDPay is just one part.",
        );
      },
    };
    const result = await eaAdapter.pollBoard(ea, { ...options, seenExternalIds: new Set() });
    const pasted = await eaAdapter.fetchPosting({ ...ea, externalId: "9" }, options);
    expect(result.postings).toEqual([pasted]);
    expect(pasted).toMatchObject({
      source: "ea",
      location: "Stockholm, Sweden; Vancouver, Canada",
      salaryRange: "$122,300 - $170,700 CAD Annually; $300,000 - $360,000 USD",
      remotePolicy: "Hybrid",
      publishedAt: null,
    });
  });

  it.each([
    ["repeated page", "1-1 of 2", row(bbBase, "2")],
    ["duplicate ID", "2-2 of 2", row(bbBase, "1")],
    ["changed total", "2-2 of 3", row(bbBase, "2")],
    ["missing row", "2-2 of 2", ""],
    ["wrong host", "2-2 of 2", row(eaBase, "2")],
    ["empty location", "2-2 of 2", row(bbBase, "2", "")],
  ])("rejects incomplete results on %s before hydrating", async (_, legend, second) => {
    await expect(
      bloombergAdapter.pollBoard(bloomberg, {
        seenExternalIds: new Set(),
        fetchImpl: async (input) =>
          String(input).endsWith("jobOffset=0")
            ? page("1-1 of 2", row(bbBase, "1"))
            : page(legend, second),
      }),
    ).rejects.toThrow(AtsRequestError);
  });

  it("does not close an entire board when the location format becomes unreadable", async () => {
    await expect(
      eaAdapter.pollBoard(ea, {
        seenExternalIds: new Set(["1"]),
        fetchImpl: async () => page("1-1 of 1", row(eaBase, "1", "Office 012")),
      }),
    ).rejects.toThrow("No US or Canadian Avature results");
  });

  it("keeps mismatched or unreadable details for retry and drops missing jobs", async () => {
    const result = await bloombergAdapter.pollBoard(bloomberg, {
      seenExternalIds: new Set(),
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("/SearchJobs/"))
          return page("1-4 of 4", ...["1", "2", "3", "4"].map((id) => row(bbBase, id)));
        if (url.endsWith("/1")) return detail(bbBase, "500");
        if (url.endsWith("/2")) return detail(bbBase, "2", undefined, "");
        if (url.endsWith("/3")) return new Response(null, { status: 503 });
        return new Response(null, { status: 404 });
      },
    });
    expect(result.postings).toEqual([]);
    expect(result.unreadableExternalIds.sort()).toEqual(["1", "2", "3"]);
    await expect(
      eaAdapter.fetchPosting(
        { ...ea, externalId: "9" },
        { fetchImpl: async () => new Response(null, { status: 410 }) },
      ),
    ).rejects.toThrow(AtsJobNotFoundError);
  });
});
