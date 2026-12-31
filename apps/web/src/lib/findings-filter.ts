import { APPLICATION_STATUS_LABELS } from "@/lib/application-status";
import { formatDateKeyInTimeZone } from "@/lib/date-key";
import {
  type ApplicationStatus,
  ApplicationStatusSchema,
  type ApplicationSummary,
  type Finding,
  type LocationFacetKind,
  extractNormalizedLocationFacets,
  isApplicationReadOnly,
  locationFilterMatchKeys,
  shouldPreferLocationFacet,
} from "@nightswatch/shared";

export interface FilterableRole {
  company: string;
  companyLogoUrl: string | null;
  title: string;
  location: string;
  remotePolicy: string;
  salaryRange: string | null;
  matchScore: number;
  dateAt: string;
  dateKey?: string;
  status?: ApplicationStatus;
}

export type CalendarFilterableRole = FilterableRole & { dateKey: string };
export type FilterableFinding = Finding & FilterableRole;
export type FilterableApplication = ApplicationSummary & CalendarFilterableRole;

export function toFilterableFinding(finding: Finding): FilterableFinding {
  return {
    ...finding,
    matchScore: finding.match.score,
    dateAt: finding.publishedAt ?? finding.discoveredAt,
  };
}

export function toFilterableApplication(
  application: ApplicationSummary,
  timezone: string,
): FilterableApplication {
  const dateAt = application.submittedAt ?? application.updatedAt;
  return { ...application, dateAt, dateKey: formatDateKeyInTimeZone(dateAt, timezone) };
}

export type WorkMode = "Remote" | "Hybrid" | "On-site";

export type SalaryFilterOption = "listed" | "100k" | "150k" | "200k" | "250k" | "300k";

export type ScoreFilterOption = "80" | "70" | "60" | "50";

export type RelativeDateWindow = "24h" | "3d" | "7d" | "14d" | "30d";

export type DateFilter =
  | { mode: "relative"; dateWindow: RelativeDateWindow | null }
  | { mode: "calendar"; submittedDate: string | null };

export type FilterAttributeKey =
  | "company"
  | "location"
  | "workMode"
  | "salary"
  | "minScore"
  | "date"
  | "status";

export interface RoleSort {
  field: "date" | "score";
  direction: "asc" | "desc";
}

export interface RoleFilterState {
  sort: RoleSort;
  companies: string[];
  locations: string[];
  workModes: WorkMode[];
  salary: SalaryFilterOption | null;
  minScore: ScoreFilterOption | null;
  date: DateFilter;
  statuses: ApplicationStatus[];
  query: string;
}

export const DEFAULT_ROLE_SORT: RoleSort = { field: "date", direction: "desc" };

export const EMPTY_FINDINGS_FILTER: RoleFilterState = {
  sort: DEFAULT_ROLE_SORT,
  companies: [],
  locations: [],
  workModes: [],
  salary: null,
  minScore: null,
  date: { mode: "relative", dateWindow: null },
  statuses: [],
  query: "",
};

export const EMPTY_SUBMITTED_FILTER: RoleFilterState = {
  ...EMPTY_FINDINGS_FILTER,
  date: { mode: "calendar", submittedDate: null },
};

const HOUR_MS = 3_600_000;

export const RELATIVE_DATE_OPTIONS: readonly {
  value: RelativeDateWindow;
  label: string;
  windowMs: number;
}[] = [
  { value: "24h", label: "Last 24 hours", windowMs: 24 * HOUR_MS },
  { value: "3d", label: "Last 3 days", windowMs: 3 * 24 * HOUR_MS },
  { value: "7d", label: "Last 7 days", windowMs: 7 * 24 * HOUR_MS },
  { value: "14d", label: "Last 14 days", windowMs: 14 * 24 * HOUR_MS },
  { value: "30d", label: "Last 30 days", windowMs: 30 * 24 * HOUR_MS },
];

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

export const SUBMITTED_STATUSES = ApplicationStatusSchema.options.filter(isApplicationReadOnly);

export const ACTIVE_SUBMITTED_STATUSES: readonly ApplicationStatus[] = [
  "screening",
  "interviewing",
  "post_interview",
  "offer",
];

const SUBMITTED_STATUS_SET = new Set<string>(SUBMITTED_STATUSES);

export function parseSubmittedStatusesSearch(raw: unknown): ApplicationStatus[] | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === "active") return [...ACTIVE_SUBMITTED_STATUSES];
  const seen = new Set<ApplicationStatus>();
  for (const part of trimmed.split(",")) {
    const token = part.trim();
    if (!token) continue;
    if (token === "active") {
      for (const status of ACTIVE_SUBMITTED_STATUSES) seen.add(status);
      continue;
    }
    if (!SUBMITTED_STATUS_SET.has(token)) return undefined;
    seen.add(token as ApplicationStatus);
  }
  if (seen.size === 0) return undefined;
  return SUBMITTED_STATUSES.filter((status) => seen.has(status));
}

export function formatSubmittedStatusesSearch(
  statuses: readonly ApplicationStatus[],
): string | undefined {
  const unique = SUBMITTED_STATUSES.filter((status) => statuses.includes(status));
  if (unique.length === 0) return undefined;
  if (
    unique.length === ACTIVE_SUBMITTED_STATUSES.length &&
    ACTIVE_SUBMITTED_STATUSES.every((status) => unique.includes(status))
  ) {
    return "active";
  }
  return unique.join(",");
}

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

export function matchesDateFilter(
  role: Pick<FilterableRole, "dateAt" | "dateKey">,
  date: DateFilter,
  nowMs: number,
): boolean {
  if (date.mode === "calendar") {
    return date.submittedDate === null || role.dateKey === date.submittedDate;
  }
  const spec = RELATIVE_DATE_OPTIONS.find((item) => item.value === date.dateWindow);
  return spec ? nowMs - Date.parse(role.dateAt) <= spec.windowMs : true;
}

export function sortRoles<T extends FilterableRole>(roles: readonly T[], sort: RoleSort): T[] {
  const direction = sort.direction === "asc" ? 1 : -1;
  const decorated = roles.map((role) => ({ role, dateMs: Date.parse(role.dateAt) }));
  decorated.sort((a, b) => {
    const date = a.dateMs - b.dateMs;
    const score = a.role.matchScore - b.role.matchScore;
    return sort.field === "date" ? direction * date || -score : direction * score || -date;
  });
  return decorated.map((entry) => entry.role);
}

export function filterRoles<T extends FilterableRole>(
  roles: readonly T[],
  filter: RoleFilterState,
  nowMs = Date.now(),
): T[] {
  const companySet = filter.companies.length > 0 ? new Set(filter.companies) : null;
  const locationKeySet =
    filter.locations.length > 0
      ? new Set(filter.locations.flatMap((value) => locationFilterMatchKeys(value)))
      : null;
  const workModeSet = filter.workModes.length > 0 ? new Set(filter.workModes) : null;
  const statusSet = filter.statuses.length > 0 ? new Set(filter.statuses) : null;
  const query = filter.query.trim().toLowerCase();

  return roles.filter((role) => {
    if (companySet && !companySet.has(role.company)) {
      return false;
    }
    if (locationKeySet) {
      const postingKeys = extractNormalizedLocationFacets(role.location).map((f) => f.key);
      if (!postingKeys.some((key) => locationKeySet.has(key))) {
        return false;
      }
    }
    if (workModeSet) {
      const mode = normalizeWorkMode(role.remotePolicy, role.location);
      if (!mode || !workModeSet.has(mode)) {
        return false;
      }
    }
    if (filter.salary && !matchesSalaryFilter(role.salaryRange, filter.salary)) {
      return false;
    }
    if (filter.minScore && !matchesScoreFilter(role.matchScore, filter.minScore)) {
      return false;
    }
    if (statusSet && !(role.status && statusSet.has(role.status))) {
      return false;
    }
    if (!matchesDateFilter(role, filter.date, nowMs)) {
      return false;
    }
    if (query.length > 0) {
      const haystack = `${role.title} ${role.company} ${role.location}`.toLowerCase();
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

export type DateScope = { mode: "relative"; nowMs: number } | { mode: "calendar"; today: string };

export type DateFacet =
  | { mode: "relative"; windows: CountFacet<RelativeDateWindow>[] }
  | { mode: "calendar"; today: string; countByDay: ReadonlyMap<string, number> };

export interface RoleFacets {
  companies: CompanyFacet[];
  locations: LocationFacet[];
  workModes: CountFacet<WorkMode>[];
  salaries: CountFacet<SalaryFilterOption>[];
  scores: CountFacet<ScoreFilterOption>[];
  date: DateFacet;
  statuses: CountFacet<ApplicationStatus>[];
}

function extractDateFacet(roles: readonly FilterableRole[], scope: DateScope): DateFacet {
  if (scope.mode === "relative") {
    const ages = roles.map((role) => scope.nowMs - Date.parse(role.dateAt));
    return {
      mode: "relative",
      windows: RELATIVE_DATE_OPTIONS.map(({ value, label, windowMs }) => ({
        value,
        label,
        count: ages.filter((age) => age <= windowMs).length,
      })),
    };
  }
  const countByDay = new Map<string, number>();
  for (const { dateKey } of roles) {
    if (dateKey) countByDay.set(dateKey, (countByDay.get(dateKey) ?? 0) + 1);
  }
  return { mode: "calendar", today: scope.today, countByDay };
}

export function extractRoleFacets(
  roles: readonly CalendarFilterableRole[],
  scope: { mode: "calendar"; today: string },
): RoleFacets;
export function extractRoleFacets(
  roles: readonly FilterableRole[],
  scope: { mode: "relative"; nowMs: number },
): RoleFacets;
export function extractRoleFacets(roles: readonly FilterableRole[], scope: DateScope): RoleFacets {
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
  const statusMap = new Map<ApplicationStatus, number>();
  const salaryCounts = new Array<number>(SALARY_FILTER_OPTIONS.length).fill(0);
  const scoreCounts = new Array<number>(SCORE_FILTER_OPTIONS.length).fill(0);

  for (const role of roles) {
    const existingCompany = companyMap.get(role.company);
    if (existingCompany) {
      existingCompany.count += 1;
      existingCompany.logoUrl ??= role.companyLogoUrl;
    } else {
      companyMap.set(role.company, {
        value: role.company,
        logoUrl: role.companyLogoUrl,
        count: 1,
      });
    }

    const postingFacets = extractNormalizedLocationFacets(role.location);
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

    const mode = normalizeWorkMode(role.remotePolicy, role.location);
    if (mode) {
      workModeMap.set(mode, (workModeMap.get(mode) ?? 0) + 1);
    }

    if (role.status) {
      statusMap.set(role.status, (statusMap.get(role.status) ?? 0) + 1);
    }

    const trimmedSalary = role.salaryRange?.trim() ?? "";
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

    const score = role.matchScore;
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

  const statuses = SUBMITTED_STATUSES.map((value) => ({
    value,
    label: APPLICATION_STATUS_LABELS[value],
    count: statusMap.get(value) ?? 0,
  })).filter((entry) => entry.count > 0);

  return {
    companies,
    locations,
    workModes,
    salaries,
    scores,
    date: extractDateFacet(roles, scope),
    statuses,
  };
}

export function countSelected(filter: RoleFilterState, attribute: FilterAttributeKey): number {
  switch (attribute) {
    case "company":
      return filter.companies.length;
    case "location":
      return filter.locations.length;
    case "workMode":
      return filter.workModes.length;
    case "salary":
      return filter.salary ? 1 : 0;
    case "minScore":
      return filter.minScore ? 1 : 0;
    case "date":
      return (filter.date.mode === "relative" ? filter.date.dateWindow : filter.date.submittedDate)
        ? 1
        : 0;
    case "status":
      return filter.statuses.length;
  }
}

export const FILTER_ATTRIBUTES: readonly FilterAttributeKey[] = [
  "company",
  "location",
  "workMode",
  "salary",
  "minScore",
  "date",
  "status",
];

export function countActiveFilters(filter: RoleFilterState): number {
  return FILTER_ATTRIBUTES.filter((attribute) => countSelected(filter, attribute) > 0).length;
}

export function hasAnyActiveFilter(filter: RoleFilterState): boolean {
  return countActiveFilters(filter) > 0 || filter.query.trim().length > 0;
}

export function clearAttribute(
  filter: RoleFilterState,
  attribute: FilterAttributeKey,
): RoleFilterState {
  switch (attribute) {
    case "company":
      return { ...filter, companies: [] };
    case "location":
      return { ...filter, locations: [] };
    case "workMode":
      return { ...filter, workModes: [] };
    case "salary":
      return { ...filter, salary: null };
    case "minScore":
      return { ...filter, minScore: null };
    case "date":
      return {
        ...filter,
        date:
          filter.date.mode === "relative"
            ? { mode: "relative", dateWindow: null }
            : { mode: "calendar", submittedDate: null },
      };
    case "status":
      return { ...filter, statuses: [] };
  }
}
