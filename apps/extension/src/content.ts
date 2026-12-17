import {
  detectVerificationCode,
  layoutForSource,
  queryAllDeep,
  submissionConfirmed,
} from "@nightswatch/form-driver";
import { attachInFrame, awaitUpload, fillFrame, layoutFor, readFrame } from "./lib/frame.js";
import {
  type FrameEvent,
  type FrameJob,
  type FrameRequest,
  type FrameResponses,
  type Reply,
  respond,
  tellExtension,
} from "./lib/messages.js";
import { isSubmitIntent } from "./lib/submission.js";
import { visibleWalk } from "./lib/walk.js";

const CONTROLS = 'input, select, textarea, [role="combobox"]';
/** How long each field stays in view during Autofill, so the walk reads as a review. */
const WALK_PACE_MS = 160;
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
  const root =
    target.closest("form") ??
    (layout?.formRoot ? document.querySelector(layout.formRoot) : null) ??
    document;
  controls = [
    ...queryAllDeep(root, 'input:not([type="hidden"]), textarea, select, [role="combobox"]'),
  ];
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

async function handle(request: FrameRequest): Promise<FrameResponses[FrameRequest["kind"]]> {
  if (request.kind === "frame.confirmation") {
    return { url: document.URL, marker: watchConfirmation(request.source) };
  }
  currentJob = request.job;
  watch();
  switch (request.kind) {
    case "frame.read":
      return readFrame(document, request.job);
    case "frame.fill": {
      const { applicationId } = request.job;
      const filled = await fillFrame(document, request.job, request.files, {
        draft: request.draft
          ? (fields) => tellExtension({ kind: "frame.draft", applicationId, fields })
          : undefined,
        onStep: visibleWalk({
          paceMs: WALK_PACE_MS,
          onProgress: (progress) => announce({ kind: "frame.step", applicationId, progress }),
        }),
      });
      // A later read, such as the one Save and Continue records, checks the drafted answers too.
      if (currentJob === request.job) {
        currentJob = filled.job;
      }
      return filled.reply;
    }
    case "frame.attach":
      return attachInFrame(document, request.job, request.file);
    case "frame.await_upload":
      return awaitUpload(document, request.job);
    default: {
      const _exhaustive: never = request;
      return _exhaustive;
    }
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
