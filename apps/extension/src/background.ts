// The service worker owns every tab's frames. The side panel asks it to read, fill, or attach,
// and it fans each request out to the frames, one task per tab at a time, so reads never race.
// It relays what frames announce (a form that changed, a gap to draft, a submit) and is the only
// writer of the session's fill reports. It holds nothing that must survive its own restart.
import { BOARD_LAYOUTS } from "@nightswatch/form-driver";
import { parsePrepProblemUrl } from "@nightswatch/shared";
import { loadConnection, pairedConnection } from "./lib/connection.js";
import { saveToDisk, setFilesWithDebugger } from "./lib/debugger-attach.js";
import {
  draftFields,
  getFieldChat,
  markSubmitted,
  matchTab,
  resolveProfileFields,
  reviseField,
  unsubmitApplication,
} from "./lib/engine.js";
import { launcherJob } from "./lib/launcher.js";
import {
  ATTACH_MARKER,
  type FillReply,
  type FrameEvent,
  type FrameEventResponses,
  type FrameJob,
  type FrameReply,
  type FrameRequest,
  type FrameResponses,
  type PanelRequest,
  type PanelResponses,
  type PendingPrepCapture,
  type PrepCaptureDraft,
  type Reply,
  type TabForms,
  type WireFiles,
  type WorkerEvent,
  respond,
  unwrap,
} from "./lib/messages.js";
import { recordReports, storedReports } from "./lib/report-store.js";
import { confirmationState } from "./lib/submission.js";
import { type TabQueue, createTabQueue } from "./lib/tab-queue.js";
import {
  INTENT_MS,
  type TabState,
  applicationHint,
  forgetSubmission,
  rememberSubmission,
  saveTab,
  tabState,
} from "./lib/tab-state.js";

/** A form announces changes in bursts while a step renders; tell the panel once it settles. */
const CHANGE_SETTLE_MS = 300;
const MAX_DRAFT_ROUNDS = 5;

type SubmitIntent = Extract<FrameEvent, { kind: "frame.submitting" }>;

const queues = new Map<number, TabQueue>();
const changeTimers = new Map<number, ReturnType<typeof setTimeout>>();

function queueFor(tabId: number): TabQueue {
  let queue = queues.get(tabId);
  if (!queue) {
    queue = createTabQueue();
    queues.set(tabId, queue);
  }
  return queue;
}

function prepKey(tabId: number): string {
  return `prep:${tabId}`;
}

async function storedPrepCapture(tabId: number): Promise<PendingPrepCapture | null> {
  const key = prepKey(tabId);
  const data = await chrome.storage.session.get(key);
  const value = data[key];
  return value && typeof value === "object" ? (value as PendingPrepCapture) : null;
}

async function handlePrepAccepted(tabId: number, draft: PrepCaptureDraft): Promise<null> {
  const pending: PendingPrepCapture = {
    draft,
    capturedAt: Date.now(),
    trigger: "accepted",
  };
  await chrome.storage.session.set({ [prepKey(tabId)]: pending });
  await chrome.tabs.sendMessage(tabId, { kind: "panel.show" }, { frameId: 0 }).catch(() => {});
  const event: WorkerEvent = { kind: "tab.prep_ready", tabId, pending };
  chrome.runtime.sendMessage(event).catch(() => {});
  return null;
}

async function getPendingPrepCapture(tabId: number): Promise<PendingPrepCapture | null> {
  const stored = await storedPrepCapture(tabId);
  if (stored) {
    return stored;
  }
  let tabUrl = "";
  try {
    const tab = await chrome.tabs.get(tabId);
    tabUrl = tab.url ?? "";
  } catch {
    return null;
  }
  if (!parsePrepProblemUrl(tabUrl)) {
    return null;
  }
  const draft = await askFrame(tabId, 0, { kind: "frame.prep_read" });
  if (!draft) {
    return null;
  }
  return {
    draft,
    capturedAt: Date.now(),
    trigger: "manual",
  };
}

async function clearStalePrepCapture(tabId: number, url: string): Promise<void> {
  const stored = await storedPrepCapture(tabId);
  if (!stored) return;
  const parsed = parsePrepProblemUrl(url);
  if (parsed && parsed.source === stored.draft.source && parsed.slug === stored.draft.slug) {
    return;
  }
  await chrome.storage.session.remove(prepKey(tabId));
}

chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.remove(`tab:${tabId}`);
  void chrome.storage.session.remove(prepKey(tabId));
  void chrome.alarms.clear(`submit:${tabId}`);
  clearTimeout(changeTimers.get(tabId));
  changeTimers.delete(tabId);
  queues.delete(tabId);
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) {
    void chrome.tabs
      .sendMessage(tab.id, { kind: "panel.show" }, { frameId: 0 })
      .catch(() => chrome.runtime.openOptionsPage());
  }
});

/** Every frame of the tab, the top document first. */
async function framesOf(tabId: number): Promise<chrome.webNavigation.GetAllFrameResultDetails[]> {
  const frames = (await chrome.webNavigation.getAllFrames({ tabId })) ?? [];
  return frames.filter((frame) => /^https?:/.test(frame.url)).sort((a, b) => a.frameId - b.frameId);
}

/** One frame's answer, or null when the frame has no content script (yet, or ever). */
async function askFrame<K extends FrameRequest["kind"]>(
  tabId: number,
  frameId: number,
  request: Extract<FrameRequest, { kind: K }>,
): Promise<FrameResponses[K] | null> {
  let reply: Reply<FrameResponses[K]> | undefined;
  try {
    reply = await chrome.tabs.sendMessage(tabId, request, { frameId });
  } catch {
    return null;
  }
  return unwrap(reply);
}

function tabForms(replies: { frameId: number; reply: FrameReply | null }[]): TabForms {
  return {
    reached: replies.some((entry) => entry.reply !== null),
    supported: replies.some((entry) => entry.reply?.supported),
    forms: replies.flatMap(({ frameId, reply }) =>
      reply?.report ? [{ frameId, report: reply.report }] : [],
    ),
    confirmed: replies.some((entry) => entry.reply?.confirmed),
  };
}

async function record(job: FrameJob, forms: TabForms): Promise<TabForms> {
  if (forms.forms.length > 0) {
    await recordReports(
      job.applicationId,
      forms.forms.map((form) => form.report),
    );
  }
  return forms;
}

/**
 * Frames eligible to be read or filled for `job`. Recorded board layouts fan out to every frame
 * (e.g. a careers page embedding Greenhouse). Generic layouts stay on the top frame, same-origin
 * subframes, or subframes whose own URL is a recognized ATS posting, so third-party widgets never
 * receive profile data or a resume.
 */
async function jobFramesOf(
  tabId: number,
  job: FrameJob,
): Promise<chrome.webNavigation.GetAllFrameResultDetails[]> {
  const frames = await framesOf(tabId);
  if (BOARD_LAYOUTS[job.source]) {
    return frames;
  }
  const topOrigin = URL.parse(frames.find((frame) => frame.frameId === 0)?.url ?? "")?.origin;
  return frames.filter((frame) => {
    if (frame.frameId === 0) {
      return true;
    }
    const parsed = URL.parse(frame.url);
    if (!parsed) {
      return false;
    }
    return (topOrigin !== undefined && parsed.origin === topOrigin) || launcherJob(parsed) !== null;
  });
}

async function readTab(tabId: number, job: FrameJob): Promise<TabForms> {
  const frames = await jobFramesOf(tabId, job);
  const replies = await Promise.all(
    frames.map(async (frame) => ({
      frameId: frame.frameId,
      reply: await askFrame(tabId, frame.frameId, { kind: "frame.read", job }),
    })),
  );
  return record(job, tabForms(replies));
}

/** Finish profile and upload work in every frame before any frame waits on a model. */
async function fillTab(tabId: number, job: FrameJob, files: WireFiles) {
  const replies: { frameId: number; reply: FillReply | null }[] = [];
  let uploadFailed = false;
  for (const { frameId } of await jobFramesOf(tabId, job)) {
    const reply = await askFrame(tabId, frameId, { kind: "frame.fill", job, files });
    replies.push({ frameId, reply });
    if (reply?.uploadFailed) uploadFailed = true;
  }
  const { applicationId } = job;
  // A drafted choice can reveal another conditional question.
  for (let round = 0; round < MAX_DRAFT_ROUNDS; round += 1) {
    const count = replies.reduce((total, { reply }) => total + (reply?.pending ?? 0), 0);
    if (!count) break;
    const tab = await record(job, tabForms(replies));
    const event: WorkerEvent = { kind: "tab.drafting", tabId, applicationId, count, tab };
    chrome.runtime.sendMessage(event).catch(() => {});
    await Promise.all(
      replies.map(async (entry) => {
        if (!entry.reply?.pending) return;
        entry.reply = await askFrame(tabId, entry.frameId, {
          kind: "frame.fill_drafts",
          applicationId,
          files,
        });
        if (entry.reply?.uploadFailed) uploadFailed = true;
      }),
    );
  }
  const draftError = replies.find(({ reply }) => reply?.draftError)?.reply?.draftError;
  return { ...(await record(job, tabForms(replies))), uploadFailed, draftError };
}

async function handlePanel(request: PanelRequest): Promise<PanelResponses[PanelRequest["kind"]]> {
  switch (request.kind) {
    case "tab.bind":
      return queueFor(request.tabId).run(() => bindTab(request));
    case "tab.submit":
      return queueFor(request.tabId).run(async () => {
        const state = await tabState(request.tabId);
        if (!state || state.applicationId !== request.applicationId)
          throw new Error("The application changed");
        return finishSubmission(request.tabId, state, request.confirmationUrl);
      });
    case "tab.unsubmit":
      return queueFor(request.tabId).run(() =>
        revertSubmission(request.tabId, request.applicationId),
      );
    case "tab.urls": {
      const tab = await chrome.tabs.get(request.tabId);
      const frames = await framesOf(request.tabId);
      return {
        tabUrl: tab.url ?? "",
        applicationId: await applicationHint(request.tabId, tab.url ?? ""),
        frameUrls: frames.filter((frame) => frame.frameId !== 0).map((frame) => frame.url),
      };
    }
    case "tab.read":
      return queueFor(request.tabId).read(() => readTab(request.tabId, request.job));
    case "tab.fill":
      return queueFor(request.tabId).run(() => fillTab(request.tabId, request.job, request.files));
    case "tab.prep_pending":
      return getPendingPrepCapture(request.tabId);
    case "tab.prep_clear":
      await chrome.storage.session.remove(prepKey(request.tabId));
      return null;
    case "tab.panel_close":
      await chrome.tabs
        .sendMessage(request.tabId, { kind: "panel.hide" }, { frameId: 0 })
        .catch(() => {});
      return null;
    default: {
      const _exhaustive: never = request;
      return _exhaustive;
    }
  }
}

function announceChange(tabId: number): void {
  clearTimeout(changeTimers.get(tabId));
  changeTimers.set(
    tabId,
    setTimeout(() => {
      changeTimers.delete(tabId);
      const event: WorkerEvent = { kind: "tab.changed", tabId };
      // No panel open is fine: the next panel reads the tab when it opens.
      chrome.runtime.sendMessage(event).catch(() => {});
    }, CHANGE_SETTLE_MS),
  );
}

type FieldRequest = Extract<
  FrameEvent,
  {
    kind:
      | "frame.resolve_profile"
      | "frame.draft"
      | "frame.field_chat"
      | "frame.revise_field"
      | "frame.debugger_attach";
  }
>;

async function handleField(
  tabId: number,
  event: FieldRequest,
): Promise<FrameEventResponses[FieldRequest["kind"]]> {
  const { applicationId } = event;
  if ((await tabState(tabId))?.applicationId !== applicationId)
    throw new Error("The application changed");
  if (event.kind === "frame.debugger_attach") {
    const path = await saveToDisk(event.file, applicationId);
    await setFilesWithDebugger(tabId, { attribute: ATTACH_MARKER, value: event.marker }, path);
    return null;
  }
  const connection = pairedConnection(await loadConnection());
  if (!connection) throw new Error("Pair the extension first");
  switch (event.kind) {
    case "frame.resolve_profile":
      return resolveProfileFields(connection, applicationId, event.fields);
    case "frame.draft": {
      const drafted = await draftFields(connection, applicationId, event.fields);
      return drafted.map(({ field, answer }) => ({ key: field.key, answer }));
    }
    case "frame.revise_field":
      return reviseField(connection, applicationId, event.fieldKey, event.edit);
    case "frame.field_chat":
      return getFieldChat(connection, applicationId, event.fieldKey);
  }
}

type Bind = Extract<PanelRequest, { kind: "tab.bind" }>;

async function bindTab(request: Bind): Promise<null> {
  const { tabId, applicationId, source, tabUrl, submitted } = request;
  const previous = await tabState(tabId);
  const same = previous?.applicationId === applicationId ? previous : undefined;
  if (!submitted && same && same.phase === "submitting" && Date.now() - same.updatedAt <= INTENT_MS)
    return null;
  if (previous?.phase === "submitting") await chrome.alarms.clear(`submit:${tabId}`);
  const postingUrl = same?.postingUrl ?? tabUrl;
  const binding = {
    applicationId,
    source,
    postingUrl,
    origin: new URL(postingUrl).origin,
    updatedAt: Date.now(),
  };
  if (submitted) {
    const state = {
      ...binding,
      phase: "submitted" as const,
      confirmationUrl: same?.phase === "submitted" ? same.confirmationUrl : tabUrl,
    };
    await saveTab(tabId, state);
    await rememberSubmission(state);
  } else {
    if (same?.phase === "submitted") await forgetSubmission(applicationId);
    await saveTab(tabId, { ...binding, phase: "matched" });
  }
  return null;
}

async function revertSubmission(tabId: number, applicationId: string): Promise<null> {
  const connection = pairedConnection(await loadConnection());
  if (!connection) throw new Error("Pair the extension first");
  await unsubmitApplication(connection, applicationId);
  await forgetSubmission(applicationId);
  await chrome.alarms.clear(`submit:${tabId}`);
  const state = await tabState(tabId);
  if (state?.applicationId === applicationId) {
    const { source, postingUrl, origin } = state;
    await saveTab(tabId, {
      applicationId,
      source,
      postingUrl,
      origin,
      phase: "matched",
      updatedAt: Date.now(),
    });
  }
  return null;
}

async function finishSubmission(
  tabId: number,
  state: TabState,
  confirmationUrl: string,
): Promise<null> {
  const connection = pairedConnection(await loadConnection());
  if (!connection) throw new Error("Pair the extension first");
  const reports = await storedReports(state.applicationId);
  await markSubmitted(connection, state.applicationId, reports, confirmationUrl);
  const { applicationId, source, postingUrl, origin } = state;
  const submitted = {
    applicationId,
    source,
    postingUrl,
    origin,
    phase: "submitted" as const,
    confirmationUrl,
    updatedAt: Date.now(),
  };
  await rememberSubmission(submitted);
  await saveTab(tabId, submitted);
  await chrome.alarms.clear(`submit:${tabId}`);
  const event: WorkerEvent = { kind: "tab.submitted", tabId };
  chrome.runtime.sendMessage(event).catch(() => {});
  chrome.tabs.sendMessage(tabId, { kind: "panel.show" }, { frameId: 0 }).catch(() => {});
  return null;
}

async function startSubmission(
  tabId: number,
  frameId: number,
  formUrl: string,
  intent: SubmitIntent,
): Promise<null> {
  const state = await tabState(tabId);
  if (
    !state ||
    state.phase === "submitted" ||
    !formUrl ||
    (intent.applicationId && state.applicationId !== intent.applicationId)
  )
    return null;
  const form = new URL(formUrl);
  // Never accept a submit from an unrelated widget or a different posting in a reused tab.
  if (
    form.origin !== state.origin ||
    launcherJob(form) !== launcherJob(new URL(state.postingUrl))
  ) {
    if (!launcherJob(form)) return null;
    const connection = pairedConnection(await loadConnection());
    if (!connection) return null;
    const match = await matchTab(connection, { tabUrl: formUrl, frameUrls: [] });
    if (
      match.match !== "prepared" ||
      match.application.id !== state.applicationId ||
      match.application.status !== "needs_input"
    )
      return null;
  }
  if (state.phase === "submitting" && state.confirmationUrl) return null;
  if (intent.report) await recordReports(state.applicationId, [intent.report]);
  const pending = {
    ...state,
    phase: "submitting" as const,
    frameId,
    formUrl,
    updatedAt: Date.now(),
  };
  await saveTab(tabId, pending);
  await chrome.alarms.create(`submit:${tabId}`, { periodInMinutes: 0.5 });
  // The navigation can commit before this message finishes. Probe the current document too.
  return checkSubmission(tabId);
}

async function checkSubmission(
  tabId: number,
  frameId?: number,
  navigationUrl?: string,
  leftTab = false,
): Promise<null> {
  const state = await tabState(tabId);
  if (state?.phase !== "submitting") {
    if (frameId === undefined) await chrome.alarms.clear(`submit:${tabId}`);
    return null;
  }
  if (state.confirmationUrl) return finishSubmission(tabId, state, state.confirmationUrl);
  if (frameId !== undefined && frameId !== state.frameId && frameId !== 0) return null;
  let url = navigationUrl;
  const form = new URL(state.formUrl);
  let result =
    leftTab || Date.now() - state.updatedAt > INTENT_MS
      ? "unrelated"
      : url
        ? confirmationState(state.source, form, new URL(url), false)
        : "waiting";
  if (result === "waiting") {
    const page = await askFrame(tabId, frameId ?? state.frameId, {
      kind: "frame.confirmation",
      source: state.source,
    });
    if (!page) return null;
    url = page.url;
    result = confirmationState(state.source, form, new URL(url), page.marker);
  }
  if (result === "unrelated") {
    await chrome.alarms.clear(`submit:${tabId}`);
    const { applicationId, source, postingUrl, origin } = state;
    await saveTab(tabId, {
      applicationId,
      source,
      postingUrl,
      origin,
      phase: "matched",
      updatedAt: Date.now(),
    });
  } else if (result === "confirmed" && url) {
    // Keep evidence across worker suspension and transient failures of the idempotent POST.
    await saveTab(tabId, { ...state, confirmationUrl: url });
    await finishSubmission(tabId, state, url);
  }
  return null;
}

function navigation({
  tabId,
  frameId,
  url,
  transitionType,
  completed = false,
}: {
  tabId: number;
  frameId: number;
  url: string;
  transitionType?: string;
  completed?: boolean;
}) {
  if (frameId === 0) {
    void clearStalePrepCapture(tabId, url).catch(() => {});
  } else if (completed && /^https?:/.test(url)) {
    announceChange(tabId);
  }
  const leftTab =
    frameId === 0 &&
    ["typed", "auto_bookmark", "generated", "keyword", "keyword_generated"].includes(
      transitionType ?? "",
    );
  void queueFor(tabId)
    .run(() => checkSubmission(tabId, frameId, url, leftTab))
    .catch(() => {});
}
chrome.webNavigation.onCommitted.addListener(navigation);
chrome.webNavigation.onHistoryStateUpdated.addListener(navigation);
chrome.webNavigation.onCompleted.addListener((details) =>
  navigation({ ...details, completed: true }),
);
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (!name.startsWith("submit:")) return;
  const tabId = Number(name.slice(7));
  void queueFor(tabId)
    .run(() => checkSubmission(tabId))
    .catch(() => {});
});

chrome.runtime.onMessage.addListener(
  (message: PanelRequest | FrameEvent, sender, sendResponse: (reply: Reply<unknown>) => void) => {
    if (sender.id !== chrome.runtime.id) {
      return false;
    }
    if (message.kind.startsWith("tab.")) {
      return respond(handlePanel(message as PanelRequest), sendResponse);
    }
    const tabId = sender.tab?.id;
    if (tabId === undefined) {
      return false;
    }
    const event = message as FrameEvent;
    switch (event.kind) {
      case "frame.tab":
        return respond(Promise.resolve(tabId), sendResponse);
      case "frame.controls_changed":
        announceChange(tabId);
        return respond(Promise.resolve(null), sendResponse);
      case "frame.lookup":
        return respond(
          applicationHint(tabId, event.url).then((id) => id ?? null),
          sendResponse,
        );
      case "frame.confirmed":
        return respond(
          queueFor(tabId).run(() => checkSubmission(tabId, sender.frameId)),
          sendResponse,
        );
      case "frame.submitting":
        return respond(
          queueFor(tabId).run(() =>
            startSubmission(tabId, sender.frameId ?? 0, sender.url ?? "", event),
          ),
          sendResponse,
        );
      case "frame.debugger_attach":
      case "frame.resolve_profile":
      case "frame.revise_field":
      case "frame.field_chat":
      case "frame.draft":
        return respond(handleField(tabId, event), sendResponse);
      case "frame.prep_accepted":
        return respond(handlePrepAccepted(tabId, event.draft), sendResponse);
      case "frame.revised":
      case "frame.step":
        // For the panel, which shows the walk's progress.
        return false;
      default: {
        const _exhaustive: never = event;
        return _exhaustive;
      }
    }
  },
);
