/**
 * Deterministic match scoring for findings. No model call: skills come from the Freehire
 * dictionary, relevance from SQLite FTS5 BM25, and the rest from the posting's own fields.
 */
import {
  type FindingMatch,
  type ResumeDocument,
  type ResumeScoreComparison,
  type SkillTag,
  extractResumePlainText,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, SqliteDatabase } from "../db/client.js";
import { getPostingDescriptions } from "../db/posting-storage.js";
import { candidateProfiles, jobPostings, knowledgeDocs } from "../db/schema.js";
import {
  SKILL_TAGGER_VERSION,
  canonicalizeSkill,
  isCompetency,
  parseSkills,
  skillLabel,
} from "./tagger.js";

/** The most points each signal can add. They sum to 100. */
export const MATCH_WEIGHTS = { skills: 40, relevance: 25, title: 20, freshness: 15 } as const;
/** A posting naming fewer skills than this earns proportionally less skill credit. */
const FULL_EVIDENCE_SKILLS = 5;
/** Title matches count three times a description match in BM25. `posting_id` is unindexed. */
const BM25_COLUMN_WEIGHTS = "0.0, 3.0, 1.0";
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const DATE_ONLY_TRUST_WINDOW_MS = 36 * HOUR_MS;
const CANDIDATE_DOC_KINDS = ["base_resume", "story"] as const;

const STOPWORDS = new Set(
  (
    "a an and are as at be been but by can for from has have he her his i if in into is it its " +
    "me my no not of on or our over per she so such than that the their them then they this " +
    "to use used using via was we were will with you your"
  ).split(" "),
);

const SkillTagsJsonSchema = z.array(z.string());

/** What the candidate brings, read once per scoring pass. */
export interface CandidateSignals {
  skills: ReadonlySet<string>;
  targetRoles: readonly string[];
  /** An FTS5 OR query over the candidate's distinct terms, or null with nothing to search. */
  relevanceQuery: string | null;
}

export interface ScoringContext {
  candidate: CandidateSignals;
  relevance: Map<string, number>;
}

interface CachedScoringEntry {
  key: string;
  context: ScoringContext;
}

const scoringCacheByDb = new WeakMap<object, CachedScoringEntry>();

function scoringCacheKey(db: AppDatabase): string | null {
  const sqlite = (db as unknown as { $client?: SqliteDatabase }).$client;
  if (!sqlite) {
    return null;
  }
  const profile = sqlite
    .prepare(
      "SELECT updated_at, LENGTH(target_roles_json) AS rlen, LENGTH(details_json) AS dlen FROM candidate_profiles ORDER BY updated_at DESC, id ASC LIMIT 1",
    )
    .get() as { updated_at: string; rlen: number; dlen: number } | undefined;
  const docs = sqlite
    .prepare(
      "SELECT COUNT(*) AS cnt, COALESCE(MAX(updated_at), '') AS max_u, COALESCE(SUM(LENGTH(content)), 0) AS slen FROM knowledge_docs WHERE kind IN ('base_resume', 'story')",
    )
    .get() as { cnt: number; max_u: string; slen: number };
  const fts = sqlite
    .prepare(
      "SELECT COUNT(*) AS cnt, COALESCE(MAX(id), 0) AS max_id, COALESCE(SUM(id), 0) AS sum_id FROM job_postings_fts_docsize",
    )
    .get() as { cnt: number; max_id: number; sum_id: number };
  const ftsData = sqlite
    .prepare("SELECT COALESCE(MAX(id), 0) AS max_block FROM job_postings_fts_data")
    .get() as { max_block: number };
  const profilePart = profile ? `${profile.updated_at}:${profile.rlen}:${profile.dlen}` : "none";
  return `${profilePart}|${docs.cnt}:${docs.max_u}:${docs.slen}|${fts.cnt}:${fts.max_id}:${fts.sum_id}:${ftsData.max_block}`;
}

export function getCachedScoringContext(db: AppDatabase): ScoringContext {
  const sqlite = (db as unknown as { $client?: SqliteDatabase }).$client;
  const cacheTarget: object = sqlite ?? db;
  const key = scoringCacheKey(db);
  if (key !== null) {
    const cached = scoringCacheByDb.get(cacheTarget);
    if (cached && cached.key === key) {
      return cached.context;
    }
  }
  const candidate = readCandidateSignals(db);
  const context: ScoringContext = {
    candidate,
    relevance: readRelevancePercentiles(db, candidate.relevanceQuery),
  };
  if (key !== null) {
    scoringCacheByDb.set(cacheTarget, { key, context });
  }
  return context;
}

export function optimizePostingFtsIfFragmented(sqlite: SqliteDatabase): boolean {
  const rowCount =
    (
      sqlite.prepare("SELECT COUNT(*) AS cnt FROM job_postings_fts_docsize").get() as
        | { cnt: number }
        | undefined
    )?.cnt ?? 0;
  const blockCount =
    (
      sqlite.prepare("SELECT COUNT(*) AS cnt FROM job_postings_fts_data").get() as
        | { cnt: number }
        | undefined
    )?.cnt ?? 0;
  const segmentCount =
    (
      sqlite.prepare("SELECT COUNT(DISTINCT segid) AS cnt FROM job_postings_fts_idx").get() as
        | { cnt: number }
        | undefined
    )?.cnt ?? 0;
  if (segmentCount <= 4 && blockCount <= Math.max(256, rowCount * 3)) {
    return false;
  }
  sqlite.exec("INSERT INTO job_postings_fts(job_postings_fts) VALUES('optimize')");
  return true;
}

/** Tags a posting's title and body against the dictionary. */
export function tagPostingSkills(posting: { title: string; description: string }): string[] {
  return parseSkills(`${posting.title}\n${posting.description}`);
}

export function parseSkillTagsJson(value: string | null): string[] {
  return value === null ? [] : SkillTagsJsonSchema.parse(JSON.parse(value));
}

/**
 * Tags every passed posting whose tags are missing or came from another tagger version.
 * Safe to call on every start: a fully tagged database does one indexed read and no writes.
 */
export function tagPendingPostings(db: AppDatabase): number {
  const pending = db
    .select({
      id: jobPostings.id,
      title: jobPostings.title,
    })
    .from(jobPostings)
    .where(
      and(
        eq(jobPostings.filterVerdict, "passed"),
        or(
          isNull(jobPostings.skillTagsVersion),
          ne(jobPostings.skillTagsVersion, SKILL_TAGGER_VERSION),
        ),
      ),
    )
    .all();
  if (pending.length === 0) return 0;
  const descriptions = getPostingDescriptions(
    db,
    pending.map((posting) => posting.id),
  );
  db.transaction((tx) => {
    for (const posting of pending) {
      const description = descriptions.get(posting.id) ?? "";
      tx.update(jobPostings)
        .set({
          skillTagsJson: JSON.stringify(tagPostingSkills({ title: posting.title, description })),
          skillTagsVersion: SKILL_TAGGER_VERSION,
        })
        .where(eq(jobPostings.id, posting.id))
        .run();
    }
  });
  return pending.length;
}

const ProfileDetailsSkillsSchema = z.object({ skills: z.array(z.string()).default([]) });

function relevanceQuery(texts: readonly string[]): string | null {
  const terms = new Set<string>();
  for (const text of texts) {
    for (const token of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
      if (token.length > 1 && !STOPWORDS.has(token) && !/^\d+$/.test(token)) terms.add(token);
    }
  }
  if (terms.size === 0) return null;
  return [...terms].map((term) => `"${term}"`).join(" OR ");
}

/** Reads the profile skills, target roles, base résumé, and stories that scoring compares to. */
export function readCandidateSignals(db: AppDatabase): CandidateSignals {
  const profile = db
    .select({
      targetRolesJson: candidateProfiles.targetRolesJson,
      detailsJson: candidateProfiles.detailsJson,
    })
    .from(candidateProfiles)
    .get();
  const targetRoles = profile ? z.array(z.string()).parse(JSON.parse(profile.targetRolesJson)) : [];
  const listed = profile
    ? ProfileDetailsSkillsSchema.parse(JSON.parse(profile.detailsJson)).skills
    : [];
  const docs = db
    .select({ content: knowledgeDocs.content })
    .from(knowledgeDocs)
    .where(inArray(knowledgeDocs.kind, [...CANDIDATE_DOC_KINDS]))
    .all()
    .map((doc) => {
      const parsed = tryParseResumeDocumentJson(doc.content);
      return parsed ? extractResumePlainText(parsed) : doc.content;
    });

  const skills = new Set<string>();
  for (const entry of listed) {
    const canonical = canonicalizeSkill(entry);
    if (canonical !== null) skills.add(canonical);
    for (const tag of parseSkills(entry, { skillList: true, resumeAcronyms: true }))
      skills.add(tag);
  }
  for (const doc of docs) {
    for (const tag of parseSkills(doc, { resumeAcronyms: true })) skills.add(tag);
  }

  return {
    skills,
    targetRoles,
    relevanceQuery: relevanceQuery([...listed, ...targetRoles, ...docs]),
  };
}

/**
 * Each passed posting's relevance percentile against the candidate query, from 0 to 1.
 * The best BM25 hit is 1. A posting the query misses is absent and counts as 0.
 */
export function readRelevancePercentiles(
  db: AppDatabase,
  query: string | null,
): Map<string, number> {
  const percentiles = new Map<string, number>();
  if (query === null) return percentiles;
  const rows = db.all<{ postingId: string; score: number }>(
    sql`SELECT posting_id AS postingId, bm25(job_postings_fts, ${sql.raw(BM25_COLUMN_WEIGHTS)}) AS score
        FROM job_postings_fts WHERE job_postings_fts MATCH ${query} ORDER BY score ASC`,
  );
  rows.forEach((row, index) => {
    percentiles.set(row.postingId, rows.length === 1 ? 1 : 1 - index / (rows.length - 1));
  });
  return percentiles;
}

function normalizeTitle(value: string): string[] {
  return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** 1 when the title contains a target role verbatim, else the best share of a role's words. */
export function titleExactness(title: string, targetRoles: readonly string[]): number {
  const titleWords = normalizeTitle(title);
  const padded = ` ${titleWords.join(" ")} `;
  const titleSet = new Set(titleWords);
  let best = 0;
  for (const role of targetRoles) {
    const roleWords = normalizeTitle(role);
    if (roleWords.length === 0) continue;
    if (padded.includes(` ${roleWords.join(" ")} `)) return 1;
    best = Math.max(best, roleWords.filter((word) => titleSet.has(word)).length / roleWords.length);
  }
  return best;
}

function toSkillTags(slugs: readonly string[]): SkillTag[] {
  return slugs.map((slug) => ({ slug, label: skillLabel(slug) }));
}

function companySlug(company: string): string {
  return (company.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join("-");
}

const roundPoints = (value: number) => Math.round(value * 10) / 10;

/**
 * Computes when a posting actually went live without penalizing date-only ATS timestamps.
 * Sources that emit midnight-UTC dates (`T00:00:00.000Z`) discovered the same day use
 * `discoveredAt` so a role posted at 2pm ET and caught at 2:02pm ET keeps 0–2h freshness.
 */
export function effectiveLiveAtMs(publishedAt: string | null, discoveredAt: string): number {
  const discoveredMs = Date.parse(discoveredAt);
  if (publishedAt === null) {
    return discoveredMs;
  }
  const publishedMs = Date.parse(publishedAt);
  if (!Number.isFinite(publishedMs)) {
    return discoveredMs;
  }
  const isMidnightUtc = publishedMs % DAY_MS === 0;
  if (
    isMidnightUtc &&
    Number.isFinite(discoveredMs) &&
    discoveredMs >= publishedMs &&
    discoveredMs - publishedMs < DATE_ONLY_TRUST_WINDOW_MS
  ) {
    return discoveredMs;
  }
  return publishedMs;
}

/**
 * Hourly sniper freshness curve:
 * - 0–2h: 1.00 (15.0 pts)
 * - 2–6h: 1.00 -> 0.80
 * - 6–24h: 0.80 -> 0.55
 * - 24–48h: 0.55 -> 0.25
 * - 48–72h: 0.25 -> 0.10
 * - >72h: halves every 24h
 */
export function freshnessShare(ageHours: number): number {
  if (ageHours <= 2) return 1;
  if (ageHours <= 6) return 1 - ((ageHours - 2) / 4) * 0.2;
  if (ageHours <= 24) return 0.8 - ((ageHours - 6) / 18) * 0.25;
  if (ageHours <= 48) return 0.55 - ((ageHours - 24) / 24) * 0.3;
  if (ageHours <= 72) return 0.25 - ((ageHours - 48) / 24) * 0.15;
  return 0.1 * 0.5 ** ((ageHours - 72) / 24);
}

/** Scores one finding from 0 to 100 against the candidate. */
export function scoreFinding(input: {
  company: string;
  title: string;
  skillTags: readonly string[];
  relevancePercentile: number;
  publishedAt: string | null;
  discoveredAt: string;
  candidate: CandidateSignals;
  nowMs: number;
}): FindingMatch {
  // A company naming its own product, such as Stripe at Stripe, is not asking for a skill.
  const ownName = companySlug(input.company);
  const required = input.skillTags.filter((slug) => isCompetency(slug) && slug !== ownName);
  const matched = required.filter((slug) => input.candidate.skills.has(slug));
  const missing = required.filter((slug) => !input.candidate.skills.has(slug));
  const coverage = required.length === 0 ? 0 : matched.length / required.length;
  const evidence = Math.min(1, required.length / FULL_EVIDENCE_SKILLS);

  const liveSinceMs = effectiveLiveAtMs(input.publishedAt, input.discoveredAt);
  const ageHours = Math.max(0, (input.nowMs - liveSinceMs) / HOUR_MS);

  const breakdown = {
    skills: roundPoints(MATCH_WEIGHTS.skills * coverage * evidence),
    relevance: roundPoints(MATCH_WEIGHTS.relevance * input.relevancePercentile),
    title: roundPoints(
      MATCH_WEIGHTS.title * titleExactness(input.title, input.candidate.targetRoles),
    ),
    freshness: roundPoints(MATCH_WEIGHTS.freshness * freshnessShare(ageHours)),
  };
  const total = breakdown.skills + breakdown.relevance + breakdown.title + breakdown.freshness;
  return {
    score: Math.min(100, Math.max(0, Math.round(total))),
    breakdown,
    matchedSkills: toSkillTags(matched),
    missingSkills: toSkillTags(missing),
  };
}

function stripLatexToPlainText(latex: string): string {
  return latex
    .replace(/%.*$/gm, " ")
    .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?/g, " ")
    .replace(/[{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function signalsFromResume(
  doc: ResumeDocument | null,
  latexSource: string | null,
  targetRoles: readonly string[],
): CandidateSignals | null {
  const skills = new Set<string>();
  const texts: string[] = [...targetRoles];

  if (doc) {
    const plain = extractResumePlainText(doc);
    texts.push(plain);
    for (const tag of parseSkills(plain, { resumeAcronyms: true })) {
      skills.add(tag);
    }
    for (const group of doc.skills) {
      for (const entry of group.items) {
        texts.push(entry);
        const canonical = canonicalizeSkill(entry);
        if (canonical !== null) skills.add(canonical);
        for (const tag of parseSkills(entry, { skillList: true, resumeAcronyms: true })) {
          skills.add(tag);
        }
      }
    }
  } else if (latexSource && latexSource.trim().length > 0) {
    const plain = stripLatexToPlainText(latexSource);
    texts.push(plain);
    for (const tag of parseSkills(plain, { resumeAcronyms: true })) {
      skills.add(tag);
    }
  } else {
    return null;
  }

  return {
    skills,
    targetRoles,
    relevanceQuery: relevanceQuery(texts),
  };
}

function lookupRelevancePercentile(
  db: AppDatabase,
  query: string | null,
  postingId: string,
  cache?: Map<string, Map<string, number>>,
): number {
  if (query === null) return 0;
  if (!cache) return readRelevancePercentiles(db, query).get(postingId) ?? 0;
  let cached = cache.get(query);
  if (!cached) {
    cached = readRelevancePercentiles(db, query);
    cache.set(query, cached);
  }
  return cached.get(postingId) ?? 0;
}

export function scoreResumeComparison(
  db: AppDatabase,
  input: {
    postingId: string;
    company: string;
    title: string;
    skillTags: readonly string[];
    publishedAt: string | null;
    discoveredAt: string;
    targetRoles: readonly string[];
    baseResumeDoc: ResumeDocument | null;
    baseLatexSource?: string | null;
    tailoredResumeDoc: ResumeDocument | null;
    tailoredLatexSource: string | null;
    nowMs: number;
    relevanceCache?: Map<string, Map<string, number>>;
  },
): ResumeScoreComparison | null {
  const beforeCandidate = signalsFromResume(
    input.baseResumeDoc,
    input.baseLatexSource ?? null,
    input.targetRoles,
  );
  const afterCandidate = signalsFromResume(
    input.tailoredResumeDoc,
    input.tailoredLatexSource,
    input.targetRoles,
  );
  if (!beforeCandidate || !afterCandidate) {
    return null;
  }

  const beforeRelevance = lookupRelevancePercentile(
    db,
    beforeCandidate.relevanceQuery,
    input.postingId,
    input.relevanceCache,
  );
  const afterRelevance = lookupRelevancePercentile(
    db,
    afterCandidate.relevanceQuery,
    input.postingId,
    input.relevanceCache,
  );

  const beforeMatch = scoreFinding({
    company: input.company,
    title: input.title,
    skillTags: input.skillTags,
    relevancePercentile: beforeRelevance,
    publishedAt: input.publishedAt,
    discoveredAt: input.discoveredAt,
    candidate: beforeCandidate,
    nowMs: input.nowMs,
  });
  const afterMatch = scoreFinding({
    company: input.company,
    title: input.title,
    skillTags: input.skillTags,
    relevancePercentile: afterRelevance,
    publishedAt: input.publishedAt,
    discoveredAt: input.discoveredAt,
    candidate: afterCandidate,
    nowMs: input.nowMs,
  });

  return {
    before: beforeMatch.score,
    after: afterMatch.score,
    beforeBreakdown: beforeMatch.breakdown,
    afterBreakdown: afterMatch.breakdown,
  };
}
