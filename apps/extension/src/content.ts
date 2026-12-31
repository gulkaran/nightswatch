import {
  DEFAULT_TIMING,
  adapterFor,
  detectVerificationCode,
  expandRepeatingSections,
  extract,
  isLoginForm,
  layoutForSource,
  queryAllDeep,
  submissionConfirmed,
} from "@nightswatch/form-driver";
import { parsePrepProblemUrl } from "@nightswatch/shared";
import { syncOverlays } from "./lib/field-overlay.js";
import {
  fillFrame,
  flagReport,
  layoutFor,
  readFrame,
  reconciled,
  retryResume,
} from "./lib/frame.js";
import { NUMBERED_LINK, expandLinkRows } from "./lib/link-rows.js";
import {
  type FillReply,
  type FrameEvent,
  type FrameJob,
  type FrameRequest,
  type FrameResponses,
  type Reply,
  type WireFiles,
  errorText,
  respond,
  tellExtension,
} from "./lib/messages.js";
import {
  type PrepTrackerHandle,
  createPrepTracker,
  extractPrepDraftFromDocument,
} from "./lib/prep-tracker.js";
import { isSubmitIntent } from "./lib/submission.js";
import { visibleWalk } from "./lib/walk.js";

const CONTROLS = 'input, select, textarea, [role="combobox"], iframe';
/** Mutations arrive in bursts while a step renders; count controls once the burst settles. */
const RECOUNT_DELAY_MS = 250;

let controls: Element[] = [];
let confirmationObserver: MutationObserver | undefined;

function watchConfirmation(source: FrameJob["source"]): boolean {
  const layout = layoutForSource(source);
  const confirmed = () => submissionConfirmed(document, layout, controls);
  if (confirmed()) return true;
  if (!confirmationObserver) {
    let timer: number | undefined;
    const observer = new MutationObserver(() => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        if (confirmed()) {
          observer.disconnect();
          announce({ kind: "frame.confirmed" });
        }
      }, RECOUNT_DELAY_MS);
    });
    confirmationObserver = observer;
    observer.observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["hidden", "style", "class", "disabled", "aria-disabled"],
    });
    window.setTimeout(() => {
      observer.disconnect();
      if (confirmationObserver === observer) confirmationObserver = undefined;
    }, 60_000);
  }
  return false;
}

let currentJob: FrameJob | null = null;
let watching = false;

function announce(event: FrameEvent): void {
  // Nobody listening, such as a closed panel, is not an error for a notice.
  chrome.runtime.sendMessage(event).catch(() => {});
}

function countControls(): number {
  return queryAllDeep(document, CONTROLS).length;
}

function watch(): void {
  if (watching) {
    return;
  }
  watching = true;
  document.addEventListener(
    "change",
    (event) => {
      if (event.isTrusted) announce({ kind: "frame.controls_changed" });
    },
    true,
  );
  let count = countControls();
  let timer: number | null = null;
  const observer = new MutationObserver(() => {
    if (timer !== null) {
      return;
    }
    timer = window.setTimeout(() => {
      timer = null;
      observeTrees();
      const next = countControls();
      updateOverlays();
      if (next !== count) {
        count = next;
        announce({ kind: "frame.controls_changed" });
      }
    }, RECOUNT_DELAY_MS);
  });
  function observeTrees() {
    const options = { childList: true, subtree: true };
    observer.observe(document, options);
    for (const host of queryAllDeep(document, "*")) {
      if (host.shadowRoot) observer.observe(host.shadowRoot, options);
    }
  }
  observeTrees();
}

// A page can submit before the panel has sent this frame its first job.
function submitIntent(event: Event) {
  const job = currentJob;
  const layout = job ? layoutFor(job) : undefined;
  if (
    !isSubmitIntent(event, layout?.submitButton) ||
    (layout && detectVerificationCode(document, layout))
  )
    return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const roots = layout?.formRoot ? queryAllDeep(document, layout.formRoot) : [];
  const root = target.closest("form") ?? roots[0] ?? document.body;
  if (root && isLoginForm(root)) return;
  if (layout && !layout.generic && !extract(document, layout)) return;
  const scope = roots.length > 0 ? roots : [root ?? document];
  controls = scope.flatMap((el) => [
    ...queryAllDeep(el, 'input:not([type="hidden"]), textarea, select, [role="combobox"]'),
  ]);
  if (layout && submissionConfirmed(document, layout, controls)) return;
  confirmationObserver?.disconnect();
  confirmationObserver = undefined;
  announce({
    kind: "frame.submitting",
    applicationId: job?.applicationId,
    report: job ? readFrame(document, job).report : null,
  });
}
document.addEventListener("click", submitIntent, true);
document.addEventListener("submit", submitIntent, true);

// Remember the text as drafting starts so an answer typed while waiting wins.
const pending = new Map<string, string | undefined>();

function updateOverlays() {
  if (!currentJob) return;
  syncOverlays(currentJob, pending, (key, answer) => {
    const entry = currentJob?.fields.find(({ field }) => field.key === key);
    if (entry && answer && currentJob) {
      entry.answer = answer;
      announce({ kind: "frame.revised", applicationId: currentJob.applicationId, key, answer });
    }
    announce({ kind: "frame.controls_changed" });
  });
}

async function fillPass(job: FrameJob, files: WireFiles, drafting: boolean): Promise<FillReply> {
  const { applicationId } = job;
  const previous = new Map(pending);
  if (!drafting) {
    await expandLinkRows(document, layoutFor(job), job.linkCount ?? 0);
    await expandRepeatingSections(document, layoutFor(job), {
      employment: job.employmentCount,
      education: job.educationCount,
    });
  }
  if (drafting) {
    const fields = job.fields
      .filter(({ field }) => previous.has(field.key))
      .map(({ field }) => ({ ...field, source: "page" as const }));
    const drafts = await tellExtension({ kind: "frame.draft", applicationId, fields });
    const answers = new Map(drafts.map(({ key, answer }) => [key, answer]));
    for (const entry of job.fields) {
      const answer = answers.get(entry.field.key);
      if (answer) entry.answer = answer;
    }
  }
  pending.clear();
  let wroteResume = false;
  const filled = await fillFrame(document, job, files, {
    draftUnresolved: !drafting,
    pending,
    draft: async (gaps) => {
      const fields = gaps.map((field) => ({ ...field, source: "page" as const }));
      const resolved = await tellExtension({
        kind: "frame.resolve_profile",
        applicationId,
        fields,
      });
      const pendingKeys = new Set(resolved.pendingAiKeys);
      let pendingChanged = false;
      for (const field of fields) {
        if (!pendingKeys.has(field.key) && pending.delete(field.key)) {
          pendingChanged = true;
        }
      }
      const preserved = new Map<string, (typeof resolved.fields)[number]["answer"]>();
      if (pendingKeys.size > 0) {
        const readEnv = { files: {}, timing: DEFAULT_TIMING };
        for (const {
          field,
          page: { widget },
        } of reconciled(document, layoutFor(job), job) ?? []) {
          if (!pendingKeys.has(field.key)) continue;
          const existing = adapterFor(widget, field, readEnv).read();
          if (existing !== null && !(existing.kind === "boolean" && !existing.value)) {
            preserved.set(field.key, { status: "ready", value: existing, origin: "user" });
            if (pending.delete(field.key)) pendingChanged = true;
            continue;
          }
          const value =
            widget.kind === "text" || widget.kind === "textarea" ? widget.input.value : undefined;
          if (!pending.has(field.key) || pending.get(field.key) !== value) {
            pending.set(field.key, value);
            pendingChanged = true;
          }
        }
      }
      if (pendingChanged) {
        updateOverlays();
      }
      return resolved.fields.map(({ field, answer }) => ({
        key: field.key,
        answer: preserved.get(field.key) ?? answer,
      }));
    },
    shouldFill: ({ field, page, gap }) => {
      if (pending.has(field.key)) return false;
      if (
        page.widget.kind === "text" &&
        NUMBERED_LINK.test(field.label.trim()) &&
        page.widget.input.value.trim()
      )
        return false;
      if (!drafting || gap) {
        if (field.kind === "file") wroteResume = true;
        return true;
      }
      if (!previous.has(field.key)) return false;
      const { widget } = page;
      return (
        (widget.kind !== "text" && widget.kind !== "textarea") ||
        widget.input.value === previous.get(field.key)
      );
    },
    onStep: visibleWalk({
      onProgress: (progress) => announce({ kind: "frame.step", applicationId, progress }),
    }),
  });
  currentJob = filled.job;
  let { reply } = filled;
  updateOverlays();
  let uploadFailed = false;
  const file = files.tailored_resume;
  if (
    file &&
    wroteResume &&
    reply.report?.fields.some(
      ({ expected, status, unverifiedFile }) =>
        expected?.kind === "file" &&
        expected.asset === "tailored_resume" &&
        status === "mismatch" &&
        !unverifiedFile,
    )
  ) {
    uploadFailed = !(await retryResume(document, currentJob, file));
    reply = readFrame(document, currentJob);
  }
  return { ...reply, pending: pending.size, uploadFailed };
}

async function handle(request: FrameRequest): Promise<FrameResponses[FrameRequest["kind"]]> {
  if (request.kind === "frame.prep_read") {
    return extractPrepDraftFromDocument(document, location.href);
  }
  if (request.kind === "frame.confirmation") {
    return { url: document.URL, marker: watchConfirmation(request.source) };
  }
  if (request.kind === "frame.fill_drafts") {
    if (!currentJob || currentJob.applicationId !== request.applicationId || !pending.size)
      throw new Error("The form changed");
    try {
      return await fillPass(currentJob, request.files, true);
    } catch (error) {
      pending.clear();
      updateOverlays();
      const reply = readFrame(document, currentJob);
      if (reply.report) flagReport(document, layoutFor(currentJob), currentJob, reply.report);
      return { ...reply, pending: 0, uploadFailed: false, draftError: errorText(error) };
    }
  }
  pending.clear();
  currentJob = request.job;
  watch();
  switch (request.kind) {
    case "frame.read":
      updateOverlays();
      return readFrame(document, request.job);
    case "frame.fill":
      return fillPass(request.job, request.files, false);
  }
}

chrome.runtime.onMessage.addListener(
  (request: FrameRequest, sender, sendResponse: (reply: Reply<unknown>) => void) => {
    if (sender.id !== chrome.runtime.id || !request?.kind?.startsWith("frame.")) {
      return false;
    }
    return respond(handle(request), sendResponse);
  },
);

// Silent LeetCode/NeetCode submission tracker (top frame only; never mutates page DOM).
let prepTracker: PrepTrackerHandle | null = null;
let prepProblemKey: string | null = null;

function syncPrepTracker(): void {
  if (window !== window.top) return;
  const parsed = parsePrepProblemUrl(location.href);
  const nextKey = parsed ? `${parsed.source}:${parsed.slug}` : null;
  if (nextKey === prepProblemKey) {
    prepTracker?.syncUrl();
    return;
  }
  prepTracker?.destroy();
  prepTracker = null;
  prepProblemKey = nextKey;
  if (!parsed) return;
  prepTracker = createPrepTracker(document, window, (draft) => {
    void tellExtension({ kind: "frame.prep_accepted", draft }).catch(() => {});
  });
}

if (window !== window.top) {
  watch();
  if (countControls() > 0) {
    announce({ kind: "frame.controls_changed" });
  }
}

if (window === window.top) {
  const nav = (window as Window & { navigation?: EventTarget }).navigation;
  nav?.addEventListener("currententrychange", syncPrepTracker);
  window.addEventListener("popstate", syncPrepTracker);
  window.addEventListener("hashchange", syncPrepTracker);
  syncPrepTracker();
}
