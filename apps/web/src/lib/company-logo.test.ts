import { buildCompanyLogoCandidates, deriveCompanyDomain } from "@/lib/company-logo";
import { describe, expect, it } from "vitest";

describe("company-logo", () => {
  it("derives domains from company names and ignores ATS job board hosts", () => {
    expect(deriveCompanyDomain("Stripe", "https://boards.greenhouse.io/stripe/jobs/123")).toBe(
      "stripe.com",
    );
    expect(deriveCompanyDomain("Linear", "https://jobs.ashbyhq.com/linear/abc")).toBe("linear.app");
    expect(deriveCompanyDomain("Acme Corp.")).toBe("acme.com");
  });

  it("uses custom company domain from postingUrl when not an ATS host", () => {
    expect(deriveCompanyDomain("Raycast", "https://careers.raycast.com/roles/123")).toBe(
      "raycast.com",
    );
  });

  it("builds Hunter logo API first and company favicon as fallback", () => {
    expect(
      buildCompanyLogoCandidates({
        company: "Stripe",
        logoUrl: null,
        postingUrl: "https://boards.greenhouse.io/stripe/jobs/123",
      }),
    ).toEqual(["https://logos.hunter.io/stripe.com", "https://stripe.com/favicon.ico"]);
  });
});
