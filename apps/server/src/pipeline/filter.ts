import {
  type DiscoveryFilterRules,
  EXCLUDED_TITLE_KEYWORD_EXEMPTIONS,
  type FilterVerdict,
  type NormalizedAtsPosting,
  type RemotePolicyKind,
} from "@nightswatch/shared";
import {
  EXCLUDES_US_TERMS,
  hasForeignLocation,
  locationCountries,
} from "../boards/north-america.js";

export type FilterablePosting = Pick<
  NormalizedAtsPosting,
  "title" | "location" | "remotePolicy" | "salaryRange"
> & {
  /** From `parseExperienceRequirement`. Null when the description states no floor. */
  requiredExperienceYears: number | null;
};

export interface FilterEvaluation {
  verdict: FilterVerdict;
  reason: string | null;
}

const LOCATION_ALIAS_GROUPS: readonly (readonly string[])[] = [
  ["san francisco", "sf"],
  ["new york", "new york city", "nyc"],
  ["los angeles", "la"],
  ["washington dc", "dc"],
  ["united states", "us", "usa"],
  ["united kingdom", "uk", "great britain"],
  ["european union", "eu", "europe"],
];

const GLOBAL_UNRESTRICTED_TERMS = ["worldwide", "global", "anywhere"];

const NORTH_AMERICA_UNRESTRICTED_TERMS = ["north america", "americas"];

const UNRESTRICTED_TERMS = [...NORTH_AMERICA_UNRESTRICTED_TERMS, ...GLOBAL_UNRESTRICTED_TERMS];

const NORTH_AMERICA_COUNTRY_TERMS = ["united states", "us", "usa", "canada"];

const REMOTE_LOCATION_TERMS = [
  "work from home",
  "remote",
  "distributed",
  "wfh",
  ...GLOBAL_UNRESTRICTED_TERMS,
];

const REMOTE_LOCATION_CONNECTOR_PATTERN = /\b(?:hybrid|or|and|fully|100)\b/gu;

const NON_ANNUAL_RATE_PATTERN =
  /\b(?:per\s+(?:hour|hr|month|mo|week|wk|day)|hourly|monthly|weekly|daily)\b|\/\s*(?:hr|hour|h|mo|month|wk|week|day)\b/i;

const NON_USD_CURRENCY_PATTERN =
  /€|£|¥|₹|\b(?:EUR|GBP|CAD|AUD|NZD|SGD|HKD|CHF|JPY|INR|SEK|NOK|DKK|PLN|BRL|MXN)\b|\b(?:CA|C|A|AU|NZ|S|SG|HK|MX)\$/i;

const EXPLICIT_USD_PATTERN = /\bUSD\b|US\$/i;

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

function tokenizeWords(input: string): string[] {
  const tokens = input.toLowerCase().match(/[\p{L}\p{N}]+/gu);
  return tokens ?? [];
}

function compilePhraseBoundaryPattern(
  normalizedNeedle: string,
  flags: "u" | "gu" = "u",
): RegExp | null {
  if (normalizedNeedle.length === 0) {
    return null;
  }
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(normalizedNeedle)}(?![\\p{L}\\p{N}])`,
    flags,
  );
}

function compilePhrasePatterns(
  terms: readonly string[],
  flags: "u" | "gu" = "u",
): readonly RegExp[] {
  return terms
    .map((term) => compilePhraseBoundaryPattern(term, flags))
    .filter((pattern): pattern is RegExp => pattern !== null);
}

const UNRESTRICTED_PATTERNS = compilePhrasePatterns(UNRESTRICTED_TERMS);
const NORTH_AMERICA_COUNTRY_PATTERNS = compilePhrasePatterns(NORTH_AMERICA_COUNTRY_TERMS);
const EXCLUDES_US_GLOBAL_PATTERNS = compilePhrasePatterns(EXCLUDES_US_TERMS, "gu");
const REMOTE_LOCATION_GLOBAL_PATTERNS = compilePhrasePatterns(REMOTE_LOCATION_TERMS, "gu");
const NORTH_AMERICA_UNRESTRICTED_GLOBAL_PATTERNS = compilePhrasePatterns(
  NORTH_AMERICA_UNRESTRICTED_TERMS,
  "gu",
);

function buildTitleTerms(title: string): Set<string> | null {
  const titleTokens = tokenizeWords(title);
  if (titleTokens.length === 0) {
    return null;
  }

  const titleTerms = new Set<string>(titleTokens);
  for (let i = 0; i < titleTokens.length - 1; i += 1) {
    const left = titleTokens[i];
    const right = titleTokens[i + 1];
    if (left && right) {
      titleTerms.add(`${left}${right}`);
    }
  }
  return titleTerms;
}

function matchesCompiledTargetRole(
  titleTerms: ReadonlySet<string>,
  roleTokens: readonly string[],
): boolean {
  if (roleTokens.length === 0) {
    return false;
  }

  let index = 0;
  while (index < roleTokens.length) {
    const token = roleTokens[index];
    if (!token) {
      return false;
    }
    if (titleTerms.has(token)) {
      index += 1;
      continue;
    }
    const nextToken = roleTokens[index + 1];
    if (nextToken && titleTerms.has(`${token}${nextToken}`)) {
      index += 2;
      continue;
    }
    return false;
  }

  return true;
}

function normalizeRemotePolicy(remotePolicy: string): RemotePolicyKind | null {
  const normalized = remotePolicy.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  if (/\bhybrid\b/.test(normalized)) {
    return "hybrid";
  }
  if (
    /\b(?:on[-\s]?site|in[-\s]?office|in[-\s]?person|(?:not|non|no)[-\s]+remote)\b/.test(normalized)
  ) {
    return "onsite";
  }
  if (/\bremote\b/.test(normalized)) {
    return "remote";
  }
  return null;
}

function normalizeLocationText(input: string): string {
  return input
    .replace(/\b([A-Za-z])\./g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function expandLocationAliases(normalizedTarget: string): string[] {
  const candidates = new Set<string>([normalizedTarget]);

  for (const group of LOCATION_ALIAS_GROUPS) {
    if (group.includes(normalizedTarget)) {
      for (const alias of group) {
        candidates.add(alias);
      }
      continue;
    }
    for (const alias of group) {
      if (normalizedTarget.startsWith(`${alias} `)) {
        const suffix = normalizedTarget.slice(alias.length);
        for (const sibling of group) {
          candidates.add(`${sibling}${suffix}`);
        }
      }
    }
  }

  return [...candidates];
}

function stripUsExclusions(normalizedLocation: string): string {
  let result = normalizedLocation;
  for (const pattern of EXCLUDES_US_GLOBAL_PATTERNS) {
    result = result.replace(pattern, " ");
  }
  return result.replace(/\s+/g, " ").trim();
}

function isUnrestrictedRemoteLocation(
  normalizedLocation: string,
  allowsNorthAmerica: boolean,
): boolean {
  if (normalizedLocation.length === 0) {
    return false;
  }
  let remaining = normalizedLocation;
  let matchedRemote = false;
  for (const pattern of REMOTE_LOCATION_GLOBAL_PATTERNS) {
    const next = remaining.replace(pattern, " ");
    if (next !== remaining) {
      matchedRemote = true;
      remaining = next;
    }
  }
  if (allowsNorthAmerica) {
    for (const pattern of NORTH_AMERICA_UNRESTRICTED_GLOBAL_PATTERNS) {
      const next = remaining.replace(pattern, " ");
      if (next !== remaining) {
        matchedRemote = true;
        remaining = next;
      }
    }
  }
  if (!matchedRemote) {
    return false;
  }
  return remaining.replace(REMOTE_LOCATION_CONNECTOR_PATTERN, " ").trim().length === 0;
}

function isPartRestricted(part: string, normalizedPart: string): boolean {
  return (
    hasForeignLocation(part) ||
    locationCountries(part).length > 0 ||
    NORTH_AMERICA_COUNTRY_PATTERNS.some((pattern) => pattern.test(normalizedPart))
  );
}

function hasExplicitLocationRestriction(rawLocation: string, hasInferredCountry: boolean): boolean {
  const parts = rawLocation
    .split(/[;|\n]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) {
    return false;
  }
  let restricted = hasInferredCountry;
  for (const part of parts) {
    const normalizedPart = normalizeLocationText(part);
    if (normalizedPart.length === 0) {
      continue;
    }
    const partRestricted = isPartRestricted(part, normalizedPart);
    if (!partRestricted && UNRESTRICTED_PATTERNS.some((pattern) => pattern.test(normalizedPart))) {
      return false;
    }
    if (partRestricted) {
      restricted = true;
    }
  }
  return restricted;
}

function extractUsdSegment(input: string): string | null {
  if (!NON_USD_CURRENCY_PATTERN.test(input)) {
    return /\$|\bUSD\b/i.test(input) ? input : null;
  }
  if (!EXPLICIT_USD_PATTERN.test(input)) {
    return null;
  }

  const usdSegments = input
    .split(/[;|/]/)
    .map((segment) => segment.trim())
    .filter(
      (segment) =>
        segment.length > 0 &&
        !NON_USD_CURRENCY_PATTERN.test(segment) &&
        /\$|\bUSD\b/i.test(segment),
    );

  return usdSegments.length > 0 ? usdSegments.join(" ") : null;
}

export function parseSalaryUpperBoundUsd(salaryRange: string | null): number | null {
  if (salaryRange === null) {
    return null;
  }
  const trimmed = salaryRange.trim();
  if (trimmed.length === 0 || NON_ANNUAL_RATE_PATTERN.test(trimmed)) {
    return null;
  }

  const cleaned = trimmed.replace(/\b401\s*\(?k\)?\b/gi, " ");
  const usdText = extractUsdSegment(cleaned);
  if (usdText === null) {
    return null;
  }

  const amountPattern =
    /(US\$|\$|\bUSD\s*)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*([kKmM])?(?!\s*%)/g;

  const amounts: number[] = [];
  let prevAcceptedEnd: number | null = null;

  for (const match of usdText.matchAll(amountPattern)) {
    const prefix = match[1];
    const rawNumber = match[2];
    const unit = match[3]?.toLowerCase() ?? "";
    const matchIndex = match.index ?? 0;

    if (!rawNumber) {
      continue;
    }

    const hasCurrencyPrefix = Boolean(prefix);
    const hasComma = rawNumber.includes(",");
    const hasScaleUnit = unit.length > 0;
    const followsRangeSeparator =
      prevAcceptedEnd !== null &&
      /^\s*(?:[-–—]|to)\s*$/i.test(usdText.slice(prevAcceptedEnd, matchIndex));

    if (!hasCurrencyPrefix && !hasComma && !hasScaleUnit && !followsRangeSeparator) {
      continue;
    }

    const baseValue = Number.parseFloat(rawNumber.replaceAll(",", ""));
    if (!Number.isFinite(baseValue)) {
      continue;
    }

    const multiplier = unit === "k" ? 1_000 : unit === "m" ? 1_000_000 : 1;
    const normalizedAmount = Math.round(baseValue * multiplier);

    if (normalizedAmount >= 1_000) {
      amounts.push(normalizedAmount);
      prevAcceptedEnd = matchIndex + match[0].length;
    }
  }

  if (amounts.length === 0) {
    return null;
  }

  return Math.max(...amounts);
}

function stringArraysEqual(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

export function discoveryRulesEqual(a: DiscoveryFilterRules, b: DiscoveryFilterRules): boolean {
  return (
    a.minSalaryUsd === b.minSalaryUsd &&
    a.maxRequiredExperienceYears === b.maxRequiredExperienceYears &&
    stringArraysEqual(a.targetRoles, b.targetRoles) &&
    stringArraysEqual(a.excludedTitleKeywords, b.excludedTitleKeywords) &&
    stringArraysEqual(a.allowedRemotePolicies, b.allowedRemotePolicies) &&
    stringArraysEqual(a.targetLocations, b.targetLocations)
  );
}

/** Every skip by the experience rule, and no other, starts with this. */
export const EXPERIENCE_REASON_PREFIX = "Requires ";

function formatYears(years: number): string {
  return String(Math.round(years * 10) / 10);
}

const PASSED_EVALUATION: FilterEvaluation = {
  verdict: "passed",
  reason: null,
};

export function compilePostingFilter(
  rules: DiscoveryFilterRules,
): (posting: FilterablePosting) => FilterEvaluation {
  const excludedKeywords = rules.excludedTitleKeywords.map((keyword) => {
    const normalized = normalizePhrase(keyword);
    return {
      pattern: compilePhraseBoundaryPattern(normalized),
      exemption: EXCLUDED_TITLE_KEYWORD_EXEMPTIONS[normalized] ?? null,
      reason: `Title matches excluded keyword "${keyword}"`,
    };
  });

  const hasTargetRoles = rules.targetRoles.length > 0;
  const compiledTargetRoles = rules.targetRoles.map((role) => tokenizeWords(role));
  const targetRolesLabel = rules.targetRoles.join(", ");

  const hasAllowedRemotePolicies = rules.allowedRemotePolicies.length > 0;
  const allowedRemotePolicySet = new Set<RemotePolicyKind>(rules.allowedRemotePolicies);
  const allowedRemotePoliciesLabel = rules.allowedRemotePolicies.join(", ");

  const hasTargetLocations = rules.targetLocations.length > 0;
  const targetLocationCandidates = new Set<string>();
  for (const target of rules.targetLocations) {
    const normalizedTarget = normalizeLocationText(target);
    if (normalizedTarget.length === 0) {
      continue;
    }
    for (const candidate of expandLocationAliases(normalizedTarget)) {
      targetLocationCandidates.add(candidate);
    }
  }
  const targetLocationPatterns: RegExp[] = [];
  for (const candidate of targetLocationCandidates) {
    const pattern = compilePhraseBoundaryPattern(candidate);
    if (pattern !== null) {
      targetLocationPatterns.push(pattern);
    }
  }
  const targetLocationsLabel = rules.targetLocations.join(", ");
  const remoteAllowed = !hasAllowedRemotePolicies || allowedRemotePolicySet.has("remote");
  const countries = new Set<string>();
  if (targetLocationCandidates.has("us")) countries.add("US");
  if (targetLocationCandidates.has("canada")) countries.add("CA");

  const minSalaryUsd = rules.minSalaryUsd;
  const minSalaryLabel = minSalaryUsd !== null ? minSalaryUsd.toLocaleString("en-US") : "";
  const maxRequiredExperienceYears = rules.maxRequiredExperienceYears;

  return (posting: FilterablePosting): FilterEvaluation => {
    if (excludedKeywords.length > 0) {
      const titlePhrase = normalizePhrase(posting.title);
      if (titlePhrase.length > 0) {
        for (const entry of excludedKeywords) {
          const candidate = entry.exemption
            ? titlePhrase.replace(entry.exemption, " ")
            : titlePhrase;
          if (entry.pattern?.test(candidate)) {
            return {
              verdict: "skipped",
              reason: entry.reason,
            };
          }
        }
      }
    }

    if (hasTargetRoles) {
      const titleTerms = buildTitleTerms(posting.title);
      if (
        titleTerms === null ||
        !compiledTargetRoles.some((roleTokens) => matchesCompiledTargetRole(titleTerms, roleTokens))
      ) {
        return {
          verdict: "skipped",
          reason: `Title "${posting.title}" does not match target roles (${targetRolesLabel})`,
        };
      }
    }

    const normalizedPolicy =
      hasAllowedRemotePolicies || hasTargetLocations
        ? normalizeRemotePolicy(posting.remotePolicy)
        : null;

    if (
      hasAllowedRemotePolicies &&
      normalizedPolicy !== null &&
      !allowedRemotePolicySet.has(normalizedPolicy)
    ) {
      return {
        verdict: "skipped",
        reason: `Remote policy "${posting.remotePolicy}" is not allowed (allowed: ${allowedRemotePoliciesLabel})`,
      };
    }

    if (hasTargetLocations) {
      const normalizedLocation = normalizeLocationText(posting.location);
      const matchableLocation =
        normalizedLocation.length > 0 ? stripUsExclusions(normalizedLocation) : "";
      const locationMatched =
        matchableLocation.length > 0 &&
        targetLocationPatterns.some((pattern) => pattern.test(matchableLocation));

      const inferred =
        !locationMatched && countries.size > 0 ? locationCountries(posting.location) : [];
      if (!locationMatched && !inferred.some((country) => countries.has(country))) {
        const canPassAsRemote =
          remoteAllowed &&
          (normalizedPolicy === "remote" ||
            (normalizedPolicy !== "onsite" &&
              isUnrestrictedRemoteLocation(normalizedLocation, countries.size > 0)));

        if (!canPassAsRemote) {
          return {
            verdict: "skipped",
            reason: `Location "${posting.location}" does not match target locations (${targetLocationsLabel})`,
          };
        }

        if (
          countries.size > 0 &&
          hasExplicitLocationRestriction(posting.location, inferred.length > 0)
        ) {
          return {
            verdict: "skipped",
            reason: `Remote location "${posting.location}" restricts outside target locations (${targetLocationsLabel})`,
          };
        }
      }
    }

    if (minSalaryUsd !== null) {
      const upperBoundUsd = parseSalaryUpperBoundUsd(posting.salaryRange);
      if (upperBoundUsd !== null && upperBoundUsd < minSalaryUsd) {
        return {
          verdict: "skipped",
          reason: `Salary upper bound $${upperBoundUsd.toLocaleString("en-US")} is below minimum $${minSalaryLabel}`,
        };
      }
    }

    // Last on purpose: a reason starting with `Requires ` means every other rule passed, which
    // the experience backfill relies on to find postings whose verdict hinges on the parser.
    const requiredYears = posting.requiredExperienceYears;
    if (
      maxRequiredExperienceYears !== null &&
      requiredYears !== null &&
      requiredYears > maxRequiredExperienceYears
    ) {
      return {
        verdict: "skipped",
        reason: `${EXPERIENCE_REASON_PREFIX}${formatYears(requiredYears)}+ years of experience; you allow up to ${maxRequiredExperienceYears}`,
      };
    }

    return PASSED_EVALUATION;
  };
}

export function evaluatePostingFilter(
  posting: FilterablePosting,
  rules: DiscoveryFilterRules,
): FilterEvaluation {
  return compilePostingFilter(rules)(posting);
}

const AMBIGUOUS_LISTING_LOCATION_PATTERN =
  /^(?:\d+\s+locations?|multiple\s+(?:locations?|cities?)|various(?:\s+locations?)?)$/i;

/**
 * Stage-A pre-hydration filter for listing stubs before per-job detail HTTP fetches.
 * Always rejects title and salary mismatches; only rejects on location/remote when the
 * listing provides a concrete location (not empty or "2 Locations" / "Multiple Cities").
 */
export function compileListingHydrationPredicate(
  rules: DiscoveryFilterRules,
): ((stub: Omit<FilterablePosting, "requiredExperienceYears">) => boolean) | undefined {
  const hasMetadataRules =
    rules.targetRoles.length > 0 ||
    rules.excludedTitleKeywords.length > 0 ||
    rules.targetLocations.length > 0 ||
    rules.allowedRemotePolicies.length > 0 ||
    rules.minSalaryUsd !== null;
  if (!hasMetadataRules) {
    return undefined;
  }
  const fullEvaluator = compilePostingFilter(rules);
  const titleAndSalaryEvaluator = compilePostingFilter({
    ...rules,
    targetLocations: [],
    allowedRemotePolicies: [],
  });
  return (stub) => {
    const trimmedLocation = stub.location.trim();
    const concreteLocation =
      trimmedLocation.length > 0 && !AMBIGUOUS_LISTING_LOCATION_PATTERN.test(trimmedLocation);
    const evaluate = concreteLocation ? fullEvaluator : titleAndSalaryEvaluator;
    return evaluate({ ...stub, requiredExperienceYears: null }).verdict === "passed";
  };
}
