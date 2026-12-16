// The service worker owns every tab's frames. The side panel asks it to read, fill, or attach,
// and it fans each request out to the frames, one task per tab at a time, so reads never race.
// It relays what frames announce (a form that changed, a gap to draft, a submit) and is the only
// writer of the session's fill reports. It holds nothing that must survive its own restart.
import { BOARD_LAYOUTS } from "@nightswatch/form-driver";
import { loadConnection, pairedConnection } from "./lib/connection.js";
import { saveToDisk, setFilesWithDebugger } from "./lib/debugger-attach.js";
import { draftFields, markSubmitted, matchTab } from "./lib/engine.js";
import { launcherJob } from "./lib/launcher.js";
import {
  ATTACH_MARKER,
  type AttachResult,
  type DraftedAnswer,
  type FrameEvent,
  type FrameJob,
  type FrameReply,
  type FrameRequest,
  type FrameResponses,
  type PanelRequest,
  type PanelResponses,
  type Reply,
  type TabForms,
  type WireFile,
  type WireFiles,
  type WorkerEvent,
  respond,
  unwrap,
} from "./lib/messages.js";
import { recordReports } from "./lib/report-store.js";
import { confirmationState } from "./lib/submission.js";
import { type TabQueue, createTabQueue } from "./lib/tab-queue.js";

/** A form announces changes in bursts while a step renders; tell the panel once it settles. */
const CHANGE_SETTLE_MS = 300;

type SubmitIntent = Extract<FrameEvent, { kind: "frame.submitting" }>;
const pending = new Map<number, SubmitIntent>();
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

chrome.tabs.onRemoved.addListener((tabId) => {
  pending.delete(tabId);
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

/** Fills frame by frame, so the walk the person watches moves through one form at a time. */
async function fillTab(
  tabId: number,
  job: FrameJob,
  files: WireFiles,
  draft: boolean,
): Promise<TabForms> {
  const replies: { frameId: number; reply: FrameReply | null }[] = [];
  for (const frame of await jobFramesOf(tabId, job)) {
    replies.push({
      frameId: frame.frameId,
      reply: await askFrame(tabId, frame.frameId, { kind: "frame.fill", job, files, draft }),
    });
  }
  return record(job, tabForms(replies));
}

/**
 * The resume through the DOM first, then through the debugger when the page ignores that, and
 * otherwise handed to the person to attach.
 */
async function attachTab(tabId: number, job: FrameJob, file: WireFile): Promise<AttachResult> {
  for (const frame of await jobFramesOf(tabId, job)) {
    const attempt = await askFrame(tabId, frame.frameId, { kind: "frame.attach", job, file });
    if (!attempt || attempt.kind === "absent") {
      continue;
    }
    if (attempt.kind === "verified") {
      return { kind: "verified", via: "data_transfer" };
    }
    if (attempt.marker === null) {
      return { kind: "download", reason: attempt.reason };
    }
    try {
      const path = await saveToDisk(file, job.applicationId);
      await setFilesWithDebugger(tabId, { attribute: ATTACH_MARKER, value: attempt.marker }, path);
    } catch (error) {
      return { kind: "download", reason: error instanceof Error ? error.message : String(error) };
    }
    const landed = await askFrame(tabId, frame.frameId, { kind: "frame.await_upload", job });
    return landed
      ? { kind: "verified", via: "debugger" }
      : { kind: "download", reason: "The page didn't take the file from the debugger either" };
  }
  return { kind: "absent" };
}

async function handlePanel(request: PanelRequest): Promise<PanelResponses[PanelRequest["kind"]]> {
  const intent = pending.get(request.tabId);
  if (intent && "job" in request && intent.applicationId !== request.job.applicationId) {
    pending.delete(request.tabId);
  }
  switch (request.kind) {
    case "tab.urls": {
      const tab = await chrome.tabs.get(request.tabId);
      const frames = await framesOf(request.tabId);
      return {
        tabUrl: tab.url ?? "",
        frameUrls: frames.filter((frame) => frame.frameId !== 0).map((frame) => frame.url),
      };
    }
    case "tab.read":
      return queueFor(request.tabId).read(() => readTab(request.tabId, request.job));
    case "tab.fill":
      return queueFor(request.tabId).run(() =>
        fillTab(request.tabId, request.job, request.files, request.draft),
      );
    case "tab.attach":
      return queueFor(request.tabId).run(() => attachTab(request.tabId, request.job, request.file));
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

async function draftForFrame(
  applicationId: string,
  fields: Extract<FrameEvent, { kind: "frame.draft" }>["fields"],
): Promise<DraftedAnswer[]> {
  const connection = pairedConnection(await loadConnection());
  if (!connection) {
    throw new Error("Pair the extension first");
  }
  const drafted = await draftFields(connection, applicationId, fields);
  return drafted.map((entry) => ({ key: entry.field.key, answer: entry.answer }));
}

/** Follow only the submitting frame across document changes, even with the panel closed. */
async function trackSubmission(
  tabId: number,
  frameId: number,
  intent: SubmitIntent,
): Promise<null> {
  const { applicationId, source, report } = intent;
  const deadline = Date.now() + 120_000;
  pending.set(tabId, intent);
  try {
    const reports = await recordReports(applicationId, [report]);
    if (source === "workday") {
      return null;
    }
    const connection = pairedConnection(await loadConnection());
    if (!connection) {
      return null;
    }
    // Every frame received the job. Verify the submitting frame independently of its siblings.
    const match = await matchTab(connection, { tabUrl: report.frameUrl, frameUrls: [] });
    if (
      match.match !== "prepared" ||
      match.application.id !== applicationId ||
      match.posting.source !== source ||
      match.application.status !== "needs_input"
    ) {
      return null;
    }
    const form = new URL(report.frameUrl);
    while (pending.get(tabId) === intent && Date.now() < deadline) {
      const page = await askFrame(tabId, frameId, { kind: "frame.confirmation", source });
      if (page) {
        const state = confirmationState(source, form, new URL(page.url), page.marker);
        if (state === "unrelated") {
          break;
        }
        if (state === "confirmed" && pending.get(tabId) === intent && Date.now() < deadline) {
          await markSubmitted(connection, applicationId, reports);
          const event: WorkerEvent = { kind: "tab.submitted", tabId };
          chrome.runtime.sendMessage(event).catch(() => {});
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return null;
  } finally {
    if (pending.get(tabId) === intent) {
      pending.delete(tabId);
    }
  }
}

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
      case "frame.submitting":
        return (
          sender.frameId !== undefined &&
          respond(trackSubmission(tabId, sender.frameId, event), sendResponse)
        );
      case "frame.draft":
        return respond(draftForFrame(event.applicationId, event.fields), sendResponse);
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
