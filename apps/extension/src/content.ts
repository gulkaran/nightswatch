// Runs in every frame of every page. It holds no state of its own beyond the latest job the
// service worker gave this frame, and it acts only when asked: read the form, fill it, attach the
// resume. Once a frame has a job, it also reports when its form grows or shrinks, and records
// the form as it stands when the person presses the employer's submit button.
import {
  detectVerificationCode,
  extract,
  isConfirmed,
  layoutForSource,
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
import { visibleWalk } from "./lib/walk.js";

const CONTROLS = 'input, select, textarea, [role="combobox"]';
/** How long each field stays in view during Autofill, so the walk reads as a review. */
const WALK_PACE_MS = 160;
/** Mutations arrive in bursts while a step renders; count controls once the burst settles. */
const RECOUNT_DELAY_MS = 250;

const GENERIC_SUBMIT_TEXT =
  /^(?:submit(?:\s+application)?|apply(?:\s+now)?|send\s+application|complete\s+application)$/i;

function isSubmitClick(target: Element, layout: ReturnType<typeof layoutForSource>): boolean {
  if (target.closest(layout.submitButton)) {
    return true;
  }
  if (!layout.generic) {
    return false;
  }
  const btn = target.closest('button, [role="button"]');
  return btn !== null && GENERIC_SUBMIT_TEXT.test((btn.textContent ?? "").trim());
}
let currentJob: FrameJob | null = null;
let watching = false;

function announce(event: FrameEvent): void {
  // Nobody listening, such as a closed panel, is not an error for a notice.
  chrome.runtime.sendMessage(event).catch(() => {});
}

function countControls(): number {
  return document.querySelectorAll(CONTROLS).length;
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

  // Keyboard activation and implicit submit also click the default submit button.
  document.addEventListener(
    "click",
    (event) => {
      const job = currentJob;
      if (!event.isTrusted || !job || !(event.target instanceof Element)) {
        return;
      }
      const layout = layoutFor(job);
      if (!isSubmitClick(event.target, layout) || detectVerificationCode(document, layout)) {
        return;
      }
      const { report, confirmed } = readFrame(document, job);
      if (report && !confirmed) {
        announce({
          kind: "frame.submitting",
          applicationId: job.applicationId,
          source: job.source,
          report,
        });
      }
    },
    true,
  );
}

async function handle(request: FrameRequest): Promise<FrameResponses[FrameRequest["kind"]]> {
  if (request.kind === "frame.confirmation") {
    const layout = layoutForSource(request.source);
    const marker =
      (!layout.generic || extract(document, layout) === null) && isConfirmed(document, layout);
    return { url: document.URL, marker };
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
