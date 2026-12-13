import type {
  FieldAnswer,
  FillReport,
  NeedsInputReason,
  SubmitMode,
  SubmitTrigger,
} from "@nightswatch/shared";

/** A submit gate that held the run back, and where it leaves the application. */
export interface GateFailure {
  gate: "automatic_board" | "submit_allowed" | "answers_ready" | "fill_verified";
  reason: NeedsInputReason;
  detail: string;
}

const LISTED_LABELS = 3;

/** The first few entries, then how many more. */
function listSome(items: readonly string[]): string {
  const shown = items.slice(0, LISTED_LABELS);
  const rest = items.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
}

function quoted(entry: FillReport["fields"][number]): string {
  return `"${entry.field.label}"`;
}

/**
 * Gates 1 and 5, checked before the browser opens: the board is automatic, and either the user
 * pressed Submit or Auto Submit is still on.
 */
export function checkSubmitAllowed(input: {
  submitMode: SubmitMode;
  trigger: SubmitTrigger;
  autoSubmit: boolean;
}): GateFailure | null {
  if (input.submitMode !== "automatic") {
    return {
      gate: "automatic_board",
      reason: "extension_required",
      detail: "This board is submitted from your browser with the extension",
    };
  }
  if (input.trigger === "auto" && !input.autoSubmit) {
    return {
      gate: "submit_allowed",
      reason: "review_before_submit",
      detail: "Auto Submit is off, so this application waits for your Submit",
    };
  }
  return null;
}

/**
 * Gates 2 and 3, on the filled page: every field the page renders has a ready answer, and every
 * one of them reads back as that answer. A stored answer the page doesn't render (`missing`) isn't
 * sent, so it can't be wrong and doesn't hold the run back. Gate 4, a CAPTCHA or sign-in, is the
 * page's to report and is checked before these.
 */
export function checkFilledForm(
  report: FillReport,
  answers: ReadonlyMap<string, FieldAnswer>,
): GateFailure | null {
  const rendered = report.fields.filter((entry) => entry.status !== "missing");
  const unanswered = rendered.filter(
    (entry) => (answers.get(entry.field.key)?.status ?? "unresolved") === "unresolved",
  );
  if (unanswered.length > 0) {
    return {
      gate: "answers_ready",
      reason: "unresolved_fields",
      detail: `${unanswered.length} ${unanswered.length === 1 ? "field has" : "fields have"} no answer: ${listSome(unanswered.map(quoted))}`,
    };
  }
  const unreviewed = rendered.filter(
    (entry) => answers.get(entry.field.key)?.status === "needs_review",
  );
  if (unreviewed.length > 0) {
    return {
      gate: "answers_ready",
      reason: "review_before_submit",
      detail: `${unreviewed.length} ${unreviewed.length === 1 ? "answer needs" : "answers need"} your review: ${listSome(unreviewed.map(quoted))}`,
    };
  }
  const unverified = rendered.filter((entry) => entry.status !== "verified");
  if (unverified.length > 0) {
    return {
      gate: "fill_verified",
      reason: "blocker_submission_error",
      detail: `${unverified.length} ${unverified.length === 1 ? "field didn't" : "fields didn't"} take their answer: ${listSome(
        unverified.map((entry) =>
          entry.detail ? `${quoted(entry)} (${entry.detail})` : quoted(entry),
        ),
      )}`,
    };
  }
  return null;
}
