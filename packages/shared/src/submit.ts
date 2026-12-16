import { z } from "zod";
import {
  type ApplicationStatus,
  type NeedsInputReason,
  SOURCE_REGISTRY,
  type SourceId,
  SourceIdSchema,
} from "./domain.js";
import { FillReportSchema } from "./form.js";

/** Who asked the Submit Runner to submit: Auto Submit once Prepare finished, or the user. */
export const SubmitTriggerSchema = z.enum(["auto", "user"]);
export type SubmitTrigger = z.infer<typeof SubmitTriggerSchema>;

/**
 * A Submit Runner run's place in its queue. `submitting` starts the moment the runner clicks the
 * employer's submit button, so a run a restart interrupts there is never run again.
 */
export const SubmitRunStatusSchema = z.enum([
  "queued",
  "running",
  "submitting",
  "awaiting_verification_code",
  "finished",
]);
export type SubmitRunStatus = z.infer<typeof SubmitRunStatusSchema>;

/**
 * What a finished run found. Counted per board, so a board whose runs keep meeting CAPTCHAs can
 * go back to `assisted`. `error` is a run that broke before it could find any of the others.
 */
export const SubmitOutcomeSchema = z.enum([
  "submitted",
  "captcha",
  "login_wall",
  "verification_code_timeout",
  "unconfirmed",
  "gate_failed",
  "error",
]);
export type SubmitOutcome = z.infer<typeof SubmitOutcomeSchema>;

const SubmitRunBaseShape = {
  id: z.string().min(1),
  applicationId: z.string().min(1),
  trigger: SubmitTriggerSchema,
  queuedAt: z.string().datetime({ offset: true }),
};

/** One Submit Runner run of one application. */
export const SubmitRunSchema = z.discriminatedUnion("status", [
  z.object({ ...SubmitRunBaseShape, status: z.literal("queued") }),
  z.object({
    ...SubmitRunBaseShape,
    status: z.literal("running"),
    startedAt: z.string().datetime({ offset: true }),
  }),
  z.object({
    ...SubmitRunBaseShape,
    status: z.literal("submitting"),
    startedAt: z.string().datetime({ offset: true }),
  }),
  z.object({
    ...SubmitRunBaseShape,
    status: z.literal("awaiting_verification_code"),
    startedAt: z.string().datetime({ offset: true }),
    detail: z.string().nullable(),
  }),
  z.object({
    ...SubmitRunBaseShape,
    status: z.literal("finished"),
    startedAt: z.string().datetime({ offset: true }),
    finishedAt: z.string().datetime({ offset: true }),
    outcome: SubmitOutcomeSchema,
    /** What stopped the run, in a sentence. Null when it submitted. */
    detail: z.string().nullable(),
    /** The page the run ended on. Null when it never opened the posting. */
    finalUrl: z.string().nullable(),
    /** The Form Driver's report from the posting's page. Null when the run never filled it. */
    fillReport: FillReportSchema.nullable(),
    /** Whether `GET /api/applications/<id>/submit-runs/<runId>/screenshot.png` serves a picture. */
    hasScreenshot: z.boolean(),
  }),
]);
export type SubmitRun = z.infer<typeof SubmitRunSchema>;

export const SubmitApplicationResponseSchema = z.object({ run: SubmitRunSchema });
export type SubmitApplicationResponse = z.infer<typeof SubmitApplicationResponseSchema>;

export const SubmitVerificationCodeRequestSchema = z.object({
  code: z.string().trim().min(1).max(32),
});
export type SubmitVerificationCodeRequest = z.infer<typeof SubmitVerificationCodeRequestSchema>;

export const SubmitVerificationCodeResponseSchema = z.object({
  accepted: z.boolean(),
});
export type SubmitVerificationCodeResponse = z.infer<typeof SubmitVerificationCodeResponseSchema>;

/** Finished runs on one board, by outcome. */
export const BoardSubmitOutcomesSchema = z.object({
  source: SourceIdSchema,
  runs: z.number().int().nonnegative(),
  outcomes: z.object(
    Object.fromEntries(
      SubmitOutcomeSchema.options.map((outcome) => [outcome, z.number().int().nonnegative()]),
    ) as Record<SubmitOutcome, z.ZodNumber>,
  ),
  /** The share of runs that met a CAPTCHA, from 0 to 1. */
  captchaRate: z.number().min(0).max(1),
});
export type BoardSubmitOutcomes = z.infer<typeof BoardSubmitOutcomesSchema>;

export const SubmitOutcomesResponseSchema = z.object({
  boards: z.array(BoardSubmitOutcomesSchema),
});
export type SubmitOutcomesResponse = z.infer<typeof SubmitOutcomesResponseSchema>;

/** The button an application waiting on the user shows. */
export type ApplicationAction = "submit" | "open_posting";

/**
 * What the user does next with an application in Needs Your Input. Automatic boards submit
 * through the Submit Runner; assisted boards, and an automatic one the runner can't get past
 * (a CAPTCHA, a sign-in, a click it couldn't confirm), finish in the user's browser with the
 * extension. Null when the answers come first.
 */
export function nextApplicationAction(input: {
  source: SourceId;
  status: ApplicationStatus;
  needsInputReason: NeedsInputReason | null;
}): ApplicationAction | null {
  if (input.status !== "needs_input") {
    return null;
  }
  if (SOURCE_REGISTRY[input.source].submitMode === "assisted") {
    return "open_posting";
  }
  const reason = input.needsInputReason;
  switch (reason) {
    case null:
    case "review_before_submit":
    case "blocker_submission_error":
    case "blocker_verification_code":
      return "submit";
    case "unresolved_fields":
      return null;
    case "extension_required":
    case "blocker_captcha":
    case "blocker_auth":
    case "submit_unconfirmed":
      return "open_posting";
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}
