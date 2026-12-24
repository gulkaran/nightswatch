import {
  type ApplicationStatus,
  ApplicationStatusSchema,
  type ExtensionApplication,
  ExtensionApplicationSchema,
  ExtensionProfileSchema,
  type ExtensionProfileSnapshot,
  ExtensionProfileSnapshotSchema,
  type ExtensionResumeSource,
  type MatchTabResponse,
  MatchTabResponseSchema,
  type MatchedPosting,
  MatchedPostingSchema,
  type ResumeDocument,
  deriveCompanyDomain,
  isApplicationReadOnly,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { submissionUrl } from "@nightswatch/shared/submission-url";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { TENANTS } from "../ats/tenants/index.js";
import { resolveSmartRecruitersPostingId } from "../ats/tenants/smartrecruiters.js";
import { type PostingRef, parsePostingRef, workdayJobKey } from "../ats/url-parser.js";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields } from "../db/fields-repo.js";
import { getBaseResumeDoc, getCandidateProfile } from "../db/knowledge-repo.js";
import { applications, boards, jobPostings, prepareJobs, tailoredResumes } from "../db/schema.js";
import { LogoDomainSchema } from "../logos/index.js";
import { tailoredResumePdfFile } from "../resume/pdf-file.js";
import { getConnectionSecretsStatus } from "../settings/secrets.js";

/** Engine path the extension downloads an application's tailored resume from. */
export function extensionResumePath(applicationId: string): string {
  return `/api/extension/applications/${encodeURIComponent(applicationId)}/resume.pdf`;
}

/** Done with Prepare: waiting in Needs Your Input, or already submitted and read-only. */
function isPrepared(status: ApplicationStatus): boolean {
  return status === "needs_input" || isApplicationReadOnly(status);
}

function extensionLogoUrl(db: AppDatabase, company: string, logoUrl: string | null): string | null {
  const domain = LogoDomainSchema.safeParse(deriveCompanyDomain(company));
  if (domain.success) {
    const { logoVersion } = getConnectionSecretsStatus(db);
    return `/api/extension/logos/${domain.data}?v=${encodeURIComponent(logoVersion)}`;
  }
  const url = logoUrl && URL.parse(logoUrl);
  if (url && url.protocol === "https:" && !url.username && !url.password) {
    return url.href;
  }
  return null;
}

function postingQuery(db: AppDatabase) {
  return db
    .select({
      id: jobPostings.id,
      source: jobPostings.source,
      company: jobPostings.company,
      title: jobPostings.title,
      location: jobPostings.location,
      remotePolicy: jobPostings.remotePolicy,
      salaryRange: jobPostings.salaryRange,
      postedAt: sql<string>`coalesce(${jobPostings.publishedAt}, ${jobPostings.discoveredAt})`,
      companyLogoUrl: jobPostings.companyLogoUrl,
      url: jobPostings.url,
      boardToken: boards.boardToken,
    })
    .from(jobPostings)
    .leftJoin(boards, eq(jobPostings.boardId, boards.id));
}

/** The stored posting a URL's ref names, checked against the board when the URL names one. */
function findPosting(db: AppDatabase, ref: PostingRef): MatchedPosting | null {
  // A Workday tab may carry any location segment, so only the job's last segment must agree.
  const suffix = ref.source === "workday" ? `/${workdayJobKey(ref.externalId)}` : null;
  // Multi-tenant adapters in TENANTS qualify externalId as `${boardToken.toLowerCase()}:${id}`.
  const qualifiedExternalId =
    ref.boardToken !== null && ref.source in TENANTS
      ? `${ref.boardToken.toLowerCase()}:${ref.externalId}`
      : null;
  // Oracle redirects between site aliases. Its requisition belongs to the host.
  const oracleHost =
    ref.source === "oracle" && ref.boardToken ? ref.boardToken.split("/")[0] : null;
  const rows = postingQuery(db)
    .where(
      and(
        eq(jobPostings.source, ref.source),
        oracleHost
          ? sql`substr(${jobPostings.externalId}, instr(${jobPostings.externalId}, ':') + 1) = ${ref.externalId}`
          : suffix !== null
            ? sql`substr(${jobPostings.externalId}, ${-suffix.length}) = ${suffix}`
            : qualifiedExternalId !== null
              ? or(
                  eq(jobPostings.externalId, qualifiedExternalId),
                  eq(jobPostings.externalId, ref.externalId),
                )
              : eq(jobPostings.externalId, ref.externalId),
      ),
    )
    .all();
  const match = rows.find((row) => {
    const token = row.boardToken ?? parsePostingRef(row.url)?.boardToken ?? null;
    if (oracleHost) return token?.split("/")[0]?.toLowerCase() === oracleHost.toLowerCase();
    return (
      ref.boardToken === null ||
      token === null ||
      token.toLowerCase() === ref.boardToken.toLowerCase()
    );
  });
  return match ? matchedPosting(db, match) : null;
}

function matchedPosting(
  db: AppDatabase,
  match: { company: string; companyLogoUrl: string | null },
): MatchedPosting {
  return MatchedPostingSchema.parse({
    ...match,
    companyLogoUrl: extensionLogoUrl(db, match.company, match.companyLogoUrl),
  });
}

export function loadExtensionApplication(
  db: AppDatabase,
  dataDir: string,
  applicationId: string,
  resumePathFor: (id: string) => string = extensionResumePath,
): ExtensionApplication | null {
  const row = db
    .select({
      status: applications.status,
      needsInputReason: applications.needsInputReason,
      submittedAt: applications.submittedAt,
    })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .get();
  if (!row) {
    return null;
  }
  return ExtensionApplicationSchema.parse({
    id: applicationId,
    ...row,
    fields: listApplicationFields(db, applicationId),
    resumePath: tailoredResumePdfFile(db, dataDir, applicationId)
      ? resumePathFor(applicationId)
      : null,
  });
}

export interface MatchTabOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

function hasSmartRecruitersPostings(db: AppDatabase): boolean {
  return (
    db
      .select({ id: jobPostings.id })
      .from(jobPostings)
      .where(eq(jobPostings.source, "smartrecruiters"))
      .limit(1)
      .get() !== undefined
  );
}

async function resolvePosting(
  db: AppDatabase,
  urls: readonly string[],
  applicationId?: string,
  options?: MatchTabOptions,
): Promise<MatchedPosting | null> {
  let hasSrPostings: boolean | undefined;
  for (const url of urls) {
    const ref = parsePostingRef(url);
    if (!ref) continue;
    const posting = findPosting(db, ref);
    if (posting) return posting;
    if (
      ref.source === "smartrecruiters" &&
      ref.boardToken !== null &&
      !/^\d+$/.test(ref.externalId)
    ) {
      hasSrPostings ??= hasSmartRecruitersPostings(db);
      if (hasSrPostings) {
        const resolvedId = await resolveSmartRecruitersPostingId(
          ref.boardToken,
          ref.externalId,
          options,
        );
        if (resolvedId) {
          const resolved = findPosting(db, { ...ref, externalId: resolvedId });
          if (resolved) return resolved;
        }
      }
    }
  }

  // A generic receipt URL can be reused by many jobs. Prefer this tab's binding on a tie.
  for (const url of urls) {
    const key = submissionUrl(url);
    if (!key) continue;
    const row = postingQuery(db)
      .innerJoin(applications, eq(applications.jobPostingId, jobPostings.id))
      .where(and(eq(applications.confirmationUrl, key), eq(applications.status, "submitted")))
      .orderBy(desc(eq(applications.id, applicationId ?? "")), desc(applications.submittedAt))
      .get();
    if (row) return matchedPosting(db, row);
  }

  const tab = URL.parse(urls[0] ?? "");
  if (applicationId && tab && /^https?:$/.test(tab.protocol) && !parsePostingRef(tab.href)) {
    const bound = postingQuery(db)
      .innerJoin(applications, eq(applications.jobPostingId, jobPostings.id))
      .where(
        and(
          eq(applications.id, applicationId),
          or(eq(applications.status, "needs_input"), eq(applications.status, "submitted")),
        ),
      )
      .get();
    if (bound && URL.parse(bound.url)?.origin === tab.origin) return matchedPosting(db, bound);
  }

  return null;
}

function loadExtensionResume(
  db: AppDatabase,
  applicationId?: string,
): { resume: ResumeDocument | null; resumeSource: ExtensionResumeSource | null } {
  if (applicationId) {
    const tailored = db
      .select({ resumeJson: tailoredResumes.resumeJson })
      .from(tailoredResumes)
      .where(eq(tailoredResumes.applicationId, applicationId))
      .get();
    const parsedTailored = tailored?.resumeJson
      ? tryParseResumeDocumentJson(tailored.resumeJson)
      : null;
    if (parsedTailored) {
      return { resume: parsedTailored, resumeSource: "tailored" };
    }
  }
  const baseDoc = getBaseResumeDoc(db);
  const parsedBase = baseDoc ? tryParseResumeDocumentJson(baseDoc.content) : null;
  if (parsedBase) {
    return { resume: parsedBase, resumeSource: "base" };
  }
  return { resume: null, resumeSource: null };
}

function experienceLogos(db: AppDatabase, resume: ResumeDocument | null): Record<string, string> {
  const logos: Record<string, string> = {};
  for (const { company } of resume?.experience ?? []) {
    const path = extensionLogoUrl(db, company, null);
    if (path) logos[company] = path;
  }
  return logos;
}

export function loadExtensionProfileSnapshot(db: AppDatabase): ExtensionProfileSnapshot {
  const profile = getCandidateProfile(db);
  const { resume, resumeSource } = loadExtensionResume(db);
  return ExtensionProfileSnapshotSchema.parse({
    profile: profile ? ExtensionProfileSchema.parse(profile) : null,
    resume,
    resumeSource,
    companyLogos: experienceLogos(db, resume),
  });
}

export async function matchTab(
  db: AppDatabase,
  dataDir: string,
  urls: readonly string[],
  applicationId?: string,
  options?: MatchTabOptions,
): Promise<MatchTabResponse> {
  const posting = await resolvePosting(db, urls, applicationId, options);
  if (!posting) return { match: "unknown" };
  const app = db
    .select({ id: applications.id, status: applications.status, prepare: prepareJobs.status })
    .from(applications)
    .leftJoin(prepareJobs, eq(prepareJobs.applicationId, applications.id))
    .where(eq(applications.jobPostingId, posting.id))
    .get();
  if (app && isPrepared(ApplicationStatusSchema.parse(app.status))) {
    const profile = getCandidateProfile(db);
    const { resume, resumeSource } = loadExtensionResume(db, app.id);
    return MatchTabResponseSchema.parse({
      match: "prepared",
      posting,
      application: loadExtensionApplication(db, dataDir, app.id),
      profile: profile ? ExtensionProfileSchema.parse(profile) : null,
      resume,
      resumeSource,
      companyLogos: experienceLogos(db, resume),
    });
  }
  return MatchTabResponseSchema.parse({
    match: "not_prepared",
    posting,
    applicationId: app?.id ?? null,
    prepareStatus: app?.prepare ?? null,
  });
}
