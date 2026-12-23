import { type DiscoveryFilterRules, DiscoveryFilterRulesSchema } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  compilePostingFilter,
  discoveryRulesEqual,
  evaluatePostingFilter,
  parseSalaryUpperBoundUsd,
} from "./filter.js";

function makePosting(
  overrides: Partial<{
    title: string;
    location: string;
    remotePolicy: string;
    salaryRange: string | null;
    requiredExperienceYears: number | null;
  }> = {},
) {
  return {
    title: "Staff Frontend Engineer",
    location: "San Francisco, CA",
    remotePolicy: "Hybrid",
    salaryRange: "$240k - $310k + equity",
    requiredExperienceYears: null,
    ...overrides,
  };
}

function makeRules(overrides: Partial<DiscoveryFilterRules> = {}): DiscoveryFilterRules {
  return DiscoveryFilterRulesSchema.parse({
    targetRoles: [
      "Frontend Engineer",
      "Product Engineer",
      "Design Engineer",
      "Full-Stack Engineer",
    ],
    excludedTitleKeywords: ["Intern", "Embedded", "Kernel", "Firmware", "Sales"],
    allowedRemotePolicies: ["remote", "hybrid"],
    targetLocations: ["San Francisco", "New York", "United States", "US"],
    minSalaryUsd: 180_000,
    ...overrides,
  });
}

describe("parseSalaryUpperBoundUsd", () => {
  it("parses shorthand k, comma-formatted USD, and open-ended ranges", () => {
    expect(parseSalaryUpperBoundUsd("$180k - $240k")).toBe(240_000);
    expect(parseSalaryUpperBoundUsd("$210,000 - $260,000 USD")).toBe(260_000);
    expect(parseSalaryUpperBoundUsd("$150K+")).toBe(150_000);
    expect(parseSalaryUpperBoundUsd("$185.5k - $225.5k")).toBe(225_500);
    expect(parseSalaryUpperBoundUsd("$240k - $310k + equity")).toBe(310_000);
    expect(parseSalaryUpperBoundUsd("$210,000.00 - $260,000.00")).toBe(260_000);
    expect(parseSalaryUpperBoundUsd("$180 - $240k")).toBe(240_000);
    expect(parseSalaryUpperBoundUsd("USD 190,000 - 230,000")).toBe(230_000);
    expect(parseSalaryUpperBoundUsd("US$180,000 - US$220,000")).toBe(220_000);
  });

  it("ignores non-salary numbers like 401k, bonus percentages, and years", () => {
    expect(parseSalaryUpperBoundUsd("$140k + 401k match")).toBe(140_000);
    expect(parseSalaryUpperBoundUsd("$140k - $160k + 15% bonus")).toBe(160_000);
    expect(parseSalaryUpperBoundUsd("$180,000 to 240,000 (2026 band)")).toBe(240_000);
  });

  it("extracts the USD portion when both USD and non-USD ranges are present", () => {
    expect(parseSalaryUpperBoundUsd("$180k - $220k USD / €150k - €180k EUR")).toBe(220_000);
  });

  it("returns null for non-USD currencies, non-annual rates, and missing values", () => {
    expect(parseSalaryUpperBoundUsd(null)).toBeNull();
    expect(parseSalaryUpperBoundUsd("")).toBeNull();
    expect(parseSalaryUpperBoundUsd("Competitive")).toBeNull();
    expect(parseSalaryUpperBoundUsd("€120k - €150k")).toBeNull();
    expect(parseSalaryUpperBoundUsd("£100,000 - £130,000")).toBeNull();
    expect(parseSalaryUpperBoundUsd("120,000 - 150,000 EUR")).toBeNull();
    expect(parseSalaryUpperBoundUsd("100k - 130k GBP")).toBeNull();
    expect(parseSalaryUpperBoundUsd("CA$150k - CA$190k")).toBeNull();
    expect(parseSalaryUpperBoundUsd("$150k - $190k CAD")).toBeNull();
    expect(parseSalaryUpperBoundUsd("A$160k - A$200k")).toBeNull();
    expect(parseSalaryUpperBoundUsd("¥15,000,000")).toBeNull();
    expect(parseSalaryUpperBoundUsd("$95/hr")).toBeNull();
    expect(parseSalaryUpperBoundUsd("$12,000/month")).toBeNull();
  });
});

describe("evaluatePostingFilter", () => {
  it("passes all postings when rules are empty", () => {
    const emptyRules = DiscoveryFilterRulesSchema.parse({});
    const result = evaluatePostingFilter(
      makePosting({
        title: "Embedded Firmware Intern",
        location: "Berlin, Germany",
        remotePolicy: "Onsite",
        salaryRange: "$60k",
      }),
      emptyRules,
    );

    expect(result).toEqual({ verdict: "passed", reason: null });
  });

  it("passes a posting matching every configured rule", () => {
    const result = evaluatePostingFilter(makePosting(), makeRules());
    expect(result).toEqual({ verdict: "passed", reason: null });
  });

  it("enforces excludedTitleKeywords with case-insensitive phrase boundaries", () => {
    const rules = makeRules({
      excludedTitleKeywords: ["Intern", "Machine Learning", "Embedded"],
    });

    const internResult = evaluatePostingFilter(
      makePosting({ title: "Frontend Engineer Intern" }),
      rules,
    );
    expect(internResult.verdict).toBe("skipped");
    expect(internResult.reason).toContain("Intern");

    const mlResult = evaluatePostingFilter(
      makePosting({ title: "Senior Machine-Learning Frontend Engineer" }),
      rules,
    );
    expect(mlResult.verdict).toBe("skipped");
    expect(mlResult.reason).toContain("Machine Learning");

    const internalToolsResult = evaluatePostingFilter(
      makePosting({ title: "Staff Internal Tools Frontend Engineer" }),
      rules,
    );
    expect(internalToolsResult).toEqual({ verdict: "passed", reason: null });
  });

  it('does not let excluded keyword "Staff" catch Member of Technical Staff titles', () => {
    const rules = makeRules({
      targetRoles: ["Software Engineer", "Product Engineer"],
      excludedTitleKeywords: ["Staff", "Senior"],
    });

    expect(
      evaluatePostingFilter(
        makePosting({
          title: "Software Engineer (HPC | GPU Infrastructure) - Member of Technical Staff",
        }),
        rules,
      ),
    ).toEqual({ verdict: "passed", reason: null });

    expect(
      evaluatePostingFilter(
        makePosting({ title: "Member of the Technical Staff - Product Engineer" }),
        rules,
      ),
    ).toEqual({ verdict: "passed", reason: null });

    expect(
      evaluatePostingFilter(
        makePosting({ title: "Member of Technical Staff" }),
        makeRules({
          targetRoles: [],
          excludedTitleKeywords: ["Staff", "Senior"],
        }),
      ),
    ).toEqual({ verdict: "passed", reason: null });

    const seniorMts = evaluatePostingFilter(
      makePosting({ title: "Senior Member of Technical Staff - Software Engineer" }),
      rules,
    );
    expect(seniorMts).toEqual({
      verdict: "skipped",
      reason: 'Title matches excluded keyword "Senior"',
    });

    const staffSwe = evaluatePostingFilter(
      makePosting({ title: "Staff Software Engineer" }),
      rules,
    );
    expect(staffSwe).toEqual({
      verdict: "skipped",
      reason: 'Title matches excluded keyword "Staff"',
    });

    const principalStaff = evaluatePostingFilter(
      makePosting({ title: "Principal / Staff Software Engineer" }),
      rules,
    );
    expect(principalStaff).toEqual({
      verdict: "skipped",
      reason: 'Title matches excluded keyword "Staff"',
    });

    const staffLevelMts = evaluatePostingFilter(
      makePosting({
        title: "Member of Technical Staff, Software Engineer (Staff+ Level)",
      }),
      rules,
    );
    expect(staffLevelMts).toEqual({
      verdict: "skipped",
      reason: 'Title matches excluded keyword "Staff"',
    });

    const explicitMtsExcluded = evaluatePostingFilter(
      makePosting({ title: "Member of Technical Staff - Software Engineer" }),
      makeRules({
        targetRoles: ["Software Engineer"],
        excludedTitleKeywords: ["Member of Technical Staff"],
      }),
    );
    expect(explicitMtsExcluded).toEqual({
      verdict: "skipped",
      reason: 'Title matches excluded keyword "Member of Technical Staff"',
    });
  });

  it("matches targetRoles with hyphen normalization and token-subset matching", () => {
    const rules = makeRules({
      targetRoles: ["Frontend Engineer", "Full-Stack Engineer"],
    });

    expect(evaluatePostingFilter(makePosting({ title: "Staff Frontend Engineer" }), rules)).toEqual(
      { verdict: "passed", reason: null },
    );

    expect(
      evaluatePostingFilter(makePosting({ title: "Senior Full Stack Engineer" }), rules),
    ).toEqual({ verdict: "passed", reason: null });

    expect(
      evaluatePostingFilter(makePosting({ title: "Fullstack Engineer, Growth" }), rules),
    ).toEqual({ verdict: "passed", reason: null });

    expect(
      evaluatePostingFilter(makePosting({ title: "Staff Front-End Engineer" }), rules),
    ).toEqual({ verdict: "passed", reason: null });

    const backendResult = evaluatePostingFilter(
      makePosting({ title: "Staff Backend Engineer" }),
      rules,
    );
    expect(backendResult.verdict).toBe("skipped");
    expect(backendResult.reason).toContain("target roles");
  });

  it("enforces allowedRemotePolicies only when remote policy is known", () => {
    const rules = makeRules({ allowedRemotePolicies: ["remote", "hybrid"] });

    const onsiteResult = evaluatePostingFilter(makePosting({ remotePolicy: "On-site" }), rules);
    expect(onsiteResult.verdict).toBe("skipped");
    expect(onsiteResult.reason).toContain("Remote policy");

    const inOfficeResult = evaluatePostingFilter(makePosting({ remotePolicy: "In-office" }), rules);
    expect(inOfficeResult.verdict).toBe("skipped");

    expect(evaluatePostingFilter(makePosting({ remotePolicy: "" }), rules)).toEqual({
      verdict: "passed",
      reason: null,
    });

    expect(evaluatePostingFilter(makePosting({ remotePolicy: "Flexible" }), rules)).toEqual({
      verdict: "passed",
      reason: null,
    });
  });

  it("matches targetLocations via aliases and handles remote restrictions predictably", () => {
    const sfOnlyRules = makeRules({
      targetLocations: ["SF"],
      allowedRemotePolicies: ["hybrid"],
    });
    expect(
      evaluatePostingFilter(
        makePosting({ location: "San Francisco, CA", remotePolicy: "Hybrid" }),
        sfOnlyRules,
      ),
    ).toEqual({ verdict: "passed", reason: null });

    const fullNameRules = makeRules({
      targetLocations: ["San Francisco", "New York"],
      allowedRemotePolicies: ["hybrid"],
    });
    expect(
      evaluatePostingFilter(
        makePosting({ location: "SF, CA", remotePolicy: "Hybrid" }),
        fullNameRules,
      ),
    ).toEqual({ verdict: "passed", reason: null });
    expect(
      evaluatePostingFilter(
        makePosting({ location: "NYC", remotePolicy: "Hybrid" }),
        fullNameRules,
      ),
    ).toEqual({ verdict: "passed", reason: null });

    const usRules = makeRules({
      targetLocations: ["San Francisco", "United States"],
      allowedRemotePolicies: ["remote", "hybrid"],
    });

    expect(
      evaluatePostingFilter(makePosting({ location: "Remote", remotePolicy: "Remote" }), usRules),
    ).toEqual({ verdict: "passed", reason: null });

    expect(
      evaluatePostingFilter(
        makePosting({ location: "Remote (US/EU)", remotePolicy: "Remote" }),
        usRules,
      ),
    ).toEqual({ verdict: "passed", reason: null });

    expect(
      evaluatePostingFilter(
        makePosting({ location: "Remote - U.S.", remotePolicy: "Remote" }),
        usRules,
      ),
    ).toEqual({ verdict: "passed", reason: null });

    expect(
      evaluatePostingFilter(
        makePosting({ location: "Remote worldwide; Toronto, ON", remotePolicy: "Remote" }),
        usRules,
      ).verdict,
    ).toBe("passed");

    const euRemoteResult = evaluatePostingFilter(
      makePosting({ location: "Remote - Europe Only", remotePolicy: "Remote" }),
      usRules,
    );
    expect(euRemoteResult.verdict).toBe("skipped");
    expect(euRemoteResult.reason).toContain("Remote location");

    const emeaRemoteResult = evaluatePostingFilter(
      makePosting({ location: "Remote (EMEA)", remotePolicy: "Remote" }),
      usRules,
    );
    expect(emeaRemoteResult.verdict).toBe("skipped");

    const canadaRemoteResult = evaluatePostingFilter(
      makePosting({ location: "Remote - Canada", remotePolicy: "Remote" }),
      usRules,
    );
    expect(canadaRemoteResult.verdict).toBe("skipped");

    const hybridAustinResult = evaluatePostingFilter(
      makePosting({ location: "Austin, TX", remotePolicy: "Hybrid" }),
      usRules,
    );
    expect(hybridAustinResult).toEqual({ verdict: "passed", reason: null });

    const remoteWithEmptyPolicyRules = makeRules({
      targetLocations: ["San Francisco"],
      allowedRemotePolicies: [],
    });
    expect(
      evaluatePostingFilter(
        makePosting({ location: "Remote - Anywhere", remotePolicy: "Remote" }),
        remoteWithEmptyPolicyRules,
      ),
    ).toEqual({ verdict: "passed", reason: null });
  });

  it.each([
    ["Canada", "Vancouver, British Columbia, CAN"],
    ["Canada", "Vancouver, BC"],
    ["Canada", "Ottawa, Ontario"],
    ["Canada", "London, ON"],
    ["US", "Boston MA"],
    ["Canada", "CAN"],
    ["United States", "Mountain View, CA"],
    ["US", "Raleigh, North Carolina"],
    ["USA", "London, UK; Bellevue, WA"],
    ["US", "Austin"],
    ["US", "San Mateo HQ"],
    ["US", "SAN JOSE"],
    ["US", "Greater Seattle Area"],
    ["US", "Office - Boise"],
    ["US", "PA - Philadelphia, 1800 Arch St"],
    ["US", "Washington, D.C."],
    ["US", "Boise, ID - Main Site"],
    ["Canada", "Waterloo, ON - Hybrid"],
    ["Canada", "CA - Ontario - Waterloo Office"],
  ])("includes %s postings listed as %s", (target, location) => {
    const rules = makeRules({ targetLocations: [target] });
    expect(evaluatePostingFilter(makePosting({ location }), rules).verdict).toBe("passed");
  });

  it.each([
    ["Canada", "Mountain View, CA"],
    ["US", "Vancouver, BC"],
    ["Canada", "Vancouver, WA"],
    ["US", "Ontario, Canada"],
    ["US", "San Jose, Costa Rica"],
    ["US", "CA"],
    ["US", "Tbilisi, Georgia"],
    ["US", "Berlin, DE"],
    ["Canada", "Applicants can work on site"],
    ["San Francisco", "Mountain View, CA"],
    ["Toronto", "Vancouver, BC"],
    ["US", "POL - Gdansk"],
    ["US", "CHN Suzhou"],
    ["US", "India - Pune"],
    ["US", "DLF CYBERCITY 12B"],
    ["US", "Munich"],
    ["US", "IN - TDC 1 (IN110)"],
    ["US", "DE - Glinde"],
    ["Canada", "NL - Boxmeer"],
    ["US", "Office - Noida"],
    ["US", "Hybrid"],
  ])("keeps %s narrow when the posting says %s", (target, location) => {
    const rules = makeRules({ targetLocations: [target] });
    expect(evaluatePostingFilter(makePosting({ location }), rules).verdict).toBe("skipped");
  });

  it.each([
    ["US", "Remote - CAN"],
    ["US", "Ottawa, ON"],
    ["Canada", "Remote - US"],
    ["Canada", "Austin, TX"],
    ["United States", "Romania"],
    ["United States", "Colombia"],
    ["United States", "Argentina"],
    ["United States", "Bulgaria"],
    ["United States", "Czechia"],
    ["United States", "Norway"],
    ["United States", "Estonia"],
    ["United States", "South Africa"],
    ["United States", "AE, Dubai, Remote"],
    ["United States", "Remote, Slovakia"],
    ["United States", "Belgrade, , Serbia"],
    ["United States", "Bogotá, Colombia"],
    ["United States", "Remote - non-U.S."],
    ["United States", "Remote - International Only"],
    ["United States", "Anywhere in France"],
    ["United States", "Anywhere, India"],
    ["United States", "Remote | Singapore"],
    ["United States", "Local Office Pune (Global Function)"],
  ])("respects %s restrictions for remote jobs in %s", (target, location) => {
    const rules = makeRules({ targetLocations: [target] });
    const posting = makePosting({ location, remotePolicy: "Remote" });
    expect(evaluatePostingFilter(posting, rules).verdict).toBe("skipped");
  });

  it("allows unrestricted remote locations when remote is allowed even if policy is Hybrid or Unknown", () => {
    const usRules = makeRules({
      targetLocations: ["San Francisco", "United States"],
      allowedRemotePolicies: ["remote", "hybrid", "onsite"],
    });

    for (const [location, remotePolicy] of [
      ["Remote", "Hybrid"],
      ["Remote/Hybrid", "Hybrid"],
      ["Hybrid / Remote", "Hybrid"],
      ["Worldwide", "Unknown"],
      ["Global", "Unknown"],
      ["Anywhere", "Unknown"],
      ["Remote - Worldwide", "Hybrid"],
      ["North America", "Hybrid"],
    ] as const) {
      expect(evaluatePostingFilter(makePosting({ location, remotePolicy }), usRules)).toEqual({
        verdict: "passed",
        reason: null,
      });
    }

    expect(
      evaluatePostingFilter(
        makePosting({ location: "Remote", remotePolicy: "Hybrid" }),
        makeRules({
          targetLocations: ["San Francisco", "United States"],
          allowedRemotePolicies: ["hybrid"],
        }),
      ).verdict,
    ).toBe("skipped");

    expect(
      evaluatePostingFilter(makePosting({ location: "Remote", remotePolicy: "Onsite" }), usRules)
        .verdict,
    ).toBe("skipped");

    expect(
      evaluatePostingFilter(
        makePosting({ location: "North America", remotePolicy: "Hybrid" }),
        makeRules({
          targetLocations: ["United Kingdom"],
          allowedRemotePolicies: ["remote", "hybrid"],
        }),
      ).verdict,
    ).toBe("skipped");

    for (const [location, remotePolicy] of [
      ["Berlin/Remote", "Hybrid"],
      ["Brazil/Remote", "Hybrid"],
      ["Paris or remote", "Hybrid"],
      ["Cluj/Remote", "Hybrid"],
      ["Remote | Singapore", "Onsite"],
      ["Anywhere in France", "Hybrid"],
      ["Local Office Pune (Global Function)", "Unknown"],
      ["Philippines-Bonifacio Global City-Taguig", "Hybrid"],
    ] as const) {
      expect(evaluatePostingFilter(makePosting({ location, remotePolicy }), usRules).verdict).toBe(
        "skipped",
      );
    }
  });

  it("enforces minSalaryUsd against upper bound and never skips missing or non-USD salaries", () => {
    const rules = makeRules({ minSalaryUsd: 180_000 });

    const belowMin = evaluatePostingFilter(makePosting({ salaryRange: "$130k - $165k" }), rules);
    expect(belowMin.verdict).toBe("skipped");
    expect(belowMin.reason).toContain("$165,000");
    expect(belowMin.reason).toContain("$180,000");

    expect(evaluatePostingFilter(makePosting({ salaryRange: "$150k - $180k" }), rules)).toEqual({
      verdict: "passed",
      reason: null,
    });

    expect(evaluatePostingFilter(makePosting({ salaryRange: null }), rules)).toEqual({
      verdict: "passed",
      reason: null,
    });

    expect(evaluatePostingFilter(makePosting({ salaryRange: "€110k - €130k" }), rules)).toEqual({
      verdict: "passed",
      reason: null,
    });
  });

  it("short-circuits in deterministic rule order", () => {
    const rules = makeRules();
    const result = evaluatePostingFilter(
      makePosting({
        title: "Embedded Systems Intern",
        location: "Berlin, Germany",
        remotePolicy: "Onsite",
        salaryRange: "$90k - $110k",
      }),
      rules,
    );

    expect(result.verdict).toBe("skipped");
    expect(result.reason).toContain("excluded keyword");
  });
});

describe("compilePostingFilter", () => {
  it("matches evaluatePostingFilter across rule combinations and postings without a requirement", () => {
    const ruleSets = [
      DiscoveryFilterRulesSchema.parse({}),
      makeRules(),
      makeRules({
        targetRoles: ["Frontend Engineer", "Full-Stack Engineer"],
        allowedRemotePolicies: ["remote"],
        targetLocations: ["United States"],
        minSalaryUsd: 200_000,
      }),
      makeRules({
        excludedTitleKeywords: ["Machine Learning", "Intern"],
        targetLocations: ["SF", "NYC"],
        allowedRemotePolicies: ["hybrid"],
        minSalaryUsd: null,
      }),
    ];

    const postings = [
      makePosting(),
      {
        title: "Senior Full-Stack Engineer",
        location: "SF, CA",
        remotePolicy: "Hybrid",
        salaryRange: "$210k - $250k",
        requiredExperienceYears: null,
      },
      {
        title: "Staff Frontend Engineer",
        location: "Remote - Europe Only",
        remotePolicy: "Remote",
        salaryRange: "$240k - $290k",
        requiredExperienceYears: null,
      },
      {
        title: "Senior Machine-Learning Frontend Engineer",
        location: "San Francisco, CA",
        remotePolicy: "Remote",
        salaryRange: "$260k",
        requiredExperienceYears: null,
      },
      {
        title: "Frontend Engineer",
        location: "Austin, TX",
        remotePolicy: "Onsite",
        salaryRange: "$140k - $160k",
        requiredExperienceYears: null,
      },
      {
        title: "Staff Backend Engineer",
        location: "Remote - US",
        remotePolicy: "Remote",
        salaryRange: null,
        requiredExperienceYears: null,
      },
    ];

    const expectedVerdicts: ReadonlyArray<ReadonlyArray<"passed" | "skipped">> = [
      ["passed", "passed", "passed", "passed", "passed", "passed"],
      ["passed", "passed", "skipped", "passed", "skipped", "skipped"],
      ["skipped", "skipped", "skipped", "passed", "skipped", "skipped"],
      ["passed", "passed", "skipped", "skipped", "skipped", "skipped"],
    ];

    for (const [ruleIndex, rules] of ruleSets.entries()) {
      const compiled = compilePostingFilter(rules);
      for (const [postingIndex, posting] of postings.entries()) {
        const result = compiled(posting);
        expect(result.verdict).toBe(expectedVerdicts[ruleIndex]?.[postingIndex]);
        expect(result).toEqual(evaluatePostingFilter(posting, rules));
      }
    }
  });
});

describe("discoveryRulesEqual", () => {
  it("returns true for equal rules and false when any field differs", () => {
    const base = makeRules();
    const identical = makeRules();

    expect(discoveryRulesEqual(base, identical)).toBe(true);
    expect(discoveryRulesEqual(base, makeRules({ minSalaryUsd: 200_000 }))).toBe(false);
    expect(discoveryRulesEqual(base, makeRules({ minSalaryUsd: null }))).toBe(false);
    expect(discoveryRulesEqual(base, makeRules({ targetRoles: ["Frontend Engineer"] }))).toBe(
      false,
    );
    expect(
      discoveryRulesEqual(base, makeRules({ excludedTitleKeywords: ["Intern", "Sales"] })),
    ).toBe(false);
    expect(discoveryRulesEqual(base, makeRules({ allowedRemotePolicies: ["remote"] }))).toBe(false);
    expect(discoveryRulesEqual(base, makeRules({ targetLocations: ["San Francisco"] }))).toBe(
      false,
    );
    expect(discoveryRulesEqual(base, makeRules({ maxRequiredExperienceYears: 4 }))).toBe(false);
  });
});

describe("experience rule", () => {
  it("skips a posting that requires more years than the limit and says by how much", () => {
    const rules = makeRules({ maxRequiredExperienceYears: 4 });

    expect(evaluatePostingFilter(makePosting({ requiredExperienceYears: 5 }), rules)).toEqual({
      verdict: "skipped",
      reason: "Requires 5+ years of experience; you allow up to 4",
    });
    expect(evaluatePostingFilter(makePosting({ requiredExperienceYears: 1.5 }), rules)).toEqual({
      verdict: "passed",
      reason: null,
    });
    expect(evaluatePostingFilter(makePosting({ requiredExperienceYears: 4.5 }), rules).reason).toBe(
      "Requires 4.5+ years of experience; you allow up to 4",
    );
  });

  it("passes postings at the limit, without a stated requirement, or with no limit set", () => {
    const limited = makeRules({ maxRequiredExperienceYears: 4 });

    expect(
      evaluatePostingFilter(makePosting({ requiredExperienceYears: 4 }), limited).verdict,
    ).toBe("passed");
    expect(
      evaluatePostingFilter(makePosting({ requiredExperienceYears: null }), limited).verdict,
    ).toBe("passed");
    expect(
      evaluatePostingFilter(
        makePosting({ requiredExperienceYears: 20 }),
        makeRules({ maxRequiredExperienceYears: null }),
      ).verdict,
    ).toBe("passed");
  });

  it("reports any other failing rule first, so only experience skips start with Requires", () => {
    const result = evaluatePostingFilter(
      makePosting({ title: "Staff Frontend Intern", requiredExperienceYears: 12 }),
      makeRules({ maxRequiredExperienceYears: 4 }),
    );

    expect(result.reason).toBe('Title matches excluded keyword "Intern"');
  });
});
