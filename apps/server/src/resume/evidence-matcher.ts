import crypto from "node:crypto";
import {
  type CandidateEvidenceBank,
  CandidateEvidenceBankSchema,
  type CandidateProfile,
  type EvidenceCard,
  type KnowledgeDoc,
  type ResumeDocument,
  resumeParents,
} from "@nightswatch/shared";
import type { AppDatabase } from "../db/client.js";
import {
  getBaseResumeDocument,
  getCandidateProfile,
  listKnowledgeDocs,
} from "../db/knowledge-repo.js";
import { getCandidateEvidenceBank, saveCandidateEvidenceBank } from "../db/queries.js";
import {
  canonicalizeSkill,
  isCompetency,
  parseSkills,
  skillLabel,
  stripMarkup,
} from "../skills/tagger.js";

export interface MatchEvidenceJobInput {
  company?: string;
  title: string;
  description: string;
  extractedKeywords: string[];
  hardKeywords?: string[];
  dictionarySkills?: string[];
}

export interface RankedEvidenceCard {
  card: EvidenceCard;
  score: number;
  missingMatches: string[];
  hits: string[];
}

export interface EvidenceMatchResult {
  missingSkills: string[];
  presentSkills: string[];
  rankedCards: RankedEvidenceCard[];
  topCards: RankedEvidenceCard[];
}

const STOPWORDS = new Set([
  "that",
  "this",
  "with",
  "will",
  "from",
  "into",
  "your",
  "have",
  "work",
  "more",
  "their",
  "they",
  "about",
  "other",
  "through",
  "over",
  "what",
  "which",
  "using",
  "than",
  "across",
  "these",
  "also",
  "only",
  "team",
  "such",
]);

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeSkillPhrase(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[-_/\s]+/g, " ")
    .trim();
}

function containsPhrase(haystack: string, needle: string): boolean {
  const normalized = normalizeSkillPhrase(needle);
  if (!normalized || !haystack) {
    return false;
  }
  const pattern = normalized.split(" ").map(escapeRegExp).join("[-_/\\s]+");
  const regex = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "u");
  return regex.test(haystack.toLowerCase());
}

function skillKey(raw: string): string {
  return canonicalizeSkill(raw) ?? normalizeSkillPhrase(raw);
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9][a-z0-9+#]*(?:\.[a-z0-9]+)*/g) ?? [];
}

function tokensOf(text: string): string[] {
  return uniqueStrings(wordsOf(text));
}

function cardContent(card: EvidenceCard): string {
  return [card.id, card.title, ...card.skills, ...card.facts].join(" ");
}

function cardSkills(card: EvidenceCard): Set<string> {
  return new Set([
    ...card.skills.map(skillKey),
    ...parseSkills(card.facts.join("\n"), { resumeAcronyms: true }),
  ]);
}

function extractFactsFromMarkdown(content: string): string[] {
  const lines = content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const facts: string[] = [];
  for (const line of lines) {
    const cleaned = line
      .replace(/^[-*•]\s+/, "")
      .replace(/^\d+\.\s+/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length < 12) {
      continue;
    }
    facts.push(cleaned.slice(0, 320));
    if (facts.length >= 6) {
      break;
    }
  }

  if (facts.length === 0) {
    const fallback = content.replace(/\s+/g, " ").trim();
    if (fallback.length > 0) {
      facts.push(fallback.slice(0, 320));
    }
  }

  return facts;
}

function splitMarkdownSections(doc: KnowledgeDoc): Array<{ title: string; body: string }> {
  const normalized = doc.content.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }
  const headingPattern = /^#{1,3}\s+(.+)$/gm;
  const matches = [...normalized.matchAll(headingPattern)];
  if (matches.length <= 1) {
    return [{ title: doc.title, body: normalized }];
  }

  const sections: Array<{ title: string; body: string }> = [];
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    if (!match || match.index === undefined) {
      continue;
    }
    const heading = (match[1] ?? "").trim();
    const start = match.index + match[0].length;
    const end = matches[i + 1]?.index ?? normalized.length;
    const body = normalized.slice(start, end).trim();
    if (heading.length > 0 && body.length > 20) {
      sections.push({ title: heading, body });
    }
  }
  return sections.length > 0 ? sections : [{ title: doc.title, body: normalized }];
}

function inferCardKind(doc: KnowledgeDoc, sectionTitle: string): EvidenceCard["kind"] {
  if (doc.kind === "story") {
    return "story";
  }
  const lower = `${doc.title} ${sectionTitle}`.toLowerCase();
  if (/\b(experience|work|employment|intern|engineer at|role)\b/.test(lower)) {
    return "experience";
  }
  if (/\b(skill|stack|technolog|tool)\b/.test(lower)) {
    return "skill_group";
  }
  return "project";
}

function slugifyId(prefix: string, raw: string, index: number): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return `${prefix}-${slug || index}`;
}

export function buildCandidateEvidenceBank(input: {
  profile: CandidateProfile | null;
  baseResume: ResumeDocument | null;
  docs: readonly KnowledgeDoc[];
}): CandidateEvidenceBank {
  const verifiedSkillSlugs = new Set<string>();
  const verifiedSkillLabels = new Map<string, string>();

  const addSkill = (raw: string): void => {
    const trimmed = raw.trim();
    if (!trimmed) {
      return;
    }
    const canonical = canonicalizeSkill(trimmed);
    if (canonical && isCompetency(canonical)) {
      verifiedSkillSlugs.add(canonical);
      verifiedSkillLabels.set(canonical, skillLabel(canonical));
    } else if (trimmed.length <= 40) {
      verifiedSkillLabels.set(trimmed.toLowerCase(), trimmed);
    }
  };

  if (input.profile) {
    for (const s of input.profile.skills) {
      addSkill(s);
    }
    for (const slug of parseSkills(input.profile.summary, { resumeAcronyms: true })) {
      if (isCompetency(slug)) {
        verifiedSkillSlugs.add(slug);
        verifiedSkillLabels.set(slug, skillLabel(slug));
      }
    }
  }

  if (input.baseResume) {
    for (const group of input.baseResume.skills) {
      for (const item of group.items) {
        addSkill(item);
      }
    }
    const resumeBody = [
      ...resumeParents(input.baseResume).flatMap((p) => p.bullets.map((b) => b.text)),
      ...input.baseResume.projects.map((p) => `${p.name} ${p.stack}`),
    ].join("\n");
    for (const slug of parseSkills(resumeBody, { resumeAcronyms: true })) {
      if (isCompetency(slug)) {
        verifiedSkillSlugs.add(slug);
        verifiedSkillLabels.set(slug, skillLabel(slug));
      }
    }
  }

  const cards: EvidenceCard[] = [];
  const usedIds = new Set<string>();
  const uniqueCardId = (prefix: string, title: string, idx: number): string => {
    let base = slugifyId(prefix, title, idx);
    let suffix = 2;
    while (usedIds.has(base)) {
      base = `${slugifyId(prefix, title, idx)}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(base);
    return base;
  };

  // Distill non-base_resume knowledge docs into compact evidence cards.
  const nonBaseDocs = input.docs.filter((doc) => doc.kind !== "base_resume");
  for (let docIdx = 0; docIdx < nonBaseDocs.length; docIdx += 1) {
    const doc = nonBaseDocs[docIdx];
    if (!doc) {
      continue;
    }
    const sections = splitMarkdownSections(doc);
    for (let secIdx = 0; secIdx < sections.length; secIdx += 1) {
      const section = sections[secIdx];
      if (!section) {
        continue;
      }
      const facts = extractFactsFromMarkdown(section.body);
      if (facts.length === 0) {
        continue;
      }
      const detectedSlugs = parseSkills(`${section.title}\n${section.body}`, {
        resumeAcronyms: true,
      }).filter((slug) => isCompetency(slug));
      for (const slug of detectedSlugs) {
        verifiedSkillSlugs.add(slug);
        verifiedSkillLabels.set(slug, skillLabel(slug));
      }
      const kind = inferCardKind(doc, section.title);
      cards.push({
        id: uniqueCardId(kind, section.title, docIdx * 10 + secIdx + 1),
        kind,
        title: section.title,
        skills: detectedSlugs.map(skillLabel),
        facts,
        link: doc.sourceUrl?.trim() || null,
      });
    }
  }

  // Also add a skill_group card if the profile has verified skills not already in a card.
  if (input.profile && input.profile.skills.length > 0) {
    cards.push({
      id: uniqueCardId("skills", "Profile Verified Skills", 1),
      kind: "skill_group",
      title: "Verified Profile Skills",
      skills: uniqueStrings(input.profile.skills.map((s) => s.trim()).filter(Boolean)),
      facts: input.profile.summary.trim() ? [input.profile.summary.trim().slice(0, 320)] : [],
      link: input.profile.website?.trim() || input.profile.github?.trim() || null,
    });
  }

  return CandidateEvidenceBankSchema.parse({
    verifiedHardSkills: [...verifiedSkillLabels.values()].sort((a, b) => a.localeCompare(b)),
    cards,
  });
}

export function computeEvidenceSourceHash(input: {
  profile: CandidateProfile | null;
  baseResume: ResumeDocument | null;
  docs: readonly KnowledgeDoc[];
}): string {
  const payload = JSON.stringify({
    profileUpdatedAt: input.profile?.updatedAt ?? null,
    profileSkills: input.profile?.skills ?? [],
    baseResumeSkills: input.baseResume?.skills ?? [],
    docs: input.docs
      .filter((d) => d.kind !== "base_resume")
      .map((d) => ({
        id: d.id,
        kind: d.kind,
        title: d.title,
        updatedAt: d.updatedAt,
        len: d.content.length,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

/**
 * Ensures the persisted `CandidateEvidenceBank` in SQLite is up to date with
 * the current profile, base resume, and knowledge docs, re-distilling only on change.
 */
export function ensureCandidateEvidenceBank(db: AppDatabase): CandidateEvidenceBank {
  const profile = getCandidateProfile(db);
  const baseResume = getBaseResumeDocument(db);
  const docs = listKnowledgeDocs(db);
  const sourceHash = computeEvidenceSourceHash({ profile, baseResume, docs });

  const existing = getCandidateEvidenceBank(db);
  if (existing && existing.sourceHash === sourceHash) {
    return existing.bank;
  }

  const bank = buildCandidateEvidenceBank({ profile, baseResume, docs });
  saveCandidateEvidenceBank(db, { bank, sourceHash });
  return bank;
}

/**
 * Deterministically extracts job skills via Freehire and custom hard keywords,
 * computes missing skills relative to `baseResume`, and ranks
 * `CandidateEvidenceBank.cards` by skill overlap + keyword/token match.
 */
export function matchEvidenceForJob(input: {
  job: MatchEvidenceJobInput;
  baseResume: ResumeDocument;
  bank: CandidateEvidenceBank;
  maxCards?: number;
}): EvidenceMatchResult {
  const { job, baseResume, bank, maxCards = 10 } = input;
  const body = stripMarkup(`${job.title}\n${job.description}`);
  const companyKey = job.company?.trim() ? skillKey(job.company) : null;
  const companyPhraseKey = job.company?.trim() ? normalizeSkillPhrase(job.company) : null;

  const dictionaryRequired = uniqueStrings([
    ...parseSkills(body),
    ...(job.dictionarySkills ?? []),
    ...job.extractedKeywords.flatMap((kw) => {
      const canonical = canonicalizeSkill(kw);
      return canonical ? [canonical] : [];
    }),
  ]).filter((slug) => isCompetency(slug) && slug !== companyKey);

  const dictionaryKeys = new Set(dictionaryRequired);
  const requiredLabels = new Map<string, string>();
  for (const slug of dictionaryRequired) {
    requiredLabels.set(slug, skillLabel(slug));
  }

  const addCustomHardSkill = (raw: string): void => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 40 || canonicalizeSkill(trimmed) !== null) {
      return;
    }
    const key = normalizeSkillPhrase(trimmed);
    if (
      !key ||
      key.length > 40 ||
      key === companyKey ||
      key === companyPhraseKey ||
      requiredLabels.has(key)
    ) {
      return;
    }
    requiredLabels.set(key, trimmed);
  };

  for (const kw of job.hardKeywords ?? []) {
    addCustomHardSkill(kw);
  }
  for (const skill of bank.verifiedHardSkills) {
    if (canonicalizeSkill(skill) === null && containsPhrase(body, skill)) {
      addCustomHardSkill(skill);
    }
  }

  const required = [...requiredLabels.keys()];

  const resumeTexts = [
    ...resumeParents(baseResume).flatMap((p) => p.bullets.map((b) => b.text)),
    ...baseResume.projects.map((p) => `${p.name} ${p.stack}`),
    ...baseResume.experience.flatMap((c) => c.roles.map((r) => r.title)),
    ...baseResume.education.map((e) => `${e.degree} ${e.details ?? ""}`),
  ];
  const skillItems = baseResume.skills.flatMap((s) => s.items);
  const resumeFullText = [...resumeTexts, ...skillItems].join("\n");
  const known = new Set([
    ...parseSkills(resumeTexts.join("\n"), { resumeAcronyms: true }),
    ...parseSkills(skillItems.join("\n"), { skillList: true, resumeAcronyms: true }),
    ...skillItems.map(skillKey),
  ]);

  const hasOnResume = (key: string): boolean => {
    if (known.has(key)) {
      return true;
    }
    if (dictionaryKeys.has(key)) {
      return false;
    }
    const label = requiredLabels.get(key);
    return label ? containsPhrase(resumeFullText, label) : false;
  };

  const missing = required.filter((key) => !hasOnResume(key));
  const present = required.filter((key) => hasOnResume(key));

  const bodyWords = new Set(tokensOf(body).filter((t) => t.length > 3 && !STOPWORDS.has(t)));
  const lowerKeywords = job.extractedKeywords.map((kw) => kw.toLowerCase());
  const labelFor = (key: string): string => requiredLabels.get(key) ?? skillLabel(key);

  const rankedCards: RankedEvidenceCard[] = bank.cards
    .map((card) => {
      const tags = cardSkills(card);
      const content = cardContent(card);
      const searchableText = [card.title, ...card.skills, ...card.facts].join(" ");
      const cardHasSkill = (key: string): boolean => {
        if (tags.has(key)) {
          return true;
        }
        if (dictionaryKeys.has(key)) {
          return false;
        }
        const label = requiredLabels.get(key);
        return label ? containsPhrase(searchableText, label) : false;
      };

      const overlap = missing.filter(cardHasSkill);
      const raw = content.toLowerCase();
      const hits = tokensOf(raw).filter((word) => bodyWords.has(word));
      const keywordHits = lowerKeywords.filter(
        (kw) => tags.has(skillKey(kw)) || ` ${raw} `.includes(` ${kw} `),
      ).length;
      const requiredOverlap = required.filter(cardHasSkill).length;
      const rawScore =
        overlap.length * 15 + keywordHits * 3 + Math.min(10, hits.length) + requiredOverlap;

      return {
        card,
        score: card.kind === "skill_group" ? rawScore * 0.5 : rawScore,
        missingMatches: overlap.map(labelFor),
        hits,
      };
    })
    .sort((a, b) => b.score - a.score);

  return {
    missingSkills: missing.map(labelFor),
    presentSkills: present.map(labelFor),
    rankedCards,
    topCards: rankedCards.slice(0, maxCards),
  };
}
