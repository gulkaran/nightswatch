import {
  type AnswerValue,
  COUNTRIES,
  type CandidateProfile,
  type Country,
  type EeoEthnicity,
  type EeoGender,
  type FieldAnswer,
  type FieldOption,
  type FormField,
  type KnownCity,
  PHONE_CALLING_CODES,
  type ResumeDocument,
  UNRESOLVED_ANSWER,
  type YesNoUnknown,
  bestMatchingOption,
  countriesInLocation,
  isAmbiguousGeorgiaSubdivision,
  knownCitiesInText,
  knownCityFor,
  locationQueries,
  normalizeLabel,
  parseLocationParts,
  parsePhoneFlexible,
  parseResumeDateRange,
  profileLinks,
  stripResumeFormatting,
  subdivisionNamed,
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

function isSearchChoice(field: FormField): boolean {
  return (
    (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "search"
  );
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
  const options = staticOptions(field);
  if (trimmed && options) {
    const match = bestMatchingOption(options, (option) => option.label, trimmed);
    return match ? fromProfile({ kind: "choice", optionIds: [match.id] }) : UNRESOLVED;
  }
  if (!searches || trimmed.length === 0) {
    return textAnswer(field, location);
  }
  const [place = trimmed] = locationQueries(trimmed);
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

function yesNoKnown(value: YesNoUnknown | undefined): boolean | null {
  return value === "yes" ? true : value === "no" ? false : null;
}

function containsWord(haystack: string, word: string): boolean {
  return ` ${haystack} `.includes(` ${word} `);
}

function regionForLocation(location: string, fallbackCountry?: string): string | null {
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
  const precedingPlace = parts.length >= 2 ? (parts[0] ?? null) : null;
  if (subdivision && !isAmbiguousGeorgiaSubdivision(subdivision, last, precedingPlace)) {
    return subdivision.country;
  }
  const knownCity = knownCityFor(parts[0] ?? location);
  if (knownCity) {
    return knownCity.country;
  }
  if (fallbackCountry) {
    return countryForValue(fallbackCountry)?.region ?? null;
  }
  return null;
}

function countriesInLabel(label: string, options?: { includeDemonyms?: boolean }): Country[] {
  return COUNTRIES.filter((country) => {
    if (country.names.some((name) => name !== "ca" && containsWord(label, name))) {
      return true;
    }
    if (options?.includeDemonyms) {
      return country.demonyms.some((demonym) => containsWord(label, demonym));
    }
    return false;
  });
}

/** The single country a question asks about, or null when it names none or several. */
function countryInLabel(label: string, options?: { includeDemonyms?: boolean }): Country | null {
  const named = countriesInLabel(label, options);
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
  /\b(gender|sex|races?|racial|ethnicity|ethnic|hispanic|latino|latinx|latine|veteran|military status|disability|disabled|sexual orientation|lgbt\w*|transgender|pronouns?|self identif\w*|demographic)\b/;

const AGE_BRACKET_PATTERN =
  /\b(?:current\s+age|age\s+(?:group|range|bracket)|which\s+age\s+(?:group|range|bracket)|what\s+is\s+your\s+(?:current\s+)?age)\b/;

const RACE_OPTION =
  /^(?:(?:south |east |south east |southeast )?asian|white|caucasian|black(?: or african american)?|african american|american indian or alaska native|native hawaiian or (?:other )?pacific islander|two or more races|middle eastern or north african)$/;

const CONFLICT_PATTERN = /\bconflicts? of interests?\b/;

const ADDRESS_PARTS: readonly [RegExp, keyof NonNullable<CandidateProfile["address"]>][] = [
  [/^(?:(?:street |home |mailing |current |residential )?address(?: line)? ?1?|street)$/, "line1"],
  [/^(?:(?:street )?address(?: line)? ?2|apt|apartment|suite|unit)(?: number)?$/, "line2"],
  [
    /^(?:zip(?: code)?|postal code|post ?code|(?:zip(?: code)? (?:or )?postal|postal(?: code)? (?:or )?zip)(?: code)?)$/,
    "postalCode",
  ],
  [
    /^(?:state|province|region|state (?:or )?province|province (?:or )?state|state province region|province (?:or )?territory)$/,
    "region",
  ],
  [/^county$/, "county"],
  [/^(?:current |home )?city(?: of residence)?$/, "city"],
  [/^(?:current )?country(?: region| of residence)?$/, "country"],
];

const EXTRA_ADDRESS_LINE = /^(?:(?:street )?address(?: line)? ?[34])$/;

function addressPart(label: string) {
  const cleaned = label.replace(/\s+optional$/, "");
  return ADDRESS_PARTS.find(([pattern]) => pattern.test(cleaned))?.[1];
}

function uniqueStrings(values: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw?.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function formatPostalCode(raw: string, countryRegion?: string): string {
  const trimmed = raw.trim();
  if (countryRegion === "CA") {
    const match = /^([a-z]\d[a-z])\s?(\d[a-z]\d)$/i.exec(trimmed);
    if (match?.[1] && match[2]) return `${match[1].toUpperCase()} ${match[2].toUpperCase()}`;
  }
  return trimmed;
}

function addressAnswer(
  field: FormField,
  label: string,
  profile: CandidateProfile,
): ProfilePlan | null {
  const cleaned = label.replace(/\s+optional$/, "");
  if (EXTRA_ADDRESS_LINE.test(cleaned)) {
    return blankOrUnresolved(field);
  }
  const part = addressPart(label);
  if (!part) return null;
  const value = profile.address?.[part]?.trim();
  if (!value) {
    if (part === "city" || part === "country") return null;
    return blankOrUnresolved(field);
  }
  const country = countryForValue(profile.address?.country ?? "");
  if (part === "postalCode") {
    if (
      (country?.region === "CA" && !/^[a-z]\d[a-z] ?\d[a-z]\d$/i.test(value)) ||
      (country?.region === "US" && !/^\d{5}(?:-?\d{4})?$/.test(value))
    )
      return blankOrUnresolved(field);
  }
  if (part === "country") return countryAnswer(field, value);
  if (part === "region" && staticOptions(field)) return locationAnswer(field, value);
  if (isSearchChoice(field)) {
    const sub = profile.address?.region ? subdivisionNamed(profile.address.region) : null;
    const city = profile.address?.city?.trim() || "";
    const county = (profile.address?.county?.trim() || "").replace(/\s+county$/i, "").trim();
    if (part === "city") {
      const accept = uniqueStrings([
        county && sub ? `${value}, ${county}, ${sub.code}` : null,
        sub && country ? `${value}, ${sub.code}, ${country.displayName}` : null,
        sub ? `${value}, ${sub.code}` : null,
        value,
      ]);
      return fromProfile({ kind: "search_choice", query: value, accept });
    }
    if (part === "postalCode") {
      const formatted = formatPostalCode(value, country?.region);
      const accept = uniqueStrings([
        city && county && sub ? `${formatted}, ${city}, ${county}, ${sub.code}` : null,
        city && sub ? `${formatted}, ${city}, ${sub.code}` : null,
        formatted,
        value,
      ]);
      return fromProfile({ kind: "search_choice", query: formatted, accept });
    }
    if (part === "region") {
      const matchedSub = subdivisionNamed(value);
      const query = matchedSub?.name ?? value;
      const accept = uniqueStrings([matchedSub?.name, matchedSub?.code, value]);
      return fromProfile({ kind: "search_choice", query, accept });
    }
    if (part === "county") {
      const bare = value.replace(/\s+county$/i, "").trim();
      const accept = uniqueStrings([
        bare && sub ? `${bare}, ${sub.code}` : null,
        bare || null,
        sub ? `${value}, ${sub.code}` : null,
        value,
      ]);
      return fromProfile({ kind: "search_choice", query: bare || value, accept });
    }
  }
  return textAnswer(field, value);
}

function conflictAnswer(field: FormField, label: string, profile: CandidateProfile): ProfilePlan {
  const preference = profile.conflictOfInterest;
  if (
    !preference ||
    preference === "unknown" ||
    /\b(no (?:potential )?conflicts?|not|free of|without|certify|acknowledge|agree|confirm|comply)\b/.test(
      label,
    )
  )
    return UNRESOLVED;
  if (field.kind === "text" || field.kind === "textarea") {
    return preference === "no" ? textAnswer(field, "No") : UNRESOLVED;
  }
  return yesNoAnswer(field, preference === "yes") ?? UNRESOLVED;
}

const SALARY_PATTERN =
  /\b(salary|compensation|pay expectations?|expected pay|desired pay|pay range|rate expectations?|hourly rate)\b/;

const GOVERNMENT_ID_PATTERN =
  /\b(social security|ssn|social insurance|sin|national insurance|(?<!country of )passport(?! (issuing )?(country|nationality))|driver(?: s|s)? licen[cs]e|government (issued )?id|tax (identification|id|number)|tin|date of birth|birth ?date|dob)\b/;

const WORK_AUTHORIZATION_PATTERN =
  /\b(authori[sz](?:ed|ation) to work|work authori[sz]ation|legally (authori[sz]ed|eligible|permitted)|eligible to work|right to work|permitted to work|work permit|citizen|citizenship)\b/;

const PASSPORT_COUNTRY_PATTERN =
  /\b(country of passport|passport (issuing )?(country|nationality))\b/;

const CITIZENSHIP_COUNTRY_PATTERN =
  /^(country of )?citizenship( country)?$|\b(country of citizenship|citizenship country|what is your (country of )?citizenship)\b/;

const SPONSORSHIP_PATTERN = /\b(sponsor|sponsorship|visa)\b/;

const RESIDENCE_PATTERN =
  /\b(reside|residing|residence|resident|currently (located|based|living|live)|are you (?:currently |presently )?(located|based|living|residing)|do you (?:currently |presently )?(live|reside)|planning to work from|where (do|are) you (currently )?(live|living|located|based)|which (country|state|province|city) (do|are) you (currently )?(live|living|reside|residing|located|based)|home address|mailing address|street address)\b/;

const OPEN_COUNTRY_RESIDENCE_PATTERN =
  /^(?:(?:current|primary|home|your)\s+)?country(?:\s+(?:region|of\s+residence))?$|\b(?:country\s+of\s+residence|residen(?:ce|tial)\s+country|(?:in\s+)?(?:which|what)\s+country\b|(?:select|choose|enter|provide|specify|indicate)\s+(?:the\s+|your\s+)?country\b)|^country\s+(?:where|in\s+which)\s+you\b/;

const OPEN_LOCATION_RESIDENCE_PATTERN =
  /\b(?:where (?:do|are) you (?:currently )?(?:live|living|located|based|reside|residing|planning to work)|(?:which|what) (?:city|location)\b|(?:city|location) of residence|(?:current|primary) residence)\b/;

const POLAR_RESIDENCE_PATTERN =
  /\b(?:are you|do you|will you|can you|have you|would you)\s+(?:be\s+)?(?:currently\s+|presently\s+)?(?:located|based|living|live|reside|residing|planning to work)\b/;

const POSTING_COUNTRY_REFERENCE_PATTERN =
  /\b(?:the|this|that)\s+country\b|\bcountry\s+(?:for which|in which|where|of (?:the )?(?:role|job|position|posting|employment))\b/;

const POLAR_LEAD_PATTERN = /^(?:are|do|will|can|have|would)\s+you\b/;
const LIVING_OPTION_PATTERN = /\b(live|living|located|based|reside|residing)\b/;
const UNWILLING_RELOCATE_PATTERN =
  /\b(not willing|unwilling|not open|not able|unable|cannot|can t|won t|will not)\b/;
const WILLING_RELOCATE_PATTERN = /\b(willing|open|can|able|yes)\b/;

const SENSITIVE_PATTERNS = [
  EEO_PATTERN,
  CONFLICT_PATTERN,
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
  const label = normalizeLabel(field.label);
  return (
    !!addressPart(label) ||
    (field.kind === "boolean" && RACE_OPTION.test(label)) ||
    ((field.kind === "single_choice" || field.kind === "multi_choice") &&
      AGE_BRACKET_PATTERN.test(label)) ||
    SENSITIVE_PATTERNS.some((pattern) => mentions(field, pattern))
  );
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

function evaluateCountryAuth(
  countries: readonly Country[],
  profile: CandidateProfile,
  anyMatch: boolean,
): boolean | null {
  if (countries.length === 0) return null;
  const results = countries.map((country) =>
    isAuthorizedIn(profile, country) ? true : isUnauthorizedIn(profile, country) ? false : null,
  );
  if (anyMatch) {
    if (results.includes(true)) return true;
    if (results.every((result) => result === false)) return false;
    return null;
  }
  if (results.every((result) => result === true)) return true;
  if (results.includes(false)) return false;
  return null;
}

/**
 * True when the profile lists the country as authorized, false when explicitly listed as
 * unauthorized (and not authorized), and null for unlisted countries. Never a guessed no.
 */
function authorizedFor(
  label: string,
  profile: CandidateProfile,
  posting?: PostingContext,
): boolean | null {
  const labelCountries = countriesInLabel(label);
  if (labelCountries.length > 0) {
    const anyMatch = labelCountries.length > 1 && /\b(or|either|any|one of)\b/.test(label);
    return evaluateCountryAuth(labelCountries, profile, anyMatch);
  }
  if (/\b(previous|above|selected)\b/.test(label)) {
    return evaluateCountryAuth(posting?.priorCountries ?? [], profile, false);
  }
  const postingCountries = posting?.location ? countriesInLocation(posting.location) : [];
  if (postingCountries.length > 0) {
    return evaluateCountryAuth(postingCountries, profile, false);
  }
  return yesNoKnown(profile.workAuthorization);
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

const OPEN_ENDED_AUTH_PATTERN =
  /\b(?:if yes|if so|if applicable|please explain|explain|describe|specify|elaborate|details?|what (?:type|kind|visa|status)|which visa|current (?:visa|immigration) status)\b/;

function descriptiveAuthorizationChoice(
  field: FormField,
  authorized: boolean | null,
  needsSponsorship: boolean | null,
): ProfilePlan | null {
  if (!staticOptions(field)) return null;
  if (needsSponsorship === true) {
    const option = pickOption(
      field,
      (optionLabel) =>
        /\b(?:requir\w*|need\w*)\b.*\bsponsor/.test(optionLabel) &&
        !/\b(?:without|do not|don t|not require|no)\b.*\bsponsor/.test(optionLabel),
    );
    return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : null;
  }
  if (authorized === true && needsSponsorship === false) {
    const option = pickOption(
      field,
      (optionLabel) =>
        /\b(?:authori[sz]ed|eligible|permitted) to work\b/.test(optionLabel) &&
        !/\b(?:requir\w*|need\w*)\b.*\bsponsor/.test(optionLabel) &&
        !/\b(?:not authori[sz]ed|not eligible|unknown)\b/.test(optionLabel),
    );
    return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : null;
  }
  return null;
}

/** Work authorization and sponsorship questions, the sensitive pair the profile owns. */
function authorizationAnswer(
  field: FormField,
  label: string,
  profile: CandidateProfile,
  posting?: PostingContext,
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
    const authorized = authorizedFor(label, profile, posting);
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
    yes = authorizedFor(label, profile, posting);
    if (RESIDENCE_PATTERN.test(label) && !/\boutside\b/.test(label)) {
      const labelCountries = countriesInLabel(label);
      if (labelCountries.length > 0) {
        const region = regionForLocation(profile.location, profile.address?.country);
        const resides = region === null ? null : labelCountries.some((c) => c.region === region);
        yes =
          yes === false || resides === false
            ? false
            : yes === true && resides === true
              ? true
              : null;
      }
    }
  }
  if (yes !== null) {
    const direct = yesNoAnswer(field, yes);
    if (direct) return direct;
    if (
      (field.kind === "text" || field.kind === "textarea") &&
      /\b(?:do|will|are|would|can|have) you\b/.test(label) &&
      !OPEN_ENDED_AUTH_PATTERN.test(label)
    ) {
      return fromProfile({ kind: "text", text: yes ? "Yes" : "No" });
    }
  }
  if (staticOptions(field)) {
    const descriptive = descriptiveAuthorizationChoice(
      field,
      authorizedFor(label, profile, posting),
      sponsorshipNeed("now or in the future", profile),
    );
    if (descriptive) return descriptive;
  }
  return UNRESOLVED;
}

type EeoDimension = "hispanic_latino" | "ethnicity" | "gender" | "veteran" | "disability" | "lgbtq";
type OptionMatcher = (label: string) => boolean;

const EEO_DIMENSION_PATTERNS: readonly { dimension: EeoDimension; pattern: RegExp }[] = [
  { dimension: "ethnicity", pattern: /\b(races?|racial|ethnicity|ethnic)\b/ },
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
  hispanic_latino: [
    (l) => /\b(hispanic|latino|latinx|latine)\b/.test(l) && !/\bnot hispanic\b/.test(l),
  ],
  black_african_american: [(l) => /\b(black|african american)\b/.test(l)],
  white: [(l) => /\b(white|caucasian)\b/.test(l)],
  american_indian_alaska_native: [(l) => /\b(american indian|alaska native|indigenous)\b/.test(l)],
  native_hawaiian_pacific_islander: [(l) => /\b(native hawaiian|pacific islander)\b/.test(l)],
  middle_eastern_north_african: [(l) => /\b(middle eastern|north african|mena)\b/.test(l)],
  two_or_more: [(l) => /\b(two or more|multiracial|multi racial)\b/.test(l)],
};

const STATUS_MATCHERS: Record<
  "hispanic_latino" | "veteran" | "disability" | "lgbtq",
  Record<"yes" | "no", readonly OptionMatcher[]>
> = {
  hispanic_latino: {
    yes: [
      (l) => l === "yes" || l.startsWith("yes "),
      (l) => /\b(hispanic|latino|latinx|latine)\b/.test(l) && !/\b(not|non|no)\b/.test(l),
    ],
    no: [
      (l) => l === "no" || l.startsWith("no "),
      (l) => /\b(not|non)\b.*\b(hispanic|latino|latinx|latine)\b/.test(l),
    ],
  },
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
    mentions(field, /\b(hispanic|latino|latinx|latine)\b/) &&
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
    const status = demographics.hispanicLatino ?? "unset";
    if (status === "unset" || status === "decline") {
      return eeoDeclineOrBlank(field);
    }
    if (field.kind === "boolean") {
      return fromProfile({ kind: "boolean", value: status === "yes" });
    }
    if (
      (field.kind === "single_choice" || field.kind === "multi_choice") &&
      field.options.mode === "search"
    ) {
      return fromProfile({
        kind: "search_choice",
        query: status === "yes" ? "Yes" : "No",
        accept: status === "yes" ? ["Yes", "Hispanic or Latino"] : ["No", "Not Hispanic or Latino"],
      });
    }
    const option = pickOptionByLayers(field, STATUS_MATCHERS.hispanic_latino[status]);
    return option
      ? fromProfile({ kind: "choice", optionIds: [option.id] })
      : eeoDeclineOrBlank(field);
  }

  if (dimension === "gender") {
    if (demographics.gender === "unset" || demographics.gender === "decline") {
      return eeoDeclineOrBlank(field);
    }
    if (isSearchChoice(field)) return UNRESOLVED;
    const option = pickOptionByLayers(field, GENDER_MATCHERS[demographics.gender]);
    return option
      ? fromProfile({ kind: "choice", optionIds: [option.id] })
      : eeoDeclineOrBlank(field);
  }

  if (dimension === "ethnicity") {
    const effectiveEthnicity =
      demographics.ethnicity === "unset" && demographics.hispanicLatino === "yes"
        ? "hispanic_latino"
        : demographics.ethnicity;
    if (effectiveEthnicity === "unset" || effectiveEthnicity === "decline") {
      return eeoDeclineOrBlank(field);
    }
    if (isSearchChoice(field)) return UNRESOLVED;
    const option = pickOptionByLayers(field, ETHNICITY_MATCHERS[effectiveEthnicity]);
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
  if (isSearchChoice(field)) return UNRESOLVED;
  const option = pickOptionByLayers(field, STATUS_MATCHERS[dimension][statusValue]);
  return option
    ? fromProfile({ kind: "choice", optionIds: [option.id] })
    : eeoDeclineOrBlank(field);
}

type ResidenceQuestion =
  | {
      kind: "in_cities";
      cities: readonly KnownCity[];
      allowsRelocation: true;
    }
  | {
      kind: "in_countries";
      countries: readonly Country[];
      explicitInLabel: boolean;
      allowsRelocation: boolean;
    }
  | { kind: "country_name" }
  | { kind: "location_name" }
  | { kind: "unknown" };

function classifyResidenceQuestion(label: string, posting?: PostingContext): ResidenceQuestion {
  const allowsRelocation = /\brelocat\w*\b/.test(label);
  const explicitCities = allowsRelocation ? knownCitiesInText(label) : [];
  if (explicitCities.length > 0) {
    return {
      kind: "in_cities",
      cities: explicitCities,
      allowsRelocation: true,
    };
  }
  const explicitCountries = countriesInLabel(label);
  if (explicitCountries.length > 0) {
    return {
      kind: "in_countries",
      countries: explicitCountries,
      explicitInLabel: true,
      allowsRelocation,
    };
  }
  const isAddress = /\baddress\b/.test(label);
  if (
    !isAddress &&
    !/\b(city|state|province)\b/.test(label) &&
    !POLAR_LEAD_PATTERN.test(label) &&
    OPEN_COUNTRY_RESIDENCE_PATTERN.test(label)
  ) {
    return { kind: "country_name" };
  }
  if (
    !isAddress &&
    !POLAR_LEAD_PATTERN.test(label) &&
    OPEN_LOCATION_RESIDENCE_PATTERN.test(label)
  ) {
    return { kind: "location_name" };
  }
  if (POLAR_RESIDENCE_PATTERN.test(label)) {
    if (POSTING_COUNTRY_REFERENCE_PATTERN.test(label)) {
      const target = /\b(previous|above|selected)\b/.test(label)
        ? (posting?.priorCountries ?? [])
        : posting?.location
          ? countriesInLocation(posting.location)
          : [];
      if (target.length === 1) {
        return {
          kind: "in_countries",
          countries: target,
          explicitInLabel: false,
          allowsRelocation,
        };
      }
    }
    return { kind: "unknown" };
  }
  return { kind: "unknown" };
}

function staticCountryOption(field: FormField, region: string): FieldOption | null {
  const names = COUNTRIES.find((entry) => entry.region === region)?.names ?? [];
  return names.length > 0 ? pickOption(field, (option) => names.includes(option)) : null;
}

function isWillingToRelocateOption(option: string): boolean {
  return (
    /\brelocat\w*\b/.test(option) &&
    WILLING_RELOCATE_PATTERN.test(option) &&
    !UNWILLING_RELOCATE_PATTERN.test(option)
  );
}

function isUnwillingToRelocateOption(option: string): boolean {
  return /\brelocat\w*\b/.test(option) && UNWILLING_RELOCATE_PATTERN.test(option);
}

function relocationResidenceAnswer(
  field: FormField,
  inListed: boolean,
  profile: CandidateProfile,
): ProfilePlan {
  if (field.kind === "boolean") {
    const value = inListed ? true : yesNoKnown(profile.willingToRelocate);
    return value === null ? UNRESOLVED : fromProfile({ kind: "boolean", value });
  }
  if (!staticOptions(field)) {
    return UNRESOLVED;
  }
  if (inListed) {
    const option =
      pickOption(
        field,
        (optionLabel) =>
          LIVING_OPTION_PATTERN.test(optionLabel) && !/\b(not|no|relocat\w*)\b/.test(optionLabel),
      ) ??
      pickOption(
        field,
        (optionLabel) =>
          (optionLabel === "yes" || optionLabel.startsWith("yes ")) &&
          !(isWillingToRelocateOption(optionLabel) && !LIVING_OPTION_PATTERN.test(optionLabel)),
      );
    return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : UNRESOLVED;
  }
  const willing = yesNoKnown(profile.willingToRelocate);
  if (willing === null) {
    return UNRESOLVED;
  }
  if (willing) {
    const option =
      pickOption(field, isWillingToRelocateOption) ??
      pickOption(
        field,
        (optionLabel) =>
          (optionLabel === "yes" || optionLabel.startsWith("yes ")) &&
          !LIVING_OPTION_PATTERN.test(optionLabel),
      );
    return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : UNRESOLVED;
  }
  const option =
    pickOption(field, isUnwillingToRelocateOption) ??
    pickOption(
      field,
      (optionLabel) =>
        (optionLabel === "no" || optionLabel.startsWith("no ")) &&
        !isWillingToRelocateOption(optionLabel),
    );
  return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : UNRESOLVED;
}

function profileMatchesCity(profile: CandidateProfile, city: KnownCity): boolean {
  const candidates = uniqueStrings([
    profile.address?.city,
    ...parseLocationParts(profile.location).map((part) => part.city),
  ]);
  const target = normalizeLabel(city.city);
  return candidates.some((candidate) => {
    const known = knownCityFor(candidate);
    if (known) {
      return normalizeLabel(known.city) === target && known.country === city.country;
    }
    return normalizeLabel(candidate) === target;
  });
}

function residenceAnswer(
  field: FormField,
  label: string,
  profile: CandidateProfile,
  posting?: PostingContext,
): ProfilePlan {
  const region = regionForLocation(profile.location, profile.address?.country);
  const question = classifyResidenceQuestion(label, posting);

  switch (question.kind) {
    case "in_cities": {
      if (/\boutside\b/.test(label)) {
        return UNRESOLVED;
      }
      const inListed = question.cities.some((city) => profileMatchesCity(profile, city));
      if (!inListed) {
        const targetCountries = question.cities
          .map((city) => COUNTRIES.find((country) => country.region === city.country))
          .filter((country): country is Country => country !== undefined);
        if (
          targetCountries.length > 0 &&
          targetCountries.every((country) => isUnauthorizedIn(profile, country))
        ) {
          return UNRESOLVED;
        }
      }
      return relocationResidenceAnswer(field, inListed, profile);
    }
    case "in_countries": {
      if (region === null || /\boutside\b/.test(label)) {
        return UNRESOLVED;
      }
      const inListed = question.countries.some((country) => country.region === region);
      if (question.allowsRelocation) {
        return relocationResidenceAnswer(field, inListed, profile);
      }
      if (field.kind === "text" && question.explicitInLabel) {
        return inListed ? fromProfile({ kind: "text", text: profile.location }) : UNRESOLVED;
      }
      return yesNoAnswer(field, inListed) ?? UNRESOLVED;
    }
    case "country_name": {
      const country =
        region === null ? null : (COUNTRIES.find((entry) => entry.region === region) ?? null);
      if (!country) {
        return UNRESOLVED;
      }
      const plan = countryAnswer(field, country.displayName);
      return plan.kind === "decided" ? plan : UNRESOLVED;
    }
    case "location_name": {
      if (region !== null) {
        const option = staticCountryOption(field, region);
        if (option) {
          return fromProfile({ kind: "choice", optionIds: [option.id] });
        }
      }
      if (
        (field.kind === "text" ||
          field.kind === "single_choice" ||
          field.kind === "multi_choice") &&
        profile.location.trim().length > 0
      ) {
        return locationAnswer(field, profile.location);
      }
      return UNRESOLVED;
    }
    case "unknown": {
      if (
        region !== null &&
        !POLAR_RESIDENCE_PATTERN.test(label) &&
        !/\b(address|status|state|province|city)\b/.test(label) &&
        !/\brelocat\w*\b/.test(label)
      ) {
        const option = staticCountryOption(field, region);
        if (option) {
          return fromProfile({ kind: "choice", optionIds: [option.id] });
        }
      }
      return UNRESOLVED;
    }
  }
}

function phoneAnswer(
  field: FormField,
  profile: CandidateProfile,
  posting?: PostingContext,
): ProfilePlan {
  const raw = (profile.phone ?? "").trim() || (posting?.resumeDoc?.header.phone ?? "").trim();
  if (raw.length === 0) {
    return blankOrUnresolved(field);
  }
  const region = regionForLocation(profile.location, profile.address?.country) ?? "US";
  const parsed = parsePhoneFlexible(raw, region);
  if (field.kind === "phone") {
    return parsed ? fromProfile(parsed) : blankOrUnresolved(field);
  }
  return textAnswer(field, parsed?.e164 ?? raw);
}

function phoneDeviceTypeAnswer(field: FormField): ProfilePlan {
  if (field.kind === "text") {
    return fromProfile({ kind: "text", text: "Mobile" });
  }
  if (field.kind === "single_choice" || field.kind === "multi_choice") {
    if (field.options.mode === "search") {
      return fromProfile({
        kind: "search_choice",
        query: "Mobile",
        accept: ["Mobile", "Cell", "Mobile Phone", "Home"],
      });
    }
    const option = pickOptionByLayers(field, [
      (l) => l === "mobile" || l === "mobile phone",
      (l) => /\b(mobile|cell)\b/.test(l),
      (l) => l === "home" || l === "personal",
    ]);
    return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : DRAFT;
  }
  return DRAFT;
}

function phoneCountryCodeAnswer(field: FormField, profile: CandidateProfile): ProfilePlan {
  const region = regionForLocation(profile.location, profile.address?.country) ?? "US";
  const code = PHONE_CALLING_CODES[region];
  const country = COUNTRIES.find((entry) => entry.region === region);
  if (!code || !country) {
    return DRAFT;
  }
  if (field.kind === "text") {
    return fromProfile({ kind: "text", text: `+${code}` });
  }
  if (field.kind === "single_choice" || field.kind === "multi_choice") {
    if (field.options.mode === "search") {
      return fromProfile({
        kind: "search_choice",
        query: `${country.displayName} (+${code})`,
        accept: [`${country.displayName} (+${code})`, country.displayName, `+${code}`],
      });
    }
    const option = pickOptionByLayers(field, [
      (l) =>
        country.names.some((name) => name !== "ca" && containsWord(l, name)) &&
        containsWord(l, code),
      (l) => country.names.some((name) => name !== "ca" && containsWord(l, name)),
      (l) => l === code,
    ]);
    return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : DRAFT;
  }
  return DRAFT;
}

function normalizeUrlCandidate(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/.*)?$/i.test(trimmed)
      ? `https://${trimmed}`
      : trimmed;
  return withScheme.replace(/^(https?:\/\/)linkedin\.com(?=\/|$)/i, "$1www.linkedin.com");
}

function canonicalLinkKey(url: string): string {
  return url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:www\.)?/, "")
    .replace(/\/+$/, "");
}

function candidateUrls(profile: CandidateProfile, posting?: PostingContext) {
  const header = posting?.resumeDoc?.header;
  return {
    linkedin: normalizeUrlCandidate(profile.linkedin || header?.linkedin),
    github: normalizeUrlCandidate(profile.github || header?.github),
    twitter: normalizeUrlCandidate(profile.twitter),
    website: normalizeUrlCandidate(profile.website || header?.website),
  };
}

function nextUnusedLink(profile: CandidateProfile, posting?: PostingContext): string {
  const urls = candidateUrls(profile, posting);
  const pool = [
    ...new Set([urls.website, urls.github, urls.linkedin, urls.twitter].filter(Boolean)),
  ];
  if (!posting?.usedLinks || posting.usedLinks.size === 0) {
    return pool[0] ?? "";
  }
  const used = new Set([...posting.usedLinks].map(canonicalLinkKey));
  return pool.find((url) => !used.has(canonicalLinkKey(url))) ?? "";
}

interface ResolvedEducation {
  school: string;
  degree: string;
  field: string;
  startDate: string;
  endDate: string;
  dates: string;
  gpa: string;
  location: string;
}

function fieldFromDegreeString(degree: string): string {
  const trimmed = degree.trim();
  if (!trimmed) return "";
  const inMatch = /\bin\s+(.+)$/i.exec(trimmed);
  if (inMatch?.[1]) return stripFieldMinor(inMatch[1]);
  const commaMatch =
    /^(?:ph\.?\s*d\.?|doctor(?:ate)?(?:\s+of\s+[a-z\s]+)?|master(?:'?s)?(?:\s+of\s+[a-z\s]+)?|bachelor(?:'?s)?(?:\s+of\s+[a-z\s]+)?|associate(?:'?s)?(?:\s+of\s+[a-z\s]+)?|m\.?s\.?c?\.?|m\.?eng\.?|m\.?a\.?|m\.?b\.?a\.?|b\.?s\.?c?\.?|b\.?a\.?s\.?c\.?|b\.?a\.?|b\.?eng\.?)\s*[,:-]\s*(.+)$/i.exec(
      trimmed,
    );
  if (commaMatch?.[1]) return stripFieldMinor(commaMatch[1]);
  const shortPrefixMatch =
    /^(?:ph\.?\s*d\.?|m\.?s\.?c?\.?|m\.?eng\.?|m\.?a\.?|b\.?s\.?c?\.?|b\.?a\.?s\.?c\.?|b\.?a\.?|b\.?eng\.?)\s+(.+)$/i.exec(
      trimmed,
    );
  if (shortPrefixMatch?.[1] && !/^of\b/i.test(shortPrefixMatch[1])) {
    return stripFieldMinor(shortPrefixMatch[1]);
  }
  return "";
}

function educationEntry(
  profile: CandidateProfile,
  posting?: PostingContext,
): ResolvedEducation | null {
  const idx = posting?.educationIndex ?? 0;
  const prof = profile.education?.[idx];
  const res = posting?.resumeDoc?.education?.[idx];
  if (!prof && !res) return null;
  const matchedRes =
    res ??
    (prof
      ? posting?.resumeDoc?.education.find(
          (entry) => normalizeLabel(entry.school) === normalizeLabel(prof.school),
        )
      : undefined);
  const degree = (prof?.degree || res?.degree || "").trim();
  return {
    school: (prof?.school || res?.school || "").trim(),
    degree,
    field: (
      prof?.field ||
      fieldFromDegreeString(prof?.degree || "") ||
      fieldFromDegreeString(matchedRes?.degree || "")
    ).trim(),
    startDate: (prof?.startDate || "").trim(),
    endDate: (prof?.endDate || "").trim(),
    dates: (matchedRes?.dates || "").trim(),
    gpa: (prof?.gpa || matchedRes?.gpa || "").trim(),
    location: (matchedRes?.location || "").trim(),
  };
}

const MONTH_NUMBER_TO_NAME: Readonly<Record<string, string>> = {
  "01": "January",
  "1": "January",
  "02": "February",
  "2": "February",
  "03": "March",
  "3": "March",
  "04": "April",
  "4": "April",
  "05": "May",
  "5": "May",
  "06": "June",
  "6": "June",
  "07": "July",
  "7": "July",
  "08": "August",
  "8": "August",
  "09": "September",
  "9": "September",
  "10": "October",
  "11": "November",
  "12": "December",
};

function parseSingleDatePart(raw: string): {
  month: string | null;
  year: string | null;
  current: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { month: null, year: null, current: false };
  if (/^(?:present|current|now|ongoing|today)$/i.test(trimmed)) {
    return { month: null, year: null, current: true };
  }
  const iso = /^(\d{4})-(\d{1,2})(?:-\d{1,2})?$/.exec(trimmed);
  if (iso?.[1] && iso[2]) {
    return { month: MONTH_NUMBER_TO_NAME[iso[2]] ?? null, year: iso[1], current: false };
  }
  const parsed = parseResumeDateRange(trimmed);
  return { month: parsed.startMonth, year: parsed.startYear, current: false };
}

function parseEducationDates(edu: ResolvedEducation) {
  const fromRange = parseResumeDateRange(edu.dates);
  const start = parseSingleDatePart(edu.startDate);
  const end = parseSingleDatePart(edu.endDate);
  const current = end.current || (!edu.endDate && fromRange.current);
  return {
    startMonth: start.month ?? fromRange.startMonth,
    startYear: start.year ?? fromRange.startYear,
    endMonth: current ? null : (end.month ?? fromRange.endMonth),
    endYear: current ? null : (end.year ?? fromRange.endYear),
    current,
  };
}

function graduatedFromDates(dates: ReturnType<typeof parseEducationDates>): boolean | null {
  if (dates.current) return false;
  if (!dates.endYear || !/^\d{4}$/.test(dates.endYear)) return null;
  const endYear = Number(dates.endYear);
  const now = new Date();
  const currentYear = now.getFullYear();
  if (endYear < currentYear) return true;
  if (endYear > currentYear) return false;
  if (dates.endMonth) {
    const endMonth = Number(MONTH_INDEX[dates.endMonth.toLowerCase()] ?? 0);
    if (endMonth > 0) return endMonth <= now.getMonth() + 1;
  }
  return true;
}

function cityPart(location: string): string {
  return location.split(",")[0]?.trim() ?? "";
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

function canonicalDegreeLabels(degree: string, level: string | null): string[] {
  const normalized = normalizeLabel(degree);
  switch (level) {
    case "doctorate":
      return /\bph ?d\b/.test(normalized)
        ? ["PhD", "Doctorate Degree", "Doctorate"]
        : ["Doctorate Degree", "Doctorate", "PhD"];
    case "master":
      return /\bmba\b/.test(normalized)
        ? ["MBA", "Master's Degree", "Master"]
        : ["Master's Degree", "Master's", "Master"];
    case "bachelor":
      return ["Bachelor's Degree", "Bachelor's", "Bachelor"];
    case "associate":
      return ["Associate Degree", "Associate's Degree", "Associate"];
    case "high_school":
      return ["High School Diploma", "High School"];
    default:
      return [];
  }
}

function degreeAnswer(
  field: FormField,
  profile: CandidateProfile,
  posting?: PostingContext,
): ProfilePlan {
  const edu = educationEntry(profile, posting);
  const degree = edu?.degree ?? "";
  if (degree.length === 0) {
    return posting?.educationIndex !== undefined ? blankOrUnresolved(field) : DRAFT;
  }
  if (field.kind === "text") {
    return textAnswer(field, degree);
  }
  const normalized = normalizeLabel(degree);
  const level = degreeLevel(degree);
  if (isSearchChoice(field)) {
    const canonical = canonicalDegreeLabels(degree, level);
    const query = canonical[0] ?? degree;
    const accept = uniqueStrings([...canonical, degree]);
    return fromProfile({ kind: "search_choice", query, accept });
  }
  const layers: OptionMatcher[] = [(label) => label === normalized];
  if (level === "doctorate") {
    layers.push(
      /\bph ?d\b/.test(normalized)
        ? (label) => /\bph ?d\b/.test(label)
        : (label) => degreeLevel(label) === "doctorate" && !/\bph ?d\b/.test(label),
    );
  } else if (level === "master") {
    layers.push(
      /\bmba\b/.test(normalized)
        ? (label) => /\bmba\b/.test(label)
        : (label) => degreeLevel(label) === "master" && !/\bmba\b/.test(label),
    );
  }
  if (level !== null) {
    layers.push((label) => degreeLevel(label) === level);
  }
  const option = pickOptionByLayers(field, layers);
  return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : DRAFT;
}

function schoolAnswer(
  field: FormField,
  profile: CandidateProfile,
  posting?: PostingContext,
): ProfilePlan {
  const edu = educationEntry(profile, posting);
  const school = edu?.school ?? "";
  if (school.length === 0) {
    return posting?.educationIndex !== undefined ? blankOrUnresolved(field) : DRAFT;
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

function yearsExperienceAnswer(field: FormField, profile: CandidateProfile): ProfilePlan | null {
  if (typeof profile.yearsExperience !== "number" || !Number.isFinite(profile.yearsExperience)) {
    return null;
  }
  const yoe = profile.yearsExperience;
  if (field.kind === "text") {
    return fromProfile({ kind: "text", text: String(yoe) });
  }
  const options = staticOptions(field);
  if (!options) return null;
  const matches = options.filter((option) => {
    const text = option.label.toLowerCase();
    const range = /\b(\d+)\s*(?:[-–—]|to)\s*(\d+)\b/.exec(text);
    if (range?.[1] && range[2]) {
      return yoe >= Number(range[1]) && yoe <= Number(range[2]);
    }
    const plus = /\b(\d+)\s*(?:\+|or more|plus)\b/.exec(text);
    if (plus?.[1]) {
      return yoe >= Number(plus[1]);
    }
    const lessThan = /\b(?:less than|under|<)\s*(\d+)\b/.exec(text);
    if (lessThan?.[1]) {
      return yoe < Number(lessThan[1]);
    }
    const exact = /^\s*(\d+)(?:\s*years?)?\s*$/.exec(text);
    if (exact?.[1]) {
      return yoe === Number(exact[1]);
    }
    return false;
  });
  if (matches.length === 1 && matches[0]) {
    return fromProfile({ kind: "choice", optionIds: [matches[0].id] });
  }
  return null;
}

const FIELD_OF_STUDY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "computer science": ["Computer and Information Science"],
  "software engineering": ["Computer Software Engineering", "Computer and Information Science"],
  "computer engineering": ["Computer Engineering"],
};

function stripFieldMinor(raw: string): string {
  return raw
    .replace(/\s*(?:,\s*|\(\s*|\s+with\s+(?:a\s+)?)minor\b.*$/i, "")
    .replace(/\s*\(\s*concentration\b.*$/i, "")
    .trim();
}

function fieldOfStudyAnswer(
  field: FormField,
  profile: CandidateProfile,
  posting?: PostingContext,
): ProfilePlan {
  const edu = educationEntry(profile, posting);
  const raw = edu?.field ?? "";
  if (!raw) {
    return posting?.educationIndex !== undefined ? blankOrUnresolved(field) : DRAFT;
  }
  const primary = stripFieldMinor(raw) || raw;
  const aliases = FIELD_OF_STUDY_ALIASES[normalizeLabel(primary)] ?? [];
  const candidates = [...new Set([primary, ...aliases, raw])];
  if (
    (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "search"
  ) {
    return fromProfile({ kind: "search_choice", query: primary, accept: candidates });
  }
  if (field.kind === "single_choice" || field.kind === "multi_choice") {
    for (const candidate of candidates) {
      const wanted = normalizeLabel(candidate);
      const option = pickOption(field, (label) => label === wanted);
      if (option) return fromProfile({ kind: "choice", optionIds: [option.id] });
    }
    return DRAFT;
  }
  return textAnswer(field, primary);
}

const MAX_PROFILE_SKILLS = 10;

function skillsAnswer(
  field: FormField,
  profile: CandidateProfile,
  posting?: PostingContext,
): ProfilePlan | null {
  if (field.kind !== "multi_choice" || field.options.mode !== "search") {
    return null;
  }
  const seen = new Set<string>();
  const skills: string[] = [];
  for (const raw of [
    ...(posting?.resumeDoc?.skills.flatMap((group) => group.items) ?? []),
    ...(profile.skills ?? []),
  ]) {
    const cleaned = raw.trim();
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    skills.push(cleaned);
    if (skills.length >= MAX_PROFILE_SKILLS) break;
  }
  const first = skills[0];
  if (!first) return DRAFT;
  return fromProfile({ kind: "search_choice", query: first, accept: skills });
}

const MONTH_INDEX: Readonly<Record<string, string>> = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
};

function formatRoleDescription(bullets: readonly { text: string }[]): string {
  return bullets
    .map((bullet) => stripResumeFormatting(bullet.text).trim())
    .filter((text) => text.length > 0)
    .map((text) => (/^[-•*]\s/.test(text) ? text : `- ${text}`))
    .join("\n");
}

function monthYearIso(month: string | null, year: string | null): string | null {
  if (!month || !year || !/^\d{4}$/.test(year)) return null;
  const num = MONTH_INDEX[month.toLowerCase()];
  return num ? `${year}-${num}-01` : null;
}

function companyNamesMatch(a: string, b: string): boolean {
  const stripSuffix = (value: string) =>
    normalizeLabel(value)
      .replace(/\b(?:inc|llc|ltd|corp|corporation|co|company|lp|plc|gmbh)\b/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const left = stripSuffix(a);
  const right = stripSuffix(b);
  if (!left || !right) return false;
  if (left === right || containsWord(left, right) || containsWord(right, left)) return true;
  const leftCompact = left.replace(/\s+/g, "");
  const rightCompact = right.replace(/\s+/g, "");
  return (
    leftCompact.length >= 4 &&
    rightCompact.length >= 4 &&
    (leftCompact === rightCompact ||
      leftCompact.includes(rightCompact) ||
      rightCompact.includes(leftCompact))
  );
}

function previousEmployerAnswer(
  field: FormField,
  label: string,
  posting?: PostingContext,
): ProfilePlan | null {
  const experience = posting?.resumeDoc?.experience;
  const company = posting?.company?.trim();
  if (!experience || experience.length === 0 || !company) {
    return null;
  }
  if (/\b(interview\w*|applied|application|relative|family|friend|spouse|partner)\b/.test(label)) {
    return null;
  }
  const asksPriorWork =
    /\b(?:have\s+you\s+(?:ever\s+|previously\s+)?(?:worked|been\s+employed)|previous(?:ly)?\s+(?:worked|employed)|former\s+(?:employee|worker)|current\s+or\s+former\s+(?:employee|worker))\b/.test(
      label,
    ) || /previousworker/i.test(field.key);
  if (!asksPriorWork) return null;
  const companyNormalized = normalizeLabel(company);
  const companyCompact = companyNormalized.replace(/\s+/g, "");
  const labelCompact = label.replace(/\s+/g, "");
  const refersToEmployer =
    /previousworker/i.test(field.key) ||
    containsWord(label, companyNormalized) ||
    (companyCompact.length >= 4 && labelCompact.includes(companyCompact)) ||
    /\b(?:us|this\s+company|our\s+company|our\s+organization|any\s+subsidiar\w*|affiliate)\b/.test(
      label,
    );
  if (!refersToEmployer) return null;

  const workedBefore = experience.some((exp) => companyNamesMatch(exp.company, company));
  const yesNo = yesNoAnswer(field, workedBefore);
  if (yesNo) return yesNo;

  const option = pickOptionByLayers(
    field,
    workedBefore
      ? [
          (l) => /\b(former|previous|current)\b/.test(l) && !/\b(never|not|no)\b/.test(l),
          (l) => /\b(worked|employed)\b/.test(l) && !/\b(never|not|no)\b/.test(l),
        ]
      : [
          (l) =>
            /\b(never\s+worked|never\s+been\s+employed|not\s+(?:a\s+)?(?:current|former|previous)|have\s+not\s+worked)\b/.test(
              l,
            ),
          (l) => /\bno\b/.test(l) && !/\byes\b/.test(l),
          (l) => /^(?:not applicable|n a|none(?: of the above)?)$/.test(l),
        ],
  );
  return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : null;
}

const HEAR_ABOUT_PATTERN =
  /\b(?:(?:how|where)\s+(?:did\s+you\s+|you\s+)?(?:hear|heard|find\s+out|found\s+out|learn|learned)|how\s+(?:were\s+you|did\s+you\s+become)\s+(?:made\s+)?aware|referral\s+source)\b|^(?:source|application\s+source|lead\s+source)$/;

function hearAboutAnswer(field: FormField, posting?: PostingContext): ProfilePlan {
  if (field.kind === "text") {
    return fromProfile({ kind: "text", text: "LinkedIn" });
  }
  if (field.kind === "single_choice" || field.kind === "multi_choice") {
    if (field.options.mode === "search") {
      return fromProfile({
        kind: "search_choice",
        query: "LinkedIn",
        accept: ["LinkedIn", "LinkedIn Jobs"],
        fallbackOptionLabel: "Other",
      });
    }
    const company = posting?.company ? normalizeLabel(posting.company) : "";
    const option = pickOptionByLayers(field, [
      (l) =>
        /\b(?:career\s*(?:site|page)|company\s*(?:site|website|career))\b/.test(l) ||
        (company.length > 0 &&
          containsWord(l, company) &&
          /\b(?:site|career|website|job)\b/.test(l)),
      (l) => /\blinkedin\b/.test(l),
      (l) => /\b(?:job\s*board|online\s*job|online|internet|website)\b/.test(l),
      (l) => l === "other" || l.startsWith("other "),
    ]);
    return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : DRAFT;
  }
  return DRAFT;
}

export function isGovernmentIdField(field: FormField): boolean {
  return mentions(field, GOVERNMENT_ID_PATTERN);
}

const EXCLUDED_CONSENT =
  /\b(marketing|promo(?:s|tional|tions)?|newsletters?|careers?\s+emails?|news\s+and\s+events|talent (community|network|pool)|(?:future|other) (?:job |career |employment )?(?:opportunities|openings|roles|positions|alerts)|(?:job|career) alerts?|third part(?:y|ies))\b/;
const CONSENT_TOPICS = [
  /\b(privacy (policy|notice|statement|agreement|consent)|gdpr|data processing)\b/,
  /\bprocess(ing)? (of )?((my|your|personal|candidate) )+(data|information|responses)\b/,
  /\bdemographic (data|information|surveys?|questions?|responses)\b/,
  /\bterms (of (service|use)|(and )?conditions)\b/,
  /\b(ai|artificial intelligence|automated) (processing|screening|decision making|notice|tools?|assessment|consent)\b/,
  /\b(use of|using|use)\b.*\b(ai|artificial intelligence)\b/,
  /\b(sms|text messages?|recruit(er|ing|ment) (contact|updates?|communications?))\b/,
  /\bcontact(ed)? (me )?(about|regarding) (my|this|your) application\b/,
  /\bbackground (check|screening)s?\b/,
  /\b(arbitration agreement|at will|consumer report|drug screen|employee handbook|trade secrets)\b/,
];
const ACKNOWLEDGEMENT =
  /\b(consent|agree(?:ment)?|accept|acknowledg\w*|certif(?:y|ication)|confirm|understand|authorize|read|permission|opt in|receive)\b/;

function agreementOptionAnswer(field: FormField, accept: boolean): ProfilePlan | null {
  const yesNo = yesNoAnswer(field, accept);
  if (yesNo) return yesNo;
  const options = staticOptions(field);
  if (!options) return null;
  const negative = /\b(disagree|do not|don t|decline|opt out|refuse|no)\b/;
  const positive = /\b(agree|accept|acknowledge|confirm|consent|certify|understand)\b/;
  const option = pickOption(field, (l) =>
    accept ? positive.test(l) && !negative.test(l) : negative.test(l),
  );
  return option ? fromProfile({ kind: "choice", optionIds: [option.id] }) : null;
}

function isAgreementChoice(field: FormField): boolean {
  const options = staticOptions(field);
  if (!options) return false;
  return options.some((option) =>
    /\b(agree|accept|acknowledge|confirm|consent)\b/.test(normalizeLabel(option.label)),
  );
}

function consentAnswer(field: FormField, label: string): ProfilePlan | null {
  const supportsConsent =
    field.kind === "boolean" ||
    ((field.kind === "single_choice" || field.kind === "multi_choice") &&
      (isYesNoChoice(field) || isAgreementChoice(field)));
  if (!supportsConsent) return null;
  if (mentions(field, EXCLUDED_CONSENT)) {
    if (
      /\b(experience (in|with)|worked (in|with)|years of)\b/.test(label) &&
      !ACKNOWLEDGEMENT.test(label)
    )
      return null;
    return agreementOptionAnswer(field, false) ?? UNRESOLVED;
  }
  const accuracy =
    /\b(information|answers|statements|application|details)\b/.test(label) &&
    /\b(accurate|accuracy|correct|true|truthful|complete)\b/.test(label);
  const topic = accuracy || CONSENT_TOPICS.some((pattern) => pattern.test(label));
  if (!topic || /\b(opt out|do not|don t|decline|disagree)\b/.test(label)) return null;
  if (
    ACKNOWLEDGEMENT.test(label) ||
    /^(?:candidate )?(?:privacy (?:policy|notice)|gdpr|terms of service|terms and conditions|arbitration agreement|agreement to arbitrate)$/.test(
      label,
    )
  ) {
    return agreementOptionAnswer(field, true);
  }
  return null;
}

export interface PostingContext {
  company?: string;
  salaryRange?: string | null;
  description?: string;
  location?: string | null;
  priorCountries?: readonly Country[];
  resumeDoc?: ResumeDocument | null;
  usedLinks?: ReadonlySet<string>;
  experienceIndex?: number;
  educationIndex?: number;
  sectionKind?: "experience" | "education";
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
  posting?: PostingContext,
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

type Rule = (
  field: FormField,
  label: string,
  profile: CandidateProfile,
  posting?: PostingContext,
) => ProfilePlan | null;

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
  (field, label) =>
    /^(middle (name|initial)|name suffix|suffix)$/.test(label) && !field.required
      ? blankOrUnresolved(field)
      : null,
  (field, label) =>
    label === "title" && field.kind === "single_choice" && !field.required
      ? blankOrUnresolved(field)
      : null,
  (field, label) =>
    field.kind === "boolean" &&
    !field.required &&
    /^use (?:sms|email|phone|text)(?: messages?)? for communication$/.test(label)
      ? blankOrUnresolved(field)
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
    /^(?:(?:confirm|re ?enter|verify)(?: your)? )?e ?mail( address)?$/.test(label)
      ? textAnswer(field, profile.email)
      : null,
  (field, label) =>
    /^(phone )?(device )?type$|^phone device type$/.test(label)
      ? phoneDeviceTypeAnswer(field)
      : null,
  (field, label, profile) =>
    /^(?:country(?: phone)? code|phone country code|dial(?:ing)? code)$/.test(label)
      ? phoneCountryCodeAnswer(field, profile)
      : null,
  (field, label) => (/^(phone )?ext(ension)?$/.test(label) ? blankOrUnresolved(field) : null),
  (field, label, profile, posting) =>
    field.kind === "phone" ||
    /^(contact|telephone) number$/.test(label) ||
    (/\b(phone|telephone|mobile|cell)\b/.test(label) &&
      label.length <= 60 &&
      !/\b(type|code|ext(ension)?|screen|interview|call|consent|sms|text message|opt|receive|contact you)\b/.test(
        label,
      ))
      ? phoneAnswer(field, profile, posting)
      : null,
  (field, label, profile, posting) =>
    /\blinkedin\b/.test(label) && !/\b(hear|heard|find|found|learn|discover|source)\b/.test(label)
      ? textAnswer(field, candidateUrls(profile, posting).linkedin)
      : null,
  (field, label, profile, posting) =>
    (/\b(github|gitlab|bitbucket)\b/.test(label) ||
      /^(code repository|source code|code samples?|where can we find samples of your code)$/.test(
        label,
      )) &&
    !/\b(hear|heard|experience|years|proficien\w*)\b/.test(label)
      ? textAnswer(
          field,
          candidateUrls(profile, posting).github ||
            (/\bportfolio\b/.test(label) ? candidateUrls(profile, posting).website : ""),
        )
      : null,
  (field, label, profile, posting) =>
    /\btwitter\b|^x( com)?( profile| handle| url| link| account)?$|\btwitter x\b|\bx twitter\b/.test(
      label,
    ) && !/\b(hear|heard|experience|years)\b/.test(label)
      ? textAnswer(field, candidateUrls(profile, posting).twitter)
      : null,
  (field, label, profile, posting) => {
    const slot = /^(?:link|url|website|social link|other link|portfolio link) ?(\d+)$/.exec(label);
    if (!slot) return null;
    const urls = candidateUrls(profile, posting);
    return textAnswer(field, profileLinks(urls)[Number(slot[1]) - 1] ?? "");
  },
  (field, label, profile, posting) => {
    if (
      field.kind !== "text" ||
      label.length > 80 ||
      /\b(why|describe|explain|favorite|favourite|tell us|hear|heard)\b/.test(label)
    ) {
      return null;
    }
    if (
      /^(?:(?:other|additional|extra|relevant|social(?: media)?|personal|online|professional|external|second|secondary) )?(?:link|links|url|urls|website|websites|social profile|social account|web address|profile url|profile link)s?$/.test(
        label,
      )
    ) {
      return textAnswer(field, nextUnusedLink(profile, posting));
    }
    if (
      /\b(website|portfolio|personal site|homepage|home page|web url|personal url|blog)\b/.test(
        label,
      ) ||
      /^where can we learn more about you$/.test(label)
    ) {
      const urls = candidateUrls(profile, posting);
      return textAnswer(field, urls.website || (/\bportfolio\b/.test(label) ? urls.github : ""));
    }
    if (
      !field.required &&
      label.length <= 60 &&
      /\b(dribbble|behance|stack ?overflow|kaggle|medium|substack|hugging ?face|leetcode|google scholar|orcid|angellist|wellfound|instagram|facebook|tiktok|youtube|vimeo|codepen|devpost|bluesky|mastodon|threads)\b/.test(
        label,
      )
    ) {
      return blankOrUnresolved(field);
    }
    return null;
  },
  (field, label, profile, posting) => {
    const sectionKind =
      posting?.sectionKind ??
      (/^(?:education|timelineEducation)-\d+--/i.test(field.key)
        ? "education"
        : /^(?:workExperience|timelineExperience)-\d+--/i.test(field.key)
          ? "experience"
          : undefined);
    if (sectionKind === "education") {
      const edu = educationEntry(profile, posting);
      if (/^(?:school|university|college|institution)(?: name)?$/.test(label)) {
        return schoolAnswer(field, profile, posting);
      }
      if (/^(?:degree|degree type|highest degree|highest level of education)$/.test(label)) {
        return degreeAnswer(field, profile, posting);
      }
      if (/^(?:discipline|major|field of study|area of study)$/.test(label)) {
        return fieldOfStudyAnswer(field, profile, posting);
      }
      if (/^gpa$|^grade point average$/.test(label)) {
        return edu?.gpa ? textAnswer(field, edu.gpa) : blankOrUnresolved(field);
      }
      if (/^(?:city|location)$/.test(label)) {
        if (!edu?.location) return blankOrUnresolved(field);
        if (label === "city" && (field.kind === "text" || field.kind === "textarea")) {
          return textAnswer(field, cityPart(edu.location));
        }
        return locationAnswer(field, edu.location);
      }
      const dates = edu ? parseEducationDates(edu) : null;
      if (field.kind === "date" && (/startDate/i.test(field.key) || /^start date$/.test(label))) {
        const iso = dates ? monthYearIso(dates.startMonth, dates.startYear) : null;
        return iso ? fromProfile({ kind: "date", iso }) : blankOrUnresolved(field);
      }
      if (field.kind === "date" && (/endDate/i.test(field.key) || /^end date$/.test(label))) {
        if (!dates || dates.current) return blankOrUnresolved(field);
        const iso = monthYearIso(dates.endMonth, dates.endYear);
        return iso ? fromProfile({ kind: "date", iso }) : blankOrUnresolved(field);
      }
      if (/^start date month$/.test(label)) {
        return dates?.startMonth ? textAnswer(field, dates.startMonth) : blankOrUnresolved(field);
      }
      if (/^start date year$/.test(label)) {
        return dates?.startYear ? textAnswer(field, dates.startYear) : blankOrUnresolved(field);
      }
      if (/^end date month$/.test(label)) {
        if (!dates || dates.current) return blankOrUnresolved(field);
        return dates.endMonth ? textAnswer(field, dates.endMonth) : blankOrUnresolved(field);
      }
      if (/^end date year$/.test(label)) {
        if (!dates || dates.current) return blankOrUnresolved(field);
        return dates.endYear ? textAnswer(field, dates.endYear) : blankOrUnresolved(field);
      }
      if (/^(?:graduated|have you graduated)$/.test(label)) {
        const graduated = dates ? graduatedFromDates(dates) : null;
        return graduated !== null
          ? (yesNoAnswer(field, graduated) ?? blankOrUnresolved(field))
          : blankOrUnresolved(field);
      }
    }
    if (sectionKind === "experience" && /^(?:city|location)$/.test(label)) {
      const roles =
        posting?.resumeDoc?.experience.flatMap((exp) =>
          exp.roles.map((role) => ({ location: exp.location, role })),
        ) ?? [];
      const loc = roles[posting?.experienceIndex ?? 0]?.location.trim() ?? "";
      if (!loc) return blankOrUnresolved(field);
      if (label === "city" && (field.kind === "text" || field.kind === "textarea")) {
        return textAnswer(field, cityPart(loc));
      }
      return locationAnswer(field, loc);
    }
    return null;
  },
  addressAnswer,
  (field, label, profile) =>
    /^(current |home )?(location|city)( city| state| province| country| of residence)?$/.test(
      label,
    ) && field.kind !== "boolean"
      ? locationAnswer(field, profile.location)
      : null,
  (field, label, profile, posting) =>
    /^(school|university|college|institution)( name)?$/.test(label)
      ? schoolAnswer(field, profile, posting)
      : null,
  (field, label, profile, posting) =>
    /^(degree|degree type|highest degree|highest level of education)$/.test(label)
      ? degreeAnswer(field, profile, posting)
      : null,
  (field, label, profile, posting) =>
    /^(discipline|major|field of study|area of study)$/.test(label)
      ? fieldOfStudyAnswer(field, profile, posting)
      : null,
  (field, label, profile, posting) =>
    /^(?:type to add |add )?skills$/.test(label) || /\bskills\b/i.test(field.key)
      ? skillsAnswer(field, profile, posting)
      : null,
  (field, label, profile, posting) => {
    if (!/^gpa$|^grade point average$/.test(label)) return null;
    const gpa = educationEntry(profile, posting)?.gpa ?? "";
    return gpa ? textAnswer(field, gpa) : blankOrUnresolved(field);
  },
  (field, label, _profile, posting) => {
    const roles =
      posting?.resumeDoc?.experience.flatMap((exp) =>
        exp.roles.map((role) => ({ company: exp.company, role })),
      ) ?? [];
    const entry = roles[posting?.experienceIndex ?? 0];
    if (!entry) return null;
    const { company, role } = entry;
    if (
      /^(?:(?:current|most recent|latest|previous|last|present)(?: or (?:most recent|previous|last))? )?(?:company|employer|organization)(?: name)?$|^who is your (?:current|most recent)(?: or previous)? employer$/.test(
        label,
      )
    ) {
      return textAnswer(field, company);
    }
    if (
      (label !== "title" || field.kind === "text" || field.kind === "textarea") &&
      /^(?:(?:current|most recent|latest|previous|last|present)(?: or (?:most recent|previous|last))? )?(?:job )?title$|^what is your (?:current|most recent)(?: or previous)? (?:job )?title$/.test(
        label,
      )
    ) {
      return textAnswer(field, role.title);
    }
    const dates = parseResumeDateRange(role.dates);
    if (field.kind === "date" && /workExperience-\d+--startDate/i.test(field.key)) {
      const iso = monthYearIso(dates.startMonth, dates.startYear);
      return iso ? fromProfile({ kind: "date", iso }) : null;
    }
    if (field.kind === "date" && /workExperience-\d+--endDate/i.test(field.key)) {
      if (dates.current) return blankOrUnresolved(field);
      const iso = monthYearIso(dates.endMonth, dates.endYear);
      return iso ? fromProfile({ kind: "date", iso }) : null;
    }
    if (/^start date month$/.test(label) && dates.startMonth) {
      return textAnswer(field, dates.startMonth);
    }
    if (/^start date year$/.test(label) && dates.startYear) {
      return textAnswer(field, dates.startYear);
    }
    if (/^end date month$/.test(label)) {
      return dates.current
        ? blankOrUnresolved(field)
        : dates.endMonth
          ? textAnswer(field, dates.endMonth)
          : null;
    }
    if (/^end date year$/.test(label)) {
      return dates.current
        ? blankOrUnresolved(field)
        : dates.endYear
          ? textAnswer(field, dates.endYear)
          : null;
    }
    if (
      /^(?:current (?:role|job|position)|i currently work here)$/.test(label) &&
      field.kind === "boolean"
    ) {
      return fromProfile({ kind: "boolean", value: dates.current });
    }
    if (
      (field.kind === "textarea" || field.kind === "text") &&
      (/workExperience-\d+--roleDescription/i.test(field.key) ||
        /^(?:role|position) description$/.test(label))
    ) {
      const description = formatRoleDescription(role.bullets);
      return description.length > 0 ? textAnswer(field, description) : null;
    }
    return null;
  },
  (field, label, _profile, posting) => previousEmployerAnswer(field, label, posting),
  (field, label, profile) =>
    /^(?:(?:total )?years? of (?:(?:relevant|professional|work|full ?time|software engineering|industry) )?experience|how many years? of (?:(?:relevant|professional|work|full ?time) )?experience(?: do you have)?(?: outside internships academia)?)$/.test(
      label,
    )
      ? yearsExperienceAnswer(field, profile)
      : null,
  (field, label, _profile, posting) =>
    HEAR_ABOUT_PATTERN.test(label) ? hearAboutAnswer(field, posting) : null,
  (field, label) =>
    !field.required &&
    /\b(if (?:referral|referred|you selected other|above question is other|other)|referrer(?: name)?|referred by|employee referral name)\b/.test(
      label,
    )
      ? blankOrUnresolved(field)
      : null,
  (field, label) =>
    (field.kind === "single_choice" || field.kind === "multi_choice") &&
    AGE_BRACKET_PATTERN.test(label)
      ? eeoDeclineOrBlank(field)
      : null,
  (field, _label, profile) => (mentions(field, EEO_PATTERN) ? eeoAnswer(field, profile) : null),
  (field, label, profile) =>
    PASSPORT_COUNTRY_PATTERN.test(label) && (profile.citizenship ?? "").trim().length > 0
      ? countryAnswer(field, profile.citizenship)
      : null,
  (field, label, profile, posting) =>
    WORK_AUTHORIZATION_PATTERN.test(label) || SPONSORSHIP_PATTERN.test(label)
      ? authorizationAnswer(field, label, profile, posting)
      : null,
  (field, label, profile, posting) =>
    /^(current )?country( region)?$/.test(label) || RESIDENCE_PATTERN.test(label)
      ? residenceAnswer(field, label, profile, posting)
      : null,
  (field, label, profile) => {
    if (!/\b(relocat\w*)\b/.test(label)) return null;
    const willing = yesNoKnown(profile.willingToRelocate);
    return willing === null ? DRAFT : (yesNoAnswer(field, willing) ?? DRAFT);
  },
  (field, label, profile) =>
    (/\bnotice period\b/.test(label) ||
      /^(availability|earliest start date|when can you start(?: a new role)?|available start date)$/.test(
        label,
      )) &&
    (profile.noticePeriod ?? "").trim().length > 0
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
  posting?: PostingContext,
): ProfilePlan {
  if (isGovernmentIdField(field)) return UNRESOLVED;
  const label = normalizeLabel(field.label);
  if (CONFLICT_PATTERN.test(label)) return conflictAnswer(field, label, profile);
  if (field.kind === "boolean" && RACE_OPTION.test(label)) return blankOrUnresolved(field);
  const consent = consentAnswer(field, label);
  if (consent) return consent;
  if (mentions(field, SALARY_PATTERN)) return salaryAnswer(field, profile, posting);
  for (const rule of RULES) {
    const plan = rule(field, label, profile, posting);
    if (plan) {
      if (plan.kind === "draft" && isSensitiveField(field)) {
        return UNRESOLVED;
      }
      return plan;
    }
  }
  if (isSensitiveField(field)) {
    return UNRESOLVED;
  }
  const soleOptions = staticOptions(field);
  if (
    field.required &&
    soleOptions &&
    soleOptions.length === 1 &&
    soleOptions[0] &&
    !mentions(field, EXCLUDED_CONSENT)
  ) {
    return fromProfile({ kind: "choice", optionIds: [soleOptions[0].id] });
  }
  return DRAFT;
}
