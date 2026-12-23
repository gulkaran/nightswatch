import { z } from "zod";

export const RolePresetIdSchema = z.enum([
  "software_engineering",
  "product_ux_design",
  "data_ml",
  "product_management",
  "sales_gtm",
  "marketing",
  "operations_finance",
  "custom",
]);
export type RolePresetId = z.infer<typeof RolePresetIdSchema>;

export interface RolePreset {
  readonly id: RolePresetId;
  readonly label: string;
  readonly targetRoles: readonly string[];
}

export const ROLE_PRESETS: readonly RolePreset[] = [
  {
    id: "software_engineering",
    label: "Software Engineering",
    targetRoles: [
      "Software Engineer",
      "Full-Stack Engineer",
      "Backend Engineer",
      "Software Developer",
      "Full Stack Developer",
      "Backend Developer",
      "Frontend Engineer",
      "Frontend Developer",
      "Application Developer",
      "Web Developer",
      "SDE",
      "Product Engineer",
      "Platform Engineer",
      "AI Engineer",
      "Forward Deployed Engineer",
      "Infrastructure Engineer",
      "Member of Technical Staff",
      "Founding Engineer",
      "Agent Engineer",
      "Machine Learning Engineer",
    ],
  },
  {
    id: "product_ux_design",
    label: "Product & UX Design",
    targetRoles: [
      "Product Designer",
      "UX Designer",
      "UI/UX Designer",
      "UX/UI Designer",
      "Interaction Designer",
      "UX Researcher",
      "Design Systems Designer",
      "Visual Designer",
    ],
  },
  {
    id: "data_ml",
    label: "Data & ML",
    targetRoles: [
      "Data Scientist",
      "Data Analyst",
      "Data Engineer",
      "Analytics Engineer",
      "Machine Learning Engineer",
      "ML Engineer",
      "AI Engineer",
      "Research Scientist",
    ],
  },
  {
    id: "product_management",
    label: "Product Management",
    targetRoles: [
      "Product Manager",
      "Technical Product Manager",
      "Associate Product Manager",
      "Product Owner",
      "Program Manager",
      "Technical Program Manager",
    ],
  },
  {
    id: "sales_gtm",
    label: "Sales & GTM",
    targetRoles: [
      "Account Executive",
      "Sales Development Representative",
      "Business Development Representative",
      "Solutions Engineer",
      "Sales Engineer",
      "Customer Success Manager",
      "Account Manager",
    ],
  },
  {
    id: "marketing",
    label: "Marketing",
    targetRoles: [
      "Product Marketing Manager",
      "Growth Marketing Manager",
      "Marketing Manager",
      "Content Marketing Manager",
      "Demand Generation Manager",
      "Brand Manager",
    ],
  },
  {
    id: "operations_finance",
    label: "Operations & Finance",
    targetRoles: [
      "Business Operations",
      "Strategy and Operations",
      "Operations Manager",
      "Chief of Staff",
      "Financial Analyst",
      "FP&A Analyst",
      "Revenue Operations",
    ],
  },
  {
    id: "custom",
    label: "Custom",
    targetRoles: [],
  },
];

export const CareerLevelIdSchema = z.enum(["entry", "mid", "senior", "staff", "leadership", "any"]);
export type CareerLevelId = z.infer<typeof CareerLevelIdSchema>;

export interface CareerLevelPreset {
  readonly id: CareerLevelId;
  readonly label: string;
  readonly rangeLabel: string;
  readonly excludedTitleKeywords: readonly string[];
  readonly maxRequiredExperienceYears: number | null;
}

export const CAREER_LEVEL_PRESETS: readonly CareerLevelPreset[] = [
  {
    id: "entry",
    label: "New Grad / Junior",
    rangeLabel: "0-2 yrs",
    excludedTitleKeywords: [
      "Intern",
      "Co-op",
      "Senior",
      "Sr",
      "Staff",
      "Principal",
      "Lead",
      "Manager",
      "Director",
      "VP",
      "Head of",
    ],
    maxRequiredExperienceYears: 4,
  },
  {
    id: "mid",
    label: "Mid-level",
    rangeLabel: "2-5 yrs",
    excludedTitleKeywords: [
      "Intern",
      "Co-op",
      "New Grad",
      "Staff",
      "Principal",
      "Manager",
      "Director",
      "VP",
      "Head of",
    ],
    maxRequiredExperienceYears: 6,
  },
  {
    id: "senior",
    label: "Senior",
    rangeLabel: "5-8 yrs",
    excludedTitleKeywords: [
      "Intern",
      "Co-op",
      "New Grad",
      "Entry Level",
      "Junior",
      "Jr",
      "Manager",
      "Director",
      "VP",
      "Head of",
    ],
    maxRequiredExperienceYears: 10,
  },
  {
    id: "staff",
    label: "Staff / Principal",
    rangeLabel: "8+ yrs",
    excludedTitleKeywords: [
      "Intern",
      "Co-op",
      "New Grad",
      "Entry Level",
      "Junior",
      "Jr",
      "Associate",
      "Manager",
      "Director",
      "VP",
    ],
    maxRequiredExperienceYears: null,
  },
  {
    id: "leadership",
    label: "Management",
    rangeLabel: "Manager+",
    excludedTitleKeywords: [
      "Intern",
      "Co-op",
      "New Grad",
      "Entry Level",
      "Junior",
      "Jr",
      "Associate",
    ],
    maxRequiredExperienceYears: null,
  },
  {
    id: "any",
    label: "Any level",
    rangeLabel: "No cap",
    excludedTitleKeywords: [],
    maxRequiredExperienceYears: null,
  },
];

export interface DiscoveryPresetFields {
  targetRoles: string[];
  excludedTitleKeywords: string[];
  maxRequiredExperienceYears: number | null;
}

type DiscoveryPresetFieldsLike = {
  readonly targetRoles: readonly string[];
  readonly excludedTitleKeywords: readonly string[];
  readonly maxRequiredExperienceYears: number | null;
};

const ROLE_PRESET_BY_ID = new Map<RolePresetId, RolePreset>(
  ROLE_PRESETS.map((preset) => [preset.id, preset]),
);

const CAREER_LEVEL_BY_ID = new Map<CareerLevelId, CareerLevelPreset>(
  CAREER_LEVEL_PRESETS.map((preset) => [preset.id, preset]),
);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizePhrase(input: string): string {
  return input
    .toLowerCase()
    .replace(/[-_/.,;:()[\]{}|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compilePhraseBoundaryPattern(normalizedNeedle: string): RegExp | null {
  if (normalizedNeedle.length === 0) {
    return null;
  }
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(normalizedNeedle)}(?![\\p{L}\\p{N}])`, "u");
}

function toNormalizedSet(values: readonly string[]): Set<string> {
  return new Set(values.map((value) => normalizePhrase(value)));
}

function normalizedSetsEqual(left: readonly string[], right: readonly string[]): boolean {
  const leftSet = toNormalizedSet(left);
  const rightSet = toNormalizedSet(right);
  if (leftSet.size !== rightSet.size) {
    return false;
  }
  for (const item of leftSet) {
    if (!rightSet.has(item)) {
      return false;
    }
  }
  return true;
}

export const EXCLUDED_TITLE_KEYWORD_EXEMPTIONS: Readonly<Record<string, RegExp>> = {
  staff: /(?<![\p{L}\p{N}])members? of (?:the )?technical staff(?![\p{L}\p{N}])/gu,
};

export function filterConflictingExclusions(
  excludedTitleKeywords: readonly string[],
  targetRoles: readonly string[],
): string[] {
  const normalizedRoles = targetRoles.map((role) => normalizePhrase(role)).filter(Boolean);
  if (normalizedRoles.length === 0) {
    return [...excludedTitleKeywords];
  }
  return excludedTitleKeywords.filter((keyword) => {
    const normalizedKeyword = normalizePhrase(keyword);
    const pattern = compilePhraseBoundaryPattern(normalizedKeyword);
    if (pattern === null) {
      return true;
    }
    const exemption = EXCLUDED_TITLE_KEYWORD_EXEMPTIONS[normalizedKeyword] ?? null;
    return !normalizedRoles.some((role) => {
      const candidate = exemption ? role.replace(exemption, " ") : role;
      return pattern.test(candidate);
    });
  });
}

export function matchRolePreset(targetRoles: readonly string[]): RolePresetId {
  if (targetRoles.length === 0) {
    return "custom";
  }
  for (const preset of ROLE_PRESETS) {
    if (preset.id === "custom") {
      continue;
    }
    if (normalizedSetsEqual(preset.targetRoles, targetRoles)) {
      return preset.id;
    }
  }
  return "custom";
}

export function matchCareerLevelPreset(rules: DiscoveryPresetFieldsLike): CareerLevelId | null {
  for (const level of CAREER_LEVEL_PRESETS) {
    if (level.maxRequiredExperienceYears !== rules.maxRequiredExperienceYears) {
      continue;
    }
    const expectedExclusions = filterConflictingExclusions(
      level.excludedTitleKeywords,
      rules.targetRoles,
    );
    if (normalizedSetsEqual(expectedExclusions, rules.excludedTitleKeywords)) {
      return level.id;
    }
  }
  return null;
}

export function applyRolePreset(
  current: DiscoveryPresetFieldsLike,
  roleId: RolePresetId,
): DiscoveryPresetFields {
  const preset = ROLE_PRESET_BY_ID.get(roleId);
  const activeLevel = matchCareerLevelPreset(current);
  const nextTargetRoles = preset ? [...preset.targetRoles] : [];

  if (activeLevel !== null) {
    const level = CAREER_LEVEL_BY_ID.get(activeLevel);
    return {
      targetRoles: nextTargetRoles,
      excludedTitleKeywords: level
        ? filterConflictingExclusions(level.excludedTitleKeywords, nextTargetRoles)
        : [],
      maxRequiredExperienceYears: current.maxRequiredExperienceYears,
    };
  }

  return {
    targetRoles: nextTargetRoles,
    excludedTitleKeywords: filterConflictingExclusions(
      current.excludedTitleKeywords,
      nextTargetRoles,
    ),
    maxRequiredExperienceYears: current.maxRequiredExperienceYears,
  };
}

export function applyCareerLevelPreset(
  current: DiscoveryPresetFieldsLike,
  levelId: CareerLevelId,
): DiscoveryPresetFields {
  const level = CAREER_LEVEL_BY_ID.get(levelId);
  const targetRoles = [...current.targetRoles];
  return {
    targetRoles,
    excludedTitleKeywords: level
      ? filterConflictingExclusions(level.excludedTitleKeywords, targetRoles)
      : [],
    maxRequiredExperienceYears: level ? level.maxRequiredExperienceYears : null,
  };
}

export const DEFAULT_ONBOARDING_DISCOVERY: DiscoveryPresetFields = applyCareerLevelPreset(
  applyRolePreset(
    { targetRoles: [], excludedTitleKeywords: [], maxRequiredExperienceYears: null },
    "software_engineering",
  ),
  "entry",
);
