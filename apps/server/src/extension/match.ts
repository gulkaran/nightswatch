import {
  type ApplicationStatus,
  ApplicationStatusSchema,
  type ExtensionApplication,
  ExtensionApplicationSchema,
  ExtensionProfileSchema,
  type MatchTabResponse,
  MatchTabResponseSchema,
  type MatchedPosting,
  MatchedPostingSchema,
  deriveCompanyDomain,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { and, eq, or, sql } from "drizzle-orm";
import { TENANTS } from "../ats/tenants/index.js";
import { type PostingRef, parsePostingRef, workdayJobKey } from "../ats/url-parser.js";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields } from "../db/fields-repo.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import { applications, boards, jobPostings, prepareJobs } from "../db/schema.js";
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
  const url = logoUrl && URL.parse(logoUrl);
  if (url && url.protocol === "https:" && !url.username && !url.password) {
    return url.href;
  }
  const domain = LogoDomainSchema.safeParse(deriveCompanyDomain(company));
  if (!domain.success) return null;
  const { logoVersion } = getConnectionSecretsStatus(db);
  return `/api/extension/logos/${domain.data}?v=${encodeURIComponent(logoVersion)}`;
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
  const rows = db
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
    .leftJoin(boards, eq(jobPostings.boardId, boards.id))
    .where(
      and(
        eq(jobPostings.source, ref.source),
        suffix !== null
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
    return (
      ref.boardToken === null ||
      token === null ||
      token.toLowerCase() === ref.boardToken.toLowerCase()
    );
  });
  if (!match) return null;
  return MatchedPostingSchema.parse({
    ...match,
    companyLogoUrl: extensionLogoUrl(db, match.company, match.companyLogoUrl),
  });
}

export function loadExtensionApplication(
  db: AppDatabase,
  dataDir: string,
  applicationId: string,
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
      ? extensionResumePath(applicationId)
      : null,
  });
}

/**
 * Finds the posting a browser tab shows. The tab URL is tried first, then each frame, through
 * the board's own URL parser, so a careers page embedding Greenhouse and a Workday apply step
 * both resolve to the posting Nightswatch stored.
 */
export function matchTab(
  db: AppDatabase,
  dataDir: string,
  urls: readonly string[],
): MatchTabResponse {
  for (const url of urls) {
    const ref = parsePostingRef(url);
    const posting = ref ? findPosting(db, ref) : null;
    if (!posting) {
      continue;
    }
    const app = db
      .select({ id: applications.id, status: applications.status, prepare: prepareJobs.status })
      .from(applications)
      .leftJoin(prepareJobs, eq(prepareJobs.applicationId, applications.id))
      .where(eq(applications.jobPostingId, posting.id))
      .get();
    if (app && isPrepared(ApplicationStatusSchema.parse(app.status))) {
      const profile = getCandidateProfile(db);
      return MatchTabResponseSchema.parse({
        match: "prepared",
        posting,
        application: loadExtensionApplication(db, dataDir, app.id),
        profile: profile ? ExtensionProfileSchema.parse(profile) : null,
      });
    }
    return MatchTabResponseSchema.parse({
      match: "not_prepared",
      posting,
      applicationId: app?.id ?? null,
      prepareStatus: app?.prepare ?? null,
    });
  }
  return { match: "unknown" };
}
