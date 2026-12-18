import { CandidateProfileSchema } from "@nightswatch/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createProfileDraft, withYearsExperience } from "../settings/ProfileDiscoveryPages";
import { ExperienceLimitSlider } from "./ExperienceLimitSlider";
import { withYearsExperienceText } from "./ExperienceLogisticsStep";

describe("ExperienceLimitSlider", () => {
  it("shows the limit on one thumb, with 15+ meaning any requirement", () => {
    const limited = renderToStaticMarkup(
      <ExperienceLimitSlider maxYears={4} onChange={() => {}} />,
    );
    expect(limited).toContain("Accept jobs asking for up to");
    expect(limited).toContain("4 yrs");
    expect(limited).toContain('value="4"');
    expect(limited.match(/type="range"/g)).toHaveLength(1);

    const unlimited = renderToStaticMarkup(
      <ExperienceLimitSlider maxYears={null} onChange={() => {}} />,
    );
    expect(unlimited).toContain("15+ yrs");
    expect(unlimited).toContain('value="15"');
    expect(unlimited).toContain('aria-valuetext="Any amount of experience"');
  });
});

describe("experience limit prefill", () => {
  it("prefills the limit from years of experience in onboarding", () => {
    expect(withYearsExperienceText("2")).toEqual({
      yearsExperienceText: "2",
      maxRequiredExperienceYears: 4,
    });
    expect(withYearsExperienceText("10")).toEqual({
      yearsExperienceText: "10",
      maxRequiredExperienceYears: null,
    });
    expect(withYearsExperienceText("")).toEqual({ yearsExperienceText: "" });
  });

  it("prefills the limit from years of experience in Settings and keeps other rules", () => {
    const profile = CandidateProfileSchema.parse({
      id: "profile-1",
      fullName: "Jordan Lee",
      email: "jordan@example.com",
      location: "New York, NY",
      workAuthorization: "US Citizen",
      targetRoles: ["Frontend Engineer"],
      discoveryRules: { targetRoles: ["Frontend Engineer"], maxRequiredExperienceYears: 9 },
      updatedAt: "2026-12-17T10:00:00Z",
    });

    const next = withYearsExperience(createProfileDraft(profile), 3);

    expect(next.yearsExperience).toBe(3);
    expect(next.discoveryRules).toMatchObject({
      targetRoles: ["Frontend Engineer"],
      maxRequiredExperienceYears: 5,
    });
  });
});
