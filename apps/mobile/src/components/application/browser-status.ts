import type { MobileAutofillOutcome, MobileAutofillProgress } from "../../lib/browser-autofill";
import type { StatusTone } from "../../lib/view-models";

export interface BrowserSession {
  progress: MobileAutofillProgress | null;
  outcome: MobileAutofillOutcome | null;
  autofillError: string | null;
  loadError: string | null;
  submitted: boolean;
}

export interface BrowserStatus {
  text: string;
  tone: StatusTone;
}

function withoutFinalPeriod(text: string): string {
  return text.trim().replace(/\.+$/, "");
}

/** The status strip's line, or null when there is nothing worth saying. */
export function describeBrowserStatus(session: BrowserSession): BrowserStatus | null {
  const { progress, outcome, autofillError, loadError, submitted } = session;
  if (submitted) {
    return { text: "Marked submitted", tone: "success" };
  }
  if (progress) {
    return {
      text: progress.phase === "drafting" ? "Drafting remaining answers…" : "Autofilling…",
      tone: "info",
    };
  }
  if (loadError) {
    return {
      text: `${withoutFinalPeriod(loadError)}. Reload, open in Safari, or finish on Mac`,
      tone: "warning",
    };
  }
  if (autofillError) {
    return {
      text: `${withoutFinalPeriod(autofillError)}. Try again, open in Safari, or finish on Mac`,
      tone: "warning",
    };
  }
  if (!outcome) {
    return null;
  }
  if (outcome.blocker) {
    return {
      text: `${withoutFinalPeriod(outcome.blocker.detail)}. Solve below, open in Safari, or finish on Mac`,
      tone: "warning",
    };
  }
  if (outcome.confirmed) {
    return { text: "Looks submitted · Tap Mark submitted to save it", tone: "info" };
  }
  if (outcome.resumeSavedToFiles) {
    return {
      text: `Saved ${outcome.resumeSavedToFiles} to Files · Tap Choose File, or finish on Mac`,
      tone: "info",
    };
  }
  if (outcome.totalCount === 0) {
    return { text: "No form here yet · Open the application form, then Autofill", tone: "muted" };
  }
  return {
    text: `Filled ${outcome.filledCount}/${outcome.totalCount} · Tap anything missed, or finish on Mac`,
    tone: "muted",
  };
}

export function describeAutofillLabel({
  progress,
  outcome,
}: Pick<BrowserSession, "progress" | "outcome">): string {
  const counts = progress ?? outcome;
  return counts && counts.totalCount > 0
    ? `Autofill ${counts.filledCount}/${counts.totalCount}`
    : "Autofill";
}

/** The host to show in the top bar, or an empty string for a URL without one. */
export function browserHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
