import { normalizeLabel } from "./form.js";

/** A US state or Canadian province, as a place's second part may write it. */
interface Subdivision {
  code: string;
  name: string;
  country: "US" | "CA";
  aliases?: readonly string[];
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
  { code: "QC", name: "Quebec", country: "CA", aliases: ["qu bec"] },
  { code: "BC", name: "British Columbia", country: "CA" },
  { code: "AB", name: "Alberta", country: "CA" },
  { code: "MB", name: "Manitoba", country: "CA" },
  { code: "SK", name: "Saskatchewan", country: "CA" },
  { code: "NS", name: "Nova Scotia", country: "CA" },
  { code: "NB", name: "New Brunswick", country: "CA" },
  {
    code: "NL",
    name: "Newfoundland and Labrador",
    country: "CA",
    aliases: ["Newfoundland"],
  },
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
    names: [
      "uk",
      "u k",
      "united kingdom",
      "great britain",
      "britain",
      "england",
      "scotland",
      "wales",
    ],
    demonyms: ["british"],
  },
  { region: "IE", displayName: "Ireland", names: ["ireland"], demonyms: ["irish"] },
  { region: "AU", displayName: "Australia", names: ["australia"], demonyms: ["australian"] },
  { region: "DE", displayName: "Germany", names: ["germany", "deutschland"], demonyms: ["german"] },
  { region: "FR", displayName: "France", names: ["france"], demonyms: ["french"] },
  {
    region: "NL",
    displayName: "Netherlands",
    names: ["netherlands", "holland"],
    demonyms: ["dutch"],
  },
  { region: "IN", displayName: "India", names: ["india"], demonyms: ["indian"] },
  { region: "SG", displayName: "Singapore", names: ["singapore"], demonyms: ["singaporean"] },
  { region: "JP", displayName: "Japan", names: ["japan"], demonyms: ["japanese"] },
  {
    region: "KR",
    displayName: "South Korea",
    names: ["south korea", "korea"],
    demonyms: ["korean"],
  },
  { region: "IL", displayName: "Israel", names: ["israel"], demonyms: ["israeli"] },
  { region: "SE", displayName: "Sweden", names: ["sweden"], demonyms: ["swedish"] },
  { region: "CH", displayName: "Switzerland", names: ["switzerland"], demonyms: ["swiss"] },
  { region: "ES", displayName: "Spain", names: ["spain"], demonyms: ["spanish"] },
  { region: "IT", displayName: "Italy", names: ["italy"], demonyms: ["italian"] },
  { region: "PL", displayName: "Poland", names: ["poland"], demonyms: ["polish"] },
  { region: "BR", displayName: "Brazil", names: ["brazil", "brasil"], demonyms: ["brazilian"] },
  { region: "MX", displayName: "Mexico", names: ["mexico"], demonyms: ["mexican"] },
  { region: "NZ", displayName: "New Zealand", names: ["new zealand"], demonyms: ["new zealander"] },
  {
    region: "AE",
    displayName: "United Arab Emirates",
    names: ["uae", "united arab emirates"],
    demonyms: ["emirati"],
  },
  { region: "PT", displayName: "Portugal", names: ["portugal"], demonyms: ["portuguese"] },
  { region: "AT", displayName: "Austria", names: ["austria"], demonyms: ["austrian"] },
  { region: "BE", displayName: "Belgium", names: ["belgium"], demonyms: ["belgian"] },
  { region: "DK", displayName: "Denmark", names: ["denmark"], demonyms: ["danish"] },
  { region: "FI", displayName: "Finland", names: ["finland"], demonyms: ["finnish"] },
  { region: "NO", displayName: "Norway", names: ["norway"], demonyms: ["norwegian"] },
  {
    region: "CZ",
    displayName: "Czech Republic",
    names: ["czech republic", "czechia"],
    demonyms: ["czech"],
  },
  { region: "RO", displayName: "Romania", names: ["romania"], demonyms: ["romanian"] },
  { region: "TW", displayName: "Taiwan", names: ["taiwan"], demonyms: ["taiwanese"] },
  { region: "HK", displayName: "Hong Kong", names: ["hong kong"], demonyms: [] },
  { region: "CN", displayName: "China", names: ["china"], demonyms: ["chinese"] },
  {
    region: "ZA",
    displayName: "South Africa",
    names: ["south africa"],
    demonyms: ["south african"],
  },
  { region: "AR", displayName: "Argentina", names: ["argentina"], demonyms: ["argentine"] },
  { region: "CO", displayName: "Colombia", names: ["colombia"], demonyms: ["colombian"] },
  { region: "CL", displayName: "Chile", names: ["chile"], demonyms: ["chilean"] },
  { region: "PH", displayName: "Philippines", names: ["philippines"], demonyms: ["filipino"] },
  { region: "VN", displayName: "Vietnam", names: ["vietnam"], demonyms: ["vietnamese"] },
  { region: "MY", displayName: "Malaysia", names: ["malaysia"], demonyms: ["malaysian"] },
  { region: "ID", displayName: "Indonesia", names: ["indonesia"], demonyms: ["indonesian"] },
];

export interface KnownCity {
  city: string;
  subdivision?: string;
  country: string;
}

const KNOWN_CITIES_LIST: readonly (KnownCity & { aliases: readonly string[] })[] = [
  {
    city: "San Francisco",
    subdivision: "CA",
    country: "US",
    aliases: ["san francisco", "sf", "san francisco bay area", "bay area"],
  },
  { city: "Palo Alto", subdivision: "CA", country: "US", aliases: ["palo alto"] },
  { city: "Mountain View", subdivision: "CA", country: "US", aliases: ["mountain view"] },
  { city: "Menlo Park", subdivision: "CA", country: "US", aliases: ["menlo park"] },
  { city: "Sunnyvale", subdivision: "CA", country: "US", aliases: ["sunnyvale"] },
  { city: "Cupertino", subdivision: "CA", country: "US", aliases: ["cupertino"] },
  { city: "San Jose", subdivision: "CA", country: "US", aliases: ["san jose"] },
  { city: "Redwood City", subdivision: "CA", country: "US", aliases: ["redwood city"] },
  { city: "San Mateo", subdivision: "CA", country: "US", aliases: ["san mateo"] },
  { city: "Santa Clara", subdivision: "CA", country: "US", aliases: ["santa clara"] },
  { city: "Oakland", subdivision: "CA", country: "US", aliases: ["oakland"] },
  { city: "Berkeley", subdivision: "CA", country: "US", aliases: ["berkeley"] },
  { city: "Irvine", subdivision: "CA", country: "US", aliases: ["irvine"] },
  {
    city: "Los Angeles",
    subdivision: "CA",
    country: "US",
    aliases: ["los angeles", "la", "santa monica", "culver city", "playa vista"],
  },
  { city: "San Diego", subdivision: "CA", country: "US", aliases: ["san diego"] },
  {
    city: "New York",
    subdivision: "NY",
    country: "US",
    aliases: ["new york", "new york city", "nyc", "manhattan", "brooklyn"],
  },
  { city: "Seattle", subdivision: "WA", country: "US", aliases: ["seattle"] },
  { city: "Bellevue", subdivision: "WA", country: "US", aliases: ["bellevue"] },
  { city: "Redmond", subdivision: "WA", country: "US", aliases: ["redmond"] },
  { city: "Austin", subdivision: "TX", country: "US", aliases: ["austin"] },
  { city: "Dallas", subdivision: "TX", country: "US", aliases: ["dallas"] },
  { city: "Houston", subdivision: "TX", country: "US", aliases: ["houston"] },
  { city: "Boston", subdivision: "MA", country: "US", aliases: ["boston"] },
  { city: "Chicago", subdivision: "IL", country: "US", aliases: ["chicago"] },
  { city: "Denver", subdivision: "CO", country: "US", aliases: ["denver"] },
  { city: "Boulder", subdivision: "CO", country: "US", aliases: ["boulder"] },
  { city: "Atlanta", subdivision: "GA", country: "US", aliases: ["atlanta"] },
  { city: "Miami", subdivision: "FL", country: "US", aliases: ["miami"] },
  {
    city: "Washington",
    subdivision: "DC",
    country: "US",
    aliases: ["washington dc", "washington d c", "dc", "district of columbia"],
  },
  { city: "Phoenix", subdivision: "AZ", country: "US", aliases: ["phoenix"] },
  { city: "Scottsdale", subdivision: "AZ", country: "US", aliases: ["scottsdale"] },
  { city: "Salt Lake City", subdivision: "UT", country: "US", aliases: ["salt lake city"] },
  { city: "Minneapolis", subdivision: "MN", country: "US", aliases: ["minneapolis"] },
  { city: "Philadelphia", subdivision: "PA", country: "US", aliases: ["philadelphia"] },
  { city: "Pittsburgh", subdivision: "PA", country: "US", aliases: ["pittsburgh"] },
  { city: "Detroit", subdivision: "MI", country: "US", aliases: ["detroit"] },
  { city: "Raleigh", subdivision: "NC", country: "US", aliases: ["raleigh"] },
  { city: "Durham", subdivision: "NC", country: "US", aliases: ["durham"] },
  { city: "Charlotte", subdivision: "NC", country: "US", aliases: ["charlotte"] },
  { city: "Nashville", subdivision: "TN", country: "US", aliases: ["nashville"] },
  { city: "Jersey City", subdivision: "NJ", country: "US", aliases: ["jersey city"] },
  { city: "Hoboken", subdivision: "NJ", country: "US", aliases: ["hoboken"] },
  {
    city: "Toronto",
    subdivision: "ON",
    country: "CA",
    aliases: ["toronto", "greater toronto area", "gta"],
  },
  { city: "Waterloo", subdivision: "ON", country: "CA", aliases: ["waterloo"] },
  { city: "Kitchener", subdivision: "ON", country: "CA", aliases: ["kitchener"] },
  { city: "Ottawa", subdivision: "ON", country: "CA", aliases: ["ottawa"] },
  { city: "Mississauga", subdivision: "ON", country: "CA", aliases: ["mississauga"] },
  { city: "Markham", subdivision: "ON", country: "CA", aliases: ["markham"] },
  { city: "Vancouver", subdivision: "BC", country: "CA", aliases: ["vancouver"] },
  { city: "Burnaby", subdivision: "BC", country: "CA", aliases: ["burnaby"] },
  { city: "Montreal", subdivision: "QC", country: "CA", aliases: ["montreal", "montr al"] },
  { city: "Calgary", subdivision: "AB", country: "CA", aliases: ["calgary"] },
  { city: "Edmonton", subdivision: "AB", country: "CA", aliases: ["edmonton"] },
  { city: "Winnipeg", subdivision: "MB", country: "CA", aliases: ["winnipeg"] },
  { city: "Halifax", subdivision: "NS", country: "CA", aliases: ["halifax"] },
  { city: "London", country: "GB", aliases: ["london"] },
  { city: "Manchester", country: "GB", aliases: ["manchester"] },
  { city: "Edinburgh", country: "GB", aliases: ["edinburgh"] },
  { city: "Dublin", country: "IE", aliases: ["dublin"] },
  { city: "Berlin", country: "DE", aliases: ["berlin"] },
  { city: "Munich", country: "DE", aliases: ["munich", "munchen"] },
  { city: "Hamburg", country: "DE", aliases: ["hamburg"] },
  { city: "Frankfurt", country: "DE", aliases: ["frankfurt"] },
  { city: "Paris", country: "FR", aliases: ["paris"] },
  { city: "Amsterdam", country: "NL", aliases: ["amsterdam"] },
  { city: "Zurich", country: "CH", aliases: ["zurich"] },
  { city: "Geneva", country: "CH", aliases: ["geneva"] },
  { city: "Stockholm", country: "SE", aliases: ["stockholm"] },
  { city: "Sydney", country: "AU", aliases: ["sydney"] },
  { city: "Melbourne", country: "AU", aliases: ["melbourne"] },
  { city: "Brisbane", country: "AU", aliases: ["brisbane"] },
  { city: "Tokyo", country: "JP", aliases: ["tokyo"] },
  { city: "Seoul", country: "KR", aliases: ["seoul"] },
  { city: "Singapore", country: "SG", aliases: ["singapore"] },
  { city: "Bengaluru", country: "IN", aliases: ["bengaluru", "bangalore"] },
  { city: "Hyderabad", country: "IN", aliases: ["hyderabad"] },
  { city: "Mumbai", country: "IN", aliases: ["mumbai"] },
  { city: "Pune", country: "IN", aliases: ["pune"] },
  { city: "Gurugram", country: "IN", aliases: ["gurugram", "gurgaon"] },
  { city: "Tel Aviv", country: "IL", aliases: ["tel aviv"] },
  { city: "Madrid", country: "ES", aliases: ["madrid"] },
  { city: "Barcelona", country: "ES", aliases: ["barcelona"] },
  { city: "Milan", country: "IT", aliases: ["milan", "milano"] },
  { city: "Warsaw", country: "PL", aliases: ["warsaw"] },
  { city: "Krakow", country: "PL", aliases: ["krakow"] },
  { city: "Lisbon", country: "PT", aliases: ["lisbon"] },
  { city: "Mexico City", country: "MX", aliases: ["mexico city", "cdmx"] },
  { city: "Sao Paulo", country: "BR", aliases: ["sao paulo"] },
  { city: "Auckland", country: "NZ", aliases: ["auckland"] },
  { city: "Dubai", country: "AE", aliases: ["dubai"] },
];

const countriesByRegion = new Map(COUNTRIES.map((country) => [country.region, country] as const));
const knownCitiesByAlias = new Map<string, KnownCity>();
for (const entry of KNOWN_CITIES_LIST) {
  for (const alias of entry.aliases) {
    knownCitiesByAlias.set(alias, {
      city: entry.city,
      subdivision: entry.subdivision,
      country: entry.country,
    });
  }
}

export function countryByRegion(region: string): Country | null {
  return countriesByRegion.get(region.toUpperCase()) ?? null;
}

export function knownCityFor(value: string): KnownCity | null {
  return knownCitiesByAlias.get(normalizeLabel(value)) ?? null;
}

const UNAMBIGUOUS_SHORT_CITY_ALIASES = new Set(["sf", "dc"]);

/** Distinct known cities mentioned inside free-form question text (such as "located in San Francisco"). */
export function knownCitiesInText(raw: string): KnownCity[] {
  const padded = ` ${normalizeLabel(raw)} `;
  if (padded.trim().length === 0) return [];
  const seen = new Set<string>();
  const out: KnownCity[] = [];
  for (const entry of KNOWN_CITIES_LIST) {
    const matched = entry.aliases.some((alias) => {
      if (alias.length < 3 && !UNAMBIGUOUS_SHORT_CITY_ALIASES.has(alias)) return false;
      return padded.includes(` ${alias} `);
    });
    if (!matched) continue;
    const key = `${entry.city}|${entry.country}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      city: entry.city,
      subdivision: entry.subdivision,
      country: entry.country,
    });
  }
  return out;
}

const countryCodes = new Map(
  COUNTRIES.flatMap(({ region, names }) =>
    [...names, region.toLowerCase()].map((name) => [name, region] as const),
  ),
);
const subdivisionCodes = new Map(
  SUBDIVISIONS.flatMap((entry) =>
    [entry.code, entry.name, ...(entry.aliases ?? [])].map(
      (name) => [normalizeLabel(name), entry] as const,
    ),
  ),
);

export function isAmbiguousGeorgiaSubdivision(
  subdivision: Subdivision,
  rawToken: string,
  precedingPlace: string | null,
  explicitCountry?: string | null,
): boolean {
  return (
    subdivision.code === "GA" &&
    normalizeLabel(rawToken) === "georgia" &&
    explicitCountry !== "US" &&
    precedingPlace !== null &&
    knownCityFor(precedingPlace)?.country !== "US"
  );
}

const WORK_MODE_TOKEN_PATTERN =
  /\b(?:remote|hybrid|on[-\s]?site|in[-\s]?office|in[-\s]?person|flexible|field|hq|headquarters|office)\b/gi;
const REMOTE_ONLY_PATTERN =
  /^(?:remote|anywhere|worldwide|global|distributed|work from home|wfh)(?:\s*[-–—:/]\s*(?:anywhere|worldwide|global))?$/i;

function stripWorkModeDecorations(raw: string): string {
  return raw
    .replace(/\(([^)]*)\)/g, (_, inner: string) => {
      const cleaned = inner.replace(WORK_MODE_TOKEN_PATTERN, " ").trim();
      return cleaned.length > 0 ? `, ${cleaned}` : " ";
    })
    .replace(/^\s*(?:remote|hybrid|on[-\s]?site|in[-\s]?office)\s*[-–—:,/|]\s*/i, "")
    .replace(/\s*[-–—:,/|]\s*(?:remote|hybrid|on[-\s]?site|in[-\s]?office)\s*$/i, "")
    .replace(/\s*[-–—:,/|]?\s*\b(?:hq|headquarters|field)\b\s*$/i, "")
    .replace(/\s*[-–—:,/|]+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveCountryToken(
  token: string,
  options: { allowAmbiguousCa: boolean },
): Country | null {
  const normalized = normalizeLabel(token);
  if (!normalized || (!options.allowAmbiguousCa && normalized === "ca")) {
    return null;
  }
  const region = countryCodes.get(normalized);
  return region ? (countriesByRegion.get(region) ?? null) : null;
}

export function splitLocationParts(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const primary = trimmed
    .split(/[;|\n]+|\s+\/\s+|\s+or\s+/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  const out: string[] = [];
  for (const chunk of primary) {
    const commas = chunk
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (commas.length >= 4 && commas.length % 2 === 0) {
      const pairsLookIndependent = commas.every((part, idx) =>
        idx % 2 === 1
          ? subdivisionNamed(part) !== null ||
            resolveCountryToken(part, { allowAmbiguousCa: true }) !== null
          : subdivisionNamed(part) === null &&
            resolveCountryToken(part, { allowAmbiguousCa: true }) === null,
      );
      if (pairsLookIndependent) {
        for (let i = 0; i < commas.length; i += 2) {
          out.push(`${commas[i]}, ${commas[i + 1]}`);
        }
        continue;
      }
    }
    out.push(chunk);
  }
  return out;
}

export interface ParsedLocationPart {
  raw: string;
  city: string | null;
  subdivision: string | null;
  country: string | null;
  isRemoteOnly: boolean;
}

function titleCaseCity(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed === trimmed.toUpperCase() && trimmed.length > 2) {
    return trimmed.toLowerCase().replace(/\b\p{L}/gu, (ch) => ch.toUpperCase());
  }
  return trimmed;
}

function stripTrailingCountry(segments: string[]): string | null {
  if (segments.length === 0) return null;
  const tail = segments[segments.length - 1] ?? "";
  const previous = segments.length >= 2 ? (segments[segments.length - 2] ?? "") : null;
  const previousImpliesCanada =
    previous !== null &&
    (subdivisionNamed(previous)?.country === "CA" || knownCityFor(previous)?.country === "CA");
  const allowAmbiguousCa = segments.length === 1 || previousImpliesCanada;
  const matchedCountry = resolveCountryToken(tail, { allowAmbiguousCa });
  if (!matchedCountry) return null;
  segments.pop();
  return matchedCountry.region;
}

function stripTrailingSubdivision(
  segments: string[],
  country: string | null,
): { subdivision: string; country: string } | null {
  if (segments.length === 0) return null;
  const tail = segments[segments.length - 1] ?? "";
  const matchedSub = subdivisionNamed(tail);
  if (!matchedSub) return null;
  const precedingPlace = segments.length >= 2 ? (segments[0] ?? null) : null;
  if (isAmbiguousGeorgiaSubdivision(matchedSub, tail, precedingPlace, country)) {
    return null;
  }
  if (country && country !== matchedSub.country) return null;
  segments.pop();
  return { subdivision: matchedSub.code, country: matchedSub.country };
}

function parseSingleSegment(rawPart: string, single: string): ParsedLocationPart | null {
  const knownWhole = knownCityFor(single);
  if (knownWhole) {
    return {
      raw: rawPart,
      city: knownWhole.city,
      subdivision: knownWhole.subdivision ?? null,
      country: knownWhole.country,
      isRemoteOnly: false,
    };
  }

  const dashMatch = /^(.+?)\s*[-–—]\s*(.+)$/.exec(single);
  if (dashMatch?.[1] && dashMatch[2]) {
    const leftCountry = resolveCountryToken(dashMatch[1], { allowAmbiguousCa: false });
    if (leftCountry) {
      const right = dashMatch[2].trim();
      const rightSub = subdivisionNamed(right);
      if (rightSub && rightSub.country === leftCountry.region) {
        return {
          raw: rawPart,
          city: null,
          subdivision: rightSub.code,
          country: leftCountry.region,
          isRemoteOnly: false,
        };
      }
      const rightCity = knownCityFor(right);
      if (rightCity && rightCity.country === leftCountry.region) {
        return {
          raw: rawPart,
          city: rightCity.city,
          subdivision: rightCity.subdivision ?? null,
          country: leftCountry.region,
          isRemoteOnly: false,
        };
      }
    }
  }

  const parts = placeParts(single);
  if (!parts || (!parts.country && !parts.region)) {
    return null;
  }
  const cityIsCountry =
    parts.city.length > 0 && resolveCountryToken(parts.city, { allowAmbiguousCa: true }) !== null;
  const cityCandidate = parts.city && !cityIsCountry ? titleCaseCity(parts.city) : null;
  const known = cityCandidate ? knownCityFor(cityCandidate) : null;
  const resolvedCountry = parts.country ?? known?.country ?? null;
  const resolvedSub =
    parts.region ??
    (known && known.country === resolvedCountry ? (known.subdivision ?? null) : null);
  return {
    raw: rawPart,
    city: known && known.country === resolvedCountry ? known.city : cityCandidate,
    subdivision: resolvedSub,
    country: resolvedCountry,
    isRemoteOnly: false,
  };
}

function pickCitySegment(segments: readonly string[]): string {
  if (segments.length >= 2 && /^\d+\s/.test(segments[0] ?? "")) {
    return segments[segments.length - 1] ?? "";
  }
  return segments[0] ?? "";
}

export function parseLocationPart(rawPart: string): ParsedLocationPart {
  const trimmed = rawPart.trim();
  if (!trimmed) {
    return { raw: rawPart, city: null, subdivision: null, country: null, isRemoteOnly: false };
  }
  if (REMOTE_ONLY_PATTERN.test(trimmed)) {
    return { raw: rawPart, city: null, subdivision: null, country: null, isRemoteOnly: true };
  }

  const cleaned = stripWorkModeDecorations(trimmed);
  if (!cleaned || REMOTE_ONLY_PATTERN.test(cleaned)) {
    return { raw: rawPart, city: null, subdivision: null, country: null, isRemoteOnly: true };
  }

  const segments = cleaned
    .split(",")
    .map((segment) => segment.replace(/^\s*(?:remote|hybrid|on[-\s]?site)\s+/i, "").trim())
    .filter((segment) => segment.length > 0 && !REMOTE_ONLY_PATTERN.test(segment));

  if (segments.length === 0) {
    return { raw: rawPart, city: null, subdivision: null, country: null, isRemoteOnly: true };
  }

  let country = stripTrailingCountry(segments);
  let subdivision: string | null = null;

  const matchedSub = stripTrailingSubdivision(segments, country);
  if (matchedSub) {
    subdivision = matchedSub.subdivision;
    country = matchedSub.country;
  }

  if (segments.length === 1 && !subdivision && !country) {
    const parsedSingle = parseSingleSegment(rawPart, segments[0] ?? "");
    if (parsedSingle) {
      return parsedSingle;
    }
  }

  let city: string | null = null;
  if (segments.length > 0) {
    const candidateClean = pickCitySegment(segments)
      .replace(WORK_MODE_TOKEN_PATTERN, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (candidateClean) {
      const candidateAsCountry = resolveCountryToken(candidateClean, { allowAmbiguousCa: true });
      if (candidateAsCountry && (!country || candidateAsCountry.region === country)) {
        country = candidateAsCountry.region;
      } else {
        const known = knownCityFor(candidateClean);
        if (
          known &&
          (!country || known.country === country) &&
          (!subdivision || !known.subdivision || known.subdivision === subdivision)
        ) {
          city = known.city;
          subdivision = subdivision ?? known.subdivision ?? null;
          country = country ?? known.country;
        } else {
          city = titleCaseCity(candidateClean);
        }
      }
    }
  }

  return { raw: rawPart, city, subdivision, country, isRemoteOnly: false };
}

export function parseLocationParts(raw: string): ParsedLocationPart[] {
  return splitLocationParts(raw).map(parseLocationPart);
}

/** Distinct countries referenced anywhere in a posting location string (including known cities). */
export function countriesInLocation(raw: string): Country[] {
  const seen = new Set<string>();
  const out: Country[] = [];
  for (const part of parseLocationParts(raw)) {
    if (!part.country || seen.has(part.country)) continue;
    const country = countriesByRegion.get(part.country);
    if (country) {
      seen.add(country.region);
      out.push(country);
    }
  }
  return out;
}

export type LocationFacetKind = "country" | "region" | "city" | "remote";

export interface NormalizedLocationFacet {
  /** Stable deduplication key (e.g. `country:CA`, `city:toronto|CA`, `remote`). */
  key: string;
  label: string;
  kind: LocationFacetKind;
  /** Lowercased search terms (label + state/province name + country aliases). */
  searchText: string;
  subdivision?: string;
}

export function shouldPreferLocationFacet(
  existing: Pick<NormalizedLocationFacet, "subdivision">,
  candidate: Pick<NormalizedLocationFacet, "subdivision">,
): boolean {
  return !existing.subdivision && Boolean(candidate.subdivision);
}

const subdivisionByCodeAndCountry = new Map<string, Subdivision>(
  SUBDIVISIONS.map((entry) => [`${entry.country}:${entry.code}`, entry]),
);

function buildSearchText(parts: readonly (string | null | undefined)[]): string {
  return parts
    .filter((p): p is string => Boolean(p && p.trim().length > 0))
    .join(" ")
    .toLowerCase();
}

/**
 * Normalizes a raw ATS posting location string into consolidated, hierarchical location facets:
 * each posting maps to its country(ies) (e.g. "Canada" encompassing all Canadian cities) plus
 * canonical city/region entries (e.g. "Toronto, Canada" and "Toronto, Ontario, Canada" both map
 * to "Toronto, ON, Canada").
 */
export function extractNormalizedLocationFacets(raw: string): NormalizedLocationFacet[] {
  const parts = parseLocationParts(raw);
  if (parts.length === 0) return [];

  const facets = new Map<string, NormalizedLocationFacet>();
  let sawGeographic = false;
  let sawRemoteOnly = false;

  for (const part of parts) {
    if (part.isRemoteOnly) {
      sawRemoteOnly = true;
      continue;
    }

    const country = part.country ? (countriesByRegion.get(part.country) ?? null) : null;
    const subdivision =
      part.country && part.subdivision
        ? (subdivisionByCodeAndCountry.get(`${part.country}:${part.subdivision}`) ?? null)
        : null;

    if (country) {
      sawGeographic = true;
      const countryKey = `country:${country.region}`;
      if (!facets.has(countryKey)) {
        facets.set(countryKey, {
          key: countryKey,
          label: country.displayName,
          kind: "country",
          searchText: buildSearchText([country.displayName, ...country.names]),
        });
      }
    }

    if (part.city) {
      sawGeographic = true;
      const cityKey = `city:${normalizeLabel(part.city)}|${country?.region ?? subdivision?.country ?? ""}`;
      const labelParts = [part.city];
      if (subdivision) labelParts.push(subdivision.code);
      if (country) labelParts.push(country.displayName);
      const label = labelParts.join(", ");
      const searchText = buildSearchText([
        label,
        part.city,
        subdivision?.code,
        subdivision?.name,
        country?.displayName,
        ...(country?.names ?? []),
      ]);
      const existing = facets.get(cityKey);
      const nextFacet: NormalizedLocationFacet = {
        key: cityKey,
        label,
        kind: "city",
        searchText,
        ...(subdivision ? { subdivision: subdivision.code } : {}),
      };
      if (!existing || shouldPreferLocationFacet(existing, nextFacet)) {
        facets.set(cityKey, nextFacet);
      }
    } else if (subdivision && country) {
      sawGeographic = true;
      const regionKey = `region:${subdivision.code}|${country.region}`;
      if (!facets.has(regionKey)) {
        const label = `${subdivision.name}, ${country.displayName}`;
        facets.set(regionKey, {
          key: regionKey,
          label,
          kind: "region",
          searchText: buildSearchText([
            label,
            subdivision.code,
            subdivision.name,
            country.displayName,
            ...country.names,
          ]),
        });
      }
    } else if (!country) {
      const fallback = stripWorkModeDecorations(part.raw);
      if (fallback.length > 0 && !REMOTE_ONLY_PATTERN.test(fallback)) {
        sawGeographic = true;
        const rawKey = `raw:${normalizeLabel(fallback)}`;
        if (!facets.has(rawKey)) {
          facets.set(rawKey, {
            key: rawKey,
            label: fallback,
            kind: "city",
            searchText: fallback.toLowerCase(),
          });
        }
      }
    }
  }

  if (!sawGeographic && sawRemoteOnly) {
    facets.set("remote", {
      key: "remote",
      label: "Remote",
      kind: "remote",
      searchText: "remote anywhere worldwide global",
    });
  }

  return [...facets.values()];
}

/**
 * Canonical match keys for a single selected location filter value (such as "Canada",
 * "Toronto, ON, Canada", or legacy "New York, NY") so filtering stays inclusive and consistent.
 */
export function locationFilterMatchKeys(filterValue: string): string[] {
  const facets = extractNormalizedLocationFacets(filterValue);
  if (facets.length === 0) {
    const trimmed = normalizeLabel(filterValue);
    return trimmed ? [`raw:${trimmed}`] : [];
  }
  const cityOrRegion = facets.filter((f) => f.kind === "city" || f.kind === "region");
  if (cityOrRegion.length > 0) {
    return cityOrRegion.map((f) => f.key);
  }
  return facets.map((f) => f.key);
}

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

function parsePhoneCountryOption(text: string): { region: string; code: string } | null {
  const trimmed = text.trim();
  const countryFirst = /^(.+?)\s*\(\s*\+?(\d{1,3})\s*\)$/.exec(trimmed);
  const codeFirst = /^\+?(\d{1,3})\s*\(\s*(.+?)\s*\)$/.exec(trimmed);
  const name = countryFirst?.[1] ?? codeFirst?.[2];
  const code = countryFirst?.[2] ?? codeFirst?.[1];
  if (!name || !code) return null;
  const region = countryCodes.get(normalizeLabel(name));
  return region ? { region, code } : null;
}

function canonicalPostalCode(segment: string): string | null {
  const trimmed = segment.trim();
  const ca = /^([a-z]\d[a-z])\s?(\d[a-z]\d)$/i.exec(trimmed);
  if (ca?.[1] && ca[2]) return `${ca[1]}${ca[2]}`.toUpperCase();
  const us = /^(\d{5})(?:-?(\d{4}))?$/.exec(trimmed);
  if (us?.[1]) return us[2] ? `${us[1]}${us[2]}` : us[1];
  return null;
}

function segmentMatches(wantedSegment: string, candidateSegment: string): boolean {
  const a = normalizeLabel(wantedSegment);
  const b = normalizeLabel(candidateSegment);
  if (!a || !b) return false;
  if (a === b) return true;
  if (countryCodes.has(a) && countryCodes.get(a) === countryCodes.get(b)) return true;
  if (subdivisionCodes.has(a) && subdivisionCodes.get(a) === subdivisionCodes.get(b)) return true;
  return false;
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
  const phoneLeft = parsePhoneCountryOption(wanted);
  const phoneRight = parsePhoneCountryOption(candidate);
  if (phoneLeft && phoneRight) {
    return phoneLeft.region === phoneRight.region && phoneLeft.code === phoneRight.code ? 4 : 0;
  }
  const wantedParts = wanted
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const candParts = candidate
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const wantedPostal = wantedParts[0] ? canonicalPostalCode(wantedParts[0]) : null;
  const candPostal = candParts[0] ? canonicalPostalCode(candParts[0]) : null;
  if (wantedPostal && candPostal) {
    if (wantedPostal !== candPostal) return 0;
    if (wantedParts.length === 1) return candParts.length === 1 ? 5 : 3;
    const candRest = candParts.slice(1);
    return wantedParts
      .slice(1)
      .every((part) => candRest.some((other) => segmentMatches(part, other)))
      ? 4
      : 0;
  }
  const left = placeParts(wanted);
  const right = placeParts(candidate);
  if (left && right && left.city === right.city && (left.country || right.country)) {
    if (left.country && right.country && left.country !== right.country) return 0;
    if (left.region && right.region && left.region !== right.region) return 0;
    if (left.region && right.region) return 4;
    if (left.country && right.country) return 3;
  }
  if (left?.region && candParts.length === 3 && normalizeLabel(candParts[0] ?? "") === left.city) {
    const candSub = subdivisionNamed(candParts[2] ?? "");
    if (candSub && candSub.code === left.region && candSub.country === left.country) return 3;
  }
  if (
    wantedParts.length === 1 &&
    candParts.length >= 2 &&
    !countryCodes.has(a) &&
    !subdivisionCodes.has(a) &&
    normalizeLabel(candParts[0] ?? "") === a &&
    candParts.slice(1).every((segment) => {
      const norm = normalizeLabel(segment);
      return Boolean(norm) && (subdivisionNamed(segment) !== null || countryCodes.has(norm));
    })
  ) {
    return 2;
  }
  return 0;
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
