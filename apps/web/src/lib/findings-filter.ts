import {
  type Finding,
  type LocationFacetKind,
  extractNormalizedLocationFacets,
  locationFilterMatchKeys,
  shouldPreferLocationFacet,
} from "@nightswatch/shared";

export type WorkMode = "Remote" | "Hybrid" | "On-site";

export type SalaryFilterOption = "listed" | "100k" | "150k" | "200k" | "250k" | "300k";

export type ScoreFilterOption = "80" | "70" | "60" | "50";

export type FilterAttributeKey = "company" | "location" | "workMode" | "salary" | "minScore";

export interface FindingsSort {
  field: "posted" | "score";
  direction: "asc" | "desc";
}

export interface FindingsFilterState {
  sort: FindingsSort;
  companies: string[];
  locations: string[];
  workModes: WorkMode[];
  salary: SalaryFilterOption | null;
  minScore: ScoreFilterOption | null;
  query: string;
}

export const EMPTY_FINDINGS_FILTER: FindingsFilterState = {
  sort: { field: "posted", direction: "desc" },
  companies: [],
  locations: [],
  workModes: [],
  salary: null,
  minScore: null,
  query: "",
};

export const SALARY_FILTER_OPTIONS: readonly {
  value: SalaryFilterOption;
  label: string;
  minAmount: number | null;
}[] = [
  { value: "listed", label: "Has salary", minAmount: null },
  { value: "100k", label: "$100k+", minAmount: 100_000 },
  { value: "150k", label: "$150k+", minAmount: 150_000 },
  { value: "200k", label: "$200k+", minAmount: 200_000 },
  { value: "250k", label: "$250k+", minAmount: 250_000 },
  { value: "300k", label: "$300k+", minAmount: 300_000 },
];

export const SCORE_FILTER_OPTIONS: readonly {
  value: ScoreFilterOption;
  label: string;
  minScore: number;
}[] = [
  { value: "80", label: "80+", minScore: 80 },
  { value: "70", label: "70+", minScore: 70 },
  { value: "60", label: "60+", minScore: 60 },
  { value: "50", label: "50+", minScore: 50 },
];

const WORK_MODE_ORDER: readonly WorkMode[] = ["Remote", "Hybrid", "On-site"];

export function normalizeWorkMode(remotePolicy: string, location = ""): WorkMode | null {
  const lower = remotePolicy.trim().toLowerCase();
  if (lower === "remote") return "Remote";
  if (lower === "hybrid") return "Hybrid";
  if (lower === "onsite" || lower === "on-site" || lower === "on_site") return "On-site";

  const locLower = location.trim().toLowerCase();
  if (/\b(?:not|no|non)[-\s]+remote\b/i.test(locLower)) {
    return "On-site";
  }
  if (/\bhybrid\b/i.test(locLower)) return "Hybrid";
  if (/\bon[-\s]?site\b|\bonsite\b/i.test(locLower)) return "On-site";
  if (/\bremote\b/i.test(locLower)) return "Remote";
  return null;
}

/**
 * Extracts annual salary bounds from free-text salary ranges like
 * "$175,000 - $308,500", "$210k - $255k + equity", or "USD 180,000".
 * Returns null for missing, unparseable, or hourly-only strings.
 */
export function parseSalaryBounds(salaryRange: string | null): { min: number; max: number } | null {
  if (!salaryRange) return null;
  const trimmed = salaryRange.trim();
  if (trimmed.length === 0) return null;
  if (/\b(?:per\s*hour|\/\s*hr|\/\s*hour|hourly)\b/i.test(trimmed)) {
    return null;
  }

  // Strip retirement benefit mentions like "401k" / "401(k)" so they aren't parsed as $401,000.
  const sanitized = trimmed.replace(/\b401\s*\(?k\)?\b/gi, " ");

  const values: number[] = [];
  const tokenPattern = /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*([kK])?(?!\w)/g;
  let match = tokenPattern.exec(sanitized);
  while (match !== null) {
    const rawNum = match[1]?.replaceAll(",", "") ?? "";
    const hasK = Boolean(match[2]);
    const parsed = Number.parseFloat(rawNum);
    if (Number.isFinite(parsed)) {
      const amount = hasK ? parsed * 1000 : parsed;
      if (amount >= 20_000 && amount <= 5_000_000) {
        values.push(Math.round(amount));
      }
    }
    match = tokenPattern.exec(sanitized);
  }

  if (values.length === 0) return null;
  return {
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

export function matchesSalaryFilter(
  salaryRange: string | null,
  option: SalaryFilterOption,
): boolean {
  const trimmed = salaryRange?.trim() ?? "";
  if (option === "listed") {
    return trimmed.length > 0;
  }
  const spec = SALARY_FILTER_OPTIONS.find((item) => item.value === option);
  if (!spec || spec.minAmount === null) {
    return true;
  }
  const bounds = parseSalaryBounds(trimmed);
  return bounds !== null && bounds.max >= spec.minAmount;
}

export function matchesScoreFilter(score: number, option: ScoreFilterOption): boolean {
  const spec = SCORE_FILTER_OPTIONS.find((item) => item.value === option);
  return spec ? score >= spec.minScore : true;
}

export function sortFindings(findings: readonly Finding[], sort: FindingsSort): Finding[] {
  const direction = sort.direction === "asc" ? 1 : -1;
  const decorated = findings.map((finding) => ({
    finding,
    postedMs: Date.parse(finding.publishedAt ?? finding.discoveredAt),
  }));
  decorated.sort((a, b) => {
    const posted = a.postedMs - b.postedMs;
    const score = a.finding.match.score - b.finding.match.score;
    return sort.field === "posted" ? direction * posted || -score : direction * score || -posted;
  });
  return decorated.map((entry) => entry.finding);
}

export function filterFindings(
  findings: readonly Finding[],
  filter: FindingsFilterState,
): Finding[] {
  const companySet = filter.companies.length > 0 ? new Set(filter.companies) : null;
  const locationKeySet =
    filter.locations.length > 0
      ? new Set(filter.locations.flatMap((value) => locationFilterMatchKeys(value)))
      : null;
  const workModeSet = filter.workModes.length > 0 ? new Set(filter.workModes) : null;
  const query = filter.query.trim().toLowerCase();

  return findings.filter((finding) => {
    if (companySet && !companySet.has(finding.company)) {
      return false;
    }
    if (locationKeySet) {
      const postingKeys = extractNormalizedLocationFacets(finding.location).map((f) => f.key);
      if (!postingKeys.some((key) => locationKeySet.has(key))) {
        return false;
      }
    }
    if (workModeSet) {
      const mode = normalizeWorkMode(finding.remotePolicy, finding.location);
      if (!mode || !workModeSet.has(mode)) {
        return false;
      }
    }
    if (filter.salary && !matchesSalaryFilter(finding.salaryRange, filter.salary)) {
      return false;
    }
    if (filter.minScore && !matchesScoreFilter(finding.match.score, filter.minScore)) {
      return false;
    }
    if (query.length > 0) {
      const haystack = `${finding.title} ${finding.company} ${finding.location}`.toLowerCase();
      if (!haystack.includes(query)) {
        return false;
      }
    }
    return true;
  });
}

export interface CompanyFacet {
  value: string;
  logoUrl: string | null;
  count: number;
}

export interface CountFacet<T extends string = string> {
  value: T;
  label: string;
  count: number;
}

export interface LocationFacet {
  value: string;
  label: string;
  count: number;
  kind: LocationFacetKind;
  searchText: string;
}

export interface FindingsFacets {
  companies: CompanyFacet[];
  locations: LocationFacet[];
  workModes: CountFacet<WorkMode>[];
  salaries: CountFacet<SalaryFilterOption>[];
  scores: CountFacet<ScoreFilterOption>[];
}

export function extractFilterFacets(findings: readonly Finding[]): FindingsFacets {
  const companyMap = new Map<string, CompanyFacet>();
  const locationMap = new Map<
    string,
    {
      label: string;
      kind: LocationFacetKind;
      searchText: string;
      count: number;
      subdivision?: string;
    }
  >();
  const workModeMap = new Map<WorkMode, number>();
  const salaryCounts = new Array<number>(SALARY_FILTER_OPTIONS.length).fill(0);
  const scoreCounts = new Array<number>(SCORE_FILTER_OPTIONS.length).fill(0);

  for (const finding of findings) {
    const existingCompany = companyMap.get(finding.company);
    if (existingCompany) {
      existingCompany.count += 1;
      existingCompany.logoUrl ??= finding.companyLogoUrl;
    } else {
      companyMap.set(finding.company, {
        value: finding.company,
        logoUrl: finding.companyLogoUrl,
        count: 1,
      });
    }

    const postingFacets = extractNormalizedLocationFacets(finding.location);
    for (const facet of postingFacets) {
      const existing = locationMap.get(facet.key);
      if (existing) {
        existing.count += 1;
        if (shouldPreferLocationFacet(existing, facet)) {
          existing.label = facet.label;
          existing.searchText = facet.searchText;
          existing.subdivision = facet.subdivision;
        }
      } else {
        locationMap.set(facet.key, {
          label: facet.label,
          kind: facet.kind,
          searchText: facet.searchText,
          count: 1,
          ...(facet.subdivision ? { subdivision: facet.subdivision } : {}),
        });
      }
    }

    const mode = normalizeWorkMode(finding.remotePolicy, finding.location);
    if (mode) {
      workModeMap.set(mode, (workModeMap.get(mode) ?? 0) + 1);
    }

    const trimmedSalary = finding.salaryRange?.trim() ?? "";
    if (trimmedSalary.length > 0) {
      const bounds = parseSalaryBounds(trimmedSalary);
      for (let i = 0; i < SALARY_FILTER_OPTIONS.length; i += 1) {
        const option = SALARY_FILTER_OPTIONS[i];
        if (!option) continue;
        if (option.minAmount === null || (bounds !== null && bounds.max >= option.minAmount)) {
          salaryCounts[i] = (salaryCounts[i] ?? 0) + 1;
        }
      }
    }

    const score = finding.match.score;
    for (let i = 0; i < SCORE_FILTER_OPTIONS.length; i += 1) {
      const option = SCORE_FILTER_OPTIONS[i];
      if (option && score >= option.minScore) {
        scoreCounts[i] = (scoreCounts[i] ?? 0) + 1;
      }
    }
  }

  const companies = [...companyMap.values()].sort(
    (a, b) => b.count - a.count || a.value.localeCompare(b.value),
  );

  const locations: LocationFacet[] = [...locationMap.values()]
    .map(({ label, kind, searchText, count }) => ({
      value: label,
      label,
      kind,
      searchText,
      count,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (a.kind === "country" && b.kind !== "country") return -1;
      if (b.kind === "country" && a.kind !== "country") return 1;
      return a.label.localeCompare(b.label);
    });

  const workModes = WORK_MODE_ORDER.map((value) => ({
    value,
    label: value,
    count: workModeMap.get(value) ?? 0,
  })).filter((entry) => entry.count > 0);

  const salaries = SALARY_FILTER_OPTIONS.map((option, index) => ({
    value: option.value,
    label: option.label,
    count: salaryCounts[index] ?? 0,
  }));

  const scores = SCORE_FILTER_OPTIONS.map((option, index) => ({
    value: option.value,
    label: option.label,
    count: scoreCounts[index] ?? 0,
  }));

  return { companies, locations, workModes, salaries, scores };
}

export function countActiveFilters(filter: FindingsFilterState): number {
  let count = 0;
  if (filter.companies.length > 0) count += 1;
  if (filter.locations.length > 0) count += 1;
  if (filter.workModes.length > 0) count += 1;
  if (filter.salary !== null) count += 1;
  if (filter.minScore !== null) count += 1;
  return count;
}

export function hasAnyActiveFilter(filter: FindingsFilterState): boolean {
  return countActiveFilters(filter) > 0 || filter.query.trim().length > 0;
}
