import type { SourceId } from "@nightswatch/shared";
import { CONFIRMATION_PATH, postingPath } from "@nightswatch/shared/submission-url";
import { launcherJob } from "./launcher.js";

export type ConfirmationState = "waiting" | "confirmed" | "unrelated";

const ACTION = /\b(?:submit|apply|send\s+(?:my\s+|your\s+)?application|complete|finish)\b/i;
const STEP = /\b(?:back|previous|cancel|save(?:\s+as)?\s+draft|next|continue)\b/i;
const AUTH =
  /\b(?:sign\s*in|log\s*in|login|sign\s*up|create\s*account|register|verify|forgot\s*password|reset\s*password)\b/i;

export function isSubmitIntent(
  event: Pick<Event, "type" | "target" | "isTrusted"> & { submitter?: HTMLElement | null },
  selector?: string,
): boolean {
  const submit = event.type === "submit";
  if (!submit && (event.type !== "click" || !event.isTrusted)) return false;
  const target = submit ? event.submitter : event.target instanceof Element ? event.target : null;
  const button = target?.closest(
    'button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]',
  );
  if (!button) return submit;
  const label = [
    button.textContent,
    button.getAttribute("aria-label"),
    button.getAttribute("value"),
    button.getAttribute("alt"),
  ].join(" ");
  if (AUTH.test(label)) return false;
  if (STEP.test(label) && !/\bsubmit\b/i.test(label)) return false;
  return submit || ACTION.test(label) || Boolean(selector && button.matches(selector));
}

/** Called only for the submitting frame (or a top-level redirect) during a live intent. */
export function confirmationState(
  source: SourceId,
  form: URL,
  page: URL,
  marker: boolean,
): ConfirmationState {
  if (!/^https?:$/.test(page.protocol)) return "unrelated";
  const before = launcherJob(form);
  const after = launcherJob(page);
  if (before && after && before !== after) return "unrelated";
  if (source === "greenhouse" && form.pathname === "/embed/job_app") {
    for (const key of ["for", "token"]) {
      if (page.searchParams.has(key) && page.searchParams.get(key) !== form.searchParams.get(key))
        return "unrelated";
    }
  }
  if (
    form.origin === page.origin &&
    postingPath(form.pathname) !== postingPath(page.pathname) &&
    (after || /\/(?:apply|application)\/?$/i.test(page.pathname)) &&
    source !== "workday"
  )
    return "unrelated";
  if (CONFIRMATION_PATH.test(page.pathname) && page.pathname !== form.pathname) return "confirmed";
  return marker ? "confirmed" : "waiting";
}
