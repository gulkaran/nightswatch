import {
  type AnswerValue,
  type CandidateProfile,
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

const CANADIAN_PROVINCES = new Set([
  "on",
  "qc",
  "bc",
  "ab",
  "mb",
  "sk",
  "ns",
  "nb",
  "nl",
  "pe",
  "yt",
  "nt",
  "nu",
  "ontario",
  "quebec",
  "british columbia",
  "alberta",
  "manitoba",
  "saskatchewan",
  "nova scotia",
  "new brunswick",
  "newfoundland and labrador",
  "prince edward island",
]);

const US_STATE_CODES = new Set(
  "al ak az ar ca co ct de dc fl ga hi id il in ia ks ky la me md ma mi mn ms mo mt ne nv nh nj nm ny nc nd oh ok or pa ri sc sd tn tx ut vt va wa wv wi wy".split(
    " ",
  ),
);

interface Country {
  region: string;
  /** Normalized names a question or option may use for the country. */
  names: readonly string[];
}

const COUNTRIES: readonly Country[] = [
  {
    region: "US",
    names: ["us", "u s", "usa", "u s a", "united states", "united states of america", "america"],
  },
  { region: "CA", names: ["canada", "ca"] },
  { region: "GB", names: ["uk", "u k", "united kingdom", "great britain", "britain", "england"] },
  { region: "IE", names: ["ireland"] },
  { region: "AU", names: ["australia"] },
  { region: "DE", names: ["germany"] },
  { region: "FR", names: ["france"] },
  { region: "NL", names: ["netherlands"] },
  { region: "IN", names: ["india"] },
  { region: "SG", names: ["singapore"] },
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
  if (CANADIAN_PROVINCES.has(last)) {
    return "CA";
  }
  if (US_STATE_CODES.has(last)) {
    return "US";
  }
  return null;
}

/** The single country a question asks about, or null when it names none or several. */
function countryInLabel(label: string): Country | null {
  const named = COUNTRIES.filter((country) =>
    country.names.some((name) => name !== "ca" && containsWord(label, name)),
  );
  return named.length === 1 ? (named[0] ?? null) : null;
}

function isAuthorizedIn(profile: CandidateProfile, country: Country): boolean {
  return profile.authorizedCountries.some((entry) => country.names.includes(normalizeLabel(entry)));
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
  /\b(social security|ssn|social insurance|national insurance|passport|driver s licen[cs]e|government (issued )?id|tax (id|number)|date of birth|birth ?date|dob)\b/;

const WORK_AUTHORIZATION_PATTERN =
  /\b(authori[sz]ed to work|work authori[sz]ation|legally (authori[sz]ed|eligible|permitted)|eligible to work|right to work|permitted to work|work permit|citizen|citizenship)\b/;

const SPONSORSHIP_PATTERN = /\b(sponsor|sponsorship|visa)\b/;

const RESIDENCE_PATTERN =
  /\b(reside|residing|residence|resident|currently (located|based|living|live)|where (do|are) you (currently )?(live|living|located|based)|which (country|state|province|city) (do|are) you (currently )?(live|living|reside|residing|located|based)|home address|mailing address|street address)\b/;

const SENSITIVE_PATTERNS = [
  EEO_PATTERN,
  SALARY_PATTERN,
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
  return [field.label, field.label.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"), field.key].map(
    normalizeLabel,
  );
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

/** True when the profile lists the one country the question names. Never a guessed no. */
function authorizedFor(label: string, profile: CandidateProfile): boolean | null {
  const country = countryInLabel(label);
  return country && isAuthorizedIn(profile, country) ? true : null;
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
    // Citizenship isn't authorization, and the profile doesn't record it.
    return UNRESOLVED;
  }
  let yes: boolean | null;
  if (asksAuthorization && asksSponsorship && /\bwithout\b/.test(label)) {
    // "Authorized to work in the US without sponsorship?" is yes only when both hold.
    const needs = sponsorshipNeed(label, profile);
    yes =
      needs === true
        ? false
        : needs === false && authorizedFor(label, profile) === true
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

function eeoAnswer(field: FormField): ProfilePlan {
  const decline = pickOption(field, (label) => DECLINE_PATTERN.test(label));
  if (decline) {
    return fromProfile({ kind: "choice", optionIds: [decline.id] });
  }
  return blankOrUnresolved(field);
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
      ? textAnswer(field, profile.location)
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
  (field) => (mentions(field, EEO_PATTERN) ? eeoAnswer(field) : null),
  (field, label, profile) =>
    WORK_AUTHORIZATION_PATTERN.test(label) || SPONSORSHIP_PATTERN.test(label)
      ? authorizationAnswer(field, label, profile)
      : null,
  (field, label, profile) =>
    RESIDENCE_PATTERN.test(label) ? residenceAnswer(field, label, profile) : null,
  (field, label) =>
    SALARY_PATTERN.test(label) || GOVERNMENT_ID_PATTERN.test(label) ? UNRESOLVED : null,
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
export function planProfileAnswer(field: FormField, profile: CandidateProfile): ProfilePlan {
  const label = normalizeLabel(field.label);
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
