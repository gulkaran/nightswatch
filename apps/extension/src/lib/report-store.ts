import type { FillReport } from "@nightswatch/shared";
import { mergeReport } from "./reports.js";

/**
 * The record of what each application's form holds, newest report last, kept for the browser
 * session so it outlives the side panel: a person may close the panel, press the employer's
 * submit, and come back to Mark as Submitted. The service worker is its only writer.
 */
export function reportsKey(applicationId: string): string {
  return `reports:${applicationId}`;
}

export async function storedReports(applicationId: string): Promise<FillReport[]> {
  const key = reportsKey(applicationId);
  const stored = await chrome.storage.session.get(key);
  const value: unknown = stored[key];
  return Array.isArray(value) ? (value as FillReport[]) : [];
}

const writes = new Map<string, Promise<unknown>>();

/** Merges reports into the record one write at a time, so two frames never drop each other's. */
export function recordReports(
  applicationId: string,
  reports: readonly FillReport[],
): Promise<FillReport[]> {
  const key = reportsKey(applicationId);
  const write = (writes.get(key) ?? Promise.resolve()).then(async () => {
    const merged = reports.reduce(mergeReport, await storedReports(applicationId));
    await chrome.storage.session.set({ [key]: merged });
    return merged;
  });
  writes.set(
    key,
    write.catch(() => {}),
  );
  return write;
}
