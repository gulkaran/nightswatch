import type { SourceId } from "@nightswatch/shared";
import { CONFIRMATION_PATH } from "@nightswatch/shared/submission-url";
import { collapse, isInput, isRendered, queryAllDeep, selectorFor } from "./dom.js";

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
  | { kind: "text"; text: string }
  /** Visible confirmation wording matched anywhere in the document body. */
  | { kind: "textPattern"; pattern: RegExp };

export interface FileUploadLayout {
  /** The uploader's root, rendered before, during, and after an upload. */
  container: string;
  /** Optional container attribute naming the field: the field key follows `prefix`. */
  key?: { attribute: string; prefix: string };
  /** Shown while the file uploads. */
  busy: string;
  /** Shows the uploaded file's name once the upload lands. */
  filename: string;
  /** Fallback label when the uploader renders without a descriptive heading or label. */
  defaultLabel?: string;
}

/** A dropdown that is a button opening a listbox of options, such as Workday's. */
export interface ListButtonLayout {
  /** The button. Its text is the chosen option. */
  button: string;
  /** What the button says while nothing is chosen. */
  placeholder: string;
}

/**
 * A search box that lists matches once Enter is pressed and shows each pick as a chip, such as
 * Workday's "How did you hear about us?".
 */
export interface PromptLayout {
  /** The widget's root, holding its search input. */
  container: string;
  /** The field's wrapper, which holds the chips. */
  field: string;
  /** One listed match. The list renders outside the field. */
  option: string;
  /** One picked option. */
  chip: string;
}

/**
 * What the Form Driver knows about one board's application page. Every value was read off a real
 * posting, never inferred from "the element with the most inputs" or a button's wording.
 */
export interface BoardLayout {
  /** True for the generic fallback layout used when a board has no recorded recipe. */
  generic?: boolean;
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
  listButton?: ListButtonLayout;
  prompt?: PromptLayout;
  /** An emailed security/verification code step shown after clicking submit. */
  verificationCode?: { input: string; submitButton?: string };
  confirmation: readonly ConfirmationMarker[];
}

/**
 * Layouts recorded from real postings. Greenhouse from job-boards.greenhouse.io/discord (both the
 * board page and the `embed/job_app` iframe render the same form), Lever from jobs.lever.co
 * /palantir, Ashby from jobs.ashbyhq.com/openai, Workable from apply.workable.com/huggingface.
 * Workday's application steps sit behind a sign-in, so its layout comes from notes taken signed
 * in on nvidia.wd5.myworkdayjobs.com (github.com/ShahaanK/workday-autopilot, docs/WORKDAY_DOM.md)
 * and is unverified against a live Nightswatch fill.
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
    verificationCode: {
      input:
        'input[id^="security-input-"], input#security_code, input[name="security_code"], input[name*="security_code" i], input[name*="verification_code" i]',
      submitButton: 'form#application-form button[type="submit"], button[type="submit"]',
    },
    // The board redirects to /jobs/<id>/confirmation, or /embed/job_app/confirmation in the embed.
    confirmation: [{ kind: "url", pattern: /\/(?:jobs\/\d+|embed\/job_app)\/confirmation\/?$/ }],
  },
  lever: {
    formRoot: "form#application-form",
    // The visible button runs the page's hCaptcha before clicking a hidden #hcaptchaSubmitBtn.
    submitButton: "#btn-submit",
    controlKey: [{ attribute: "name" }],
    questionLabel: { container: "li.application-question", label: ".application-label" },
    confirmation: [
      { kind: "url", pattern: /\/thanks\/?$/ },
      { kind: "element", selector: '[data-qa="msg-submit-success"]' },
    ],
  },
  ashby: {
    // Ashby renders no <form>; the main application form and each survey/EEOC section live in
    // sibling containers inside #form, keeping the resume-autofill uploader outside both.
    formRoot: ".ashby-application-form-container, .ashby-survey-form-container",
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
  workday: {
    // Each step of the apply flow renders as its own applyFlow*Page inside applyFlowPage. The
    // sign-in step is not one, so its email and password never read as application fields.
    formRoot:
      '[data-automation-id^="applyFlow"][data-automation-id$="Page"]:not([data-automation-id="applyFlowPage"])',
    // "Save and Continue" on every step and "Submit" on the last: each click records the step.
    submitButton: '[data-automation-id="pageFooterNextButton"]',
    // Workday formField wrappers carry a unique data-fkit-id per repeated card (e.g.
    // workExperience-11--jobTitle vs workExperience-12--jobTitle) and share one across a radio group.
    controlKey: [
      { closest: "[data-fkit-id]", attribute: "data-fkit-id" },
      { attribute: "name" },
      { attribute: "id" },
      { closest: '[role="group"][aria-labelledby]', attribute: "aria-labelledby" },
      { closest: '[data-automation-id="resumeUpload"]', attribute: "data-automation-id" },
      { attribute: "data-automation-id" },
    ],
    fileUpload: {
      container:
        '[data-automation-id="resumeUpload"], [data-automation-id="attachments-FileUpload"]',
      busy: '[data-automation-id="file-upload-progress-bar"], [role="progressbar"], [aria-busy="true"]',
      filename: '[data-automation-id="file-upload-item-name"]',
      defaultLabel: "Resume",
    },
    listButton: { button: 'button[aria-haspopup="listbox"]', placeholder: "Select One" },
    prompt: {
      container: '[data-automation-id="multiSelectContainer"]',
      field: '[data-automation-id^="formField-"]',
      option: '[data-automation-id="activeListContainer"] [data-automation-id="promptOption"]',
      chip: '[data-automation-id="selectedItem"]',
    },
    confirmation: [],
  },
});

/**
 * Fallback layout for boards without a recorded recipe (Gem, Rippling, SmartRecruiters, Oracle,
 * iCIMS, company career pages, etc.). Uses heuristic form-root discovery and standard HTML/ARIA
 * control keys so the extension can read, fill, and live-draft on any job board.
 */
export const GENERIC_BOARD_LAYOUT: BoardLayout = Object.freeze<BoardLayout>({
  generic: true,
  formRoot: "",
  submitButton: 'button[type="submit"], input[type="submit"]',
  controlKey: [
    { attribute: "name" },
    { attribute: "id" },
    { closest: "[data-field-path]", attribute: "data-field-path" },
    { attribute: "data-testid" },
    { attribute: "data-qa" },
    { attribute: "data-automation-id" },
  ],
  listButton: { button: 'button[aria-haspopup="listbox"]', placeholder: "" },
  confirmation: [
    { kind: "url", pattern: CONFIRMATION_PATH },
    {
      kind: "textPattern",
      pattern:
        /\b(?:application\s+(?:(?:has\s+been|was|is)\s+)?(?:successfully\s+)?(?:submitted|received|sent)|thank(?:s|\s+you)\s+for\s+(?:applying|your\s+application)|we(?:[’']ve|\s+have)?\s+received\s+your\s+application|successfully\s+applied)\b/i,
    },
  ],
});

/** The recorded layout for a board, or the generic fallback when none is recorded. */
export function layoutForSource(source: SourceId): BoardLayout {
  return BOARD_LAYOUTS[source] ?? GENERIC_BOARD_LAYOUT;
}

/** True when the page shows one of the board's recorded confirmation markers. */
export function isConfirmed(doc: Document, layout: BoardLayout): boolean {
  return layout.confirmation.some((marker) => {
    switch (marker.kind) {
      case "url":
        return marker.pattern.test(doc.location.pathname);
      case "element": {
        const el = doc.querySelector(marker.selector);
        return el !== null && isRendered(el);
      }
      case "text":
        return Array.from(doc.body?.querySelectorAll("*") ?? []).some(
          (el) => collapse(el.textContent) === marker.text && isRendered(el),
        );
      case "textPattern": {
        if (!doc.body) return false;
        if (typeof doc.body.innerText === "string")
          return marker.pattern.test(collapse(doc.body.innerText));
        // DOM implementations without innerText still need to exclude hidden receipt templates.
        const walker = doc.createTreeWalker(doc.body, 4);
        const visible: string[] = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.parentElement && isRendered(node.parentElement))
            visible.push(node.textContent ?? "");
        }
        return marker.pattern.test(collapse(visible.join(" ")));
      }
      default: {
        const _exhaustive: never = marker;
        return _exhaustive;
      }
    }
  });
}

/** Other controls can belong to a survey or account signup shown after the application. */
export function submissionConfirmed(
  doc: Document,
  layout: BoardLayout,
  controls: readonly Element[],
): boolean {
  if (CONFIRMATION_PATH.test(doc.location.pathname)) return true;
  if (
    controls.some(
      (control) =>
        control.isConnected &&
        !control.matches(":disabled, [aria-disabled=true]") &&
        isRendered(control),
    )
  )
    return false;
  if (!layout.generic && isConfirmed(doc, layout)) return true;
  // Never mistake a sign-in wall or a still-active application form step (for example Workday's
  // welcome copy after login) for a completed submission receipt.
  if (
    queryAllDeep<HTMLInputElement>(doc, 'input[type="password"]').some(
      (input) => !input.disabled && isRendered(input),
    )
  ) {
    return false;
  }
  if (!layout.generic && layout.formRoot) {
    const activeFormControls = queryAllDeep(doc, layout.formRoot).some(
      (root) =>
        isRendered(root) &&
        queryAllDeep(
          root,
          'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea, [role="combobox"], button[aria-haspopup="listbox"]',
        ).some(
          (control) =>
            !control.matches(":disabled, [aria-disabled=true]") &&
            isRendered(control.parentElement ?? control),
        ),
    );
    if (activeFormControls) return false;
  }
  return isConfirmed(doc, GENERIC_BOARD_LAYOUT);
}

const GENERIC_VERIFICATION_CODE_SELECTOR =
  'input[name*="security_code" i], input[name*="verification_code" i], input[id*="security_code" i], input[id*="verification_code" i], input[autocomplete="one-time-code"]';

/** A rendered emailed security/verification code prompt on the page. */
export interface VerificationCodePrompt {
  detail: string;
  inputCount: number;
  inputSelectors: string[];
  submitSelector: string;
}

function visibleVerificationInputs(doc: Document, selector: string): HTMLInputElement[] {
  return Array.from(doc.querySelectorAll(selector)).filter(
    (el): el is HTMLInputElement =>
      isInput(el) && el.type.toLowerCase() !== "hidden" && !el.disabled && isRendered(el),
  );
}

/**
 * Detects a rendered emailed security/verification code input (single box or split digit boxes)
 * and returns unique selectors for each input and the submit button.
 */
export function detectVerificationCode(
  doc: Document,
  layout: BoardLayout,
): VerificationCodePrompt | null {
  let inputs = layout.verificationCode?.input
    ? visibleVerificationInputs(doc, layout.verificationCode.input)
    : [];
  if (inputs.length === 0) {
    inputs = visibleVerificationInputs(doc, GENERIC_VERIFICATION_CODE_SELECTOR);
  }
  if (inputs.length === 0) {
    return null;
  }
  const submitCandidates = layout.verificationCode?.submitButton ?? layout.submitButton;
  const submitButton = Array.from(doc.querySelectorAll(submitCandidates)).find(isRendered) ?? null;
  return {
    detail: "The page asks for an emailed security code",
    inputCount: inputs.length,
    inputSelectors: inputs.map((el) => selectorFor(el)),
    submitSelector: submitButton ? selectorFor(submitButton) : submitCandidates,
  };
}
