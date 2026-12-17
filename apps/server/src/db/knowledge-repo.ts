import {
  type CandidateProfile,
  CandidateProfileDetailsSchema,
  CandidateProfileSchema,
  DiscoveryFilterRulesSchema,
  type KnowledgeDoc,
  type KnowledgeDocKind,
  KnowledgeDocSchema,
  type ResumeDocument,
  extractResumePlainText,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase, SqliteDatabase } from "./client.js";
import { searchKnowledgeDocs } from "./knowledge-search.js";
import { candidateProfiles, knowledgeDocs } from "./schema.js";

const TargetRolesJsonSchema = z.array(z.string().min(1));

export interface CandidateContext {
  profile: CandidateProfile | null;
  baseResume: KnowledgeDoc | null;
  relevantDocs: KnowledgeDoc[];
  renderedSummary: string;
}

function mapKnowledgeDocRow(row: typeof knowledgeDocs.$inferSelect): KnowledgeDoc {
  return KnowledgeDocSchema.parse({
    id: row.id,
    kind: row.kind,
    title: row.title,
    content: row.content,
    sourceUrl: row.sourceUrl,
    updatedAt: row.updatedAt,
  });
}

export function getCandidateProfile(db: AppDatabase): CandidateProfile | null {
  const row = db
    .select()
    .from(candidateProfiles)
    .orderBy(desc(candidateProfiles.updatedAt), asc(candidateProfiles.id))
    .limit(1)
    .get();

  if (!row) {
    return null;
  }

  const targetRoles = TargetRolesJsonSchema.parse(JSON.parse(row.targetRolesJson));
  const discoveryRules = DiscoveryFilterRulesSchema.parse(JSON.parse(row.discoveryRulesJson));
  const details = CandidateProfileDetailsSchema.parse(JSON.parse(row.detailsJson || "{}"));

  return CandidateProfileSchema.parse({
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    phone: details.phone,
    location: row.location,
    linkedin: details.linkedin,
    github: details.github,
    website: details.website,
    summary: row.summary,
    yearsExperience: details.yearsExperience,
    experienceMinYears: details.experienceMinYears,
    experienceMaxYears: details.experienceMaxYears,
    salaryCurrency: details.salaryCurrency,
    citizenship: details.citizenship,
    workAuthorization: row.workAuthorization,
    authorizedCountries: details.authorizedCountries,
    unauthorizedCountries: details.unauthorizedCountries,
    sponsorshipNow: details.sponsorshipNow,
    sponsorshipLater: details.sponsorshipLater,
    willingToRelocate: details.willingToRelocate,
    noticePeriod: details.noticePeriod,
    address: details.address,
    conflictOfInterest: details.conflictOfInterest,
    demographics: details.demographics,
    education: details.education,
    skills: details.skills,
    targetRoles,
    discoveryRules,
    updatedAt: row.updatedAt,
  });
}

export function listKnowledgeDocs(db: AppDatabase, kind?: KnowledgeDocKind): KnowledgeDoc[] {
  const rows = kind
    ? db
        .select()
        .from(knowledgeDocs)
        .where(eq(knowledgeDocs.kind, kind))
        .orderBy(desc(knowledgeDocs.updatedAt), asc(knowledgeDocs.id))
        .all()
    : db
        .select()
        .from(knowledgeDocs)
        .orderBy(desc(knowledgeDocs.updatedAt), asc(knowledgeDocs.id))
        .all();

  return rows.map(mapKnowledgeDocRow);
}

export function getBaseResumeDoc(db: AppDatabase): KnowledgeDoc | null {
  const row = db
    .select()
    .from(knowledgeDocs)
    .where(eq(knowledgeDocs.kind, "base_resume"))
    .orderBy(desc(knowledgeDocs.updatedAt), asc(knowledgeDocs.id))
    .limit(1)
    .get();

  return row ? mapKnowledgeDocRow(row) : null;
}

export function getBaseResumeDocument(db: AppDatabase): ResumeDocument | null {
  const doc = getBaseResumeDoc(db);
  if (!doc) {
    return null;
  }
  return tryParseResumeDocumentJson(doc.content);
}

function renderCandidateSummary(
  profile: CandidateProfile | null,
  baseResume: KnowledgeDoc | null,
  relevantDocs: readonly KnowledgeDoc[],
): string {
  const sections: string[] = [];

  if (profile) {
    const profileLines = [
      `Candidate: ${profile.fullName} (${profile.location})`,
      `Summary: ${profile.summary.trim()}`,
      `Work authorization: ${profile.workAuthorization.trim()}`,
    ];
    if (profile.targetRoles.length > 0) {
      profileLines.push(`Target roles: ${profile.targetRoles.join(", ")}`);
    }
    sections.push(profileLines.join("\n"));
  }

  if (baseResume) {
    const parsedDoc = tryParseResumeDocumentJson(baseResume.content);
    const resumeText = parsedDoc ? extractResumePlainText(parsedDoc) : baseResume.content.trim();
    sections.push(`Base Resume (${baseResume.title}):\n${resumeText}`);
  }

  if (relevantDocs.length > 0) {
    const docLines = relevantDocs.map(
      (doc) => `- [${doc.kind}] ${doc.title}: ${doc.content.trim()}`,
    );
    sections.push(`Relevant Knowledge:\n${docLines.join("\n")}`);
  }

  return sections.join("\n\n");
}

export function buildCandidateContext(
  db: AppDatabase,
  sqlite: SqliteDatabase,
  query?: string,
  limit = 5,
): CandidateContext {
  const profile = getCandidateProfile(db);
  const baseResume = getBaseResumeDoc(db);

  const trimmedQuery = query?.trim() ?? "";
  const effectiveLimit = Math.max(0, Math.trunc(limit));

  let relevantDocs: KnowledgeDoc[] = [];
  if (trimmedQuery.length > 0 && effectiveLimit > 0) {
    const fetchLimit = baseResume ? effectiveLimit + 1 : effectiveLimit;
    const hits = searchKnowledgeDocs(sqlite, trimmedQuery, fetchLimit);
    const seenIds = new Set<string>();
    if (baseResume) {
      seenIds.add(baseResume.id);
    }

    relevantDocs = [];
    for (const hit of hits) {
      if (seenIds.has(hit.id)) {
        continue;
      }
      seenIds.add(hit.id);
      relevantDocs.push(hit);
      if (relevantDocs.length >= effectiveLimit) {
        break;
      }
    }
  }

  return {
    profile,
    baseResume,
    relevantDocs,
    renderedSummary: renderCandidateSummary(profile, baseResume, relevantDocs),
  };
}
