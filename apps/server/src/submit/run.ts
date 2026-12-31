import fs from "node:fs";
import path from "node:path";
import type { DraftGaps, PlannedField } from "@nightswatch/form-driver";
import {
  type FillReport,
  type NeedsInputReason,
  SOURCE_REGISTRY,
  type SourceId,
  SourceIdSchema,
  type SubmitOutcome,
  type SubmitTrigger,
  SubmitTriggerSchema,
  resumeFileName,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { parseJobUrl } from "../ats/url-parser.js";
import type { SubmitUrlRewrite } from "../config.js";
import { adoptPageSchema, listApplicationFields } from "../db/fields-repo.js";
import { getBaseResumeDoc, getCandidateProfile } from "../db/knowledge-repo.js";
import { applications, boards, jobPostings, tailoredResumes } from "../db/schema.js";
import { pollGmailVerificationCode } from "../gmail/service.js";
import { recordTraceStep, startTraceStep } from "../pipeline/trace.js";
import {
  type PrepareDependencies,
  draftApplicationAnswers,
  draftPageFields,
  publishApplicationState,
} from "../prepare/run.js";
import { tailoredResumePdfFile } from "../resume/pdf-file.js";
import { getAppSettings } from "../settings/index.js";
import { getConnectionSecret } from "../settings/secrets.js";
import { checkFilledForm, checkSubmitAllowed } from "./gates.js";
import type { AttachableFile, OpenSubmitPage, SubmitPage } from "./page.js";
import { recordSubmission } from "./record.js";
import {
  finishSubmitRun,
  getSubmitRunRow,
  markAwaitingVerificationCode,
  markSubmitting,
} from "./runs.js";
import type { VerificationCodeBroker } from "./verification-codes.js";

export interface SubmitTiming {
  /** How long the posting may take to show its form. */
  formTimeoutMs: number;
  /** How long after the click a confirmation may take to show. */
  confirmTimeoutMs: number;
  /** How long to wait for an emailed or manually entered security code. */
  verificationCodeTimeoutMs: number;
  /** How often to poll Gmail IMAP while waiting for a security code. */
  gmailPollIntervalMs: number;
}

export const DEFAULT_SUBMIT_TIMING: SubmitTiming = {
  formTimeoutMs: 30_000,
  confirmTimeoutMs: 30_000,
  verificationCodeTimeoutMs: 180_000,
  gmailPollIntervalMs: 3_000,
};

export interface SubmitDependencies {
  prepare: PrepareDependencies;
  openPage: OpenSubmitPage;
  /** Test only: where the runner opens postings instead. See `NIGHTSWATCH_SUBMIT_URL_MAP`. */
  rewrites: readonly SubmitUrlRewrite[];
  timing?: Partial<SubmitTiming>;
  verificationCodes?: VerificationCodeBroker;
  pollVerificationCode?: typeof pollGmailVerificationCode;
}

/** Each automatic board's application page for a posting, as its ATS addresses it. */
const APPLY_PAGES: Partial<Record<SourceId, (board: string, id: string) => string>> = {
  greenhouse: (board, id) => `https://job-boards.greenhouse.io/${board}/jobs/${id}`,
  lever: (board, id) => `https://jobs.lever.co/${board}/${id}/apply`,
  ashby: (board, id) => `https://jobs.ashbyhq.com/${board}/${id}/application`,
  workable: (board, id) => `https://apply.workable.com/${board}/j/${id}/apply/`,
};

/**
 * How a run ended. `ready` is a dry run that passed every gate and stopped before the click.
 * `reason` is where a run that didn't submit leaves the application.
 */
export interface SubmitAttempt {
  outcome: SubmitOutcome | "ready";
  reason: NeedsInputReason | null;
  detail: string | null;
  report: FillReport | null;
  finalUrl: string | null;
  /** Relative to the data directory. */
  screenshotPath: string | null;
}

const BLOCKED: Record<
  "captcha" | "login_wall",
  { outcome: SubmitOutcome; reason: NeedsInputReason }
> = {
  captcha: { outcome: "captcha", reason: "blocker_captcha" },
  login_wall: { outcome: "login_wall", reason: "blocker_auth" },
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function loadSubmittable(deps: PrepareDependencies, applicationId: string) {
  const row = deps.db
    .select({ posting: jobPostings, boardToken: boards.boardToken })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .leftJoin(boards, eq(jobPostings.boardId, boards.id))
    .where(eq(applications.id, applicationId))
    .get();
  if (!row) {
    throw new Error(`Application not found: ${applicationId}`);
  }
  const source = SourceIdSchema.parse(row.posting.source);
  const boardToken = row.boardToken ?? parseJobUrl(row.posting.url).boardToken;
  return {
    source,
    boardToken,
    externalId: row.posting.externalId,
    company: row.posting.company,
  };
}

async function waitForFirstVerificationCode(
  racers: readonly Promise<string | null>[],
  controller: AbortController,
): Promise<string | null> {
  if (racers.length === 0) {
    return null;
  }
  return new Promise<string | null>((resolve) => {
    let settled = false;
    let remaining = racers.length;
    const finish = (code: string | null) => {
      if (settled) {
        return;
      }
      settled = true;
      controller.abort();
      resolve(code);
    };
    for (const racer of racers) {
      racer
        .then((code) => {
          const trimmed = code?.trim();
          if (trimmed) {
            finish(trimmed);
            return;
          }
          remaining -= 1;
          if (remaining === 0) {
            finish(null);
          }
        })
        .catch(() => {
          remaining -= 1;
          if (remaining === 0) {
            finish(null);
          }
        });
    }
  });
}

function plannedFields(deps: PrepareDependencies, applicationId: string): PlannedField[] {
  return listApplicationFields(deps.db, applicationId).map(({ field, answer }) => ({
    field,
    answer,
  }));
}

function attachableFiles(
  deps: PrepareDependencies,
  applicationId: string,
): Partial<Record<"tailored_resume", AttachableFile>> {
  const pdf = tailoredResumePdfFile(deps.db, deps.dataDir, applicationId);
  if (!pdf) {
    return {};
  }
  const name = resumeFileName(getCandidateProfile(deps.db)?.fullName);
  return { tailored_resume: { name, type: "application/pdf", path: pdf } };
}

/** Drafts the fields the page shows that Prepare never saw, and hands back what got answered. */
function serverDrafter(deps: PrepareDependencies, applicationId: string): DraftGaps {
  return async (gaps) => {
    try {
      await draftPageFields(deps, applicationId, gaps);
    } catch {
      // The draft_answers trace step records why; the profile's answers are already saved.
    }
    const stored = new Map(
      listApplicationFields(deps.db, applicationId).map((entry) => [entry.field.key, entry]),
    );
    return gaps.flatMap((gap) => {
      const entry = stored.get(gap.key);
      return entry && entry.answer.origin !== null ? [{ key: gap.key, answer: entry.answer }] : [];
    });
  };
}

/**
 * The page's schema replaces the standard profile fields Prepare stores for a form the server
 * can't read (Lever's), and every field nobody answered is drafted before the fill.
 */
async function adoptPageFields(
  deps: PrepareDependencies,
  applicationId: string,
  pageFields: Parameters<typeof adoptPageSchema>[2],
): Promise<void> {
  const stored = listApplicationFields(deps.db, applicationId);
  if (!stored.every((entry) => entry.field.source === "profile")) {
    return;
  }
  adoptPageSchema(deps.db, applicationId, pageFields, new Date().toISOString());
  const unanswered = listApplicationFields(deps.db, applicationId)
    .filter((entry) => entry.answer.origin === null)
    .map((entry) => entry.field.key);
  if (unanswered.length > 0) {
    try {
      await draftApplicationAnswers(deps, applicationId, unanswered);
    } catch {
      // Left unresolved; the answers gate names them.
    }
  }
}

function repeatingCountsFor(prepare: PrepareDependencies, applicationId: string) {
  const tailored = prepare.db
    .select({ resumeJson: tailoredResumes.resumeJson })
    .from(tailoredResumes)
    .where(eq(tailoredResumes.applicationId, applicationId))
    .get();
  const resumeDoc =
    (tailored?.resumeJson ? tryParseResumeDocumentJson(tailored.resumeJson) : null) ??
    (() => {
      const base = getBaseResumeDoc(prepare.db);
      return base ? tryParseResumeDocumentJson(base.content) : null;
    })();
  const profile = getCandidateProfile(prepare.db);
  return {
    employment: resumeDoc
      ? resumeDoc.experience.reduce((sum, exp) => sum + exp.roles.length, 0)
      : 0,
    education: Math.max(profile?.education?.length ?? 0, resumeDoc?.education.length ?? 0),
  };
}

function allRenderedVerified(report: FillReport): boolean {
  return report.fields.every((entry) => entry.status === "verified" || entry.status === "missing");
}

/**
 * One Submit Runner pass over an application: open the posting in Chrome, fill it until stable,
 * check every submit gate, click submit, and wait for the board's confirmation. A dry run writes
 * nothing, sends nothing but reads, and stops before the click. Never throws: a failure is an
 * `error` attempt. Never solves or works around a CAPTCHA or sign-in.
 */
export async function attemptSubmit(
  deps: SubmitDependencies,
  input: { applicationId: string; trigger: SubmitTrigger } & (
    | { dryRun: false; runId: string }
    | { dryRun: true; screenshotPath: string }
  ),
): Promise<SubmitAttempt> {
  const prepare = deps.prepare;
  const { applicationId } = input;
  const timing = { ...DEFAULT_SUBMIT_TIMING, ...deps.timing };
  const result = (
    attempt: Omit<SubmitAttempt, "screenshotPath" | "finalUrl"> & { finalUrl?: string | null },
  ): SubmitAttempt => ({ finalUrl: null, screenshotPath: null, ...attempt });
  const skipSubmit = (detail: string) => {
    if (!input.dryRun) {
      const now = new Date().toISOString();
      recordTraceStep(prepare.db, {
        applicationId,
        stage: "submit",
        status: "skipped",
        durationMs: 0,
        error: detail,
        startedAt: now,
        finishedAt: now,
      });
    }
  };

  let posting: ReturnType<typeof loadSubmittable>;
  try {
    posting = loadSubmittable(prepare, applicationId);
  } catch (error) {
    return result({
      outcome: "error",
      reason: "blocker_submission_error",
      detail: message(error),
      report: null,
    });
  }
  const allowed = checkSubmitAllowed({
    submitMode: SOURCE_REGISTRY[posting.source].submitMode,
    trigger: input.trigger,
    autoSubmit: getAppSettings(prepare.db).autoSubmit,
  });
  if (allowed) {
    skipSubmit(allowed.detail);
    return result({
      outcome: "gate_failed",
      reason: allowed.reason,
      detail: allowed.detail,
      report: null,
    });
  }
  const applyPage = APPLY_PAGES[posting.source];
  if (!applyPage) {
    return result({
      outcome: "error",
      reason: "blocker_submission_error",
      detail: `Nightswatch doesn't know where ${SOURCE_REGISTRY[posting.source].label} takes applications`,
      report: null,
    });
  }

  const fillStep = input.dryRun
    ? null
    : startTraceStep(prepare.db, { applicationId, stage: "fill" });
  let page: SubmitPage | null = null;
  let attempt: SubmitAttempt;
  try {
    page = await deps.openPage({
      source: posting.source,
      files: attachableFiles(prepare, applicationId),
      profileDir: path.join(prepare.dataDir, "browser-profile"),
      rewrites: deps.rewrites,
      readOnly: input.dryRun,
    });
    attempt = await workPage(page);
  } catch (error) {
    attempt = result({
      outcome: "error",
      reason: "blocker_submission_error",
      detail: message(error),
      report: null,
    });
  }
  if (fillStep) {
    const filled = attempt.report !== null && allRenderedVerified(attempt.report);
    fillStep.finish(
      filled
        ? { status: "succeeded" }
        : { status: "failed", error: attempt.detail ?? "The form didn't fill" },
    );
  }
  if (page) {
    attempt.finalUrl = page.url();
    const relative = input.dryRun
      ? input.screenshotPath
      : path.join("submissions", `${input.runId}.png`);
    try {
      const file = path.resolve(prepare.dataDir, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      await page.screenshot(file);
      attempt.screenshotPath = relative;
    } catch {
      // The run's outcome stands without its picture.
    }
    await page.close().catch(() => {});
  }
  return attempt;

  async function workPage(page: SubmitPage): Promise<SubmitAttempt> {
    await page.open(applyPage?.(posting.boardToken, posting.externalId) ?? "");
    const shown = await page.waitForForm(timing.formTimeoutMs);
    if (shown.kind === "blocked") {
      skipSubmit(shown.blocker.detail);
      return result({ ...BLOCKED[shown.blocker.kind], detail: shown.blocker.detail, report: null });
    }
    if (shown.kind === "absent") {
      return result({
        outcome: "error",
        reason: "blocker_submission_error",
        detail: "The application form never appeared on the posting's page",
        report: null,
      });
    }
    if (!input.dryRun) {
      await adoptPageFields(prepare, applicationId, shown.fields);
    }
    const plan = plannedFields(prepare, applicationId);
    const repeatingCounts = repeatingCountsFor(prepare, applicationId);
    const report = await page.fill(
      plan,
      input.dryRun ? async () => [] : serverDrafter(prepare, applicationId),
      repeatingCounts,
    );
    if (!report) {
      return result({
        outcome: "error",
        reason: "blocker_submission_error",
        detail: "The application form went away before it was filled",
        report: null,
      });
    }
    const blocker = await page.detectBlocker();
    if (blocker) {
      skipSubmit(blocker.detail);
      return result({ ...BLOCKED[blocker.kind], detail: blocker.detail, report });
    }
    const answers = new Map(
      (input.dryRun ? plan : plannedFields(prepare, applicationId)).map((entry) => [
        entry.field.key,
        entry.answer,
      ]),
    );
    const gate = checkFilledForm(report, answers);
    if (gate) {
      skipSubmit(gate.detail);
      return result({ outcome: "gate_failed", reason: gate.reason, detail: gate.detail, report });
    }
    if (input.dryRun) {
      return result({
        outcome: "ready",
        reason: null,
        detail: "Every gate passed; stopped before the submit click",
        report,
      });
    }

    markSubmitting(prepare.db, input.runId);
    const submitStep = startTraceStep(prepare.db, { applicationId, stage: "submit" });
    const submittedAt = new Date();
    try {
      await page.clickSubmit();
    } catch (error) {
      const detail = `The submit button didn't take the click: ${message(error)}`;
      submitStep.finish({ status: "failed", error: detail });
      return result({ outcome: "error", reason: "blocker_submission_error", detail, report });
    }
    const confirmation = await page.waitForConfirmation(timing.confirmTimeoutMs);
    switch (confirmation.kind) {
      case "confirmed":
        submitStep.finish({ status: "succeeded" });
        return result({ outcome: "submitted", reason: null, detail: null, report });
      case "blocked":
        submitStep.finish({ status: "failed", error: confirmation.blocker.detail });
        return result({
          ...BLOCKED[confirmation.blocker.kind],
          detail: `${confirmation.blocker.detail} after the submit click`,
          report,
        });
      case "verification_code": {
        markAwaitingVerificationCode(prepare.db, input.runId, confirmation.prompt.detail);
        publishApplicationState(prepare, applicationId);

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timing.verificationCodeTimeoutMs);
        const racers: Promise<string | null>[] = [];
        if (deps.verificationCodes) {
          racers.push(
            deps.verificationCodes.waitForCode(applicationId, input.runId, controller.signal),
          );
        }
        const gmail = getAppSettings(prepare.db).connections.gmail;
        const gmailAppPassword = getConnectionSecret(prepare.db, "gmail_app_password");
        if (gmail.enabled && gmail.email.trim() && gmailAppPassword) {
          const poll = deps.pollVerificationCode ?? pollGmailVerificationCode;
          racers.push(
            poll({
              email: gmail.email,
              appPassword: gmailAppPassword,
              imapHost: gmail.imapHost,
              imapPort: gmail.imapPort,
              requestedAt: submittedAt,
              company: posting.company,
              board: posting.boardToken,
              source: posting.source,
              pollIntervalMs: timing.gmailPollIntervalMs,
              signal: controller.signal,
            }),
          );
        }

        let code: string | null = null;
        try {
          code = await waitForFirstVerificationCode(racers, controller);
        } finally {
          clearTimeout(timeout);
          controller.abort();
        }

        if (!code) {
          const detail = `No emailed security code received within ${Math.round(timing.verificationCodeTimeoutMs / 1000)} seconds`;
          submitStep.finish({ status: "failed", error: detail });
          return result({
            outcome: "verification_code_timeout",
            reason: "blocker_verification_code",
            detail,
            report,
          });
        }

        markSubmitting(prepare.db, input.runId);
        publishApplicationState(prepare, applicationId);
        try {
          await page.submitVerificationCode(confirmation.prompt, code);
        } catch (error) {
          const detail = `Failed to submit the emailed security code: ${message(error)}`;
          submitStep.finish({ status: "failed", error: detail });
          return result({
            outcome: "error",
            reason: "blocker_submission_error",
            detail,
            report,
          });
        }

        const postCode = await page.waitForConfirmation(timing.confirmTimeoutMs, {
          ignoreVerificationCode: true,
        });
        switch (postCode.kind) {
          case "confirmed":
            submitStep.finish({ status: "succeeded" });
            return result({ outcome: "submitted", reason: null, detail: null, report });
          case "blocked":
            submitStep.finish({ status: "failed", error: postCode.blocker.detail });
            return result({
              ...BLOCKED[postCode.blocker.kind],
              detail: `${postCode.blocker.detail} after submitting the security code`,
              report,
            });
          case "verification_code": {
            const detail = "The emailed security code was not accepted";
            submitStep.finish({ status: "failed", error: detail });
            return result({
              outcome: "verification_code_timeout",
              reason: "blocker_verification_code",
              detail,
              report,
            });
          }
          case "timeout": {
            const detail = `No confirmation within ${Math.round(timing.confirmTimeoutMs / 1000)} seconds after submitting the security code, so it is never tried again`;
            submitStep.finish({ status: "failed", error: detail });
            return result({
              outcome: "unconfirmed",
              reason: "submit_unconfirmed",
              detail,
              report,
            });
          }
          default: {
            const _exhaustive: never = postCode;
            return _exhaustive;
          }
        }
      }
      case "timeout": {
        const detail = `No confirmation within ${Math.round(timing.confirmTimeoutMs / 1000)} seconds of the submit click, so it is never tried again`;
        submitStep.finish({ status: "failed", error: detail });
        return result({ outcome: "unconfirmed", reason: "submit_unconfirmed", detail, report });
      }
      default: {
        const _exhaustive: never = confirmation;
        return _exhaustive;
      }
    }
  }
}

/**
 * Records how a run ended: the run row, the application's status (Submitted with each field's
 * submitted value, or Needs Your Input with the reason), and an SSE update.
 */
export function settleSubmitRun(
  deps: PrepareDependencies,
  runId: string,
  applicationId: string,
  attempt: SubmitAttempt,
): void {
  if (attempt.outcome === "ready") {
    throw new Error("A dry run's attempt is never settled");
  }
  const outcome = attempt.outcome;
  const now = new Date();
  let restoredPostingId: string | null = null;
  deps.db.transaction(() => {
    finishSubmitRun(
      deps.db,
      runId,
      {
        outcome,
        detail: attempt.detail,
        finalUrl: attempt.finalUrl,
        fillReportJson: attempt.report === null ? null : JSON.stringify(attempt.report),
        screenshotPath: attempt.screenshotPath,
      },
      now,
    );
    if (outcome === "submitted" && attempt.report) {
      const recorded = recordSubmission(deps.db, applicationId, [attempt.report], {
        from: "working",
        now,
      });
      if (recorded.kind === "submitted") {
        restoredPostingId = recorded.restoredPostingId;
      }
      return;
    }
    deps.db
      .update(applications)
      .set({
        status: "needs_input",
        needsInputReason: attempt.reason ?? "blocker_submission_error",
        updatedAt: now.toISOString(),
      })
      .where(eq(applications.id, applicationId))
      .run();
  });
  publishApplicationState(deps, applicationId);
  if (restoredPostingId !== null) {
    deps.eventBus?.publish({
      type: "postings.dismissal_changed",
      postingIds: [restoredPostingId],
      dismissedAt: null,
    });
  }
}

/** The queue's job: one claimed run, attempted and settled. */
export async function runSubmitJob(deps: SubmitDependencies, runId: string): Promise<void> {
  const row = getSubmitRunRow(deps.prepare.db, runId);
  if (!row) {
    return;
  }
  publishApplicationState(deps.prepare, row.applicationId);
  const attempt = await attemptSubmit(deps, {
    applicationId: row.applicationId,
    trigger: SubmitTriggerSchema.parse(row.trigger),
    dryRun: false,
    runId,
  });
  settleSubmitRun(deps.prepare, runId, row.applicationId, attempt);
}
