/**
 * A TypeScript port of Freehire's `skilltag.Parse` over its curated dictionary.
 *
 * Ported: markup stripping, the case-sensitive acronym pass, the separator-insensitive phrase
 * pass with tech-term boundaries, the word pass, corroboration for ambiguous words, the capital
 * rule for proper-noun words, and the non-corroborating standalone set.
 *
 * Not ported, because they guard non-engineering postings: currency-amount stripping, per-canonical
 * phrase gates, category-scoped acronyms, cased context phrases, language-work titles, and the
 * industrial API mask.
 */
import { type KeywordSpan, KeywordSpanSchema } from "@nightswatch/shared";
import { FREEHIRE_DICTIONARY } from "./freehire-dictionary.js";

/**
 * Identifies the dictionary and this port's rules. A posting tagged under another version is
 * tagged again. Bump the suffix whenever the matching rules below change.
 */
export const SKILL_TAGGER_VERSION = `freehire-${FREEHIRE_DICTIONARY.commit.slice(0, 12)}.1`;

export interface ParseSkillsOptions {
  /** Also resolve the résumé-only acronyms such as RAG. Set for the candidate's own text. */
  resumeAcronyms?: boolean;
  /** The text is a skill list, so proper-noun words need no capital to count. */
  skillList?: boolean;
}

const WORD_RUNE = /[\p{L}\p{N}]/u;
const WORD_TOKEN = /[\p{L}\p{N}]+/gu;
const SEPARATORS = /[-_\s]+/;
const BLOCK_TAG = /<\/?(?:li|p|br|div|ul|ol|tr|td|th|h[1-6])\b[^>]*>/gi;
const HTML_TAG = /<[^>]*>/g;
const URL = /\b(?:https?:\/\/|www\.)\S+/gi;
const NOT_A_SKILL =
  /\baccessibility\s+permissions?\b|\bhelps?\s+teach\s+(?:the\s+)?(?:ai|artificial intelligence)\s+(?:systems?|models?)\b|\bshape\s+how\s+(?:ai|artificial intelligence)\s+learns\b/gi;
const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

const wordAliases = new Map(Object.entries(FREEHIRE_DICTIONARY.wordAliases));
const ambiguousWords = new Set(FREEHIRE_DICTIONARY.ambiguousWords);
const properNounWords = new Set(FREEHIRE_DICTIONARY.properNounWords);
const nonCorroborating = new Set(FREEHIRE_DICTIONARY.nonCorroborating);
const notACompetency = new Set(FREEHIRE_DICTIONARY.notACompetency);
const sharedAcronyms = Object.entries(FREEHIRE_DICTIONARY.sharedAcronyms);
const resumeAcronyms = Object.entries(FREEHIRE_DICTIONARY.resumeAcronyms);

type Boundary = (text: string, start: number, end: number) => boolean;

function unicodeBoundary(text: string, start: number, end: number): boolean {
  if (start > 0 && WORD_RUNE.test(text.charAt(start - 1))) return false;
  return !(end < text.length && WORD_RUNE.test(text.charAt(end)));
}

/** A leading `.` or `-` is not a word start, so `objective-c` never yields a bare `c`. */
function techTermBoundary(text: string, start: number, end: number): boolean {
  if (start > 0) {
    const previous = text.charAt(start - 1);
    if (previous === "." || previous === "-") return false;
  }
  return unicodeBoundary(text, start, end);
}

function containsTerm(text: string, term: string, boundary: Boundary): boolean {
  for (let from = text.indexOf(term); from !== -1; from = text.indexOf(term, from + 1)) {
    if (boundary(text, from, from + term.length)) return true;
  }
  return false;
}

interface PhraseMatcher {
  canonical: string;
  /** Present for a multi-word alias, whose separators match any run of `-`, `_` or space. */
  pattern: RegExp | null;
  /** The single-token alias. Unused when `pattern` is set. */
  token: string;
  /**
   * The alias's letter and digit runs. Each must be a whole word of the text for the alias to
   * match at a word boundary, so a missing run rules the alias out without a scan.
   */
  runs: string[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const phraseMatchers: PhraseMatcher[] = FREEHIRE_DICTIONARY.phraseAliases.map(
  ([alias, canonical]) => {
    const segments = alias.split(SEPARATORS).filter((segment) => segment !== "");
    const runs = alias.match(WORD_TOKEN) ?? [];
    if (segments.length <= 1) return { canonical, pattern: null, token: alias, runs };
    return {
      canonical,
      pattern: new RegExp(segments.map(escapeRegExp).join("[-_\\s]+"), "g"),
      token: alias,
      runs,
    };
  },
);

function phraseMatches(matcher: PhraseMatcher, norm: string, words: Set<string>): boolean {
  for (const run of matcher.runs) if (!words.has(run)) return false;
  if (matcher.pattern === null) return containsTerm(norm, matcher.token, techTermBoundary);
  for (const match of norm.matchAll(matcher.pattern)) {
    if (techTermBoundary(norm, match.index, match.index + match[0].length)) return true;
  }
  return false;
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (entity, body: string) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

/** Drops tags, URLs and skill-shaped phrases that ask for no skill, keeping word boundaries. */
export function stripMarkup(text: string): string {
  const decoded = decodeEntities(text.replace(BLOCK_TAG, "\n").replace(HTML_TAG, " "));
  return decoded.replace(/[<> ]/g, " ").replace(URL, " ").replace(NOT_A_SKILL, " ");
}

function writtenCapitalized(cased: string, word: string): boolean {
  const title = word.charAt(0).toUpperCase() + word.slice(1);
  return (
    containsTerm(cased, title, unicodeBoundary) ||
    containsTerm(cased, word.toUpperCase(), unicodeBoundary)
  );
}

/** Returns the sorted canonical skill slugs Freehire's dictionary finds in `text`. */
export function parseSkills(text: string, options: ParseSkillsOptions = {}): string[] {
  const strong = new Set<string>();
  const weak = new Set<string>();
  // Tagged on their own but never counted as corroboration for an ambiguous word.
  const standalone = new Set<string>();
  const add = (canonical: string) =>
    (nonCorroborating.has(canonical) ? standalone : strong).add(canonical);

  const cased = stripMarkup(text);
  const acronymTiers = options.resumeAcronyms ? [sharedAcronyms, resumeAcronyms] : [sharedAcronyms];
  for (const tier of acronymTiers) {
    for (const [surface, canonical] of tier) {
      if (containsTerm(cased, surface, unicodeBoundary)) add(canonical);
    }
  }

  const norm = cased.toLowerCase().trim();
  const tokens = norm.match(WORD_TOKEN) ?? [];
  const words = new Set(tokens);
  for (const matcher of phraseMatchers) {
    if (phraseMatches(matcher, norm, words)) add(matcher.canonical);
  }

  const lowercaseOnly = new Map<string, boolean>();
  for (const token of tokens) {
    const canonical = wordAliases.get(token);
    if (canonical === undefined) continue;
    if (!ambiguousWords.has(token)) {
      add(canonical);
      continue;
    }
    if (properNounWords.has(token) && !options.skillList) {
      let lower = lowercaseOnly.get(token);
      if (lower === undefined) {
        lower = !writtenCapitalized(cased, token);
        lowercaseOnly.set(token, lower);
      }
      if (lower) continue;
    }
    weak.add(canonical);
  }

  // An ambiguous word survives only beside a strong technical match.
  if (strong.size > 0) for (const canonical of weak) strong.add(canonical);
  for (const canonical of standalone) strong.add(canonical);
  return [...strong].sort();
}

const phraseExact = new Map(
  FREEHIRE_DICTIONARY.phraseAliases.map(([alias, canonical]) => [
    collapseSeparators(alias),
    canonical,
  ]),
);
const resumeCanonicals = new Set(Object.values(FREEHIRE_DICTIONARY.resumeAcronyms));
const jobCanonicals = new Set(
  [
    ...wordAliases.values(),
    ...FREEHIRE_DICTIONARY.phraseAliases.map(([, canonical]) => canonical),
    ...Object.values(FREEHIRE_DICTIONARY.sharedAcronyms),
  ].filter((canonical) => !resumeCanonicals.has(canonical)),
);
const LIST_VENDORS = new Set(["apache", "adobe", "microsoft", "ms"]);
const VERSION = /^[vV]?\d+(\.\d+)*$/;

function collapseSeparators(value: string): string {
  return value.replace(/[-_\s]+/g, " ").trim();
}

/** Drops a list vendor prefix (`Apache Kafka`) or a trailing version (`Python 3`). */
function stripQualifiers(value: string): string | null {
  const words = value.split(/\s+/).filter((word) => word !== "");
  if (words.length < 2) return null;
  if (LIST_VENDORS.has((words[0] as string).toLowerCase())) {
    let product = words.slice(1);
    if (product.length > 1 && VERSION.test(product.at(-1) as string))
      product = product.slice(0, -1);
    if (product.length === 1 && properNounWords.has((product[0] as string).toLowerCase())) {
      return null;
    }
    return words.slice(1).join(" ");
  }
  if (VERSION.test(words.at(-1) as string)) return words.slice(0, -1).join(" ");
  return null;
}

/**
 * Resolves one asserted skill, such as a profile entry, to its canonical. Unlike `parseSkills`,
 * the whole value must name the skill, so `Go` resolves even though prose `go` never would.
 */
export function canonicalizeSkill(value: string): string | null {
  const cased = stripMarkup(value).trim();
  if (cased === "") return null;
  const acronym = FREEHIRE_DICTIONARY.sharedAcronyms[cased];
  if (acronym !== undefined) return acronym;
  for (const [surface, canonical] of resumeAcronyms) {
    if (surface.toLowerCase() === cased.toLowerCase()) return canonical;
  }
  const norm = cased.toLowerCase();
  const resolved = wordAliases.get(norm) ?? phraseExact.get(collapseSeparators(norm));
  if (resolved !== undefined) return resolved;
  if (jobCanonicals.has(norm) || resumeCanonicals.has(norm)) return norm;
  const bare = stripQualifiers(cased);
  return bare === null ? null : canonicalizeSkill(bare);
}

/** Whether a canonical names a property of the job, such as a vendor, rather than a skill. */
export function isCompetency(canonical: string): boolean {
  return !notACompetency.has(canonical);
}

/** The display label for a canonical slug, such as `PostgreSQL` or `Distributed Systems`. */
export function skillLabel(canonical: string): string {
  const curated = FREEHIRE_DICTIONARY.displayNames[canonical];
  if (curated !== undefined) return curated;
  return canonical
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

interface CanonicalSurfaces {
  acronyms: string[];
  phrases: { pattern: RegExp | null; token: string }[];
  words: { token: string; requiresCapital: boolean }[];
}

let surfacesByCanonical: Map<string, CanonicalSurfaces> | null = null;

function getSurfacesByCanonical(): Map<string, CanonicalSurfaces> {
  if (surfacesByCanonical) return surfacesByCanonical;
  const map = new Map<string, CanonicalSurfaces>();
  const ensure = (canonical: string): CanonicalSurfaces => {
    let entry = map.get(canonical);
    if (!entry) {
      entry = { acronyms: [], phrases: [], words: [] };
      map.set(canonical, entry);
    }
    return entry;
  };
  for (const [surface, canonical] of sharedAcronyms) {
    ensure(canonical).acronyms.push(surface);
  }
  for (const matcher of phraseMatchers) {
    ensure(matcher.canonical).phrases.push({
      pattern: matcher.pattern ? new RegExp(matcher.pattern.source, "gi") : null,
      token: matcher.token,
    });
  }
  for (const [token, canonical] of wordAliases) {
    ensure(canonical).words.push({
      token,
      requiresCapital: ambiguousWords.has(token) && properNounWords.has(token),
    });
  }
  surfacesByCanonical = map;
  return map;
}

function maskedUrlRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const match of text.matchAll(URL)) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

function insideRanges(start: number, end: number, ranges: readonly [number, number][]): boolean {
  return ranges.some(([rStart, rEnd]) => start < rEnd && rStart < end);
}

function findFirstMatchInRaw(
  raw: string,
  lower: string,
  surfaces: CanonicalSurfaces,
  urlRanges: readonly [number, number][],
): { startOffset: number; endOffset: number } | null {
  let best: { startOffset: number; endOffset: number } | null = null;
  const consider = (start: number, end: number) => {
    if (end <= start || insideRanges(start, end, urlRanges)) return;
    if (
      !best ||
      start < best.startOffset ||
      (start === best.startOffset && end - start > best.endOffset - best.startOffset)
    ) {
      best = { startOffset: start, endOffset: end };
    }
  };

  for (const surface of surfaces.acronyms) {
    for (let from = raw.indexOf(surface); from !== -1; from = raw.indexOf(surface, from + 1)) {
      const end = from + surface.length;
      if (unicodeBoundary(raw, from, end)) {
        consider(from, end);
        break;
      }
    }
  }

  for (const phrase of surfaces.phrases) {
    if (phrase.pattern === null) {
      for (
        let from = lower.indexOf(phrase.token);
        from !== -1;
        from = lower.indexOf(phrase.token, from + 1)
      ) {
        const end = from + phrase.token.length;
        if (techTermBoundary(lower, from, end)) {
          consider(from, end);
          break;
        }
      }
    } else {
      phrase.pattern.lastIndex = 0;
      for (const match of raw.matchAll(phrase.pattern)) {
        const start = match.index;
        const end = start + match[0].length;
        if (techTermBoundary(raw, start, end)) {
          consider(start, end);
          break;
        }
      }
    }
  }

  for (const word of surfaces.words) {
    for (
      let from = lower.indexOf(word.token);
      from !== -1;
      from = lower.indexOf(word.token, from + 1)
    ) {
      const end = from + word.token.length;
      if (!unicodeBoundary(lower, from, end)) continue;
      if (word.requiresCapital) {
        const rawSlice = raw.slice(from, end);
        if (rawSlice === word.token) continue;
      }
      consider(from, end);
      break;
    }
  }

  return best;
}

/**
 * Locates the first verbatim occurrence of each programmatically matched skill in a raw job
 * description so postings have immediate highlights before LLM keyword extraction runs.
 */
export function locateProgrammaticSkillSpans(
  description: string,
  skillTags?: readonly string[],
): KeywordSpan[] {
  if (description.trim().length === 0) return [];
  const tags =
    skillTags && skillTags.length > 0
      ? skillTags.filter(isCompetency)
      : parseSkills(description).filter(isCompetency);
  if (tags.length === 0) return [];

  const index = getSurfacesByCanonical();
  const lower = description.toLowerCase();
  const urlRanges = maskedUrlRanges(description);

  const candidates: Array<{ startOffset: number; endOffset: number; text: string }> = [];
  for (const slug of tags) {
    const surfaces = index.get(slug);
    if (!surfaces) continue;
    const range = findFirstMatchInRaw(description, lower, surfaces, urlRanges);
    if (!range) continue;
    const text = description.slice(range.startOffset, range.endOffset);
    if (text.length === 0) continue;
    candidates.push({ ...range, text });
  }

  candidates.sort(
    (a, b) =>
      b.endOffset - b.startOffset - (a.endOffset - a.startOffset) || a.startOffset - b.startOffset,
  );
  const selected: typeof candidates = [];
  for (const candidate of candidates) {
    if (
      selected.some(
        (existing) =>
          existing.startOffset < candidate.endOffset && candidate.startOffset < existing.endOffset,
      )
    ) {
      continue;
    }
    selected.push(candidate);
  }
  selected.sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);

  return selected.map((span, idx) =>
    KeywordSpanSchema.parse({
      id: `prog-${idx + 1}`,
      text: span.text,
      kind: "programmatic",
      category: "technology",
      importance: "implied",
      startOffset: span.startOffset,
      endOffset: span.endOffset,
    }),
  );
}
