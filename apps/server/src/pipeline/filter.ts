import type {
  DiscoveryFilterRules,
  FilterVerdict,
  NormalizedAtsPosting,
  RemotePolicyKind,
} from "@nightswatch/shared";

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

const US_LOCATION_ALIASES = new Set(["united states", "us", "usa"]);

const UNRESTRICTED_OR_US_INCLUSIVE_TERMS = [
  "united states",
  "us",
  "usa",
  "north america",
  "americas",
  "global",
  "worldwide",
  "anywhere",
];

const NON_US_RESTRICTION_TERMS = [
  "eu",
  "europe",
  "european union",
  "emea",
  "apac",
  "latam",
  "uk",
  "united kingdom",
  "great britain",
  "england",
  "scotland",
  "ireland",
  "canada",
  "germany",
  "france",
  "spain",
  "italy",
  "netherlands",
  "sweden",
  "switzerland",
  "poland",
  "portugal",
  "brazil",
  "mexico",
  "india",
  "australia",
  "new zealand",
  "japan",
  "singapore",
  "korea",
  "china",
  "israel",
  "london",
  "berlin",
  "paris",
  "toronto",
  "vancouver",
  "montreal",
  "dublin",
  "amsterdam",
  "sydney",
  "melbourne",
  "tokyo",
  "bangalore",
  "bengaluru",
  "non us",
  "outside us",
  "outside the us",
  "international only",
];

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

function containsNormalizedTerm(normalizedHaystack: string, normalizedNeedle: string): boolean {
  if (normalizedHaystack.length === 0 || normalizedNeedle.length === 0) {
    return false;
  }
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(normalizedNeedle)}(?![\\p{L}\\p{N}])`,
    "u",
  );
  return pattern.test(normalizedHaystack);
}

function containsPhraseBoundary(text: string, phrase: string): boolean {
  return containsNormalizedTerm(normalizePhrase(text), normalizePhrase(phrase));
}

function matchesTargetRole(title: string, targetRole: string): boolean {
  const roleTokens = tokenizeWords(targetRole);
  if (roleTokens.length === 0) {
    return false;
  }

  const titleTokens = tokenizeWords(title);
  if (titleTokens.length === 0) {
    return false;
  }

  const titleTerms = new Set<string>(titleTokens);
  for (let i = 0; i < titleTokens.length - 1; i += 1) {
    const left = titleTokens[i];
    const right = titleTokens[i + 1];
    if (left && right) {
      titleTerms.add(`${left}${right}`);
    }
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

function matchesTargetLocation(postingLocation: string, targetLocation: string): boolean {
  const normalizedLocation = normalizeLocationText(postingLocation);
  const normalizedTarget = normalizeLocationText(targetLocation);
  if (normalizedLocation.length === 0 || normalizedTarget.length === 0) {
    return false;
  }

  const candidates = expandLocationAliases(normalizedTarget);
  return candidates.some((candidate) => containsNormalizedTerm(normalizedLocation, candidate));
}

function includesUsTarget(targetLocations: readonly string[]): boolean {
  return targetLocations.some((target) => US_LOCATION_ALIASES.has(normalizeLocationText(target)));
}

function hasExplicitNonUsRestriction(postingLocation: string): boolean {
  const normalizedLocation = normalizeLocationText(postingLocation);
  if (normalizedLocation.length === 0) {
    return false;
  }
  if (
    UNRESTRICTED_OR_US_INCLUSIVE_TERMS.some((term) =>
      containsNormalizedTerm(normalizedLocation, term),
    )
  ) {
    return false;
  }
  return NON_US_RESTRICTION_TERMS.some((term) => containsNormalizedTerm(normalizedLocation, term));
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

export function evaluatePostingFilter(
  posting: Pick<
    NormalizedAtsPosting,
    "title" | "location" | "remotePolicy" | "salaryRange" | "description"
  >,
  rules: DiscoveryFilterRules,
): FilterEvaluation {
  for (const keyword of rules.excludedTitleKeywords) {
    if (containsPhraseBoundary(posting.title, keyword)) {
      return {
        verdict: "skipped",
        reason: `Title matches excluded keyword "${keyword}"`,
      };
    }
  }

  if (
    rules.targetRoles.length > 0 &&
    !rules.targetRoles.some((role) => matchesTargetRole(posting.title, role))
  ) {
    return {
      verdict: "skipped",
      reason: `Title "${posting.title}" does not match target roles (${rules.targetRoles.join(", ")})`,
    };
  }

  if (
    rules.requiredSeniority.length > 0 &&
    !rules.requiredSeniority.some((level) => containsPhraseBoundary(posting.title, level))
  ) {
    return {
      verdict: "skipped",
      reason: `Title "${posting.title}" does not match required seniority (${rules.requiredSeniority.join(", ")})`,
    };
  }

  const normalizedPolicy = normalizeRemotePolicy(posting.remotePolicy);
  if (
    rules.allowedRemotePolicies.length > 0 &&
    normalizedPolicy !== null &&
    !rules.allowedRemotePolicies.includes(normalizedPolicy)
  ) {
    return {
      verdict: "skipped",
      reason: `Remote policy "${posting.remotePolicy}" is not allowed (allowed: ${rules.allowedRemotePolicies.join(", ")})`,
    };
  }

  if (rules.targetLocations.length > 0) {
    const locationMatched = rules.targetLocations.some((target) =>
      matchesTargetLocation(posting.location, target),
    );

    if (!locationMatched) {
      const remoteAllowed =
        rules.allowedRemotePolicies.length === 0 || rules.allowedRemotePolicies.includes("remote");
      const canPassAsRemote = normalizedPolicy === "remote" && remoteAllowed;

      if (!canPassAsRemote) {
        return {
          verdict: "skipped",
          reason: `Location "${posting.location}" does not match target locations (${rules.targetLocations.join(", ")})`,
        };
      }

      if (
        includesUsTarget(rules.targetLocations) &&
        hasExplicitNonUsRestriction(posting.location)
      ) {
        return {
          verdict: "skipped",
          reason: `Remote location "${posting.location}" restricts outside target locations (${rules.targetLocations.join(", ")})`,
        };
      }
    }
  }

  if (rules.minSalaryUsd !== null) {
    const upperBoundUsd = parseSalaryUpperBoundUsd(posting.salaryRange);
    if (upperBoundUsd !== null && upperBoundUsd < rules.minSalaryUsd) {
      return {
        verdict: "skipped",
        reason: `Salary upper bound $${upperBoundUsd.toLocaleString("en-US")} is below minimum $${rules.minSalaryUsd.toLocaleString("en-US")}`,
      };
    }
  }

  return {
    verdict: "passed",
    reason: null,
  };
}
