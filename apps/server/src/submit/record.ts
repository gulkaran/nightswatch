import {
  type AnswerValue,
  type ApplicationStatus,
  ApplicationStatusSchema,
  type FillReport,
  type FormField,
  SOURCE_REGISTRY,
  SourceIdSchema,
  preparedNeedsInputReason,
} from "@nightswatch/shared";
import { submissionUrl } from "@nightswatch/shared/submission-url";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields, recordSubmittedValues } from "../db/fields-repo.js";
import { applicationFields, applications, jobPostings } from "../db/schema.js";

export type RecordSubmissionResult =
  | { kind: "not_found" }
  | { kind: "not_prepared"; status: ApplicationStatus }
  | { kind: "already_submitted" }
  /** `restoredPostingId` names a dismissed posting the submission brought back. */
  | { kind: "submitted"; restoredPostingId: string | null };

/**
 * Marks a prepared application submitted, storing what each field held from the final fill
 * reports. A field in several reports keeps the last one's value. Submitting locks the resume
 * and fields, and a submitted application can't stay dismissed, so its posting is restored.
 * A repeat can supply a missing confirmation URL once. `from` is the status the submitter
 * found it in: Needs Your Input for the extension, Working for the Submit Runner's own run.
 */
export function recordSubmission(
  db: AppDatabase,
  applicationId: string,
  reports: readonly FillReport[],
  options: { from: "needs_input" | "working"; now?: Date; confirmationUrl?: string },
): RecordSubmissionResult {
  // A nested transaction becomes a savepoint, so the field writes commit with the status.
  return db.transaction(() => {
    const row = db
      .select({
        status: applications.status,
        confirmationUrl: applications.confirmationUrl,
        postingId: jobPostings.id,
        dismissedAt: jobPostings.dismissedAt,
      })
      .from(applications)
      .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
      .where(eq(applications.id, applicationId))
      .get();
    if (!row) {
      return { kind: "not_found" } as const;
    }
    const status = ApplicationStatusSchema.parse(row.status);
    const confirmationUrl = options.confirmationUrl ? submissionUrl(options.confirmationUrl) : null;
    if (status === "submitted") {
      if (confirmationUrl && !row.confirmationUrl) {
        db.update(applications)
          .set({ confirmationUrl })
          .where(eq(applications.id, applicationId))
          .run();
      }
      return { kind: "already_submitted" } as const;
    }
    if (status !== options.from) {
      return { kind: "not_prepared", status } as const;
    }

    const submitted = new Map<string, { field: FormField; observed: AnswerValue | null }>();
    for (const report of reports) {
      for (const entry of report.fields) {
        // A step that doesn't render the field says nothing about what was sent in it.
        if (entry.status !== "missing") {
          submitted.set(entry.field.key, { field: entry.field, observed: entry.observed });
        }
      }
    }
    const at = (options.now ?? new Date()).toISOString();
    recordSubmittedValues(db, applicationId, submitted, at);
    db.update(applications)
      .set({
        status: "submitted",
        confirmationUrl,
        needsInputReason: null,
        submittedAt: at,
        updatedAt: at,
      })
      .where(eq(applications.id, applicationId))
      .run();
    if (row.dismissedAt === null) {
      return { kind: "submitted", restoredPostingId: null } as const;
    }
    db.update(jobPostings)
      .set({ dismissedAt: null })
      .where(eq(jobPostings.id, row.postingId))
      .run();
    return { kind: "submitted", restoredPostingId: row.postingId } as const;
  });
}

export type UnsubmitResult =
  | { kind: "not_found" }
  | { kind: "not_submitted"; status: ApplicationStatus }
  | { kind: "unsubmitted" };

export function unsubmitApplication(
  db: AppDatabase,
  applicationId: string,
  options: { now?: Date } = {},
): UnsubmitResult {
  return db.transaction(() => {
    const row = db
      .select({
        status: applications.status,
        source: jobPostings.source,
      })
      .from(applications)
      .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
      .where(eq(applications.id, applicationId))
      .get();
    if (!row) {
      return { kind: "not_found" } as const;
    }
    const status = ApplicationStatusSchema.parse(row.status);
    if (status !== "submitted") {
      return { kind: "not_submitted", status } as const;
    }
    const at = (options.now ?? new Date()).toISOString();
    const fields = listApplicationFields(db, applicationId);
    const needsInputReason = preparedNeedsInputReason(
      SOURCE_REGISTRY[SourceIdSchema.parse(row.source)].submitMode,
      fields,
    );
    db.update(applicationFields)
      .set({ submittedValueJson: null, updatedAt: at })
      .where(eq(applicationFields.applicationId, applicationId))
      .run();
    db.update(applications)
      .set({
        status: "needs_input",
        needsInputReason,
        submittedAt: null,
        confirmationUrl: null,
        updatedAt: at,
      })
      .where(eq(applications.id, applicationId))
      .run();
    return { kind: "unsubmitted" } as const;
  });
}
