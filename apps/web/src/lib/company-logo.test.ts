import { buildCompanyLogoCandidates } from "@/lib/company-logo";
import { deriveCompanyDomain } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";

describe("company-logo", () => {
  it("derives domains from company names and ignores ATS job board hosts", () => {
    expect(deriveCompanyDomain("Stripe", "https://boards.greenhouse.io/stripe/jobs/123")).toBe(
      "stripe.com",
    );
    expect(deriveCompanyDomain("Linear", "https://jobs.ashbyhq.com/linear/abc")).toBe("linear.app");
    expect(
      deriveCompanyDomain(
        "American Express",
        "https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/26016937",
      ),
    ).toBe("americanexpress.com");
    expect(deriveCompanyDomain("Disco", "https://ats.rippling.com/disco/jobs/123")).toBe(
      "disco.com",
    );
    expect(deriveCompanyDomain("Precision AI", "https://jobs.gem.com/precision-ai/abc")).toBe(
      "precisionai.com",
    );
    expect(
      deriveCompanyDomain("Microsoft", "https://apply.careers.microsoft.com/careers/job/123"),
    ).toBe("microsoft.com");
    expect(deriveCompanyDomain("Amazon", "https://www.amazon.jobs/en/jobs/123")).toBe("amazon.com");
    expect(deriveCompanyDomain("Acme Corp.")).toBe("acme.com");
  });

  it("uses custom company domain from postingUrl when not an ATS host", () => {
    expect(deriveCompanyDomain("Alphabet Inc.", "https://careers.abc.xyz/roles/123")).toBe(
      "abc.xyz",
    );
  });

  it("tries the themed server logo route first, then the direct posting logo URL as fallback", () => {
    expect(
      buildCompanyLogoCandidates({
        company: "Stripe",
        logoVersion: "2026-12-16T01:02:03Z",
        logoUrl: " https://cdn.example.com/stripe.png ",
        postingUrl: "https://boards.greenhouse.io/stripe/jobs/123",
      }),
    ).toEqual([
      "/api/logos/stripe.com?theme=light&v=2026-12-16T01%3A02%3A03Z",
      "https://cdn.example.com/stripe.png",
    ]);

    expect(
      buildCompanyLogoCandidates({
        company: "Stripe",
        logoVersion: "2026-12-16T01:02:03Z",
        theme: "dark",
        logoUrl: "https://cdn.example.com/stripe.png",
        postingUrl: "https://boards.greenhouse.io/stripe/jobs/123",
      }),
    ).toEqual([
      "/api/logos/stripe.com?theme=dark&v=2026-12-16T01%3A02%3A03Z",
      "https://cdn.example.com/stripe.png",
    ]);
  });

  it("changes the provider URL when the key changes", () => {
    const company = "Linear";
    expect(buildCompanyLogoCandidates({ company, logoVersion: "first" })).toEqual([
      "/api/logos/linear.app?theme=light&v=first",
    ]);
    expect(buildCompanyLogoCandidates({ company, logoVersion: "second" })).toEqual([
      "/api/logos/linear.app?theme=light&v=second",
    ]);
  });

  it("waits for settings before requesting provider logos", () => {
    const company = "Linear";
    const logoUrl = "https://cdn.example.com/linear.png";
    expect(buildCompanyLogoCandidates({ company, logoVersion: undefined })).toEqual([]);
    expect(buildCompanyLogoCandidates({ company, logoVersion: undefined, logoUrl })).toEqual([
      logoUrl,
    ]);
  });

  it("offers no image when no domain can be derived", () => {
    expect(buildCompanyLogoCandidates({ company: "  ", logoVersion: "first" })).toEqual([]);
  });
});
