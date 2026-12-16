import { buildCompanyLogoCandidates } from "@/lib/company-logo";
import { deriveCompanyDomain } from "@nightswatch/shared";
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

  it("tries the posting logo first, then the server logo route for the derived domain", () => {
    expect(
      buildCompanyLogoCandidates({
        company: "Stripe",
        logoUrl: " https://cdn.example.com/stripe.png ",
        postingUrl: "https://boards.greenhouse.io/stripe/jobs/123",
      }),
    ).toEqual(["https://cdn.example.com/stripe.png", "/api/logos/stripe.com"]);
  });

  it("uses only the server logo route when the posting has no logo", () => {
    expect(buildCompanyLogoCandidates({ company: "Linear", logoUrl: null })).toEqual([
      "/api/logos/linear.app",
    ]);
  });

  it("offers no image when no domain can be derived", () => {
    expect(buildCompanyLogoCandidates({ company: "  " })).toEqual([]);
  });
});
