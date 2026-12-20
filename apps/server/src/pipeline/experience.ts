/**
 * Reads the years of experience a posting description requires. Deterministic: number shapes,
 * guard words, and section headings are tables, so a new phrasing is a table entry, not a
 * branch. `experience-fixtures.json` holds the labeled lines every rule must keep passing.
 */

/** Raise this when a rule changes. Postings parsed by another version are parsed again. */
export const EXPERIENCE_PARSER_VERSION = "2";

export interface ExperienceRequirement {
  /** The smallest number of years that clears the requirement. Months count as fractions. */
  minYears: number;
  /** The sentence the number came from, trimmed for display and audits. */
  evidence: string;
}

const EVIDENCE_LENGTH = 200;
/** No posting asks a candidate for more years than this; larger numbers are company history. */
const MAX_PLAUSIBLE_YEARS = 20;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

const WORD = Object.keys(NUMBER_WORDS).join("|");
/** A digit or number word, optionally restated in parentheses: `three (3)`, `five (3 to 5)`. */
const NUM = `(?:\\d+(?:\\.\\d+)?|${WORD})(?:\\s*\\(\\s*\\d+(?:\\.\\d+)?(?:\\s*(?:-|–|to)\\s*\\d+)?\\s*\\))?`;
const RANGE_SEPARATOR = "(?:-|–|—|~|to|through)";
/** Words that may sit between a number and its unit: `5 plus solid years`, `6 recent years`. */
const UNIT_ADJECTIVE =
  "(?:\\s+(?:solid|full|full-time|total|cumulative|recent|consecutive|progressive)\\b)?";

/**
 * One years-or-months mention: `5+ years`, `+3 yrs`, `3-5 years`, `five (5) years`,
 * `6 months - 3 years`, `5-plus years`, `TEN (10) or more years`, `1-year`.
 */
const MENTION_PATTERN = new RegExp(
  [
    `(?<![\\w.,$/])(?:\\+\\s*)?(?<a>${NUM})(?:\\s+or\\s+more)?(?:\\s*\\(\\s*\\d+\\+?\\s*\\))?(?:\\s*\\+)?`,
    `(?:\\s*\\/\\s*(?<c>${NUM})(?:\\s*\\+)?)?(?:\\s*(?<aunit>months?)\\b)?`,
    `(?:\\s*${RANGE_SEPARATOR}\\s*(?<b>${NUM})(?:\\s*\\+)?)?`,
    `(?:\\s*-?\\s*plus)?${UNIT_ADJECTIVE}(?:\\s+or\\s+more)?\\s*;?\\s*(?<hyphen>-\\s*)?`,
    "(?<unit>years?|yrs?|months?|mos)\\b(?:\\s*\\(s\\))?(?:\\s*\\+)?",
  ].join(""),
  "gi",
);

/** `Years of experience: 4+` and `Minimum Years of Experience: 5`, where no unit follows. */
const LABEL_PATTERN = new RegExp(
  `\\byears?\\s+of\\s+(?:[\\w-]+\\s+){0,2}?experience\\s*(?:required)?\\s*[:\\-–]\\s*(?<a>${NUM})(?:\\s*\\+)?(?![\\d\\s]*(?:years?|yrs?|months?)\\b)`,
  "gi",
);

const DEGREE_WORD =
  "(?:ph\\.?\\s?d\\.?|doctorate|master'?s?|master’s|ms|ma|mba|bachelor'?s?|bachelor’s|bachelors|baccalaureate|bs|ba|associate'?s?|associate’s|as\\/aa|hs|high school)";

/**
 * Shapes that only state a requirement as one branch of a list of alternatives, so they count
 * only when the sentence lists alternatives: `Master's degree with no experience`, `MS + 3`,
 * `3+ for MS`, and `16+ Bachelors OR 10+ Master's`.
 */
const BRANCH_PATTERNS: ReadonlyArray<{ pattern: RegExp; years: number | null }> = [
  {
    pattern:
      /\b(?:with|and)\s+(?:no|zero|0)\s+(?:(?:prior|previous|additional|relevant|related|professional|work|industry)\s+){0,3}experience\b|\bwithout\s+(?:(?:prior|previous|additional|relevant|professional)\s+)?experience\b/gi,
    years: 0,
  },
  {
    pattern: new RegExp(
      `(?<![\\w.])(?<a>\\d+(?:\\.\\d+)?)\\s*\\+?\\s+(?:for|with|w\\/)\\s+(?:an?\\s+)?${DEGREE_WORD}(?!\\w)`,
      "gi",
    ),
    years: null,
  },
  {
    pattern: new RegExp(
      `\\b${DEGREE_WORD}\\s*\\+\\s*(?<a>\\d+(?:\\.\\d+)?)(?!\\s*(?:years?|yrs?)\\b)(?![\\d.])`,
      "gi",
    ),
    years: null,
  },
  {
    pattern: new RegExp(`(?<![\\w.])(?<a>\\d+(?:\\.\\d+)?)\\s*\\+\\s*${DEGREE_WORD}(?!\\w)`, "gi"),
    years: null,
  },
];

/** A list of level bands with one unit, `1-3 (Junior), 3-7 (Mid), >12 (Principal) years`. */
const BAND_LIST_PATTERN =
  /(?<![\w.])(?<a>\d+(?:\.\d+)?)\s*[-–]\s*\d+\s*\(\s*[a-z][\w\s.]*\)(?:\s*,\s*[>≥]?\s*\d+(?:\s*[-–]\s*\d+)?\s*\(\s*[a-z][\w\s.]*\))+\s*(?:years?|yrs?)\b/gi;

/** `at least a year`, `spent a year or two`. */
const A_YEAR_PATTERN =
  /\b(?:at least|a minimum of|minimum of|spent|having|have had|with)\s+(?<a>a)\s+(?:full\s+)?year\b/gi;

/** Degree levels. Two different levels with a requirement between them are alternatives. */
const DEGREE_LEVELS: ReadonlyArray<{ level: string; pattern: RegExp }> = [
  { level: "doctorate", pattern: /\b(?:ph\.?\s?d\.?|doctorate|doctoral)(?![\w])/gi },
  {
    level: "master",
    pattern: /\b(?:master'?s?|master’s|m\.s\.|m\.a\.|ms|ma|mba|advanced degree)(?!\w|\.\w)/gi,
  },
  {
    level: "bachelor",
    pattern:
      /\b(?:bachelor'?s?|bachelor’s|bachelors|baccalaureate|b\.s\.|b\.a\.|bs|ba)(?!\w|\.\w)/gi,
  },
  { level: "associate", pattern: /\b(?:associate'?s?|associate’s|as\/aa)(?![\w])/gi },
  { level: "high_school", pattern: /\b(?:high school|hs|ged)\b/gi },
];

/**
 * Text right before a mention that means its number is not the candidate's experience floor.
 * Each pattern is anchored to the end of the preceding text.
 */
const BEFORE_GUARDS: readonly RegExp[] = [
  // Windows and horizons: `within the last 5 years`, `in just 4 months`, `grounded in over 11 years`.
  /\b(?:last|past|previous|prior|most recent|preceding|next|coming|upcoming|first|after|every|each|per|within|in|into|ahead)(?:\s+(?:just|only|over|more than))?\s*$/i,
  // Durations of something other than the candidate's work.
  /(?<!(?:looking|searching|asking|hiring)\s)\bfor\s+(?:(?:at least|over|more than|about|nearly|almost|the past|the last|a total of|a combined|another)\s+)?$/i,
  /(?<!\byou(?:'ve|’ve| have)?\s)\b(?:spent|spend|spending)\s+(?:(?:a combined|over|more than|nearly|almost)\s+)?$/i,
  /\b(?:aged?|path to|duration|length|term)\s*:?\s*$/i,
  /\bcelebrat\w*\s+(?:(?:over|more than|nearly|almost)\s+)?$/i,
  /\b(?:is|was|be)\s+an?\s+$/i,
  /\b(?:takes?|took|taking|estimated|spans?)\s+$/i,
  // Anniversary milestones: `acknowledgement at 3, 5, 7, and 10 years`.
  /\bat\s+(?:\d+\s*,\s*)*(?:and\s+)?$/i,
  // Substitutions and equivalences describe a path without a degree.
  /\b(?:equivalent (?:to|of)|substitut\w*(?: for)?|in lieu of|in place of|counts? as|additional|extra)\s+(?:an?\s+)?(?:additional\s+)?$/i,
  // Someone other than the candidate.
  /\b(?:avg|average|median|mean)\b[\w\s:]{0,20}$/i,
  /\bfor\s+(?:[\w-]+\s+){0,2}(?:engineers|employees|people|those|staff|individuals|members)\s+with\s+(?:over\s+|more than\s+)?$/i,
  /\bgraduat\w*\s*\(?\s*$/i,
  /^\W*with\s+(?:over|more than|nearly|almost)\s+$/i,
  /\b(?:not|n't|never)\s+(?:\w+\s+){0,2}$/i,
  /±\s*$/,
];

/** Upper bound only: never a floor, unless the sentence turns it around (`will not be considered`). */
const UPPER_BOUND_BEFORE =
  /\b(?:up to|less than|fewer than|under|no more than|not more than|maximum of|max(?:imum)?|at most)\s*~?\s*$/i;
const UPPER_BOUND_NEGATED =
  /\b(?:will not|won't|wouldn't|will never) be considered\b|\bnot eligible\b/i;

/** Text right after a mention that means its number is not an experience floor. */
const AFTER_GUARDS: readonly RegExp[] = [
  /^\s*(?:of\s+age|(?:or\s+)?old(?:er)?|ago|from now|into|ahead|out|later|co-op|internships?)\b/i,
  // `6 months after start date`, but not `2+ years after a Bachelor's degree`.
  /^\s*(?:after|before)\b(?!\s+(?:(?:an?|the|your|their|earning|completing)\s+)?(?:bachelor|master|ph\.?\s?d|degree|graduat|undergrad|completion))/i,
  /^\s*(?:or\s+(?:less|fewer|under)|max(?:imum)?\b|at most)/i,
  /^\s*(?:or more\s+)?(?:remaining|left)\b/i,
  /^\s*\)?\s*:/,
  /^\s*(?:of\s+)?(?:(?!experience\b)[\w-]+\s+){0,2}?(?:employment|service|tenure|vesting|vested|vest|cliff|residency)\b/i,
  /^\s*of\s+(?:(?!experience\b)[\w-]+\s+){1,3}(?:data|history|audio|records)\b\s*(?:[,.;)]|$)/i,
  // Length of a degree, program, contract, or plan: `4-year degree`, `1 year contract`, `5 years' post-secondary education or relevant work experience`.
  /^\s*['’]?\s*\)?\s*(?:of\s+)?(?:(?!(?:experience|work|with|and|plus|or|for|in|as|a|an|the)\b)[\w'’.-]+\s+){0,3}?(?:degree|diploma|college|university|program|programme|coursework|course|school|apprenticeship|bootcamp|study|studies|education|contract|term|lease|warranty|period|options?|window|plan|roadmap|horizon|vision|rotation|commitment|engagement|assignment)\b/i,
  /^\s*in\s+(?:orbit|business|operation)\b/i,
  /^\s*work\s+(?:period|year|week|schedule)\b/i,
  /^\s*if\b/i,
];

/** Inside a sentence, any of these anywhere means none of its numbers are candidate floors. */
const SENTENCE_GUARDS: readonly RegExp[] = [
  /\b(?:residen\w*|reside[ds]?|lived|live in|living in)\b/i,
  /\b(?:alongside|our team (?:has|of|includes)|team of \w+ comes|median tenure)\b/i,
  /^\W*(?:he|she|his|her)\b/i,
  /\bat a ratio of\b/i,
  /\b(?:vacation|paid time off|pto|accru\w*|sabbatical|vest\w*|cliff)\b/i,
  // A counterfactual: `we would require 3-5 years of experience, however ...`.
  /\bwould\s+(?:normally\s+)?(?:require|need)\b.*\b(?:however|but)\b/i,
];

/** Company history: `We leverage more than 17 years of support`, `Our team has over 20 years`. */
const COMPANY_SUBJECT = /^\W*(?:we|we're|we’re|we've|we’ve|our)\b/i;
const COMPANY_TENURE_BEFORE = /\b(?:more than|over|nearly|almost)\s*$/i;

/** A currency amount in the same clause marks a pay band, not a requirement. */
const PAY_BAND_PATTERN = /[$€£¥₹]|\b(?:usd|cad|eur|gbp)\b/i;

/** A requirement stated for a path without a degree, after the mention. */
const SUBSTITUTION_AFTER =
  /\b(?:substitut\w*|in lieu of|in place of|may count|(?:would|will|is|are) also be acceptable|(?:is|are) also acceptable|equivalent to (?:a|an|the)\b[^,;]{0,40}?\b(?:degree|bachelor\S*|master\S*|diploma))/i;
/**
 * A bachelor-level or unnamed degree, for spotting years offered instead of one:
 * `Bachelor's degree or 5 years`. A Master's or PhD offered instead of years is the reverse
 * swap, so it does not count.
 */
const BASE_DEGREE =
  /\b(?:degree|diploma|bachelor\S*|baccalaureate|ged|associate'?s|b\.?s|b\.?a)\b/i;
const ADVANCED_DEGREE = /\b(?:master\S*|ph\.?\s?d\.?|doctor\S*|advanced|graduate)\s*(?:degree)?/gi;
/** An `or` that swaps a degree for years, or years for a degree. */
const DEGREE_SWAP_BREAK = new RegExp(
  `\\bor\\b[\\s(]*(?:(?:an?|the|a minimum of|minimum(?: of)?|min\\.?|at least)\\s+)*(?=\\d|(?:${WORD})\\b|bachelor|associate|b\\.?s\\b|b\\.?a\\b|degree|high school|ged)`,
  "gi",
);
/** A requirement stated for a path without a degree, before the mention. */
const SUBSTITUTION_BEFORE = /\b(?:in lieu of|instead of|in place of)\b/i;

const PREFERRED_BEFORE =
  /\b(?:preferred|preferably|preference|ideally|bonus|nice to have|desired|desirable|plus\s*:)\b/i;
const PREFERRED_AFTER =
  /\b(?:preferred|preferable|desired|desirable|a (?:big |strong |huge )?plus|nice to have|a bonus|advantageous|beneficial)\b/i;
/** `2+ years for Level 5 and 3-5+ years for Level 6 are preferred`: one cue for every mention. */
const PREFERRED_PLURAL = /\bare\s+(?:strongly\s+)?(?:preferred|desired|a plus)\b/i;
const PREFERRED_SENTENCE_START =
  /^\W*(?:ideally|preferably|preferred|bonus|nice to have|plus|desired|even better)\b/i;

/**
 * A sub-requirement of an earlier mention: `10+ years, including 3+ years as a lead` or
 * `3 years' experience with 1 year of leadership`.
 */
const NESTED_BEFORE =
  /\b(?:including|incl\.?|of which|of those|of these|which includes)\b|\bto include\s+(?:(?:at least|a minimum of|minimum(?: of)?|over|more than)\s+)?$|^[\s'’]*(?:of\s+)?(?:[\w-]+\s+){0,2}?experience\s+with\s+(?:at least\s+)?$/i;
const NESTED_AFTER = /^\s*(?:of which|of those|of these)\b/i;

/** `or 5+ years` and `or a Master's degree`: the sentence lists alternatives. */
const DISJUNCTION_PATTERN = new RegExp(
  `\\bor\\b[\\s(]*(?:(?:an?|the|with|a minimum of|minimum|min\\.?|at least|relevant|equivalent)\\s+)*(?:\\d|(?:${WORD})\\b|ph\\.?\\s?d|doctor|master|bachelor|baccalaureate|associate|high school|hs\\b|advanced degree|b\\.?s\\b|m\\.?s\\b|b\\.?a\\b|m\\.?a\\b)`,
  "i",
);
const SLASH_ALTERNATIVE = /^\s*(?:\([^()]*\))?\s*\/\s*$/;
/** `(2-4 years considered for exceptional candidates)`, `(4 years with a M.S. degree)`. */
const CONSIDERED_ALTERNATIVE =
  /\b(?:consider\w*|exceptional)\b|\bwith\s+(?:an?\s+)?(?:master|m\.s\.?|ms\b|ph\.?\s?d|doctor|advanced|graduate)/i;

type Section = "required" | "preferred" | "ignored";

/** Headings that change how the lines below them count. Any other heading means required. */
const SECTION_HEADINGS: ReadonlyArray<{ pattern: RegExp; section: Section }> = [
  {
    pattern:
      /\b(?:preferred|nice[\s-]to[\s-]haves?|bonus|pluses|desired|desirable|good to have|great to have|even better|extra credit|a plus|would be (?:a )?(?:plus|great|nice)|stand out|set you apart|ideally)\b/i,
    section: "preferred",
  },
  {
    pattern:
      /\b(?:who you(?:'|’)?ll work with|who you will work with|meet (?:the|some of the|our) team|benefits|perks|what we offer|success looks like|30[\s/-]+60[\s/-]+90|(?:in )?(?:your )?first (?:30|60|90) days)\b/i,
    section: "ignored",
  },
];

/** Every mention names a unit, so a line without one is skipped before any other pattern runs. */
const UNIT_HINT = /yr|year|month|mos\b/i;

const BULLET_PATTERN = /^\s*(?:[-•·*●▪◦–—>]|\d+[.)]\s)/;
const ABBREVIATIONS = new Set([
  "sr",
  "jr",
  "mr",
  "ms",
  "mrs",
  "dr",
  "e.g",
  "i.e",
  "etc",
  "vs",
  "inc",
  "no",
  "approx",
  "min",
  "max",
  "yr",
  "yrs",
  "st",
  "dept",
  "incl",
]);

interface Mention {
  start: number;
  end: number;
  years: number;
  /** Counts only when the sentence lists alternatives. */
  branchOnly: boolean;
}

function numberValue(token: string): number {
  const [head = "", paren] = token.toLowerCase().split("(");
  const trimmedHead = head.trim();
  const headValue = NUMBER_WORDS[trimmedHead] ?? Number.parseFloat(trimmedHead);
  if (paren === undefined) return headValue;
  const parenValue = Number.parseFloat(paren);
  // `three (5) years`: when the word and the digit disagree, the smaller one is the floor.
  return Number.isFinite(parenValue) ? Math.min(headValue, parenValue) : headValue;
}

function findMentions(sentence: string): Mention[] {
  const mentions: Mention[] = [];
  for (const match of sentence.matchAll(MENTION_PATTERN)) {
    const groups = match.groups ?? {};
    const a = numberValue(groups.a ?? "");
    const lower = groups.c === undefined ? a : Math.min(a, numberValue(groups.c));
    const inMonths = (groups.aunit ?? groups.unit ?? "").startsWith("mo");
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (groups.hyphen !== undefined && !hyphenatedExperience(sentence.slice(end))) continue;
    mentions.push({ start, end, years: inMonths ? lower / 12 : lower, branchOnly: false });
  }
  for (const pattern of [LABEL_PATTERN, A_YEAR_PATTERN, BAND_LIST_PATTERN]) {
    for (const match of sentence.matchAll(pattern)) {
      const value = match.groups?.a ?? "";
      const end = (match.index ?? 0) + match[0].length;
      const start = (match.index ?? 0) + match[0].lastIndexOf(value);
      mentions.push({
        start,
        end,
        years: value === "a" ? 1 : numberValue(value),
        branchOnly: false,
      });
    }
  }
  for (const { pattern, years } of BRANCH_PATTERNS) {
    for (const match of sentence.matchAll(pattern)) {
      const start = match.index ?? 0;
      const value = years ?? numberValue(match.groups?.a ?? "");
      if (!mentions.some((mention) => mention.start <= start && start < mention.end)) {
        mentions.push({ start, end: start + match[0].length, years: value, branchOnly: true });
      }
    }
  }
  return mentions.sort((left, right) => left.start - right.start);
}

/** `2-year full-time work experience` counts; `4-year degree` and `1-year cliff` do not. */
function hyphenatedExperience(after: string): boolean {
  return (
    /\bexperience\b/i.test(after.slice(0, 80)) && !AFTER_GUARDS.some((guard) => guard.test(after))
  );
}

/** The text of the clause around a mention, bounded by commas and semicolons. */
function clauseAround(sentence: string, mention: Mention): string {
  let from = mention.start;
  while (from > 0 && !/[,;]/.test(sentence[from - 1] ?? "")) from -= 1;
  let to = mention.end;
  while (to < sentence.length && !/[,;]/.test(sentence[to] ?? "")) to += 1;
  return sentence.slice(from, to);
}

function textSince(sentence: string, from: number, start: number, delimiters: RegExp): string {
  let index = start;
  while (index > from && !delimiters.test(sentence[index - 1] ?? "")) index -= 1;
  return sentence.slice(index, start);
}

/** A number that starts the next requirement, even without a unit: `5+ preferred`. */
const NEXT_NUMBER = /^\d+(?:\.\d+)?\s*(?:\+|[-–]|years?\b|yrs?\b)/i;

/**
 * The words that qualify a mention: from its end to the next requirement, a semicolon, or the
 * close of its parenthetical. Parentheticals on the way are skipped, so `(Java 17+ preferred)`
 * never marks the years before it preferred.
 */
function qualifierAfter(sentence: string, end: number, limit: number): string {
  let to = end;
  while (to < limit) {
    const char = sentence[to] ?? "";
    if (char === ";" || char === ")") break;
    if (char === "(") {
      const close = sentence.indexOf(")", to);
      if (close === -1 || close >= limit) break;
      to = close + 1;
      continue;
    }
    if (/[\s,]/.test(sentence[to - 1] ?? "") && NEXT_NUMBER.test(sentence.slice(to))) break;
    to += 1;
  }
  return sentence.slice(end, to).replace(/\([^()]*\)/g, " ");
}

interface Gate {
  years: number;
  at: number;
  branchOnly: boolean;
  considered: boolean;
}

/** The floor one mention sets, or null when a guard says it is not the candidate's floor. */
function gateFor(sentence: string, mentions: readonly Mention[], index: number): Gate | null {
  const mention = mentions[index];
  if (!mention || mention.years > MAX_PLAUSIBLE_YEARS) return null;
  const previous = mentions[index - 1];
  const next = mentions[index + 1];
  const before = sentence.slice(Math.max(0, mention.start - 60), mention.start);
  const after = sentence.slice(mention.end);
  const qualifier = qualifierAfter(sentence, mention.end, next?.start ?? sentence.length);
  const semicolon = sentence.indexOf(";", mention.end);
  const restOfClause = sentence.slice(mention.end, semicolon === -1 ? undefined : semicolon);

  if (!mention.branchOnly) {
    if (UPPER_BOUND_BEFORE.test(before) && !UPPER_BOUND_NEGATED.test(sentence)) return null;
    if (BEFORE_GUARDS.some((guard) => guard.test(before))) return null;
    if (AFTER_GUARDS.some((guard) => guard.test(after))) return null;
    if (COMPANY_SUBJECT.test(sentence) && COMPANY_TENURE_BEFORE.test(before)) return null;
  }
  if (PAY_BAND_PATTERN.test(clauseAround(sentence, mention))) return null;
  if (SUBSTITUTION_AFTER.test(qualifier)) return null;
  if (SUBSTITUTION_BEFORE.test(textSince(sentence, previous?.end ?? 0, mention.start, /;/))) {
    return null;
  }
  if (PREFERRED_BEFORE.test(textSince(sentence, 0, mention.start, /[,;()]/))) return null;
  if (PREFERRED_AFTER.test(qualifier) || PREFERRED_PLURAL.test(restOfClause)) return null;

  // A sub-requirement of an earlier mention never sets the floor on its own.
  const sincePrevious = previous ? sentence.slice(previous.end, mention.start) : "";
  if ((previous && NESTED_BEFORE.test(sincePrevious)) || NESTED_AFTER.test(after)) return null;

  return {
    years: mention.years,
    at: mention.start,
    branchOnly: mention.branchOnly,
    considered: CONSIDERED_ALTERNATIVE.test(qualifier),
  };
}

/** Positions of each `or` outside parentheses that swaps a degree for years. */
function disjunctionBreaks(sentence: string): number[] {
  const breaks: number[] = [];
  for (const match of sentence.matchAll(DEGREE_SWAP_BREAK)) {
    const index = match.index ?? 0;
    const prefix = sentence.slice(0, index);
    const depth = (prefix.match(/\(/g)?.length ?? 0) - (prefix.match(/\)/g)?.length ?? 0);
    if (depth <= 0) breaks.push(index);
  }
  return breaks;
}

/**
 * Mentions offered instead of a degree, `Bachelor's degree or 5 years of experience` or
 * `3+ years of experience, or a Bachelor's degree`. They only apply to candidates without a
 * degree, so they never set the floor.
 */
function degreeAlternativeStarts(sentence: string, mentions: readonly Mention[]): Set<number> {
  const breaks = disjunctionBreaks(sentence);
  const ignored = new Set<number>();
  if (breaks.length === 0) return ignored;
  const bounds = [0, ...breaks, sentence.length];
  const segments = bounds.slice(0, -1).map((from, i) => {
    const to = bounds[i + 1] ?? sentence.length;
    const inside = mentions.filter((m) => !m.branchOnly && m.start >= from && m.start < to);
    return {
      inside,
      degree: BASE_DEGREE.test(sentence.slice(from, to).replace(ADVANCED_DEGREE, " ")),
    };
  });
  segments.forEach((segment, i) => {
    if (segment.degree || segment.inside.length === 0) return;
    const degreeOnly = (other: (typeof segments)[number] | undefined) =>
      other?.degree === true && other.inside.length === 0;
    if (degreeOnly(segments[i - 1]) || degreeOnly(segments[i + 1])) {
      for (const mention of segment.inside) ignored.add(mention.start);
    }
  });
  return ignored;
}

/** True when two degree levels sit on either side of a requirement. */
function hasDegreeBranches(sentence: string, mentions: readonly Mention[]): boolean {
  const degrees: Array<{ index: number; level: string }> = [];
  for (const { level, pattern } of DEGREE_LEVELS) {
    for (const match of sentence.matchAll(pattern))
      degrees.push({ index: match.index ?? 0, level });
  }
  return degrees.some((left) =>
    degrees.some(
      (right) =>
        left.index < right.index &&
        left.level !== right.level &&
        mentions.some((mention) => mention.start > left.index && mention.start < right.index),
    ),
  );
}

function listsAlternatives(sentence: string, mentions: readonly Mention[], gates: Gate[]): boolean {
  if (DISJUNCTION_PATTERN.test(sentence) || gates.some((gate) => gate.considered)) return true;
  const slashBetween = mentions.some((right, i) => {
    const left = mentions[i - 1];
    return left !== undefined && SLASH_ALTERNATIVE.test(sentence.slice(left.end, right.start));
  });
  return slashBetween || hasDegreeBranches(sentence, mentions);
}

/** The years one sentence requires, or null when it states no candidate floor. */
function sentenceRequirement(sentence: string, inAlternativeChain = false): Gate | null {
  if (SENTENCE_GUARDS.some((guard) => guard.test(sentence))) return null;
  if (PREFERRED_SENTENCE_START.test(sentence)) return null;
  const mentions = findMentions(sentence);
  const insteadOfDegree = degreeAlternativeStarts(sentence, mentions);
  const gates = mentions
    .map((_, index) => gateFor(sentence, mentions, index))
    .filter((gate): gate is Gate => gate !== null && !insteadOfDegree.has(gate.at));
  const alternatives = listsAlternatives(sentence, mentions, gates);
  const allowBranch = alternatives || inAlternativeChain;
  // Alternatives take the easiest path. Requirements joined by `and` must all hold.
  let best: Gate | null = null;
  for (const gate of gates) {
    if (gate.branchOnly && !allowBranch) continue;
    if (best === null || (alternatives ? gate.years < best.years : gate.years > best.years)) {
      best = gate;
    }
  }
  return best;
}

/** Undoes markup and spacing quirks that hide a number: `8&#43;years`, `[6] years`, `2 -\u200b 6`. */
function normalizeLine(line: string): string {
  return line
    .replace(/\u200b|\u200c|\u200d|\ufeff/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[\u2010-\u2012\u2212]/g, "-")
    .replace(/&#43;|&plus;/gi, "+")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/=+/g, " ")
    .replace(/\[\s*(\d+(?:\.\d+)?\s*\+?)\s*\]/g, "$1")
    .replace(
      /(\d\+?)\s*\(\s*(?:preferred|ideally|ideal|pref\.?)\b[^)]*\)\s*(?=(?:years?|yrs?)\b)/gi,
      "$1 ",
    )
    .replace(/([a-z])(\d+\+?\s*(?:years?|yrs?)\b)/gi, "$1 $2");
}

function splitSentences(line: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  for (const match of line.matchAll(/[.!?]+\s+(?=[A-Z0-9•\-*(])/g)) {
    const index = match.index ?? 0;
    const word =
      line
        .slice(start, index)
        .match(/([\w.]+)$/)?.[1]
        ?.toLowerCase() ?? "";
    if (
      (start === 0 && /^\s*\d+$/.test(line.slice(0, index))) ||
      ABBREVIATIONS.has(word) ||
      /^(?:[a-z]\.)+[a-z]?$/.test(word) ||
      /^[a-z]$/.test(word)
    ) {
      continue;
    }
    sentences.push(line.slice(start, index + 1));
    start = index + match[0].length;
  }
  sentences.push(line.slice(start));
  return sentences.map((sentence) => sentence.trim()).filter((sentence) => sentence.length > 0);
}

/** The section a heading line starts, or null when the line is content, not a heading. */
function headingSection(line: string): Section | null {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.length > 80 || BULLET_PATTERN.test(trimmed)) return null;
  if (/[.!?]$/.test(trimmed) || (UNIT_HINT.test(trimmed) && findMentions(trimmed).length > 0)) {
    return null;
  }
  for (const { pattern, section } of SECTION_HEADINGS) {
    if (pattern.test(trimmed)) return section;
  }
  if (
    ALTERNATIVE_LINE.test(trimmed) ||
    TRAILING_ALTERNATIVE.test(trimmed) ||
    BASE_DEGREE.test(trimmed) ||
    ZERO_EXPERIENCE_HINT.test(trimmed)
  ) {
    return null;
  }
  return "required";
}

function evidenceFor(sentence: string, at: number): string {
  const text = sentence.replace(BULLET_PATTERN, "").trim();
  if (text.length <= EVIDENCE_LENGTH) return text;
  const offset = Math.max(0, at - (sentence.length - text.length) - 60);
  const slice = text.slice(offset, offset + EVIDENCE_LENGTH).trim();
  return `${offset > 0 ? "…" : ""}${slice}${offset + EVIDENCE_LENGTH < text.length ? "…" : ""}`;
}

/** A line that opens with `OR` or `Alternatively` offers an alternative to the line before it. */
const ALTERNATIVE_LINE = /^\W*(?:or|alternatively)\b/i;
/** A standalone `OR` or `Alternatively` line connecting adjacent alternative branches. */
const STANDALONE_ALTERNATIVE = /^\W*(?:or|alternatively)\W*$/i;
/**
 * A line ending with a disjunction (`; or`, `, or`, `experience OR`), excluding `, OR` after a
 * capitalized city name like `Beaverton, OR`.
 */
const TRAILING_ALTERNATIVE =
  /(?:;\s*(?:or|OR|Or)|,\s*or|(?:^|\s)[a-z]{2,},\s*OR|[\w)"”]\s+(?:or|OR))\s*,?\s*$/;
/** Matches `with no ... experience` / `without ... experience` without needing a years unit. */
const ZERO_EXPERIENCE_HINT =
  /\b(?:with|and)\s+(?:no|zero|0)\s+(?:(?:prior|previous|additional|relevant|related|professional|work|industry)\s+){0,3}experience\b|\bwithout\s+(?:(?:prior|previous|additional|relevant|professional)\s+)?experience\b/i;
/** A bare lowercase `or` with no punctuation before it can be a wrapped phrase (`Math or\nrelated`). */
const BARE_LOWERCASE_OR_END = /[^\s,;]\s+or\s*$/;
/** Any standalone experience-unit word, excluding degree durations like `4-year` or `four-year`. */
const EXPERIENCE_UNIT_WORD = /\b(?:years?|yrs?|months?|mos)\b/i;

interface LineEntry {
  requirement: ExperienceRequirement | null;
  degreeOnly: boolean;
}

function isBaseDegreeOnly(text: string, hasRequirement: boolean): boolean {
  if (hasRequirement) return false;
  if (SUBSTITUTION_AFTER.test(text) || SUBSTITUTION_BEFORE.test(text)) return false;
  const withoutDegreeLength = text.replace(/\b(?:\d+|two|three|four)\s*-\s*year\b/gi, " ");
  if (EXPERIENCE_UNIT_WORD.test(withoutDegreeLength)) return false;
  return BASE_DEGREE.test(text.replace(ADVANCED_DEGREE, " "));
}

function sentenceToRequirement(
  sentence: string,
  inAlternativeChain: boolean,
): ExperienceRequirement | null {
  if (!UNIT_HINT.test(sentence) && !(inAlternativeChain && ZERO_EXPERIENCE_HINT.test(sentence))) {
    return null;
  }
  const gate = sentenceRequirement(sentence, inAlternativeChain);
  return gate ? { minYears: gate.years, evidence: evidenceFor(sentence, gate.at) } : null;
}

function maxRequirement(
  sentences: readonly string[],
  inAlternativeChain: boolean,
): ExperienceRequirement | null {
  let best: ExperienceRequirement | null = null;
  for (const sentence of sentences) {
    const requirement = sentenceToRequirement(sentence, inAlternativeChain);
    if (requirement && (best === null || requirement.minYears > best.minYears)) {
      best = requirement;
    }
  }
  return best;
}

/**
 * The years of experience a description requires, or null when it states none. Inside one
 * sentence, and across lines connected by `OR` / `Alternatively` or a trailing `or`, alternatives
 * take the minimum. Across other sentences and bullets, the maximum holds.
 */
export function parseExperienceRequirement(description: string): ExperienceRequirement | null {
  let section: Section = "required";
  let pendingAlternative: "explicit" | "soft" | null = null;
  const entries: LineEntry[] = [];
  for (const rawLine of description.split(/\r?\n/)) {
    const line = normalizeLine(rawLine);
    if (line.trim().length === 0) continue;
    if (STANDALONE_ALTERNATIVE.test(line)) {
      if (section === "required" && entries.length > 0) pendingAlternative = "explicit";
      continue;
    }
    const heading = headingSection(line);
    if (heading !== null) {
      section = heading;
      pendingAlternative = null;
      entries.push({ requirement: null, degreeOnly: false });
      continue;
    }
    if (section !== "required") {
      pendingAlternative = null;
      entries.push({ requirement: null, degreeOnly: false });
      continue;
    }

    const wrappedContinuation =
      pendingAlternative === "soft" && /^[a-z]/.test(line.trim()) && !ALTERNATIVE_LINE.test(line);
    const isAlternative =
      ALTERNATIVE_LINE.test(line) || (pendingAlternative !== null && !wrappedContinuation);
    const endsWithAlternative = TRAILING_ALTERNATIVE.test(line);
    pendingAlternative = endsWithAlternative
      ? BARE_LOWERCASE_OR_END.test(line)
        ? "soft"
        : "explicit"
      : null;

    const inAlternativeChain = isAlternative || endsWithAlternative;
    const sentences = splitSentences(line);
    const firstSentence = sentences[0] ?? "";
    const firstReq = sentenceToRequirement(firstSentence, inAlternativeChain);
    const firstDegreeOnly = isBaseDegreeOnly(firstSentence, firstReq !== null);

    const previous = entries.at(-1);
    const canMergeWithPrevious =
      isAlternative &&
      previous !== undefined &&
      (previous.requirement !== null || previous.degreeOnly);

    if (canMergeWithPrevious && firstReq === null && !firstDegreeOnly) {
      // First sentence of the alternative stated no floor (e.g. "equivalent combination");
      // keep the prior branch and evaluate any follow-on sentences as normal requirements.
      const restReq = maxRequirement(sentences.slice(1), false);
      if (restReq !== null) entries.push({ requirement: restReq, degreeOnly: false });
      continue;
    }

    const lineReq =
      firstReq !== null || sentences.length > 1
        ? maxRequirement(sentences, inAlternativeChain)
        : null;
    const degreeOnly = lineReq === null && firstDegreeOnly;

    if (canMergeWithPrevious) {
      if (previous.degreeOnly || degreeOnly) {
        entries[entries.length - 1] = { requirement: null, degreeOnly: true };
      } else if (previous.requirement !== null && lineReq !== null) {
        entries[entries.length - 1] = {
          requirement:
            lineReq.minYears < previous.requirement.minYears ? lineReq : previous.requirement,
          degreeOnly: false,
        };
      }
    } else {
      entries.push({ requirement: lineReq, degreeOnly });
    }
  }
  let best: ExperienceRequirement | null = null;
  for (const { requirement } of entries) {
    if (requirement && (best === null || requirement.minYears > best.minYears)) best = requirement;
  }
  return best;
}

/** What a posting row stores about its experience requirement. */
export interface PostingExperience {
  requiredExperienceYears: number | null;
  requiredExperienceEvidence: string | null;
  experienceParserVersion: string;
}

/** Parses a description into the columns a posting row stores, stamped with this parser version. */
export function postingExperience(description: string): PostingExperience {
  const requirement = parseExperienceRequirement(description);
  return {
    requiredExperienceYears: requirement?.minYears ?? null,
    requiredExperienceEvidence: requirement?.evidence ?? null,
    experienceParserVersion: EXPERIENCE_PARSER_VERSION,
  };
}
