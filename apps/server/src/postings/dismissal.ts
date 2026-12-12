import {
  type ApplicationStatus,
  ApplicationStatusSchema,
  type PostingDismissal,
  isApplicationReadOnly,
} from "@nightswatch/shared";
import { and, eq, inArray, isNotNull, isNull, notExists, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { applications, jobPostings } from "../db/schema.js";

/** Statuses an application reaches by being submitted. Their postings can't be dismissed. */
const SUBMITTED_STATUSES = ApplicationStatusSchema.options.filter(isApplicationReadOnly);

export type DismissPostingResult =
  | { kind: "dismissed"; dismissal: PostingDismissal }
  | { kind: "not_found" }
  | { kind: "submitted"; status: ApplicationStatus };

/**
 * Hides one posting from findings. An unsubmitted application on it keeps its row, fields, and
 * tailored resume, so a restore brings it back with no new LLM spend. Dismissing an already
 * dismissed posting changes nothing and reports its original dismissal.
 */
export function dismissPosting(
  db: AppDatabase,
  postingId: string,
  now: Date = new Date(),
): DismissPostingResult {
  const row = db
    .select({ dismissedAt: jobPostings.dismissedAt, status: applications.status })
    .from(jobPostings)
    .leftJoin(applications, eq(applications.jobPostingId, jobPostings.id))
    .where(eq(jobPostings.id, postingId))
    .get();
  if (!row) {
    return { kind: "not_found" };
  }
  if (row.status !== null) {
    const status = ApplicationStatusSchema.parse(row.status);
    if (isApplicationReadOnly(status)) {
      return { kind: "submitted", status };
    }
  }
  if (row.dismissedAt !== null) {
    return {
      kind: "dismissed",
      dismissal: { postingIds: [postingId], dismissedAt: row.dismissedAt },
    };
  }
  const dismissedAt = now.toISOString();
  db.update(jobPostings).set({ dismissedAt }).where(eq(jobPostings.id, postingId)).run();
  return { kind: "dismissed", dismissal: { postingIds: [postingId], dismissedAt } };
}

/**
 * Dismisses every open posting of a company that isn't dismissed yet. Postings with a submitted
 * application stay. Returns only the postings this call dismissed, so restoring them undoes it
 * without touching postings dismissed earlier.
 */
export function dismissCompany(
  db: AppDatabase,
  company: string,
  now: Date = new Date(),
): PostingDismissal {
  const dismissedAt = now.toISOString();
  const submitted = db
    .select({ one: sql`1` })
    .from(applications)
    .where(
      and(
        eq(applications.jobPostingId, jobPostings.id),
        inArray(applications.status, SUBMITTED_STATUSES),
      ),
    );
  const dismissed = db
    .update(jobPostings)
    .set({ dismissedAt })
    .where(
      and(
        eq(jobPostings.company, company),
        isNull(jobPostings.closedAt),
        isNull(jobPostings.dismissedAt),
        notExists(submitted),
      ),
    )
    .returning({ id: jobPostings.id })
    .all();
  return { postingIds: dismissed.map((row) => row.id), dismissedAt };
}

/** Clears the dismissal of each listed posting. Returns the ones that were dismissed. */
export function restorePostings(db: AppDatabase, postingIds: readonly string[]): string[] {
  return db
    .update(jobPostings)
    .set({ dismissedAt: null })
    .where(and(inArray(jobPostings.id, [...postingIds]), isNotNull(jobPostings.dismissedAt)))
    .returning({ id: jobPostings.id })
    .all()
    .map((row) => row.id);
}
