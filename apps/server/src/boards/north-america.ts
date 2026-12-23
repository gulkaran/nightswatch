/**
 * The one North America relevance rule. The harvester activates a discovered board only
 * when at least one of its open postings passes `isNorthAmericaPosting`.
 */

/** Where one posting says it is, as the ATS listing reports it. */
export interface PostingLocation {
  /** Free-text location strings: primary, secondary, and any country name the ATS lists. */
  readonly locations: readonly string[];
  /** ISO 3166-1 alpha-2 code, when the ATS states one. It outranks the free text. */
  readonly countryCode: string | null;
  readonly remote: boolean;
}

type PartKind = "north_america" | "foreign" | "remote" | "unknown";

const NORTH_AMERICA_COUNTRY_CODES = new Set(["US", "CA"]);

const US_STATES = [
  "alabama",
  "alaska",
  "arizona",
  "arkansas",
  "california",
  "colorado",
  "connecticut",
  "delaware",
  "florida",
  "georgia",
  "hawaii",
  "idaho",
  "illinois",
  "indiana",
  "iowa",
  "kansas",
  "kentucky",
  "louisiana",
  "maine",
  "maryland",
  "massachusetts",
  "michigan",
  "minnesota",
  "mississippi",
  "missouri",
  "montana",
  "nebraska",
  "nevada",
  "new hampshire",
  "new jersey",
  "new mexico",
  "new york",
  "north carolina",
  "north dakota",
  "ohio",
  "oklahoma",
  "oregon",
  "pennsylvania",
  "rhode island",
  "south carolina",
  "south dakota",
  "tennessee",
  "texas",
  "utah",
  "vermont",
  "virginia",
  "washington",
  "west virginia",
  "wisconsin",
  "wyoming",
  "district of columbia",
  "puerto rico",
];

const CANADIAN_PROVINCES = [
  "ontario",
  "quebec",
  "québec",
  "british columbia",
  "alberta",
  "manitoba",
  "saskatchewan",
  "nova scotia",
  "new brunswick",
  "newfoundland",
  "prince edward island",
  "yukon",
  "nunavut",
  "northwest territories",
];

/** Unambiguous: a part naming one of these is North American before any foreign check. */
const STRONG_NORTH_AMERICA_TERMS = [
  "united states",
  "united states of america",
  "usa",
  "us",
  "u s",
  "canada",
  "north america",
  ...US_STATES,
  ...CANADIAN_PROVINCES,
];

/** Weaker evidence, checked after foreign terms so "Berlin, DE" stays foreign. */
const US_CITIES = [
  "san francisco",
  "sf",
  "bay area",
  "silicon valley",
  "palo alto",
  "mountain view",
  "menlo park",
  "sunnyvale",
  "san jose",
  "san mateo",
  "redwood city",
  "oakland",
  "berkeley",
  "cupertino",
  "santa clara",
  "emeryville",
  "los angeles",
  "san diego",
  "irvine",
  "santa monica",
  "el segundo",
  "sacramento",
  "seattle",
  "bellevue",
  "redmond",
  "portland",
  "boise",
  "nyc",
  "brooklyn",
  "manhattan",
  "jersey city",
  "boston",
  "chicago",
  "austin",
  "dallas",
  "houston",
  "plano",
  "san antonio",
  "fort worth",
  "denver",
  "boulder",
  "atlanta",
  "miami",
  "tampa",
  "orlando",
  "boca raton",
  "philadelphia",
  "pittsburgh",
  "salt lake city",
  "phoenix",
  "scottsdale",
  "tucson",
  "las vegas",
  "albuquerque",
  "minneapolis",
  "st paul",
  "saint paul",
  "detroit",
  "ann arbor",
  "milwaukee",
  "indianapolis",
  "columbus",
  "cleveland",
  "cincinnati",
  "kansas city",
  "st louis",
  "saint louis",
  "omaha",
  "raleigh",
  "durham",
  "charlotte",
  "nashville",
  "memphis",
  "louisville",
  "new orleans",
  "oklahoma city",
  "tulsa",
  "reston",
  "mclean",
  "bethesda",
  "honolulu",
];

const CANADIAN_CITIES = [
  "toronto",
  "vancouver",
  "montreal",
  "montréal",
  "ottawa",
  "waterloo",
  "calgary",
  "edmonton",
];

const US_STATE_CODES = new Set(
  "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR".split(
    " ",
  ),
);
const CANADIAN_PROVINCE_CODES = new Set("ON QC BC AB MB SK NS NB NL PE YT NU NT".split(" "));

/**
 * US state and Canadian province codes that are also ISO 3166-1 alpha-2 country codes
 * outside North America (for example IN=India, DE=Germany, NL=Netherlands, PA=Panama).
 * As a leading `XX - ...` prefix, these require a known US or Canadian city.
 */
const ISO_FOREIGN_PREFIX_CODES = new Set(
  "AL AR AZ CO DE GA ID IL IN KY LA MA MD ME MN MO MS MT NC NE NL PA PE SC SD TN VA YT NU".split(
    " ",
  ),
);

export const EXCLUDES_US_TERMS = [
  "non us",
  "outside us",
  "outside the us",
  "outside of the us",
  "ex us",
  "international only",
] as const;

const FOREIGN_TERMS = [
  "europe",
  "european union",
  "eu",
  "emea",
  "uk",
  "u k",
  "united kingdom",
  "great britain",
  "england",
  "scotland",
  "wales",
  "ireland",
  "germany",
  "deutschland",
  "france",
  "spain",
  "italy",
  "netherlands",
  "belgium",
  "luxembourg",
  "sweden",
  "norway",
  "denmark",
  "finland",
  "iceland",
  "switzerland",
  "austria",
  "poland",
  "portugal",
  "czech republic",
  "czechia",
  "slovakia",
  "romania",
  "bulgaria",
  "hungary",
  "greece",
  "croatia",
  "serbia",
  "slovenia",
  "estonia",
  "latvia",
  "lithuania",
  "ukraine",
  "turkey",
  "türkiye",
  "cyprus",
  "malta",
  "israel",
  "uae",
  "united arab emirates",
  "dubai",
  "saudi arabia",
  "qatar",
  "egypt",
  "nigeria",
  "kenya",
  "south africa",
  "africa",
  "middle east",
  "mena",
  "india",
  "pakistan",
  "bangladesh",
  "sri lanka",
  "china",
  "hong kong",
  "taiwan",
  "japan",
  "korea",
  "singapore",
  "malaysia",
  "indonesia",
  "philippines",
  "vietnam",
  "thailand",
  "australia",
  "new zealand",
  "apac",
  "asia",
  "anz",
  "latam",
  "latin america",
  "south america",
  "central america",
  "brazil",
  "brasil",
  "argentina",
  "chile",
  "colombia",
  "peru",
  "uruguay",
  "mexico",
  "méxico",
  "costa rica",
  "cis",
  "russia",
  "belarus",
  "kazakhstan",
  "armenia",
  "london",
  "berlin",
  "munich",
  "hamburg",
  "frankfurt",
  "paris",
  "madrid",
  "barcelona",
  "lisbon",
  "amsterdam",
  "rotterdam",
  "dublin",
  "stockholm",
  "copenhagen",
  "oslo",
  "helsinki",
  "zurich",
  "zürich",
  "geneva",
  "vienna",
  "warsaw",
  "krakow",
  "kraków",
  "prague",
  "budapest",
  "bucharest",
  "kyiv",
  "kiev",
  "tel aviv",
  "edinburgh",
  "bangalore",
  "bengaluru",
  "hyderabad",
  "pune",
  "mumbai",
  "delhi",
  "new delhi",
  "gurgaon",
  "gurugram",
  "noida",
  "chennai",
  "tokyo",
  "seoul",
  "shanghai",
  "beijing",
  "shenzhen",
  "sydney",
  "melbourne",
  "brisbane",
  "auckland",
  "são paulo",
  "sao paulo",
  "buenos aires",
  "bogota",
  "bogotá",
  "manila",
  "jakarta",
  "kuala lumpur",
  "bangkok",
  "cairo",
  "lagos",
  "nairobi",
  "cape town",
  "johannesburg",
];

const REMOTE_TERMS = [
  "remote",
  "anywhere",
  "worldwide",
  "global",
  "distributed",
  "work from home",
  "wfh",
];

function normalize(text: string): string {
  return ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;
}

function termSet(terms: readonly string[]): readonly string[] {
  return [...new Set(terms.map((term) => normalize(term)))];
}

const STRONG_NA = termSet(STRONG_NORTH_AMERICA_TERMS);
const NA_CITIES = termSet(["americas", ...US_CITIES, ...CANADIAN_CITIES]);
const EXCLUDES_US = termSet(EXCLUDES_US_TERMS);
const FOREIGN = termSet(FOREIGN_TERMS);
const REMOTE = termSet(REMOTE_TERMS);

function mentionsAny(normalized: string, terms: readonly string[]): boolean {
  return terms.some((term) => normalized.includes(term));
}

/** "Austin, TX" or "Toronto, ON (Hybrid)": an uppercase region code opening a comma segment. */
function hasRegionCode(part: string): boolean {
  return part
    .split(",")
    .slice(1)
    .some((segment) => {
      const code = segment.trim().match(/^[A-Z]{2}\b/)?.[0];
      return code !== undefined && (US_STATE_CODES.has(code) || CANADIAN_PROVINCE_CODES.has(code));
    });
}

function classifyPart(part: string): PartKind {
  const normalized = normalize(part);
  if (normalized.trim().length === 0) {
    return "unknown";
  }
  if (mentionsAny(normalized, EXCLUDES_US)) {
    return "foreign";
  }
  if (mentionsAny(normalized, STRONG_NA)) {
    return "north_america";
  }
  if (mentionsAny(normalized, FOREIGN)) {
    return "foreign";
  }
  if (hasRegionCode(part) || mentionsAny(normalized, NA_CITIES)) {
    return "north_america";
  }
  return mentionsAny(normalized, REMOTE) ? "remote" : "unknown";
}

function splitParts(location: string): string[] {
  return location.split(/[;|\n/]|\s+or\s+/i).filter((part) => part.trim().length > 0);
}

type Country = "US" | "CA";

const US_CITY_SET = new Set(US_CITIES);
const CANADIAN_CITY_SET = new Set(CANADIAN_CITIES);
const US_STATE_SET = new Set(US_STATES.filter((state) => state !== "georgia"));
const CANADIAN_PROVINCE_SET = new Set(CANADIAN_PROVINCES);

function stripOfficeWrappers(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(?:(?:local|corporate)\s+)?(?:office|hq)\s*[-–:]\s*/i, "")
    .replace(/\s*\([^)]*\)\s*$/i, "")
    .replace(/\s+(?:(?:corporate|main|engineering)\s+)?(?:office|hq|headquarters|campus)$/i, "")
    .replace(/\s+(?:office|hq)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function lookupCityCountry(raw: string): Country | undefined {
  const base = stripOfficeWrappers(raw);
  if (US_CITY_SET.has(base)) return "US";
  if (CANADIAN_CITY_SET.has(base)) return "CA";
  const metro = base
    .replace(/^greater\s+/i, "")
    .replace(/\s*[-–]\s*greater\s+area$/i, "")
    .replace(/\s+(?:metro(?:politan)?\s+)?area$/i, "")
    .trim();
  if (US_CITY_SET.has(metro)) return "US";
  if (CANADIAN_CITY_SET.has(metro)) return "CA";
  return undefined;
}

function countryFromRegionCode(
  code: string,
  preceding: string,
  normalizedPlace: string,
): Country | undefined {
  if (!US_STATE_CODES.has(code) && !CANADIAN_PROVINCE_CODES.has(code)) return undefined;
  const city = preceding.replace(/[,\s]+$/, "").toLowerCase();
  if (code === "ON" && city === "london") return "CA";
  if (mentionsAny(normalizedPlace, FOREIGN)) return undefined;
  return US_STATE_CODES.has(code) ? "US" : "CA";
}

function countryFromStateOrProvinceName(candidate: string): Country | undefined {
  const lowered = candidate.trim().toLowerCase();
  if (CANADIAN_PROVINCE_SET.has(lowered)) return "CA";
  if (US_STATE_SET.has(lowered)) return "US";
  return undefined;
}

function countryForPart(part: string): Country | undefined {
  const place = part
    .trim()
    .replace(/\b([A-Za-z])\./g, "$1")
    .replace(/\s*\((?:hybrid|on-?site|remote)\)$/i, "")
    .replace(/\s*[-–]\s*(?:hybrid|on-?site|remote)$/i, "")
    .replace(/^remote[ (:-]+(.+?)\)?$/i, "$1")
    .trim();
  if (place.length === 0) return undefined;

  const normalized = normalize(place);
  const comma = place.lastIndexOf(",");
  const region = place.slice(comma + 1).trim();
  if (region === "CAN") return "CA";

  // Leading `STATE - City` / `PROVINCE - City` / `CA - Province - City` prefixes.
  const prefix = place.match(/^([A-Z]{2})\s*[-–:]\s*(.+)$/);
  if (prefix) {
    const [, code = "", rest = ""] = prefix;
    const normalizedRest = normalize(rest);
    const headRaw = rest.split(/[,(–~-]/)[0] ?? "";
    const cityHead = stripOfficeWrappers(headRaw);
    const cityCountry = lookupCityCountry(headRaw);
    if (code === "CA") {
      const secondCode = rest.match(/^([A-Z]{2})(?:$|[-–,\s])/)?.[1];
      if (
        (secondCode !== undefined && CANADIAN_PROVINCE_CODES.has(secondCode)) ||
        CANADIAN_PROVINCE_SET.has(cityHead) ||
        cityCountry === "CA"
      ) {
        return "CA";
      }
      if (!mentionsAny(normalizedRest, FOREIGN) && cityCountry === "US") {
        return "US";
      }
      return undefined;
    }
    if (US_STATE_CODES.has(code) || CANADIAN_PROVINCE_CODES.has(code)) {
      if (code === "ON" && cityHead === "london") return "CA";
      if (mentionsAny(normalizedRest, FOREIGN)) return undefined;
      if (ISO_FOREIGN_PREFIX_CODES.has(code)) {
        if (US_STATE_CODES.has(code) && cityCountry === "US") return "US";
        if (CANADIAN_PROVINCE_CODES.has(code) && cityCountry === "CA") return "CA";
        return undefined;
      }
      return US_STATE_CODES.has(code) ? "US" : "CA";
    }
  }

  // Comma-delimited region code, e.g. "Boise, ID - Main Site", "Waterloo, ON - Hybrid",
  // "Washington, DC Metro Area", or "Robot Ranch (Austin, TX)".
  if (comma >= 0) {
    const segments = place.split(",");
    for (let i = 1; i < segments.length; i += 1) {
      const segment = (segments[i] ?? "").trim();
      const code = segment.match(/^([A-Z]{2})(?:$|[\s\-–)0-9])/)?.[1];
      if (code) {
        const beforeCode = (segments[i - 1] ?? "").trim().replace(/^.*\(/, "").trim();
        if (code === "CA" && CANADIAN_PROVINCE_CODES.has(beforeCode)) return "CA";
        if (beforeCode.length < 2) continue;
        const matched = countryFromRegionCode(code, beforeCode, normalized);
        if (matched !== undefined) return matched;
      }
    }
  }

  // Trailing region code without a comma before the code, e.g. "Boston MA",
  // "Washington DC", or "100 New Millennium Way, Bldg 2, Durham NC".
  const trailingCode = region.match(/\s([A-Z]{2})$/)?.[1];
  if (trailingCode) {
    const city = region
      .slice(0, -2)
      .replace(/[,\s]+$/, "")
      .toLowerCase();
    if (
      US_CITY_SET.has(city) ||
      CANADIAN_CITY_SET.has(city) ||
      (trailingCode === "DC" && city === "washington")
    ) {
      const matched = countryFromRegionCode(trailingCode, city, normalized);
      if (matched !== undefined) return matched;
    }
  }

  if (mentionsAny(normalized, FOREIGN)) return undefined;

  // Full US state or Canadian province name: "Raleigh, North Carolina",
  // "Sunnyvale, California - HQ", "Washington - Seattle Campus", "Burlington Massachusetts".
  const regionName = region.split(/\s*[-–(]/)[0] ?? "";
  const byRegion = countryFromStateOrProvinceName(regionName);
  if (byRegion !== undefined) return byRegion;

  const leadingSegment = place.split(/\s*[-–]\s*/)[0] ?? "";
  if (leadingSegment.length < place.length) {
    const byLead = countryFromStateOrProvinceName(leadingSegment);
    if (byLead !== undefined) return byLead;
  }

  if (comma < 0) {
    for (const province of CANADIAN_PROVINCE_SET) {
      if (normalized.endsWith(` ${province} `)) return "CA";
    }
    for (const state of US_STATE_SET) {
      if (normalized.endsWith(` ${state} `)) return "US";
    }
  }

  if (comma < 0) {
    return lookupCityCountry(place);
  }

  return undefined;
}

export function hasForeignLocation(location: string): boolean {
  const normalized = normalize(location.replace(/\b([A-Za-z])\./g, "$1"));
  return mentionsAny(normalized, EXCLUDES_US) || mentionsAny(normalized, FOREIGN);
}

export function locationCountries(location: string): Country[] {
  return splitParts(location)
    .map(countryForPart)
    .filter((country) => country !== undefined);
}

/**
 * True when a posting is open to someone in the US or Canada: it names a US or Canadian
 * place, or it is remote without naming a region outside North America.
 */
export function isNorthAmericaPosting(posting: PostingLocation): boolean {
  if (posting.countryCode !== null && posting.countryCode.trim() !== "") {
    return NORTH_AMERICA_COUNTRY_CODES.has(posting.countryCode.trim().toUpperCase());
  }

  const kinds = posting.locations.flatMap(splitParts).map(classifyPart);
  if (kinds.some((kind) => kind === "north_america" || kind === "remote")) {
    return true;
  }
  return posting.remote && !kinds.includes("foreign");
}

export function countNorthAmericaPostings(postings: readonly PostingLocation[]): number {
  return postings.filter(isNorthAmericaPosting).length;
}
