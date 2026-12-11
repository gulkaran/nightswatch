import { describe, expect, it } from "vitest";
import {
  SchemaOrgJobPostingSchema,
  extractJobPostingLd,
  formatSchemaOrgPlace,
  parseSitemap,
} from "./schema-org.js";

describe("parseSitemap", () => {
  it("reads each url entry's decoded loc and optional lastmod", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc> https://jobs.uber.com/en/jobs/301984/?utm=a&amp;ref=b </loc>
    <lastmod>2026-12-04T08:05:13.914Z</lastmod>
    <image:image><image:loc>https://jobs.uber.com/hero.png</image:loc></image:image>
  </url>
  <url><loc><![CDATA[https://www.metacareers.com/profile/job_details/1831885231359058/]]></loc></url>
  <url><loc>  </loc><lastmod>2026-12-04</lastmod></url>
</urlset>`;

    expect(parseSitemap(xml)).toEqual([
      {
        loc: "https://jobs.uber.com/en/jobs/301984/?utm=a&ref=b",
        lastmod: "2026-12-04T08:05:13.914Z",
      },
      {
        loc: "https://www.metacareers.com/profile/job_details/1831885231359058/",
        lastmod: null,
      },
    ]);
  });

  it("rejects a document that is not a urlset", () => {
    expect(() =>
      parseSitemap(
        "<sitemapindex><sitemap><loc>https://example.com/a.xml</loc></sitemap></sitemapindex>",
      ),
    ).toThrow();
    expect(() => parseSitemap("<!DOCTYPE html><title>Just a moment...</title>")).toThrow();
  });
});

describe("extractJobPostingLd", () => {
  it("skips other ld+json blocks and returns the first JobPosting", () => {
    const html = `<html><head>
<script type="application/ld+json">{"@type":"Organization","name":"Uber"}</script>
<script type="application/ld+json">{ not json</script>
<script type='application/ld+json' nonce="abc">{"@context":"https://schema.org","@type":"JobPosting","title":"Sr Scientist"}</script>
<script type="application/ld+json">{"@type":"JobPosting","title":"Second"}</script>
</head></html>`;

    expect(extractJobPostingLd(html)).toEqual({
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: "Sr Scientist",
    });
  });

  it("finds a JobPosting inside a top-level array, @graph, or a @type list", () => {
    const wrap = (json: string) => `<script type="application/ld+json">${json}</script>`;

    expect(
      extractJobPostingLd(wrap('[{"@type":"WebPage"},{"@type":"JobPosting","title":"A"}]')),
    ).toMatchObject({ title: "A" });
    expect(
      extractJobPostingLd(
        wrap('{"@graph":[{"@type":"WebSite"},{"@type":"JobPosting","title":"B"}]}'),
      ),
    ).toMatchObject({ title: "B" });
    expect(extractJobPostingLd(wrap('{"@type":["Thing","JobPosting"],"title":"C"}'))).toMatchObject(
      { title: "C" },
    );
  });

  it("parses a block whose strings carry raw newlines", () => {
    const html = `<script type="application/ld+json">{"@type":"JobPosting","title":"Engineer","description":"<p>Line one</p>
<p>Line two</p>"}</script>`;

    expect(extractJobPostingLd(html)).toMatchObject({
      description: "<p>Line one</p>\n<p>Line two</p>",
    });
  });

  it("returns null when the page has no JobPosting", () => {
    expect(extractJobPostingLd("<html><script>var x = 1;</script></html>")).toBeNull();
    expect(
      extractJobPostingLd('<script type="application/ld+json">{"@type":"Organization"}</script>'),
    ).toBeNull();
  });
});

describe("SchemaOrgJobPostingSchema", () => {
  it("normalizes single and repeated fields and keeps the identifier as text", () => {
    const parsed = SchemaOrgJobPostingSchema.parse({
      "@type": "JobPosting",
      title: "Sr Scientist, Tech - Science",
      description: "<p>Working in Science at Uber</p>",
      datePosted: "2026-09-09",
      identifier: { "@type": "PropertyValue", name: "Uber", value: 301984 },
      employmentType: "FULL_TIME",
      jobLocation: {
        "@type": "Place",
        name: "Seattle",
        address: {
          "@type": "PostalAddress",
          addressLocality: "Seattle",
          addressRegion: "Washington",
          addressCountry: "United States",
        },
      },
    });

    expect(parsed).toEqual({
      title: "Sr Scientist, Tech - Science",
      description: "<p>Working in Science at Uber</p>",
      datePosted: "2026-09-09",
      identifier: { value: "301984" },
      employmentType: ["FULL_TIME"],
      jobLocation: [
        {
          name: "Seattle",
          address: {
            addressLocality: "Seattle",
            addressRegion: "Washington",
            addressCountry: "United States",
          },
        },
      ],
      jobLocationType: null,
    });
  });

  it("reads a malformed optional field as absent instead of rejecting the posting", () => {
    const parsed = SchemaOrgJobPostingSchema.parse({
      title: "Audio Electrical Engineer",
      description: "Drive the electrical architecture.",
      identifier: "a1KiE0000006OinUAE",
      employmentType: ["FULL_TIME", "CONTRACTOR"],
      jobLocation: [{ name: "Sunnyvale, CA", address: { addressCountry: { name: "US" } } }],
      jobLocationType: "TELECOMMUTE",
    });

    expect(parsed.identifier).toBeNull();
    expect(parsed.employmentType).toEqual(["FULL_TIME", "CONTRACTOR"]);
    expect(parsed.jobLocation).toEqual([
      {
        name: "Sunnyvale, CA",
        address: { addressLocality: null, addressRegion: null, addressCountry: null },
      },
    ]);
    expect(parsed.jobLocationType).toBe("TELECOMMUTE");
  });

  it("rejects a posting without a description", () => {
    expect(SchemaOrgJobPostingSchema.safeParse({ title: "Engineer" }).success).toBe(false);
  });
});

describe("formatSchemaOrgPlace", () => {
  it("joins the address parts that are present", () => {
    expect(
      formatSchemaOrgPlace({
        name: "Seattle",
        address: { addressLocality: "Seattle", addressRegion: "Washington", addressCountry: "US" },
      }),
    ).toBe("Seattle, Washington, United States");
    expect(
      formatSchemaOrgPlace({
        name: "Toronto",
        address: { addressLocality: "Toronto", addressRegion: null, addressCountry: "Canada" },
      }),
    ).toBe("Toronto, Canada");
    expect(formatSchemaOrgPlace({ name: "Remote", address: null })).toBe("");
  });
});
