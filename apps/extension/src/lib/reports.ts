import type { ApplicationField, FieldFillReport, FillReport, FormField } from "@nightswatch/shared";

/** The most reports the engine takes when marking an application submitted. */
export const MAX_REPORTS = 50;

/** The fields a report's page renders. Every report also lists stored fields it doesn't show. */
function shownKeys(report: FillReport): Set<string> {
  return new Set(
    report.fields.filter((entry) => entry.status !== "missing").map((entry) => entry.field.key),
  );
}

function within(inner: Set<string>, outer: Set<string>): boolean {
  for (const key of inner) {
    if (!outer.has(key)) {
      return false;
    }
  }
  return true;
}

/**
 * Adds a frame's newest report to the record of what the form holds, newest last. It replaces an
 * earlier report of the same frame when the fields one shows contain the other's: the same step,
 * filled again or with a conditional question shown or hidden. Any other report is a new step of
 * a multi-step form and joins the record, so the engine sees every step that was sent. A step
 * that shows no fields, such as a review page, adds nothing.
 */
export function mergeReport(reports: readonly FillReport[], next: FillReport): FillReport[] {
  const nextKeys = shownKeys(next);
  if (nextKeys.size === 0) {
    return reports.length > 0 ? [...reports] : [next];
  }
  const kept = reports.filter((report) => {
    if (report.frameUrl !== next.frameUrl) {
      return true;
    }
    const keys = shownKeys(report);
    return keys.size > 0 && !within(keys, nextKeys) && !within(nextKeys, keys);
  });
  return [...kept, next].slice(-MAX_REPORTS);
}

/** Each field's newest entry across the record, in the order the fields first appeared. */
function latestEntries(reports: readonly FillReport[]): FieldFillReport[] {
  const latest = new Map<string, FieldFillReport>();
  for (const report of reports) {
    for (const entry of report.fields) {
      latest.set(entry.field.key, entry);
    }
  }
  return [...latest.values()];
}

/**
 * Where a required field stands for the person: holding the planned answer, still blank,
 * holding something else, or waiting on an answer only they can give.
 */
export type ChecklistState = "filled" | "empty" | "different" | "needs_you";

export interface ChecklistItem {
  key: string;
  label: string;
  state: ChecklistState;
}

function stateOf(entry: FieldFillReport): ChecklistState {
  switch (entry.status) {
    case "verified":
      return "filled";
    case "mismatch":
      return entry.observed === null ? "empty" : "different";
    default:
      return "needs_you";
  }
}

/** The required fields the form renders and where each stands, from the newest reports. */
export function checklist(reports: readonly FillReport[]): ChecklistItem[] {
  return latestEntries(reports)
    .filter((entry) => entry.field.required && entry.status !== "missing")
    .map((entry) => ({ key: entry.field.key, label: entry.field.label, state: stateOf(entry) }));
}

/**
 * Fields the page shows that Prepare never saw and nobody has answered: what "Draft missing
 * answers" sends the engine. A file field has nothing to draft.
 */
export function draftableGaps(
  reports: readonly FillReport[],
  stored: readonly ApplicationField[],
): FormField[] {
  const storedKeys = new Set(stored.map((entry) => entry.field.key));
  return latestEntries(reports)
    .filter(
      (entry) =>
        entry.status === "unresolved" &&
        entry.field.source === "page" &&
        entry.field.kind !== "file" &&
        !storedKeys.has(entry.field.key),
    )
    .map((entry) => entry.field);
}

/** Required stored fields with no answer: Prepare left them for the person to answer in the app. */
export function unansweredInApp(stored: readonly ApplicationField[]): FormField[] {
  return stored
    .filter((entry) => entry.field.required && entry.answer.status === "unresolved")
    .map((entry) => entry.field);
}
