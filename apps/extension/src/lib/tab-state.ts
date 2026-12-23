import type { SourceId } from "@nightswatch/shared";
import { CONFIRMATION_PATH, submissionUrl } from "@nightswatch/shared/submission-url";

interface Binding {
  applicationId: string;
  source: SourceId;
  postingUrl: string;
  origin: string;
  updatedAt: number;
}

export type TabState = Binding &
  (
    | { phase: "matched" }
    | { phase: "submitting"; frameId: number; formUrl: string; confirmationUrl?: string }
    | { phase: "submitted"; confirmationUrl: string }
  );

export const INTENT_MS = 60_000;
type Receipt = Pick<Binding, "applicationId" | "source"> & { submittedAt: number };
type History = Record<string, Receipt>;

export async function tabState(tabId: number): Promise<TabState | undefined> {
  const key = `tab:${tabId}`;
  return (await chrome.storage.session.get(key))[key] as TabState | undefined;
}

export function saveTab(tabId: number, state: TabState): Promise<void> {
  return chrome.storage.session.set({ [`tab:${tabId}`]: state });
}

async function history(): Promise<History> {
  return ((await chrome.storage.local.get("submitted")).submitted as History) ?? {};
}

// Different tabs can finish together. Only the worker writes the shared URL index.
let writing = Promise.resolve();
export function rememberSubmission(state: TabState & { phase: "submitted" }): Promise<void> {
  const write = writing.then(async () => {
    const entries = new Map(Object.entries(await history()));
    for (const raw of [state.postingUrl, state.confirmationUrl]) {
      const key = submissionUrl(raw);
      if (!key) continue;
      entries.delete(key);
      entries.set(key, {
        applicationId: state.applicationId,
        source: state.source,
        submittedAt: state.updatedAt,
      });
    }
    const recent = [...entries].reverse().sort((a, b) => b[1].submittedAt - a[1].submittedAt);
    await chrome.storage.local.set({ submitted: Object.fromEntries(recent.slice(0, 200)) });
  });
  writing = write.catch(() => {});
  return write;
}

export function forgetSubmission(applicationId: string): Promise<void> {
  const write = writing.then(async () => {
    const entries = Object.entries(await history()).filter(
      ([, receipt]) => receipt.applicationId !== applicationId,
    );
    await chrome.storage.local.set({ submitted: Object.fromEntries(entries) });
  });
  writing = write.catch(() => {});
  return write;
}

/** Never carry a previous job onto an unrelated page in a reused tab. */
export async function applicationHint(tabId: number, url: string): Promise<string | undefined> {
  const key = submissionUrl(url);
  if (!key) return;
  const state = await tabState(tabId);
  if (state) {
    const page = new URL(key);
    if (
      key === submissionUrl(state.postingUrl) ||
      (state.phase !== "matched" &&
        state.confirmationUrl &&
        key === submissionUrl(state.confirmationUrl)) ||
      (state.origin === page.origin &&
        (CONFIRMATION_PATH.test(page.pathname) ||
          (state.phase === "submitting" && Date.now() - state.updatedAt <= INTENT_MS)))
    ) {
      return state.applicationId;
    }
  }
  return (await history())[key]?.applicationId;
}
