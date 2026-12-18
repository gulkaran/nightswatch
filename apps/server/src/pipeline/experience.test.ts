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
});
