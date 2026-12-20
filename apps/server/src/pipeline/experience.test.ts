import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseExperienceRequirement } from "./experience.js";

/** Lines from real descriptions. `gate` is the years that should block, or null for none. */
const FixturesSchema = z.array(
  z.object({
    heading: z.string(),
    text: z.string(),
    gate: z.number().nullable(),
    note: z.string().optional(),
  }),
);

const fixtures = FixturesSchema.parse(
  JSON.parse(fs.readFileSync(new URL("./experience-fixtures.json", import.meta.url), "utf8")),
);

describe("parseExperienceRequirement", () => {
  it.each(fixtures)("gates $gate: $text", ({ heading, text, gate }) => {
    const description = heading.length > 0 ? `${heading}\n${text}` : text;
    const years = parseExperienceRequirement(description)?.minYears ?? null;
    if (gate === null) {
      expect(years).toBeNull();
    } else {
      expect(years).toBeCloseTo(gate, 6);
    }
  });

  it("takes the largest required floor across bullets and skips preferred sections", () => {
    const description = [
      "About the role",
      "We have been building payments software for over 20 years.",
      "",
      "MINIMUM REQUIREMENTS",
      "- 2+ years of professional software engineering experience",
      "- 3+ years of TypeScript",
      "",
      "PREFERRED REQUIREMENTS",
      "- 8+ years building distributed systems",
      "",
      "Benefits",
      "- Sabbatical after 5 years of service",
    ].join("\n");

    expect(parseExperienceRequirement(description)).toEqual({
      minYears: 3,
      evidence: "3+ years of TypeScript",
    });
  });

  it("returns null when the description states no candidate floor", () => {
    expect(
      parseExperienceRequirement(
        "Founded 15 years ago, we ship every week.\n- Experience with React\n- Must be 18 years of age",
      ),
    ).toBeNull();
  });

  it("trims long evidence around the deciding number", () => {
    const filler = "building and operating reliable, observable, well tested services ".repeat(6);
    const requirement = parseExperienceRequirement(`- ${filler}with 7+ years of experience`);

    expect(requirement?.minYears).toBe(7);
    expect(requirement?.evidence.length).toBeLessThanOrEqual(202);
    expect(requirement?.evidence).toContain("7+ years of experience");
  });

  it("takes the degree path floor across multi-line trailing-or and standalone-OR alternatives", () => {
    const nycDescription = [
      "COMPUTER SPECIALIST (SOFTWARE) - 13632",
      "(1) A baccalaureate degree from an accredited college, including or supplemented by twenty-four (24) semester credits in computer science or a related computer field and two (2) years of satisfactory full-time software experience in designing, programming, debugging, maintaining, implementing, and enhancing computer software applications; or",
      '(2) A four-year high school diploma or its educational equivalent and six (6) years of full-time satisfactory software experience as described in "1" above',
    ].join("\n");

    expect(parseExperienceRequirement(nycDescription)?.minYears).toBe(2);

    const standaloneOr = [
      "Minimum Qualifications:",
      "- Bachelor's degree in Computer Science with 6+ months of hands-on experience",
      "OR",
      "- Master's degree in Computer Science with no prior professional experience",
    ].join("\n");

    expect(parseExperienceRequirement(standaloneOr)?.minYears).toBe(0);

    const oregonStateCode = [
      "Requirements",
      "- 2+ years working in Portland, OR",
      "- 5+ years of production TypeScript experience",
    ].join("\n");

    expect(parseExperienceRequirement(oregonStateCode)?.minYears).toBe(5);

    const wrappedDegreeClause = [
      "Qualifications:",
      "Bachelor's degree in Computer Science, Math, Physics, Electrical/Electronics or",
      "related and two (2) years of experience in the job offered.",
    ].join("\n");

    expect(parseExperienceRequirement(wrappedDegreeClause)?.minYears).toBe(2);

    const trailingOrWithSubRequirement = [
      "Requirements",
      "- Bachelor's Degree in related field and twelve (12) years of experience; to include five (5) years of DoD experience; OR",
      "- Master's or Doctorate Degree in a related field and ten (10) years of experience; to include five (5) years of DoD experience.",
    ].join("\n");

    expect(parseExperienceRequirement(trailingOrWithSubRequirement)?.minYears).toBe(10);

    expect(
      parseExperienceRequirement(
        "Bachelor of Science degree in a STEM discipline AND 5 years of related experience to include a background in engineering, OR a Master's degree AND 3 years of related experience.",
      )?.minYears,
    ).toBe(3);

    const numberedPeriodList = [
      "COMPUTER ASSOC (SOFTWARE) - 13631",
      "1. A baccalaureate degree from an accredited college and one year of satisfactory full-time computer software experience; or",
      "2. A four-year high school diploma or its educational equivalent and five years of satisfactory full-time computer software experience.",
    ].join("\n");

    expect(parseExperienceRequirement(numberedPeriodList)?.minYears).toBe(1);

    const substitutionLineDoesNotClearFloor = [
      "Required Education/Experience:",
      "- A Master of Science degree and a minimum of 2 years of experience.",
      "- OR, a Bachelor of Science degree and a minimum of 4 years of experience.",
      "- OR, 6 years of experience may be substituted for a technical degree.",
    ].join("\n");

    expect(parseExperienceRequirement(substitutionLineDoesNotClearFloor)?.minYears).toBe(2);
  });

  it("ignores combined education-or-experience totals while preserving pure work experience floors", () => {
    const harvardDescription = [
      "Basic Qualifications:",
      "- Minimum of five years’ post-secondary education or relevant work experience",
    ].join("\n");

    expect(parseExperienceRequirement(harvardDescription)).toBeNull();

    const combinedPlusWorkFloor = [
      "Required Qualifications",
      "- Combined minimum of 8 years’ higher education and/or work experience in systems design, management and/or architecture",
      "- 3+ years of experience in infrastructure, storage, or cloud engineering.",
    ].join("\n");

    expect(parseExperienceRequirement(combinedPlusWorkFloor)?.minYears).toBe(3);

    expect(
      parseExperienceRequirement("- 5+ years of experience in higher education")?.minYears,
    ).toBe(5);
    expect(
      parseExperienceRequirement(
        "- 5+ years of relevant work experience or an equivalent combination of education and experience",
      )?.minYears,
    ).toBe(5);
  });
});
