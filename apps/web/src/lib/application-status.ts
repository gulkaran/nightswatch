import { describeSubmitProgress } from "@/lib/submit";
import type {
  ApplicationLatestStep,
  ApplicationStatus,
  ApplicationSummary,
  NeedsInputReason,
  PipelineStage,
} from "@nightswatch/shared";

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  working: "Working",
  needs_input: "Needs Input",
  submitted: "Submitted",
  screening: "Screening",
  interviewing: "Interviewing",
  post_interview: "Post-Interview",
  offer: "Offer",
  filtered: "Filtered",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

type StatusTone = "attention" | "progress" | "done" | "failed";

export interface ApplicationStatusLabel {
  text: string;
  tone: StatusTone;
}

function describeNeedsInput(reason: NeedsInputReason | null): ApplicationStatusLabel {
  switch (reason) {
    case null:
    case "review_before_submit":
      return { text: "Ready for your review", tone: "attention" };
    case "extension_required":
      return { text: "Finish in your browser", tone: "attention" };
    case "unresolved_fields":
      return { text: "Answers need your input", tone: "attention" };
    case "blocker_captcha":
      return { text: "Blocked by CAPTCHA", tone: "attention" };
    case "blocker_auth":
      return { text: "Sign-in required", tone: "attention" };
    case "blocker_verification_code":
      return { text: "Security code needed", tone: "attention" };
    case "submit_unconfirmed":
      return { text: "Submission not confirmed", tone: "attention" };
    case "blocker_submission_error":
      return { text: "Submission failed", tone: "failed" };
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

const STAGE_COPY: Record<PipelineStage, { running: string; done: string }> = {
  assistant: { running: "Asking Raven", done: "Raven replied" },
  discover: { running: "Discovering posting", done: "Posting discovered" },
  filter: { running: "Checking fit", done: "Fit confirmed" },
  extract_keywords: { running: "Extracting keywords", done: "Keywords extracted" },
  tailor_resume: { running: "Tailoring resume", done: "Resume tailored" },
  capture_form: { running: "Reading application form", done: "Application form read" },
  draft_answers: { running: "Drafting application answers", done: "Application answers drafted" },
  fill: { running: "Filling application", done: "Application filled" },
  submit: { running: "Submitting application", done: "Application submitted" },
};

function describeStep(step: ApplicationLatestStep): ApplicationStatusLabel {
  const copy = STAGE_COPY[step.stage];
  switch (step.status) {
    case "pending":
    case "running":
      return { text: copy.running, tone: "progress" };
    case "succeeded":
    case "skipped":
      return { text: copy.done, tone: "done" };
    case "failed":
      return { text: `${copy.running} failed`, tone: "failed" };
    default: {
      const _exhaustive: never = step.status;
      return _exhaustive;
    }
  }
}

export function describeApplicationStatus(
  application: ApplicationSummary,
): ApplicationStatusLabel | null {
  if (application.status === "needs_input") {
    return describeNeedsInput(application.needsInputReason);
  }
  const submitting = describeSubmitProgress(application.submitStatus);
  if (application.status === "working" && submitting) {
    return { text: submitting, tone: "progress" };
  }
  if (application.prepareStatus === "queued") {
    return { text: "Queued to prepare", tone: "progress" };
  }
  if (application.prepareStatus === "failed") {
    return { text: "Prepare failed", tone: "failed" };
  }
  if (application.latestStep) {
    return describeStep(application.latestStep);
  }
  if (application.status === "working") {
    return { text: "Not prepared yet", tone: "progress" };
  }
  return null;
}
