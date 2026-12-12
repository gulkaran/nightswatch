import type { SourceId } from "@nightswatch/shared";
import { collapse, isRendered } from "./dom.js";

/**
 * Where a control's platform id lives: an attribute of the control itself, or of the nearest
 * ancestor matching `closest`.
 */
export interface KeySource {
  attribute: string;
  closest?: string;
}

/** Evidence that the employer received the application. */
export type ConfirmationMarker =
  | { kind: "url"; pattern: RegExp }
  | { kind: "element"; selector: string }
  /** An element whose whole text is exactly this phrase. */
  | { kind: "text"; text: string };

export interface FileUploadLayout {
  /** The uploader's root, rendered before, during, and after an upload. */
  container: string;
  /** The container attribute naming the field: the field key follows `prefix`. */
  key: { attribute: string; prefix: string };
  /** Shown while the file uploads. */
  busy: string;
  /** Shows the uploaded file's name once the upload lands. */
  filename: string;
}

/**
 * What the Form Driver knows about one board's application page. Every value was read off a real
 * posting, never inferred from "the element with the most inputs" or a button's wording.
 */
export interface BoardLayout {
  /** The element the application form renders under. Fields outside it are never touched. */
  formRoot: string;
  /** The button a person clicks to submit. The Form Driver never clicks it. */
  submitButton: string;
  /** Where each control's platform id lives, tried in order. A control with none isn't a field. */
  controlKey: readonly KeySource[];
  /** Where a question's text sits when a control carries no label of its own. */
  questionLabel?: { container: string; label: string };
  /** A country picker the board renders beside an intl-tel-input phone to drive it. */
  phoneCountry?: string;
  /** A board's own Yes and No buttons for a boolean question. */
  yesNoButtons?: { container: string; yes: string; no: string };
  /** An uploader that swaps its file input for a progress bar, then for the uploaded file's name. */
  fileUpload?: FileUploadLayout;
  confirmation: readonly ConfirmationMarker[];
}

/**
 * Layouts recorded from real postings. Greenhouse from job-boards.greenhouse.io/discord (both the
 * board page and the `embed/job_app` iframe render the same form), Lever from jobs.lever.co
 * /palantir, Ashby from jobs.ashbyhq.com/openai, Workable from apply.workable.com/huggingface.
 */
export const BOARD_LAYOUTS: Readonly<Partial<Record<SourceId, BoardLayout>>> = Object.freeze({
  greenhouse: {
    formRoot: "form#application-form",
    submitButton: 'form#application-form button[type="submit"]',
    // Inputs carry the API field name as their id; checkboxes share a name across a group.
    controlKey: [{ attribute: "name" }, { attribute: "id" }],
    phoneCountry: "#country",
    // From the board's client bundle: the input is gone while the file uploads to S3, and once
    // it lands the uploader shows the file's name with a "Remove file" button.
    fileUpload: {
      container: '.file-upload[role="group"]',
      key: { attribute: "aria-labelledby", prefix: "upload-label-" },
      busy: ".file-upload__progressbar",
      filename: ".file-upload__filename",
    },
    // The board redirects to /jobs/<id>/confirmation, or /embed/job_app/confirmation in the embed.
    confirmation: [
      { kind: "url", pattern: /\/(?:jobs\/\d+|embed\/job_app)\/confirmation(?:[?#]|$)/ },
    ],
  },
  lever: {
    formRoot: "form#application-form",
    // The visible button runs the page's hCaptcha before clicking a hidden #hcaptchaSubmitBtn.
    submitButton: "#btn-submit",
    controlKey: [{ attribute: "name" }],
    questionLabel: { container: "li.application-question", label: ".application-label" },
    confirmation: [
      { kind: "url", pattern: /\/thanks\/?(?:[?#]|$)/ },
      { kind: "element", selector: '[data-qa="msg-submit-success"]' },
    ],
  },
  ashby: {
    // Ashby renders no <form>; this container holds every field entry and the submit button.
    formRoot: ".ashby-application-form-container",
    submitButton: ".ashby-application-form-submit-button",
    controlKey: [{ closest: "[data-field-path]", attribute: "data-field-path" }],
    questionLabel: {
      container: "[data-field-path]",
      label: ".ashby-application-form-question-title",
    },
    yesNoButtons: {
      container: ".ashby-application-form-input-yesno",
      yes: 'button[data-option="yes"]',
      no: 'button[data-option="no"]',
    },
    // Read from Ashby's application bundle: the success message renders in this container.
    confirmation: [{ kind: "element", selector: ".ashby-application-form-success-container" }],
  },
  workable: {
    formRoot: 'form[data-ui="application-form"]',
    submitButton: 'button[data-ui="apply-button"]',
    // Most controls carry the API id as `name`; a dropdown's wrapper carries it as `data-ui`.
    controlKey: [
      { attribute: "name" },
      { closest: '[data-ui]:not([data-ui="option"])', attribute: "data-ui" },
    ],
    // Read from Workable's careers bundle, its English success message.
    confirmation: [{ kind: "text", text: "Your application has been submitted successfully." }],
  },
});

/** True when the page shows one of the board's recorded confirmation markers. */
export function isConfirmed(doc: Document, layout: BoardLayout): boolean {
  return layout.confirmation.some((marker) => {
    switch (marker.kind) {
      case "url":
        return marker.pattern.test(doc.URL);
      case "element": {
        const el = doc.querySelector(marker.selector);
        return el !== null && isRendered(el);
      }
      case "text":
        return Array.from(doc.body?.querySelectorAll("*") ?? []).some(
          (el) => collapse(el.textContent) === marker.text && isRendered(el),
        );
      default: {
        const _exhaustive: never = marker;
        return _exhaustive;
      }
    }
  });
}
