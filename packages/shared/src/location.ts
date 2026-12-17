import { normalizeLabel } from "./form.js";

/** A US state or Canadian province, as a place's second part may write it. */
interface Subdivision {
  code: string;
  name: string;
  country: "US" | "CA";
}

const SUBDIVISIONS: readonly Subdivision[] = [
  { code: "AL", name: "Alabama", country: "US" },
  { code: "AK", name: "Alaska", country: "US" },
  { code: "AZ", name: "Arizona", country: "US" },
  { code: "AR", name: "Arkansas", country: "US" },
  { code: "CA", name: "California", country: "US" },
  { code: "CO", name: "Colorado", country: "US" },
  { code: "CT", name: "Connecticut", country: "US" },
  { code: "DE", name: "Delaware", country: "US" },
  { code: "DC", name: "District of Columbia", country: "US" },
  { code: "FL", name: "Florida", country: "US" },
  { code: "GA", name: "Georgia", country: "US" },
  { code: "HI", name: "Hawaii", country: "US" },
  { code: "ID", name: "Idaho", country: "US" },
  { code: "IL", name: "Illinois", country: "US" },
  { code: "IN", name: "Indiana", country: "US" },
  { code: "IA", name: "Iowa", country: "US" },
  { code: "KS", name: "Kansas", country: "US" },
  { code: "KY", name: "Kentucky", country: "US" },
  { code: "LA", name: "Louisiana", country: "US" },
  { code: "ME", name: "Maine", country: "US" },
  { code: "MD", name: "Maryland", country: "US" },
  { code: "MA", name: "Massachusetts", country: "US" },
  { code: "MI", name: "Michigan", country: "US" },
  { code: "MN", name: "Minnesota", country: "US" },
  { code: "MS", name: "Mississippi", country: "US" },
  { code: "MO", name: "Missouri", country: "US" },
  { code: "MT", name: "Montana", country: "US" },
  { code: "NE", name: "Nebraska", country: "US" },
  { code: "NV", name: "Nevada", country: "US" },
  { code: "NH", name: "New Hampshire", country: "US" },
  { code: "NJ", name: "New Jersey", country: "US" },
  { code: "NM", name: "New Mexico", country: "US" },
  { code: "NY", name: "New York", country: "US" },
  { code: "NC", name: "North Carolina", country: "US" },
  { code: "ND", name: "North Dakota", country: "US" },
  { code: "OH", name: "Ohio", country: "US" },
  { code: "OK", name: "Oklahoma", country: "US" },
  { code: "OR", name: "Oregon", country: "US" },
  { code: "PA", name: "Pennsylvania", country: "US" },
  { code: "RI", name: "Rhode Island", country: "US" },
  { code: "SC", name: "South Carolina", country: "US" },
  { code: "SD", name: "South Dakota", country: "US" },
  { code: "TN", name: "Tennessee", country: "US" },
  { code: "TX", name: "Texas", country: "US" },
  { code: "UT", name: "Utah", country: "US" },
  { code: "VT", name: "Vermont", country: "US" },
  { code: "VA", name: "Virginia", country: "US" },
  { code: "WA", name: "Washington", country: "US" },
  { code: "WV", name: "West Virginia", country: "US" },
  { code: "WI", name: "Wisconsin", country: "US" },
  { code: "WY", name: "Wyoming", country: "US" },
  { code: "ON", name: "Ontario", country: "CA" },
  { code: "QC", name: "Quebec", country: "CA" },
  { code: "BC", name: "British Columbia", country: "CA" },
  { code: "AB", name: "Alberta", country: "CA" },
  { code: "MB", name: "Manitoba", country: "CA" },
  { code: "SK", name: "Saskatchewan", country: "CA" },
  { code: "NS", name: "Nova Scotia", country: "CA" },
  { code: "NB", name: "New Brunswick", country: "CA" },
  { code: "NL", name: "Newfoundland and Labrador", country: "CA" },
  { code: "PE", name: "Prince Edward Island", country: "CA" },
  { code: "YT", name: "Yukon", country: "CA" },
  { code: "NT", name: "Northwest Territories", country: "CA" },
  { code: "NU", name: "Nunavut", country: "CA" },
];

const COUNTRY_NAMES = { US: "United States", CA: "Canada" } as const;

/** The state or province one part of a place names, by code ("ON") or name ("Ontario"). */
export function subdivisionNamed(part: string): Subdivision | null {
  return subdivisionCodes.get(normalizeLabel(part)) ?? null;
}

export interface Country {
  region: string;
  displayName: string;
  /** Normalized names a question or option may use for the country. */
  names: readonly string[];
  /** Normalized demonyms used in citizenship questions (e.g. "Canadian citizen"). */
  demonyms: readonly string[];
}

export const COUNTRIES: readonly Country[] = [
  {
    region: "US",
    displayName: "United States",
    names: ["us", "u s", "usa", "u s a", "united states", "united states of america", "america"],
    demonyms: ["american"],
  },
  { region: "CA", displayName: "Canada", names: ["canada", "ca"], demonyms: ["canadian"] },
  {
    region: "GB",
    displayName: "United Kingdom",
    names: ["uk", "u k", "united kingdom", "great britain", "britain", "england"],
    demonyms: ["british"],
  },
  { region: "IE", displayName: "Ireland", names: ["ireland"], demonyms: ["irish"] },
  { region: "AU", displayName: "Australia", names: ["australia"], demonyms: ["australian"] },
  { region: "DE", displayName: "Germany", names: ["germany"], demonyms: ["german"] },
  { region: "FR", displayName: "France", names: ["france"], demonyms: ["french"] },
  { region: "NL", displayName: "Netherlands", names: ["netherlands"], demonyms: ["dutch"] },
  { region: "IN", displayName: "India", names: ["india"], demonyms: ["indian"] },
  { region: "SG", displayName: "Singapore", names: ["singapore"], demonyms: ["singaporean"] },
];

const countryCodes = new Map(
  COUNTRIES.flatMap(({ region, names }) =>
    [...names, region.toLowerCase()].map((name) => [name, region] as const),
  ),
);
const subdivisionCodes = new Map(
  SUBDIVISIONS.flatMap((entry) =>
    [entry.code, entry.name].map((name) => [normalizeLabel(name), entry] as const),
  ),
);

/** Keep the whole city name. Only recognized geographic suffixes may be omitted or expanded. */
function placeParts(text: string) {
  let city = normalizeLabel(text);
  let region: string | undefined;
  let country: string | undefined;
  const suffix = <T>(table: Map<string, T>) => {
    for (let i = city.indexOf(" "); i >= 0; i = city.indexOf(" ", i + 1)) {
      const match = table.get(city.slice(i + 1));
      if (match) {
        city = city.slice(0, i);
        return match;
      }
    }
  };
  // Prefer a postal code to a conflicting country code in a two-part address (CA, IN, DE).
  const last = city.split(" ").at(-1) ?? "";
  if (!subdivisionCodes.has(last) || text.split(",").length >= 3) country = suffix(countryCodes);
  const state = suffix(subdivisionCodes);
  if (state) {
    if (country && country !== state.country) return null;
    country = state.country;
    region = state.code;
  }
  return { city, region, country };
}

/** Higher is better. A city or subdivision conflict always beats partial token overlap. */
export function placeScore(wanted: string, candidate: string): number {
  const a = normalizeLabel(wanted);
  const b = normalizeLabel(candidate);
  if (!a || !b) return 0;
  if (a === b) return 5;
  if (a === "yes" || a === "no" || a === "other") return 0;
  if (countryCodes.has(a) && countryCodes.get(a) === countryCodes.get(b)) return 4;
  if (subdivisionCodes.has(a) && subdivisionCodes.get(a) === subdivisionCodes.get(b)) return 4;
  const left = placeParts(wanted);
  const right = placeParts(candidate);
  if (!left || !right || left.city !== right.city || (!left.country && !right.country)) return 0;
  if (left.country && right.country && left.country !== right.country) return 0;
  if (left.region && right.region && left.region !== right.region) return 0;
  if (left.region && right.region) return 4;
  return left.country && right.country ? 3 : 0;
}

/** Start with geocoder spelling, then try postal abbreviation and finally just the city. */
export function locationQueries(location: string): string[] {
  const [city, region, country, ...extra] = location.split(",").map((part) => part.trim());
  const state = region && subdivisionNamed(region);
  if (
    !city ||
    !state ||
    extra.length ||
    (country && countryCodes.get(normalizeLabel(country)) !== state.country)
  ) {
    return [location];
  }
  return [
    `${city}, ${state.name}, ${COUNTRY_NAMES[state.country]}`,
    `${city}, ${state.code}`,
    city,
  ];
}
/** Identical geocoder records may repeat, but differently named ties are ambiguous. */
export function bestMatchingOption<T>(
  options: readonly T[],
  labelOf: (option: T) => string,
  wanted: string,
  allowDuplicates = false,
): T | null {
  let best: T | null = null;
  let score = 0;
  let ambiguous = false;
  for (const option of options) {
    const rank = placeScore(wanted, labelOf(option));
    if (rank > score) {
      score = rank;
      best = option;
      ambiguous = false;
    } else if (
      rank &&
      rank === score &&
      best &&
      (!allowDuplicates || normalizeLabel(labelOf(best)) !== normalizeLabel(labelOf(option)))
    ) {
      ambiguous = true;
    }
  }
  return ambiguous ? null : best;
}
