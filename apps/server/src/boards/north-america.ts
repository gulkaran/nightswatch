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
  "los angeles",
  "san diego",
  "irvine",
  "santa monica",
  "seattle",
  "bellevue",
  "redmond",
  "portland",
  "nyc",
  "brooklyn",
  "manhattan",
  "boston",
  "chicago",
  "austin",
  "dallas",
  "houston",
  "denver",
  "boulder",
  "atlanta",
  "miami",
  "philadelphia",
  "pittsburgh",
  "salt lake city",
  "phoenix",
  "minneapolis",
  "detroit",
  "raleigh",
  "durham",
  "nashville",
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

/** Phrases that name the US only to exclude it, as in "Remote (non-US)". */
const EXCLUDES_US_TERMS = ["non us", "outside us", "outside the us", "outside of the us", "ex us"];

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

function countryForPart(part: string): Country | undefined {
  const place = part
    .trim()
    .replace(/\s*\((?:hybrid|on-?site|remote)\)$/i, "")
    .replace(/^remote[ (:-]+(.+?)\)?$/i, "$1");
  const comma = place.lastIndexOf(",");
  const region = place.slice(comma + 1).trim();
  if (region === "CAN") return "CA";

  const code = place.match(/[,\s]([A-Z]{2})$/)?.[1];
  if (code && (US_STATE_CODES.has(code) || CANADIAN_PROVINCE_CODES.has(code))) {
    const city = place
      .slice(0, -2)
      .replace(/[,\s]+$/, "")
      .toLowerCase();
    if (comma < 0 && !US_CITIES.includes(city) && !CANADIAN_CITIES.includes(city)) return undefined;
    if (code === "ON" && city === "london") return "CA";
    if (mentionsAny(normalize(place), FOREIGN)) return undefined;
    return US_STATE_CODES.has(code) ? "US" : "CA";
  }

  const name = region.toLowerCase().replace(/ hq$/, "");
  if (CANADIAN_PROVINCES.includes(name)) return "CA";
  if (US_STATES.includes(name) && name !== "georgia") return "US";
  if (comma < 0 && US_CITIES.includes(name)) return "US";
  if (comma < 0 && CANADIAN_CITIES.includes(name)) return "CA";
  return undefined;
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
