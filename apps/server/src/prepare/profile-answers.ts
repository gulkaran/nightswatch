import {
  type AnswerValue,
  type CandidateProfile,
  type EeoEthnicity,
  type EeoGender,
  type FieldAnswer,
  type FieldOption,
  type FormField,
  UNRESOLVED_ANSWER,
  type YesNoUnknown,
  normalizeLabel,
  parsePhoneForRegion,
} from "@nightswatch/shared";

/**
 * What the profile decides for one field: an answer (possibly `unresolved` for a sensitive
 * field the profile can't answer), or nothing, which hands the field to the AI draft.
 */
export type ProfilePlan = { kind: "decided"; answer: FieldAnswer } | { kind: "draft" };

const DRAFT: ProfilePlan = { kind: "draft" };

function decided(answer: FieldAnswer): ProfilePlan {
  return { kind: "decided", answer };
}

function fromProfile(value: AnswerValue): ProfilePlan {
  return decided({ status: "ready", value, origin: "profile" });
}

/** An optional field left blank on purpose, or a required one nobody can answer yet. */
function blankOrUnresolved(field: FormField): ProfilePlan {
  return decided(
    field.required ? UNRESOLVED_ANSWER : { status: "ready", value: null, origin: "profile" },
  );
}

const UNRESOLVED: ProfilePlan = decided(UNRESOLVED_ANSWER);

function staticOptions(field: FormField): FieldOption[] | null {
  return (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "static"
    ? field.options.options
    : null;
}

/** The one option whose label matches, or null when none or several do. */
function pickOption(field: FormField, matches: (label: string) => boolean): FieldOption | null {
  const candidates = (staticOptions(field) ?? []).filter((option) =>
    matches(normalizeLabel(option.label)),
  );
  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}

/** Answers a free-text value into whatever control the field is. */
function textAnswer(field: FormField, text: string): ProfilePlan {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return blankOrUnresolved(field);
  }
  if (field.kind === "text" || field.kind === "textarea") {
    return fromProfile({ kind: "text", text: trimmed });
  }
  if (field.kind === "single_choice" || field.kind === "multi_choice") {
    if (field.options.mode === "search") {
      return fromProfile({ kind: "search_choice", query: trimmed, accept: [trimmed] });
    }
    const wanted = normalizeLabel(trimmed);
    const option = pickOption(field, (label) => label === wanted);
    return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : DRAFT;
  }
  return DRAFT;
}

/** Answers the candidate's city, searching a typeahead for the place the way it lists places. */
function locationAnswer(field: FormField, location: string): ProfilePlan {
  const trimmed = location.trim();
  const searches =
    (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "search";
  if (!searches || trimmed.length === 0) {
    return textAnswer(field, location);
  }
  const place = geocoderPlace(trimmed) ?? trimmed;
  return fromProfile({
    kind: "search_choice",
    query: place,
    accept: place === trimmed ? [place] : [place, trimmed],
  });
}

/** Answers a yes or no into a boolean or a Yes/No choice. Null for any other control. */
function yesNoAnswer(field: FormField, yes: boolean): ProfilePlan | null {
  if (field.kind === "boolean") {
    return fromProfile({ kind: "boolean", value: yes });
  }
  const word = yes ? "yes" : "no";
  const option = pickOption(field, (label) => label === word || label.startsWith(`${word} `));
  return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : null;
}

function yesNoKnown(value: YesNoUnknown): boolean | null {
  return value === "unknown" ? null : value === "yes";
}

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
function subdivisionNamed(part: string): Subdivision | null {
  const wanted = normalizeLabel(part);
  return (
    SUBDIVISIONS.find(
      (entry) => normalizeLabel(entry.code) === wanted || normalizeLabel(entry.name) === wanted,
    ) ?? null
  );
}

interface Country {
  region: string;
  displayName: string;
  /** Normalized names a question or option may use for the country. */
  names: readonly string[];
  /** Normalized demonyms used in citizenship questions (e.g. "Canadian citizen"). */
  demonyms: readonly string[];
}

const COUNTRIES: readonly Country[] = [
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

function containsWord(haystack: string, word: string): boolean {
  return ` ${haystack} `.includes(` ${word} `);
}

/** The country a free-text place names, by country name or by a province or state suffix. */
export function regionForLocation(location: string): string | null {
  const parts = location.split(",").map((part) => normalizeLabel(part));
  const last = parts.at(-1) ?? "";
  for (const country of COUNTRIES) {
    // "ca" alone is California far more often than Canada in "City, CA".
    if (
      country.names.some((name) => name !== "ca" && containsWord(normalizeLabel(location), name))
    ) {
      return country.region;
    }
  }
  const subdivision = subdivisionNamed(last);
  // A state's full name can be a country's too ("Tbilisi, Georgia"), so only a code says US.
  if (subdivision?.country === "US" && last !== normalizeLabel(subdivision.code)) {
    return null;
  }
  return subdivision?.country ?? null;
}

/**
 * A US or Canadian place spelled the way location typeaheads list it, "Toronto, Ontario, Canada"
 * for "Toronto, ON". Greenhouse's geocoder finds nothing for "New York, NY". Null for any other
 * place.
 */
function geocoderPlace(location: string): string | null {
  const [city, region, country, ...rest] = location.split(",").map((part) => part.trim());
  const subdivision = region ? subdivisionNamed(region) : null;
  if (!city || !subdivision || rest.length > 0) {
    return null;
  }
  const countryName = COUNTRY_NAMES[subdivision.country];
  if (country && regionForLocation(country) !== subdivision.country) {
    return null;
  }
  return `${city}, ${subdivision.name}, ${countryName}`;
}

/** The single country a question asks about, or null when it names none or several. */
function countryInLabel(label: string, options?: { includeDemonyms?: boolean }): Country | null {
  const named = COUNTRIES.filter((country) => {
    if (country.names.some((name) => name !== "ca" && containsWord(label, name))) {
      return true;
    }
    if (options?.includeDemonyms) {
      return country.demonyms.some((demonym) => containsWord(label, demonym));
    }
    return false;
  });
  return named.length === 1 ? (named[0] ?? null) : null;
}

function countryForValue(value: string): Country | null {
  const normalized = normalizeLabel(value);
  if (normalized.length === 0) {
    return null;
  }
  return (
    COUNTRIES.find(
      (country) => country.names.includes(normalized) || country.demonyms.includes(normalized),
    ) ?? null
  );
}

function isAuthorizedIn(profile: CandidateProfile, country: Country): boolean {
  return (profile.authorizedCountries ?? []).some((entry) =>
    country.names.includes(normalizeLabel(entry)),
  );
}

function isUnauthorizedIn(profile: CandidateProfile, country: Country): boolean {
  return (profile.unauthorizedCountries ?? []).some((entry) =>
    country.names.includes(normalizeLabel(entry)),
  );
}

function splitName(fullName: string): { first: string; last: string } {
  const parts = fullName.trim().split(/\s+/);
  return { first: parts[0] ?? "", last: parts.slice(1).join(" ") };
}

const DECLINE_PATTERN =
  /decline|prefer not|don t wish|do not wish|choose not|not wish to|rather not|not to (answer|disclose|say|self identify|identify)/;

const EEO_PATTERN =
  /\b(gender|sex|race|racial|ethnicity|ethnic|hispanic|latino|latinx|veteran|military status|disability|disabled|sexual orientation|lgbt\w*|transgender|pronouns?|self identif\w*|demographic)\b/;

const SALARY_PATTERN =
  /\b(salary|compensation|pay expectations?|expected pay|desired pay|pay range|rate expectations?|hourly rate)\b/;

const GOVERNMENT_ID_PATTERN =
  /\b(social security|ssn|social insurance|sin|national insurance|(?<!country of )passport(?! (issuing )?(country|nationality))|driver(?: s|s)? licen[cs]e|government (issued )?id|tax (identification|id|number)|tin|date of birth|birth ?date|dob)\b/;

const WORK_AUTHORIZATION_PATTERN =
  /\b(authori[sz]ed to work|work authori[sz]ation|legally (authori[sz]ed|eligible|permitted)|eligible to work|right to work|permitted to work|work permit|citizen|citizenship)\b/;

const PASSPORT_COUNTRY_PATTERN =
  /\b(country of passport|passport (issuing )?(country|nationality))\b/;

const CITIZENSHIP_COUNTRY_PATTERN =
  /^(country of )?citizenship( country)?$|\b(country of citizenship|citizenship country|what is your (country of )?citizenship)\b/;

const SPONSORSHIP_PATTERN = /\b(sponsor|sponsorship|visa)\b/;

const RESIDENCE_PATTERN =
  /\b(reside|residing|residence|resident|currently (located|based|living|live)|where (do|are) you (currently )?(live|living|located|based)|which (country|state|province|city) (do|are) you (currently )?(live|living|reside|residing|located|based)|home address|mailing address|street address)\b/;

const SENSITIVE_PATTERNS = [
  EEO_PATTERN,
  GOVERNMENT_ID_PATTERN,
  WORK_AUTHORIZATION_PATTERN,
  SPONSORSHIP_PATTERN,
  RESIDENCE_PATTERN,
];

/**
 * The texts a sensitivity check reads: the label, the label with camelCase split (Greenhouse
 * labels a compliance question "VeteranStatus"), and the field key (`veteran_status`).
 */
function sensitivityTexts(field: FormField): string[] {
  return [
    field.label,
    field.label.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"),
    field.key.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"),
  ].map(normalizeLabel);
}

function mentions(field: FormField, pattern: RegExp): boolean {
  return sensitivityTexts(field).some((text) => pattern.test(text));
}

/** A sensitive field is never drafted: the profile answers it or it stays unresolved. */
export function isSensitiveField(field: FormField): boolean {
  return SENSITIVE_PATTERNS.some((pattern) => mentions(field, pattern));
}

/** Whether the candidate needs sponsorship at the time a question asks about, or null. */
function sponsorshipNeed(label: string, profile: CandidateProfile): boolean | null {
  const now = yesNoKnown(profile.sponsorshipNow);
  const later = yesNoKnown(profile.sponsorshipLater);
  const asksFuture = /\b(future|later|eventually|ever)\b/.test(label);
  const asksNow = /\b(now|currently|current|today)\b/.test(label) || !asksFuture;
  // "Now or in the future" is yes if either is yes, and no only when both are known no.
  const parts = [asksNow ? now : false, asksFuture ? later : false];
  return parts.includes(true) ? true : parts.includes(null) ? null : false;
}

/**
 * True when the profile lists the country as authorized, false when explicitly listed as
 * unauthorized (and not authorized), and null for unlisted countries. Never a guessed no.
 */
function authorizedFor(label: string, profile: CandidateProfile): boolean | null {
  const country = countryInLabel(label);
  if (!country) {
    return null;
  }
  if (isAuthorizedIn(profile, country)) {
    return true;
  }
  if (isUnauthorizedIn(profile, country)) {
    return false;
  }
  return null;
}

function countryAnswer(field: FormField, rawCountry: string): ProfilePlan {
  const trimmed = rawCountry.trim();
  if (trimmed.length === 0) {
    return blankOrUnresolved(field);
  }
  const matched = countryForValue(trimmed);
  if (field.kind === "text" || field.kind === "textarea") {
    return fromProfile({ kind: "text", text: trimmed });
  }
  if (field.kind === "single_choice" || field.kind === "multi_choice") {
    if (field.options.mode === "search") {
      const query = matched?.displayName ?? trimmed;
      return fromProfile({
        kind: "search_choice",
        query,
        accept: query === trimmed ? [query] : [query, trimmed],
      });
    }
    const normalized = normalizeLabel(trimmed);
    const aliases = matched ? matched.names : [normalized];
    const option = pickOption(
      field,
      (optionLabel) => optionLabel === normalized || aliases.includes(optionLabel),
    );
    return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : DRAFT;
  }
  return DRAFT;
}

function citizenshipAnswer(
  field: FormField,
  label: string,
  profile: CandidateProfile,
): ProfilePlan {
  const citizenship = (profile.citizenship ?? "").trim();
  if (citizenship.length === 0) {
    return UNRESOLVED;
  }
  if (
    CITIZENSHIP_COUNTRY_PATTERN.test(label) ||
    ((field.kind === "text" || field.kind === "textarea") &&
      countryInLabel(label, { includeDemonyms: true }) === null)
  ) {
    return countryAnswer(field, citizenship);
  }
  const askedCountry = countryInLabel(label, { includeDemonyms: true });
  const profileCountry = countryForValue(citizenship);
  if (!askedCountry || !profileCountry) {
    return UNRESOLVED;
  }
  const matches = profileCountry.region === askedCountry.region;
  if (!matches && /\b(permanent resident|green card|authorized|eligible|resident)\b/.test(label)) {
    return UNRESOLVED;
  }
  return yesNoAnswer(field, matches) ?? UNRESOLVED;
}

/** Work authorization and sponsorship questions, the sensitive pair the profile owns. */
function authorizationAnswer(
  field: FormField,
  label: string,
  profile: CandidateProfile,
): ProfilePlan {
  const asksAuthorization = WORK_AUTHORIZATION_PATTERN.test(label);
  const asksSponsorship = SPONSORSHIP_PATTERN.test(label);
  if (/\bcitizen/.test(label)) {
    return citizenshipAnswer(field, label, profile);
  }
  let yes: boolean | null;
  if (asksAuthorization && asksSponsorship && /\bwithout\b/.test(label)) {
    // "Authorized to work in the US without sponsorship?" is yes only when both hold.
    const needs = sponsorshipNeed(label, profile);
    const authorized = authorizedFor(label, profile);
    yes =
      needs === true || authorized === false
        ? false
        : needs === false && authorized === true
          ? true
          : null;
  } else if (
    asksSponsorship &&
    (!asksAuthorization || /\b(requir\w*|need\w*)\b.*\bsponsor/.test(label))
  ) {
    // "Will you require us to sponsor you for a work permit?" asks only about sponsorship.
    yes = sponsorshipNeed(label, profile);
  } else if (asksSponsorship) {
    // Two questions in one label, with no single yes or no.
    yes = null;
  } else {
    yes = authorizedFor(label, profile);
  }
  return (yes === null ? null : yesNoAnswer(field, yes)) ?? UNRESOLVED;
}

type EeoDimension = "hispanic_latino" | "ethnicity" | "gender" | "veteran" | "disability" | "lgbtq";
type OptionMatcher = (label: string) => boolean;

const EEO_DIMENSION_PATTERNS: readonly { dimension: EeoDimension; pattern: RegExp }[] = [
  { dimension: "ethnicity", pattern: /\b(race|racial|ethnicity|ethnic)\b/ },
  { dimension: "gender", pattern: /\b(gender|sex)\b/ },
  { dimension: "veteran", pattern: /\b(veteran|military status)\b/ },
  { dimension: "disability", pattern: /\b(disability|disabled)\b/ },
  { dimension: "lgbtq", pattern: /\b(sexual orientation|lgbt\w*|transgender)\b/ },
];

const GENDER_MATCHERS: Record<Exclude<EeoGender, "unset" | "decline">, readonly OptionMatcher[]> = {
  male: [
    (l) => l === "male" || l === "man",
    (l) => /\b(male|man)\b/.test(l) && !/\b(female|woman|non binary|nonbinary|trans)\b/.test(l),
  ],
  female: [
    (l) => l === "female" || l === "woman",
    (l) => /\b(female|woman)\b/.test(l) && !/\b(non binary|nonbinary|trans)\b/.test(l),
  ],
  non_binary: [(l) => /\b(non binary|nonbinary|genderqueer)\b/.test(l)],
};

const ETHNICITY_MATCHERS: Record<
  Exclude<EeoEthnicity, "unset" | "decline">,
  readonly OptionMatcher[]
> = {
  south_asian: [
    (l) => /\bsouth asian\b/.test(l),
    (l) => /\basian\b/.test(l) && !/\b(east|southeast|south east)\b/.test(l),
  ],
  east_asian: [
    (l) => /\beast asian\b/.test(l),
    (l) => /\basian\b/.test(l) && !/\b(south|southeast|south east)\b/.test(l),
  ],
  southeast_asian: [
    (l) => /\b(southeast|south east) asian\b/.test(l),
    (l) => /\basian\b/.test(l) && !/\b(east|south)\b/.test(l),
  ],
  asian: [
    (l) => /\basian\b/.test(l) && !/\b(south|east|southeast|south east)\b/.test(l),
    (l) => /\basian\b/.test(l),
  ],
  hispanic_latino: [(l) => /\b(hispanic|latino|latinx)\b/.test(l) && !/\bnot hispanic\b/.test(l)],
  black_african_american: [(l) => /\b(black|african american)\b/.test(l)],
  white: [(l) => /\b(white|caucasian)\b/.test(l)],
  american_indian_alaska_native: [(l) => /\b(american indian|alaska native|indigenous)\b/.test(l)],
  native_hawaiian_pacific_islander: [(l) => /\b(native hawaiian|pacific islander)\b/.test(l)],
  middle_eastern_north_african: [(l) => /\b(middle eastern|north african|mena)\b/.test(l)],
  two_or_more: [(l) => /\b(two or more|multiracial|multi racial)\b/.test(l)],
};

const STATUS_MATCHERS: Record<
  "veteran" | "disability" | "lgbtq",
  Record<"yes" | "no", readonly OptionMatcher[]>
> = {
  veteran: {
    yes: [
      (l) =>
        (/\b(i am a|protected veteran|yes)\b/.test(l) ||
          /\bi identify as\b.*\bveteran\b/.test(l)) &&
        !/\b(not a|i am not|no)\b/.test(l),
    ],
    no: [(l) => /\b(not a|i am not|no)\b/.test(l)],
  },
  disability: {
    yes: [(l) => /\byes\b/.test(l) && !/\bno\b/.test(l)],
    no: [(l) => /\b(no|do not have|don t have)\b/.test(l)],
  },
  lgbtq: {
    yes: [(l) => /\byes\b/.test(l) && !/\bno\b/.test(l)],
    no: [(l) => /\b(no|heterosexual|straight)\b/.test(l)],
  },
};

function isYesNoChoice(field: FormField): boolean {
  const options = staticOptions(field);
  if (!options) {
    return false;
  }
  const labels = options.map((option) => normalizeLabel(option.label));
  return (
    labels.some((label) => label === "yes" || label.startsWith("yes ")) &&
    labels.some((label) => label === "no" || label.startsWith("no "))
  );
}

function classifyEeoDimension(field: FormField): EeoDimension | null {
  if (
    mentions(field, /\b(hispanic|latino|latinx)\b/) &&
    (field.kind === "boolean" || !mentions(field, /\b(race|racial)\b/) || isYesNoChoice(field))
  ) {
    return "hispanic_latino";
  }
  return EEO_DIMENSION_PATTERNS.find((entry) => mentions(field, entry.pattern))?.dimension ?? null;
}

function pickOptionByLayers(
  field: FormField,
  layers: readonly OptionMatcher[],
): FieldOption | null {
  for (const layer of layers) {
    const matched = pickOption(field, (label) => !DECLINE_PATTERN.test(label) && layer(label));
    if (matched) {
      return matched;
    }
  }
  return null;
}

function eeoDeclineOrBlank(field: FormField): ProfilePlan {
  const decline = pickOption(field, (label) => DECLINE_PATTERN.test(label));
  if (decline) {
    return fromProfile({ kind: "choice", optionIds: [decline.id] });
  }
  return blankOrUnresolved(field);
}

function eeoAnswer(field: FormField, profile: CandidateProfile): ProfilePlan {
  const demographics = profile.demographics;
  const dimension = demographics ? classifyEeoDimension(field) : null;
  if (!demographics || !dimension) {
    return eeoDeclineOrBlank(field);
  }

  if (dimension === "hispanic_latino") {
    if (demographics.ethnicity === "unset" || demographics.ethnicity === "decline") {
      return eeoDeclineOrBlank(field);
    }
    return (
      yesNoAnswer(field, demographics.ethnicity === "hispanic_latino") ?? eeoDeclineOrBlank(field)
    );
  }

  if (dimension === "gender") {
    if (demographics.gender === "unset" || demographics.gender === "decline") {
      return eeoDeclineOrBlank(field);
    }
    const option = pickOptionByLayers(field, GENDER_MATCHERS[demographics.gender]);
    return option
      ? fromProfile({ kind: "choice", optionIds: [option.id] })
      : eeoDeclineOrBlank(field);
  }

  if (dimension === "ethnicity") {
    if (demographics.ethnicity === "unset" || demographics.ethnicity === "decline") {
      return eeoDeclineOrBlank(field);
    }
    const option = pickOptionByLayers(field, ETHNICITY_MATCHERS[demographics.ethnicity]);
    return option
      ? fromProfile({ kind: "choice", optionIds: [option.id] })
      : eeoDeclineOrBlank(field);
  }

  const statusValue =
    dimension === "veteran"
      ? demographics.veteranStatus
      : dimension === "disability"
        ? demographics.disabilityStatus
        : demographics.lgbtqStatus;
  if (statusValue === "unset" || statusValue === "decline") {
    return eeoDeclineOrBlank(field);
  }
  if (field.kind === "boolean") {
    return fromProfile({ kind: "boolean", value: statusValue === "yes" });
  }
  const option = pickOptionByLayers(field, STATUS_MATCHERS[dimension][statusValue]);
  return option
    ? fromProfile({ kind: "choice", optionIds: [option.id] })
    : eeoDeclineOrBlank(field);
}

function residenceAnswer(field: FormField, label: string, profile: CandidateProfile): ProfilePlan {
  const region = regionForLocation(profile.location);
  const country = countryInLabel(label);
  if (country) {
    if (region === null) {
      return UNRESOLVED;
    }
    if (field.kind === "text") {
      // "If located in the US, in what city do you reside?" only has an answer inside the US.
      return region === country.region
        ? fromProfile({ kind: "text", text: profile.location })
        : UNRESOLVED;
    }
    // "Do you currently reside in the US?"
    return yesNoAnswer(field, region === country.region) ?? UNRESOLVED;
  }
  if (field.kind === "text" && !/\baddress\b/.test(label)) {
    if (/\bcountry\b/.test(label) && !/\b(city|state|province)\b/.test(label)) {
      const displayName =
        region === null
          ? null
          : (COUNTRIES.find((entry) => entry.region === region)?.displayName ?? null);
      return displayName ? fromProfile({ kind: "text", text: displayName }) : UNRESOLVED;
    }
    return fromProfile({ kind: "text", text: profile.location });
  }
  if (region !== null) {
    const names = COUNTRIES.find((entry) => entry.region === region)?.names ?? [];
    const option = pickOption(field, (option) => names.includes(option));
    if (option) {
      return fromProfile({ kind: "choice", optionIds: [option.id] });
    }
  }
  return UNRESOLVED;
}

function phoneAnswer(field: FormField, profile: CandidateProfile): ProfilePlan {
  if (profile.phone.trim().length === 0) {
    return blankOrUnresolved(field);
  }
  const region = regionForLocation(profile.location) ?? "US";
  const parsed = parsePhoneForRegion(profile.phone, region);
  if (field.kind === "phone") {
    return parsed ? fromProfile(parsed) : blankOrUnresolved(field);
  }
  return textAnswer(field, parsed?.e164 ?? profile.phone);
}

/** Degree level a free-text degree names, so "B.S. Computer Science" meets "Bachelor's Degree". */
function degreeLevel(text: string): string | null {
  const normalized = normalizeLabel(text);
  if (/\b(ph ?d|doctor\w*|doctorate)\b/.test(normalized)) return "doctorate";
  if (/\b(master\w*|m ?s|m ?sc|m ?eng|m ?a|mba)\b/.test(normalized)) return "master";
  if (
    /\b(bachelor\w*|b ?s|b ?sc|b ?a|b ?eng|b ?a ?sc|b ?math|b ?comm|undergraduate)\b/.test(
      normalized,
    )
  )
    return "bachelor";
  if (/\bassociate\w*\b/.test(normalized)) return "associate";
  if (/\bhigh school|secondary\b/.test(normalized)) return "high_school";
  return null;
}

function degreeAnswer(field: FormField, profile: CandidateProfile): ProfilePlan {
  const degree = profile.education[0]?.degree ?? "";
  if (degree.trim().length === 0) {
    return DRAFT;
  }
  if (field.kind === "text") {
    return textAnswer(field, degree);
  }
  const level = degreeLevel(degree);
  const option = level === null ? null : pickOption(field, (label) => degreeLevel(label) === level);
  return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : DRAFT;
}

function schoolAnswer(field: FormField, profile: CandidateProfile): ProfilePlan {
  const school = profile.education[0]?.school ?? "";
  if (school.trim().length === 0) {
    return DRAFT;
  }
  if (
    (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "search"
  ) {
    // Typeahead school lists end in "Other", which reveals a free-text follow-up.
    return fromProfile({
      kind: "search_choice",
      query: school,
      accept: [school],
      fallbackOptionLabel: "Other",
    });
  }
  return textAnswer(field, school);
}

export function isGovernmentIdField(field: FormField): boolean {
  return mentions(field, GOVERNMENT_ID_PATTERN);
}

const EXCLUDED_CONSENT =
  /\b(marketing|promo(?:s|tional|tions)?|newsletters?|talent (community|network|pool)|(?:future|other) (?:job |career |employment )?(?:opportunities|openings|roles|positions|alerts)|(?:job|career) alerts?|third part(?:y|ies))\b/;
const CONSENT_TOPICS = [
  /\b(privacy (policy|notice|statement|agreement|consent)|gdpr|data processing)\b/,
  /\bprocess(ing)? (of )?((my|your|personal|candidate) )+(data|information)\b/,
  /\bterms (of (service|use)|(and )?conditions)\b/,
  /\b(ai|artificial intelligence|automated) (processing|screening|decision making|notice|tools?|assessment|consent)\b/,
  /\b(use of|using|use)\b.*\b(ai|artificial intelligence)\b/,
  /\b(sms|text messages?|recruit(er|ing|ment) (contact|updates?|communications?))\b/,
  /\bcontact(ed)? (me )?(about|regarding) (my|this|your) application\b/,
  /\bbackground (check|screening)s?\b/,
];
const ACKNOWLEDGEMENT =
  /\b(consent|agree(?:ment)?|accept|acknowledg\w*|certif(?:y|ication)|confirm|understand|authorize|read|permission|opt in|receive)\b/;

function consentAnswer(field: FormField, label: string): ProfilePlan | null {
  if (field.kind !== "boolean" && !(field.kind === "single_choice" && isYesNoChoice(field)))
    return null;
  if (mentions(field, EXCLUDED_CONSENT)) {
    if (
      /\b(experience (in|with)|worked (in|with)|years of)\b/.test(label) &&
      !ACKNOWLEDGEMENT.test(label)
    )
      return null;
    return yesNoAnswer(field, false) ?? UNRESOLVED;
  }
  const accuracy =
    /\b(information|answers|statements|application|details)\b/.test(label) &&
    /\b(accurate|accuracy|correct|true|truthful|complete)\b/.test(label);
  const topic = accuracy || CONSENT_TOPICS.some((pattern) => pattern.test(label));
  if (!topic || /\b(opt out|do not|don t|decline|disagree)\b/.test(label)) return null;
  if (
    ACKNOWLEDGEMENT.test(label) ||
    /^(?:candidate )?(?:privacy (?:policy|notice)|gdpr|terms of service|terms and conditions)$/.test(
      label,
    )
  ) {
    return yesNoAnswer(field, true);
  }
  return null;
}

interface SalaryContext {
  salaryRange?: string | null;
  description?: string;
}

function salaryMidpoint(input: string | null | undefined): number | null {
  if (!input) return null;
  const ranges =
    /(\d[\d,]*(?:\.\d+)?)\s*(k)?\s*(?:USD|CAD)?\s*(?:[-–—]|to)\s*(?:(?:US|CA)?\$|USD|CAD)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k)?\b/gi;
  for (const match of input.matchAll(ranges)) {
    // A description can contain other large ranges before the compensation section.
    const after = input.slice(match.index + match[0].length);
    if (
      /^\s*(?:users|customers|employees|requests|transactions|people|units|visitors)\b/i.test(after)
    )
      continue;
    const lower = Number(match[1]?.replaceAll(",", ""));
    const upper = Number(match[3]?.replaceAll(",", ""));
    const low = lower * (match[2] || (match[4] && lower < 1000) ? 1000 : 1);
    const high = upper * (match[4] ? 1000 : 1);
    if (low >= 10_000 && high >= low && high <= 10_000_000) return Math.round((low + high) / 2);
  }
  return null;
}

function salaryAnswer(
  field: FormField,
  profile: CandidateProfile,
  posting?: SalaryContext,
): ProfilePlan {
  const amount =
    salaryMidpoint(posting?.salaryRange) ??
    salaryMidpoint(posting?.description) ??
    profile.discoveryRules?.minSalaryUsd;
  if (amount != null) return textAnswer(field, String(amount));
  if (
    (field.kind === "text" || field.kind === "textarea") &&
    !mentions(
      field,
      /\b(numeric|numbers? only|digits? only|whole number|integer|amount only|enter a number|in numbers)\b/,
    )
  ) {
    return textAnswer(field, "Negotiable");
  }
  return DRAFT;
}

type Rule = (field: FormField, label: string, profile: CandidateProfile) => ProfilePlan | null;

/** Profile rules in order. The first that recognizes a field decides it. */
const RULES: readonly Rule[] = [
  (field, label, profile) => {
    if (field.kind !== "file") return null;
    if (/\b(resume|cv)\b/.test(label))
      return fromProfile({ kind: "file", asset: "tailored_resume" });
    return blankOrUnresolved(field);
  },
  (field, label) =>
    // The paste-your-resume box beside an upload, and cover letters, which Prepare doesn't write.
    /\b(resume|cv|cover letter)\b/.test(label) && field.kind === "textarea" && !field.required
      ? blankOrUnresolved(field)
      : null,
  (field, label, profile) =>
    /^(legal )?(first|given) name$|^first$/.test(label)
      ? textAnswer(field, splitName(profile.fullName).first)
      : null,
  (field, label, profile) =>
    /^(legal )?(last name|surname|family name)$|^last$/.test(label)
      ? textAnswer(field, splitName(profile.fullName).last)
      : null,
  (field, label, profile) =>
    /^preferred (first )?name$/.test(label)
      ? textAnswer(field, splitName(profile.fullName).first)
      : null,
  (field, label, profile) =>
    /^((full|legal|your) )?name$|^full legal name$/.test(label)
      ? textAnswer(field, profile.fullName)
      : null,
  (field, label, profile) =>
    /^e ?mail( address)?$/.test(label) ? textAnswer(field, profile.email) : null,
  (field, label, profile) =>
    field.kind === "phone" || /^(phone|mobile|cell)( phone)?( number)?$/.test(label)
      ? phoneAnswer(field, profile)
      : null,
  (field, label, profile) =>
    /\blinkedin\b/.test(label) ? textAnswer(field, profile.linkedin) : null,
  (field, label, profile) => (/\bgithub\b/.test(label) ? textAnswer(field, profile.github) : null),
  (field, label, profile) =>
    /^(personal )?(website|portfolio|site)( url| link)?$|^portfolio website$|^other website$/.test(
      label,
    )
      ? textAnswer(field, profile.website)
      : null,
  (field, label, profile) =>
    /^(current )?(location|city)( city)?$|^location city$/.test(label) && field.kind !== "boolean"
      ? locationAnswer(field, profile.location)
      : null,
  (field, label, profile) =>
    /^(school|university|college|institution)( name)?$/.test(label)
      ? schoolAnswer(field, profile)
      : null,
  (field, label, profile) =>
    /^(degree|degree type|highest degree|highest level of education)$/.test(label)
      ? degreeAnswer(field, profile)
      : null,
  (field, label, profile) =>
    /^(discipline|major|field of study|area of study)$/.test(label)
      ? profile.education[0]?.field
        ? textAnswer(field, profile.education[0].field)
        : DRAFT
      : null,
  (field, _label, profile) => (mentions(field, EEO_PATTERN) ? eeoAnswer(field, profile) : null),
  (field, label, profile) =>
    PASSPORT_COUNTRY_PATTERN.test(label) && (profile.citizenship ?? "").trim().length > 0
      ? countryAnswer(field, profile.citizenship)
      : null,
  (field, label, profile) =>
    WORK_AUTHORIZATION_PATTERN.test(label) || SPONSORSHIP_PATTERN.test(label)
      ? authorizationAnswer(field, label, profile)
      : null,
  (field, label, profile) =>
    RESIDENCE_PATTERN.test(label) ? residenceAnswer(field, label, profile) : null,
  (field, label, profile) => {
    if (!/\b(relocat\w*)\b/.test(label)) return null;
    const willing = yesNoKnown(profile.willingToRelocate);
    return willing === null ? DRAFT : (yesNoAnswer(field, willing) ?? DRAFT);
  },
  (field, label, profile) =>
    /\bnotice period\b/.test(label) && profile.noticePeriod.trim().length > 0
      ? textAnswer(field, profile.noticePeriod)
      : null,
];

/**
 * Decides a field from the profile alone, with no AI. Sensitive fields the profile can't
 * answer come back unresolved; every other unrecognized field is handed to the AI draft.
 */
export function planProfileAnswer(
  field: FormField,
  profile: CandidateProfile,
  posting?: SalaryContext,
): ProfilePlan {
  if (isGovernmentIdField(field)) return UNRESOLVED;
  const label = normalizeLabel(field.label);
  const consent = consentAnswer(field, label);
  if (consent) return consent;
  if (mentions(field, SALARY_PATTERN)) return salaryAnswer(field, profile, posting);
  for (const rule of RULES) {
    const plan = rule(field, label, profile);
    if (plan) {
      if (plan.kind === "draft" && isSensitiveField(field)) {
        return UNRESOLVED;
      }
      return plan;
    }
  }
  return isSensitiveField(field) ? UNRESOLVED : DRAFT;
}
