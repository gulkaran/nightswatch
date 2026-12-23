import {
  type BoardLayout,
  DEFAULT_TIMING,
  type FileRef,
  type FillPlan,
  type PlannedField,
  type ReconciledField,
  adapterFor,
  answersMatch,
  check,
  domActuator,
  extract,
  fileInput,
  fill,
  heldFile,
  layoutForSource,
  reconcile,
  submissionConfirmed,
  widgetAnchor,
} from "@nightswatch/form-driver";
import type { AnswerAsset, AnswerValue, FillReport } from "@nightswatch/shared";
import { CONFIRMATION_PATH } from "@nightswatch/shared/submission-url";
import {
  ATTACH_MARKER,
  type FrameAttach,
  type FrameJob,
  type FrameReply,
  type WireFile,
  type WireFiles,
  bytesFromBase64,
  tellExtension,
} from "./messages.js";
import { clearFlags, flashVerified, needsAttention, outline, visibleTarget } from "./walk.js";

const RESUME: AnswerValue = { kind: "file", asset: "tailored_resume" };
/** How long a resume handed over by the debugger may take to upload. */
const UPLOAD_WAIT_MS = 20_000;

export function layoutFor(job: FrameJob): BoardLayout {
  return layoutForSource(job.source);
}

function fileRef(file: WireFile): FileRef {
  return { name: file.name, type: file.type, bytes: bytesFromBase64(file.base64) };
}

/**
 * The files the plan names. A read only needs each file's name to tell which asset an upload
 * holds, so it gets names alone; a fill gets the bytes too.
 */
function filesFor(job: FrameJob, wire: WireFiles = {}): Partial<Record<AnswerAsset, FileRef>> {
  const files: Partial<Record<AnswerAsset, FileRef>> = {};
  for (const [asset, name] of Object.entries(job.fileNames) as [AnswerAsset, string][]) {
    const bytes = wire[asset];
    files[asset] = bytes
      ? fileRef(bytes)
      : { name, type: "application/pdf", bytes: new Uint8Array() };
  }
  return files;
}

/** The page's fields paired with the stored ones, or null when this frame renders no form. */
export function reconciled(
  doc: Document,
  layout: BoardLayout,
  job: FrameJob,
): ReconciledField[] | null {
  const form = extract(doc, layout);
  return form
    ? reconcile(
        job.fields.map((entry) => entry.field),
        form.fields,
        { aliases: layout.generic === true },
      ).fields
    : null;
}

/** Outlines every field the person must look at after a fill, and only those. */
export function flagReport(
  doc: Document,
  layout: BoardLayout,
  job: FrameJob,
  report: FillReport,
  pending?: ReadonlyMap<string, string | undefined>,
): void {
  clearFlags(doc);
  const attention = new Set(
    report.fields.filter((entry) => needsAttention(entry.status)).map((entry) => entry.field.key),
  );
  for (const entry of reconciled(doc, layout, job) ?? []) {
    if (attention.has(entry.field.key) && !pending?.has(entry.field.key)) {
      outline(visibleTarget(widgetAnchor(entry.page.widget)), "flagged");
    }
  }
}

/** The frame's form against the plan, writing nothing. */
export function readFrame(doc: Document, job: FrameJob): FrameReply {
  const layout = layoutFor(job);
  // A receipt can have its own survey. Never treat its inputs as the application.
  if (CONFIRMATION_PATH.test(doc.location.pathname)) {
    return { supported: true, report: null, confirmed: true };
  }
  const report = check({ doc, layout, fields: job.fields, files: filesFor(job) });
  if (report) verifyResume(doc, job, report);
  return {
    supported: true,
    report,
    confirmed: report === null && submissionConfirmed(doc, layout, []),
  };
}

/** What a fill left: the frame's reply, and the plan with every answer drafted on the way. */
export interface FrameFill {
  reply: FrameReply;
  /**
   * The job a later read of this frame must check against. Drafted answers are stored fields
   * now, each with the options the fill saw when it opened the field's list.
   */
  job: FrameJob;
}

/** Fills the frame's form with the plan's answers, walking it in view, then flags what's left. */
export async function fillFrame(
  doc: Document,
  job: FrameJob,
  files: WireFiles,
  options: Pick<FillPlan, "draft" | "draftUnresolved" | "shouldFill" | "onStep"> & {
    pending?: ReadonlyMap<string, string | undefined>;
  },
): Promise<FrameFill> {
  const layout = layoutFor(job);
  if (CONFIRMATION_PATH.test(doc.location.pathname) || !extract(doc, layout)) {
    return {
      reply: { supported: true, report: null, confirmed: submissionConfirmed(doc, layout, []) },
      job,
    };
  }
  clearFlags(doc);
  const drafted = new Map<string, PlannedField>();
  const { draft } = options;
  const prior = heldResume(doc, job);
  const report = await fill({
    doc,
    layout,
    fields: job.fields,
    actuator: domActuator(),
    files: filesFor(job, files),
    draft: draft
      ? async (gaps) => {
          const answers = await draft(gaps);
          for (const { key, answer } of answers) {
            const field = gaps.find((gap) => gap.key === key);
            if (field) {
              drafted.set(key, { field, answer });
            }
          }
          return answers;
        }
      : undefined,
    draftUnresolved: options.draftUnresolved,
    shouldFill: options.shouldFill,
    onStep: options.onStep,
  });
  const after: FrameJob = {
    ...job,
    fields: [...job.fields.filter((entry) => !drafted.has(entry.field.key)), ...drafted.values()],
  };
  if (report) {
    verifyResume(doc, after, report, prior, !!files.tailored_resume);
    flagReport(doc, layout, after, report, options.pending);
  }
  return {
    reply: {
      supported: true,
      report,
      confirmed: report === null && submissionConfirmed(doc, layout, []),
    },
    job: after,
  };
}

/** The field the plan answers with the tailored resume, as this frame renders it. */
function resumeField(doc: Document, job: FrameJob) {
  const layout = layoutFor(job);
  const wanted = new Set(
    job.fields
      .filter((entry) => entry.answer.value !== null && answersMatch(RESUME, entry.answer.value))
      .map((entry) => entry.field.key),
  );
  const entry = reconciled(doc, layout, job)?.find((candidate) => wanted.has(candidate.field.key));
  return entry ? { entry, layout } : null;
}

// A filename alone cannot distinguish two tailored PDFs for the same person.
const uploads = new WeakMap<File | Element, string>();
const uploadedSteps = new Map<string, { name: string; fieldKey: string }>();

function rememberUpload(held: File | Element | null, job: FrameJob, fieldKey: string | undefined) {
  if (held) uploads.set(held, job.applicationId);
  const name = job.fileNames.tailored_resume;
  if (name && fieldKey) {
    uploadedSteps.set(job.applicationId, { name, fieldKey });
  }
}

function isCarriedStepUpload(prior: File | Element, job: FrameJob, fieldKey: string): boolean {
  if (!("textContent" in prior)) return false;
  const recorded = uploadedSteps.get(job.applicationId);
  return (
    recorded !== undefined &&
    recorded.fieldKey !== fieldKey &&
    recorded.name === job.fileNames.tailored_resume &&
    (prior.textContent ?? "").includes(recorded.name)
  );
}

function heldResume(doc: Document, job: FrameJob) {
  if (!job.fileNames.tailored_resume) return null;
  const widget = resumeField(doc, job)?.entry.page.widget;
  if (widget?.kind !== "file") return null;
  return heldFile(widget, job.fileNames.tailored_resume);
}

function verifyResume(
  doc: Document,
  job: FrameJob,
  report: FillReport,
  prior = heldResume(doc, job),
  uploaded = false,
) {
  const entry = report.fields.find(
    ({ expected }) => expected?.kind === "file" && expected.asset === "tailored_resume",
  );
  if (!entry || entry.status === "missing") return;
  if (!prior) {
    if (uploaded && entry.status === "verified") {
      rememberUpload(heldResume(doc, job), job, entry.field.key);
    }
    return;
  }
  if (uploads.get(prior) === job.applicationId) {
    return;
  }
  if (isCarriedStepUpload(prior, job, entry.field.key)) {
    uploads.set(prior, job.applicationId);
    return;
  }
  entry.observed = null;
  entry.status = "mismatch";
  entry.unverifiedFile = true;
  entry.detail = "Remove the existing file to attach the tailored resume.";
}

/**
 * Attaches the resume through the DOM, as the Actuator does: the file set on the input through
 * a DataTransfer and announced with input and change events. When the page doesn't take it,
 * the file input is tagged for the debugger to try instead.
 */
export async function attachInFrame(
  doc: Document,
  job: FrameJob,
  file: WireFile,
): Promise<FrameAttach> {
  const found = resumeField(doc, job);
  if (!found) {
    return { kind: "absent" };
  }
  const prior = heldResume(doc, job);
  if (prior && uploads.get(prior) !== job.applicationId) {
    return { kind: "rejected", reason: "Remove the existing file first.", marker: null };
  }
  const { entry } = found;
  const target = visibleTarget(widgetAnchor(entry.page.widget));
  target.scrollIntoView({ block: "center", inline: "nearest" });
  outline(target, "active");
  const env = { files: { tailored_resume: fileRef(file) }, timing: DEFAULT_TIMING };
  const adapter = adapterFor(entry.page.widget, entry.field, env);
  let reason = "The page didn't take the file";
  if (!answersMatch(RESUME, adapter.read())) {
    try {
      const result = await adapter.write(RESUME, domActuator());
      if (!result.ok) {
        outline(target, "flagged");
        // The field holds a file someone chose, or offers no input: never replace it.
        return { kind: "rejected", reason: result.reason, marker: null };
      }
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
  }
  // Read again: an uploader re-renders while it uploads.
  const after = resumeField(doc, job);
  if (
    after &&
    answersMatch(RESUME, adapterFor(after.entry.page.widget, after.entry.field, env).read())
  ) {
    rememberUpload(heldResume(doc, job), job, after.entry.field.key);
    flashVerified(target);
    return { kind: "verified" };
  }
  outline(target, "flagged");
  const widget = after?.entry.page.widget;
  const input = widget?.kind === "file" ? fileInput(widget) : null;
  if (!input) {
    return { kind: "rejected", reason, marker: null };
  }
  const marker = crypto.randomUUID();
  input.setAttribute(ATTACH_MARKER, marker);
  return { kind: "rejected", reason, marker };
}

/** Waits for the resume the debugger attached to land, true once the field reads back as it. */
export async function awaitUpload(doc: Document, job: FrameJob): Promise<boolean> {
  const name = job.fileNames.tailored_resume;
  if (!name) {
    return false;
  }
  const env = {
    files: { tailored_resume: { name, type: "application/pdf", bytes: new Uint8Array() } },
    timing: DEFAULT_TIMING,
  };
  const deadline = Date.now() + UPLOAD_WAIT_MS;
  for (;;) {
    const found = resumeField(doc, job);
    if (
      found &&
      answersMatch(RESUME, adapterFor(found.entry.page.widget, found.entry.field, env).read())
    ) {
      rememberUpload(heldResume(doc, job), job, found.entry.field.key);
      flashVerified(visibleTarget(widgetAnchor(found.entry.page.widget)));
      return true;
    }
    if (Date.now() > deadline) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** Finish the upload in the frame that rejected DataTransfer, before AI drafting begins. */
export async function retryResume(doc: Document, job: FrameJob, file: WireFile) {
  const attempt = await attachInFrame(doc, job, file);
  if (attempt.kind !== "rejected") return attempt.kind === "verified";
  if (!attempt.marker) return false;
  try {
    await tellExtension({
      kind: "frame.debugger_attach",
      applicationId: job.applicationId,
      file,
      marker: attempt.marker,
    });
    return await awaitUpload(doc, job);
  } catch {
    return false;
  }
}
