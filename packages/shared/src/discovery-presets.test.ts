import { describe, expect, it } from "vitest";
import {
  CAREER_LEVEL_PRESETS,
  CareerLevelIdSchema,
  DEFAULT_ONBOARDING_DISCOVERY,
  ROLE_PRESETS,
  RolePresetIdSchema,
  applyCareerLevelPreset,
  applyRolePreset,
  filterConflictingExclusions,
  matchCareerLevelPreset,
  matchRolePreset,
} from "./discovery-presets.js";

describe("discovery presets registry", () => {
  it("covers every role preset id and omits New Grad from software engineering", () => {
    expect(ROLE_PRESETS.map((preset) => preset.id)).toEqual(RolePresetIdSchema.options);

    const swe = ROLE_PRESETS.find((preset) => preset.id === "software_engineering");
    expect(swe).toBeDefined();
    expect(swe?.targetRoles).toHaveLength(20);
    expect(swe?.targetRoles).toEqual(
      expect.arrayContaining([
        "Member of Technical Staff",
        "Founding Engineer",
        "Agent Engineer",
        "Machine Learning Engineer",
      ]),
    );
    expect(swe?.targetRoles.some((role) => role.toLowerCase().includes("new grad"))).toBe(false);

    const custom = ROLE_PRESETS.find((preset) => preset.id === "custom");
    expect(custom?.targetRoles).toEqual([]);
  });

  it("covers every career level id and composes DEFAULT_ONBOARDING_DISCOVERY from SWE + entry", () => {
    expect(CAREER_LEVEL_PRESETS.map((preset) => preset.id)).toEqual(CareerLevelIdSchema.options);
    expect(matchRolePreset(DEFAULT_ONBOARDING_DISCOVERY.targetRoles)).toBe("software_engineering");
    expect(matchCareerLevelPreset(DEFAULT_ONBOARDING_DISCOVERY)).toBe("entry");
    expect(DEFAULT_ONBOARDING_DISCOVERY.maxRequiredExperienceYears).toBe(4);
    expect(DEFAULT_ONBOARDING_DISCOVERY.excludedTitleKeywords).toContain("Manager");
    expect(DEFAULT_ONBOARDING_DISCOVERY.excludedTitleKeywords).toContain("Staff");
  });
});

describe("filterConflictingExclusions", () => {
  it("drops exclusions that appear at word boundaries inside target roles", () => {
    expect(
      filterConflictingExclusions(["Intern", "Manager", "Director"], ["Product Manager"]),
    ).toEqual(["Intern", "Director"]);

    expect(
      filterConflictingExclusions(
        ["Intern", "Associate", "Manager", "VP"],
        ["Associate Product Manager"],
      ),
    ).toEqual(["Intern", "VP"]);

    expect(
      filterConflictingExclusions(["Intern", "Staff", "Principal", "Manager"], ["Chief of Staff"]),
    ).toEqual(["Intern", "Principal", "Manager"]);

    expect(filterConflictingExclusions(["Lead", "Senior"], ["Tech Lead"])).toEqual(["Senior"]);
  });

  it("normalizes punctuation and respects word boundaries", () => {
    expect(filterConflictingExclusions(["Co-op", "Sr", "VP"], ["Cooperative Developer"])).toEqual([
      "Co-op",
      "Sr",
      "VP",
    ]);
    expect(filterConflictingExclusions(["Co-op", "Lead"], ["Engineering Co op"])).toEqual(["Lead"]);
  });

  it("preserves Staff exclusion when targeting Member of Technical Staff while dropping direct conflicts", () => {
    expect(
      filterConflictingExclusions(
        ["Intern", "Staff", "Senior", "Principal"],
        [
          "Member of Technical Staff",
          "Member of the Technical Staff",
          "Members of Technical Staff",
        ],
      ),
    ).toEqual(["Intern", "Staff", "Senior", "Principal"]);

    expect(
      filterConflictingExclusions(["Intern", "Staff", "Senior"], ["Staff Software Engineer"]),
    ).toEqual(["Intern", "Senior"]);

    expect(
      filterConflictingExclusions(
        ["Intern", "Staff", "Member of Technical Staff"],
        ["Member of Technical Staff"],
      ),
    ).toEqual(["Intern", "Staff"]);
  });
});

describe("matchRolePreset and matchCareerLevelPreset", () => {
  it("matches built-in role presets regardless of order or casing and falls back to custom", () => {
    const design = ROLE_PRESETS.find((preset) => preset.id === "product_ux_design");
    expect(design).toBeDefined();
    const reversedLower = [...(design?.targetRoles ?? [])]
      .reverse()
      .map((role) => role.toLowerCase());
    expect(matchRolePreset(reversedLower)).toBe("product_ux_design");

    expect(matchRolePreset([])).toBe("custom");
    expect(matchRolePreset(["Software Engineer"])).toBe("custom");
    expect(matchRolePreset([...(design?.targetRoles ?? []), "Brand Designer"])).toBe("custom");
  });

  it("matches every career level preset even when role collisions strip keywords", () => {
    for (const rolePreset of ROLE_PRESETS) {
      if (rolePreset.id === "custom") {
        continue;
      }
      for (const level of CAREER_LEVEL_PRESETS) {
        const applied = applyCareerLevelPreset(
          {
            targetRoles: [...rolePreset.targetRoles],
            excludedTitleKeywords: [],
            maxRequiredExperienceYears: null,
          },
          level.id,
        );
        expect(matchRolePreset(applied.targetRoles)).toBe(rolePreset.id);
        expect(matchCareerLevelPreset(applied)).toBe(level.id);
      }
    }
  });

  it("returns null when exclusions or experience cap diverge from built-in levels", () => {
    expect(
      matchCareerLevelPreset({
        ...DEFAULT_ONBOARDING_DISCOVERY,
        maxRequiredExperienceYears: 5,
      }),
    ).toBeNull();

    expect(
      matchCareerLevelPreset({
        ...DEFAULT_ONBOARDING_DISCOVERY,
        excludedTitleKeywords: [...DEFAULT_ONBOARDING_DISCOVERY.excludedTitleKeywords, "PHP"],
      }),
    ).toBeNull();
  });
});

describe("applyRolePreset and applyCareerLevelPreset", () => {
  it("strips conflicting exclusions when switching SWE -> PM and restores them on PM -> SWE", () => {
    const pmEntry = applyRolePreset(DEFAULT_ONBOARDING_DISCOVERY, "product_management");
    expect(matchRolePreset(pmEntry.targetRoles)).toBe("product_management");
    expect(matchCareerLevelPreset(pmEntry)).toBe("entry");
    expect(pmEntry.excludedTitleKeywords).not.toContain("Manager");
    expect(pmEntry.excludedTitleKeywords).toContain("Director");
    expect(pmEntry.maxRequiredExperienceYears).toBe(4);

    const backToSwe = applyRolePreset(pmEntry, "software_engineering");
    expect(matchRolePreset(backToSwe.targetRoles)).toBe("software_engineering");
    expect(matchCareerLevelPreset(backToSwe)).toBe("entry");
    expect(backToSwe.excludedTitleKeywords).toContain("Manager");
    expect(backToSwe).toEqual(DEFAULT_ONBOARDING_DISCOVERY);
  });

  it("strips Associate and Manager for Product Management at Staff level and Staff + Manager for Ops & Finance", () => {
    const pmStaff = applyCareerLevelPreset(
      applyRolePreset(DEFAULT_ONBOARDING_DISCOVERY, "product_management"),
      "staff",
    );
    expect(pmStaff.excludedTitleKeywords).not.toContain("Associate");
    expect(pmStaff.excludedTitleKeywords).not.toContain("Manager");
    expect(pmStaff.excludedTitleKeywords).toContain("Director");
    expect(pmStaff.maxRequiredExperienceYears).toBeNull();

    const opsEntry = applyRolePreset(DEFAULT_ONBOARDING_DISCOVERY, "operations_finance");
    expect(opsEntry.excludedTitleKeywords).not.toContain("Staff");
    expect(opsEntry.excludedTitleKeywords).not.toContain("Manager");
    expect(matchCareerLevelPreset(opsEntry)).toBe("entry");
  });

  it("preserves custom exclusions while stripping new role conflicts when no level matches", () => {
    const customRules = {
      targetRoles: [...DEFAULT_ONBOARDING_DISCOVERY.targetRoles],
      excludedTitleKeywords: ["Intern", "Manager", "Crypto"],
      maxRequiredExperienceYears: 7,
    };
    expect(matchCareerLevelPreset(customRules)).toBeNull();

    const switched = applyRolePreset(customRules, "product_management");
    expect(switched.excludedTitleKeywords).toEqual(["Intern", "Crypto"]);
    expect(switched.maxRequiredExperienceYears).toBe(7);
  });

  it("clears target roles on custom while preserving active level exclusions and cap", () => {
    const custom = applyRolePreset(DEFAULT_ONBOARDING_DISCOVERY, "custom");
    expect(custom.targetRoles).toEqual([]);
    expect(matchRolePreset(custom.targetRoles)).toBe("custom");
    expect(matchCareerLevelPreset(custom)).toBe("entry");
    expect(custom.maxRequiredExperienceYears).toBe(4);
  });
});
