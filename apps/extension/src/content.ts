// Runs in every frame of every page. It holds no state of its own beyond the latest job the
// service worker gave this frame, and it acts only when asked: read the form, fill it, attach the
// resume. Once a frame has a job, it also reports when its form grows or shrinks, and records
// the form as it stands when the person presses the employer's submit button.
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
import { visibleWalk } from "./lib/walk.js";

const CONTROLS = 'input, select, textarea, [role="combobox"]';
/** How long each field stays in view during Autofill, so the walk reads as a review. */
const WALK_PACE_MS = 160;
/** Mutations arrive in bursts while a step renders; count controls once the burst settles. */
const RECOUNT_DELAY_MS = 250;

let currentJob: FrameJob | null = null;
let watching = false;

function announce(event: FrameEvent): void {
  // Nobody listening, such as a closed panel, is not an error for a notice.
  chrome.runtime.sendMessage(event).catch(() => {});
}

function countControls(): number {
  return document.querySelectorAll(CONTROLS).length;
}

/**
 * Starts the frame's watchers the first time it gets a job. Typing never changes the number of
 * controls, so only a new step or a revealed question announces a change.
 */
function watch(): void {
  if (watching) {
    return;
  }
  watching = true;
  let count = countControls();
  let timer: number | null = null;
  new MutationObserver(() => {
    if (timer !== null) {
      return;
    }
    timer = window.setTimeout(() => {
      timer = null;
      const next = countControls();
      if (next !== count) {
        count = next;
        announce({ kind: "frame.controls_changed" });
      }
    }, RECOUNT_DELAY_MS);
  }).observe(document, { childList: true, subtree: true });

  const recordSubmit = () => {
    const job = currentJob;
    const report = job ? readFrame(document, job).report : null;
    if (job && report) {
      announce({ kind: "frame.submitting", applicationId: job.applicationId, report });
    }
  };
  // Capture runs before the page's own handlers, and only reads: the submit goes ahead untouched.
  document.addEventListener(
    "click",
    (event) => {
      const layout = currentJob ? layoutFor(currentJob) : null;
      if (layout && event.target instanceof Element && event.target.closest(layout.submitButton)) {
        recordSubmit();
      }
    },
    true,
  );
  document.addEventListener("submit", recordSubmit, true);
}

async function handle(request: FrameRequest): Promise<FrameResponses[FrameRequest["kind"]]> {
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
