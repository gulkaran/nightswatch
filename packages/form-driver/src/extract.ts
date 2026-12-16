import { type FieldOption, type FormField, normalizeLabel } from "@nightswatch/shared";
import type { BoardLayout, FileUploadLayout, ListButtonLayout, PromptLayout } from "./boards.js";
import {
  byDocumentOrder,
  collapse,
  firstReferenced,
  hasRequiredMark,
  isCheckable,
  isInput,
  isRendered,
  isSelect,
  isTextArea,
  labelText,
  nonPlaceholderOptionElements,
  optionLabelText,
  ownLabelElement,
} from "./dom.js";

/** The controls one field's widget drives, by the kind of widget the page renders. */
export type Widget =
  | { kind: "text"; input: HTMLInputElement }
  | { kind: "textarea"; input: HTMLTextAreaElement }
  | { kind: "select"; select: HTMLSelectElement }
  | { kind: "radio_group"; radios: HTMLInputElement[] }
  | { kind: "checkbox_group"; boxes: HTMLInputElement[] }
  /** A react-select style combobox; a typeahead when its options load as the user types. */
  | { kind: "combobox"; input: HTMLElement }
  /** intl-tel-input, with the board's own country picker when it hides the widget's. */
  | { kind: "intl_phone"; input: HTMLInputElement; iti: Element; country: HTMLElement | null }
  | { kind: "date"; input: HTMLInputElement }
  /**
   * A file input, inside the board's uploader when it has one. The uploader removes the input
   * while a file uploads and shows the file's name instead once it lands.
   */
  | {
      kind: "file";
      input: HTMLInputElement | null;
      uploader: { container: HTMLElement; layout: FileUploadLayout } | null;
    }
  | { kind: "yes_no_buttons"; yes: HTMLElement; no: HTMLElement }
  | { kind: "list_button"; button: HTMLElement; layout: ListButtonLayout }
  | { kind: "prompt"; input: HTMLInputElement; field: Element; layout: PromptLayout };
export type WidgetKind = Widget["kind"];

/** One field the live page renders: its schema as the page shows it, and the widget behind it. */
export interface PageField {
  field: FormField;
  widget: Widget;
}

/** The application form one frame renders. */
export interface PageForm {
  frameUrl: string;
  fields: PageField[];
}

/** The element the fill walk scrolls to and outlines. */
export function widgetAnchor(widget: Widget): HTMLElement {
  switch (widget.kind) {
    case "select":
      return widget.select;
    case "radio_group":
      return widget.radios[0] as HTMLElement;
    case "checkbox_group":
      return widget.boxes[0] as HTMLElement;
    case "yes_no_buttons":
      return widget.yes;
    case "list_button":
      return widget.button;
    case "file":
      return widget.uploader?.container ?? (widget.input as HTMLInputElement);
    default:
      return widget.input;
  }
}

const SKIPPED_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "password"]);
const CONTROLS = 'input, select, textarea, [role="combobox"]';
const CHROME_LANDMARKS = 'header, nav, footer, [role="search"], [role="navigation"]';
const CAPTCHA_FIELD = /(?:g-recaptcha-response|h-captcha-response|cf-turnstile-response)/i;

type Control = HTMLElement;

function keyOf(el: Element, root: Element, layout: BoardLayout): string | null {
  for (const source of layout.controlKey) {
    const host = source.closest ? el.closest(source.closest) : el;
    const value = host && root.contains(host) ? collapse(host.getAttribute(source.attribute)) : "";
    if (value) {
      return value;
    }
  }
  return null;
}

/** False for controls nobody answers: buttons, disabled or unrendered controls, widget shadows. */
function usable(el: Control, root: Element, generic = false): boolean {
  if (isInput(el) && SKIPPED_INPUT_TYPES.has(el.type)) {
    return false;
  }
  if ((el as HTMLInputElement).disabled || el.getAttribute("aria-disabled") === "true") {
    return false;
  }
  const nameOrId = `${el.getAttribute("name") ?? ""} ${el.getAttribute("id") ?? ""}`;
  if (CAPTCHA_FIELD.test(nameOrId)) {
    return false;
  }
  if (generic) {
    if (isInput(el) && el.type === "search" && el.getAttribute("role") !== "combobox") {
      return false;
    }
    const landmark = el.closest(CHROME_LANDMARKS);
    if (landmark && landmark !== root && root.contains(landmark)) {
      return false;
    }
  }
  const owner = (el as HTMLInputElement).form;
  if (owner && owner !== root && !root.contains(owner)) {
    // A control answering another form, such as a job-alert signup beside the application.
    return false;
  }
  // Custom checkboxes and uploaders hide the native control itself; their container still shows.
  const nativeHidden = isCheckable(el) || (isInput(el) && el.type === "file");
  if (!nativeHidden && el.getAttribute("aria-hidden") === "true") {
    return false;
  }
  return isRendered(nativeHidden ? (el.parentElement ?? el) : el);
}

function hasPasswordInput(container: Element): boolean {
  return Array.from(container.querySelectorAll<HTMLInputElement>('input[type="password"]')).some(
    (input) => !input.disabled && isRendered(input),
  );
}

function candidateControlsIn(container: Element, layout: BoardLayout): Control[] {
  const selector = layout.listButton ? `${CONTROLS}, ${layout.listButton.button}` : CONTROLS;
  return Array.from(container.querySelectorAll<Control>(selector)).filter((el) =>
    usable(el, container, true),
  );
}

const APPLICATION_SIGNAL_LABEL =
  /\b(?:resume|cv|first\s*name|last\s*name|full\s*name|email|phone|linkedin|portfolio|github|work\s*authori|sponsorship)\b/i;

function looksLikeApplicationControl(el: Control): boolean {
  if (isInput(el) && (el.type === "file" || el.type === "email" || el.type === "tel")) {
    return true;
  }
  const hints = [
    el.getAttribute("name"),
    el.getAttribute("id"),
    el.getAttribute("aria-label"),
    el.getAttribute("placeholder"),
    ownLabel(el)?.text,
  ]
    .filter(Boolean)
    .join(" ");
  return APPLICATION_SIGNAL_LABEL.test(hints);
}

function qualifiesAsGenericForm(controls: Control[]): boolean {
  const substantive = controls.filter(
    (el) => !(isInput(el) && (el.type === "checkbox" || el.type === "radio")),
  );
  if (substantive.length >= 3) {
    return true;
  }
  return (
    controls.length >= 2 && substantive.length >= 1 && controls.some(looksLikeApplicationControl)
  );
}

/**
 * Finds the application form container. Recorded board layouts match their exact `formRoot`
 * selector; the generic layout picks the largest non-login, non-search `<form>` with application
 * form signals, or falls back to `<main>` / `<body>` for form-less SPAs once at least 3
 * substantive controls are rendered.
 */
function findFormRoot(doc: Document, layout: BoardLayout): Element | null {
  if (!layout.generic) {
    return doc.querySelector(layout.formRoot);
  }
  let bestForm: Element | null = null;
  let bestCount = 0;
  for (const form of doc.querySelectorAll("form")) {
    if (!isRendered(form) || form.closest(CHROME_LANDMARKS) !== null || hasPasswordInput(form)) {
      continue;
    }
    const controls = candidateControlsIn(form, layout);
    if (qualifiesAsGenericForm(controls) && controls.length > bestCount) {
      bestForm = form;
      bestCount = controls.length;
    }
  }
  if (bestForm) {
    return bestForm;
  }
  const fallback = doc.querySelector('main, [role="main"]') ?? doc.body;
  if (!fallback || !isRendered(fallback) || hasPasswordInput(fallback)) {
    return null;
  }
  const controls = candidateControlsIn(fallback, layout);
  const substantive = controls.filter(
    (el) => !(isInput(el) && (el.type === "checkbox" || el.type === "radio")),
  );
  return substantive.length >= 3 ? fallback : null;
}

interface QuestionLabel {
  text: string;
  required: boolean;
}

function fromLabelElement(el: Element | null | undefined): QuestionLabel | null {
  if (!el) {
    return null;
  }
  const text = labelText(el);
  return text ? { text, required: hasRequiredMark(el) } : null;
}

/** A control's own label: what names one checkbox or radio among its siblings. */
function ownLabel(el: Control): QuestionLabel | null {
  const labelled = ownLabelElement(el);
  if (labelled) {
    return fromLabelElement(labelled);
  }
  const aria = collapse(el.getAttribute("aria-label"));
  return aria ? { text: aria, required: false } : null;
}

/**
 * Walks up from `controls` through single-field wrapper containers and checks preceding siblings
 * for a visual label element (e.g. React/Tailwind/Gem `<span>First name *</span>` above an input
 * wrapper without a `<label for>` attribute).
 */
function ancestorSiblingLabel(
  controls: Control[],
  root: Element,
  holdsOthers: (container: Element) => boolean,
): QuestionLabel | null {
  const [first] = controls as [Control, ...Control[]];
  const encloses = (container: Element | null): boolean =>
    container !== null && controls.every((control) => container.contains(control));

  // Start at the lowest common ancestor of all controls in this field.
  let branch: Element = first;
  while (branch.parentElement && !encloses(branch) && branch !== root) {
    branch = branch.parentElement;
  }

  for (let depth = 0; depth < 6 && branch !== root; depth++) {
    const parent = branch.parentElement;
    if (!parent) {
      break;
    }
    const parentHoldsOthers = parent !== root && holdsOthers(parent);
    if (parentHoldsOthers) {
      break;
    }
    for (let sib = branch.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.matches(CONTROLS) || sib.querySelector(CONTROLS) !== null) {
        break;
      }
      if (!isRendered(sib) || sib.getAttribute("role") === "alert") {
        continue;
      }
      const found = fromLabelElement(sib);
      if (found && found.text.length <= 300) {
        return found;
      }
    }
    if (parent === root) {
      break;
    }
    branch = parent;
  }
  return null;
}

/**
 * The question a field's controls answer, in decreasing reliability: the board's recorded label
 * spot, a group or fieldset holding only this field, the control's own label, a generic
 * single-field wrapper's preceding label sibling, or its placeholder.
 * A lone text-like control's own label comes before its group, which may be a whole section
 * that holds only it, such as Workday's "Social Network URLs" around its LinkedIn box.
 */
function questionLabel(
  controls: Control[],
  layout: BoardLayout,
  root: Element,
  holdsOthers: (container: Element) => boolean,
): QuestionLabel {
  const [first] = controls as [Control, ...Control[]];
  const encloses = (container: Element | null): container is Element =>
    container !== null && controls.every((control) => container.contains(control));

  if (layout.questionLabel) {
    const container = first.closest(layout.questionLabel.container);
    if (encloses(container)) {
      const found = fromLabelElement(container.querySelector(layout.questionLabel.label));
      if (found) {
        return found;
      }
    }
  }
  const lone = controls.length === 1 && !isCheckable(first);
  if (lone) {
    const found = ownLabel(first);
    if (found) {
      return found;
    }
  }
  const group = first.closest('fieldset, [role="radiogroup"], [role="group"]');
  if (encloses(group) && !holdsOthers(group)) {
    const legend = Array.from(group.children).find((child) => child.tagName === "LEGEND");
    const found =
      fromLabelElement(firstReferenced(group, "aria-labelledby")) ?? fromLabelElement(legend);
    if (found) {
      return {
        text: found.text,
        required: found.required || group.getAttribute("aria-required") === "true",
      };
    }
  }
  if (controls.length === 1 && !lone) {
    const found = ownLabel(first);
    if (found) {
      return found;
    }
  }
  if (layout.generic) {
    const found = ancestorSiblingLabel(controls, root, holdsOthers);
    if (found) {
      return found;
    }
  }
  return { text: collapse(first.getAttribute("placeholder")), required: false };
}

/** An option's platform id: its value, unless the value is the browser's "on" default. */
function optionFor(id: string, label: string): FieldOption | null {
  const text = collapse(label);
  const value = id && id !== "on" ? id : text;
  return value ? { id: value, label: text || value } : null;
}

function choiceOptions(controls: HTMLInputElement[]): FieldOption[] {
  return controls.flatMap((control) => {
    const option = optionFor(control.value, optionLabelText(control));
    return option ? [option] : [];
  });
}

function selectOptions(select: HTMLSelectElement): FieldOption[] {
  const result: FieldOption[] = [];
  for (const option of nonPlaceholderOptionElements(select)) {
    const parsed = optionFor(option.value, option.text);
    if (parsed) {
      result.push(parsed);
    }
  }
  return result;
}

function isMultiCombobox(input: Element): boolean {
  return (
    input.closest('[class*="value-container--is-multi"], [class*="ValueContainer--isMulti"]') !==
    null
  );
}

/** The widget a group of same-key controls makes up, by the controls the page rendered. */
function widgetFor(controls: Control[]): Widget {
  const [first] = controls as [Control, ...Control[]];
  if (controls.every((control) => isInput(control) && control.type === "radio")) {
    return { kind: "radio_group", radios: controls as HTMLInputElement[] };
  }
  if (controls.every((control) => isInput(control) && control.type === "checkbox")) {
    return { kind: "checkbox_group", boxes: controls as HTMLInputElement[] };
  }
  if (isSelect(first)) {
    return { kind: "select", select: first };
  }
  if (isTextArea(first)) {
    return { kind: "textarea", input: first };
  }
  if (first.getAttribute("role") === "combobox") {
    return { kind: "combobox", input: first };
  }
  const input = first as HTMLInputElement;
  if (input.type === "file") {
    return { kind: "file", input, uploader: null };
  }
  if (input.type === "date") {
    return { kind: "date", input };
  }
  return { kind: "text", input };
}

function fieldFor(
  key: string,
  widget: Widget,
  label: QuestionLabel,
  controls: Control[],
): FormField {
  const base = {
    key,
    label: label.text || key,
    required:
      label.required ||
      controls.some(
        (control) =>
          (control as HTMLInputElement).required ||
          control.getAttribute("aria-required") === "true",
      ),
    source: "page" as const,
  };
  const choice = (kind: "single_choice" | "multi_choice", options: FieldOption[]): FormField =>
    options.length > 0
      ? { ...base, kind, options: { mode: "static", options } }
      : { ...base, kind, options: { mode: "search" } };
  switch (widget.kind) {
    case "text":
      return { ...base, kind: "text", options: null };
    case "textarea":
      return { ...base, kind: "textarea", options: null };
    case "select":
      return choice(
        widget.select.multiple ? "multi_choice" : "single_choice",
        selectOptions(widget.select),
      );
    case "radio_group":
      return choice("single_choice", choiceOptions(widget.radios));
    case "checkbox_group":
      return widget.boxes.length === 1
        ? { ...base, kind: "boolean", options: null }
        : choice("multi_choice", choiceOptions(widget.boxes));
    case "combobox":
      // A closed combobox renders no options, so its choices are searched for as typed.
      return {
        ...base,
        kind: isMultiCombobox(widget.input) ? "multi_choice" : "single_choice",
        options: { mode: "search" },
      };
    case "intl_phone":
      return { ...base, kind: "phone", options: null };
    case "date":
      return { ...base, kind: "date", options: null };
    case "file":
      return { ...base, kind: "file", options: null };
    case "yes_no_buttons":
      return { ...base, kind: "boolean", options: null };
    case "list_button":
    case "prompt":
      // Neither lists its options until it is opened or searched.
      return { ...base, kind: "single_choice", options: { mode: "search" } };
    default: {
      const _exhaustive: never = widget;
      return _exhaustive;
    }
  }
}

/**
 * Reads the application form this frame renders into fields, scoped to the board's form root so
 * a job-alert signup beside the application is never read or written. Null when this frame
 * doesn't render the board's form.
 */
export function extract(doc: Document, layout: BoardLayout): PageForm | null {
  const root = findFormRoot(doc, layout);
  if (!root) {
    return null;
  }
  const generic = layout.generic === true;
  const claimed = new Set<Element>();
  const usedKeys = new Set<string>();
  const fields: PageField[] = [];
  let syntheticIndex = 0;

  const syntheticKey = (controls: Control[], label: QuestionLabel): string => {
    const slug = normalizeLabel(label.text).replace(/\s+/g, "_").slice(0, 48);
    const base = slug ? `generic:${slug}` : `generic:field_${++syntheticIndex}`;
    if (!usedKeys.has(base)) {
      return base;
    }
    let suffix = 2;
    while (usedKeys.has(`${base}_${suffix}`)) {
      suffix += 1;
    }
    return `${base}_${suffix}`;
  };

  const add = (
    key: string | null,
    widget: Widget,
    controls: Control[],
    knownLabel?: QuestionLabel | null,
  ) => {
    if (controls.length === 0) {
      return;
    }
    if (key === null && !generic) {
      return;
    }
    const own = new Set<Element>(controls);
    const holdsOthers = (container: Element) =>
      Array.from(container.querySelectorAll<Control>(CONTROLS)).some(
        (el) =>
          !own.has(el) &&
          !claimed.has(el) &&
          usable(el, root, generic) &&
          (key === null || keyOf(el, root, layout) !== key),
      );
    const label = knownLabel ?? questionLabel(controls, layout, root, holdsOthers);
    const resolvedKey = key ?? syntheticKey(controls, label);
    usedKeys.add(resolvedKey);
    fields.push({ field: fieldFor(resolvedKey, widget, label, controls), widget });
  };

  // Composite widgets first, so their inner controls are never read as fields of their own.
  for (const iti of root.querySelectorAll(".iti")) {
    const input = iti.querySelector<HTMLInputElement>('input[type="tel"]');
    if (!input || !usable(input, root, generic)) {
      continue;
    }
    for (const inner of iti.querySelectorAll(CONTROLS)) {
      claimed.add(inner);
    }
    const country = layout.phoneCountry
      ? root.querySelector<HTMLElement>(layout.phoneCountry)
      : null;
    if (country) {
      claimed.add(country);
    }
    add(keyOf(input, root, layout), { kind: "intl_phone", input, iti, country }, [input]);
  }
  if (layout.yesNoButtons) {
    const { container: selector, yes: yesSelector, no: noSelector } = layout.yesNoButtons;
    for (const container of root.querySelectorAll(selector)) {
      const yes = container.querySelector<HTMLElement>(yesSelector);
      const no = container.querySelector<HTMLElement>(noSelector);
      if (!yes || !no || !isRendered(container)) {
        continue;
      }
      for (const inner of container.querySelectorAll(CONTROLS)) {
        claimed.add(inner);
      }
      add(keyOf(container, root, layout), { kind: "yes_no_buttons", yes, no }, [yes, no]);
    }
  }

  if (layout.prompt) {
    const prompt = layout.prompt;
    for (const container of root.querySelectorAll(prompt.container)) {
      const input = container.querySelector<HTMLInputElement>("input");
      if (!input || !usable(input, root, generic)) {
        continue;
      }
      for (const inner of container.querySelectorAll(CONTROLS)) {
        claimed.add(inner);
      }
      const field = container.closest(prompt.field) ?? container;
      add(keyOf(input, root, layout), { kind: "prompt", input, field, layout: prompt }, [input]);
    }
  }
  if (layout.listButton) {
    const listButton = layout.listButton;
    for (const button of root.querySelectorAll<HTMLElement>(listButton.button)) {
      if (usable(button, root, generic)) {
        claimed.add(button);
        add(keyOf(button, root, layout), { kind: "list_button", button, layout: listButton }, [
          button,
        ]);
      }
    }
  }

  if (layout.fileUpload) {
    const upload = layout.fileUpload;
    for (const container of root.querySelectorAll<HTMLElement>(upload.container)) {
      const named = collapse(container.getAttribute(upload.key.attribute));
      if (!named.startsWith(upload.key.prefix) || !isRendered(container)) {
        continue;
      }
      // Only the file input: "Enter manually" renders a text field of its own in the uploader.
      const input = container.querySelector<HTMLInputElement>('input[type="file"]');
      if (input) {
        claimed.add(input);
      }
      add(
        named.slice(upload.key.prefix.length) || null,
        { kind: "file", input, uploader: { container, layout: upload } },
        [container],
        fromLabelElement(firstReferenced(container, upload.key.attribute)),
      );
    }
  }

  const groups = new Map<string, Control[]>();
  const namelessRadioGroups = new Map<Element, HTMLInputElement[]>();
  const standalone: Array<{ key: string | null; control: Control }> = [];

  const namelessRadioContainer = (radio: HTMLInputElement): Element | null => {
    let best: Element | null = null;
    let cur = radio.parentElement;
    for (let depth = 0; depth < 4 && cur && cur !== root; depth++, cur = cur.parentElement) {
      const all = Array.from(cur.querySelectorAll<Control>(CONTROLS)).filter(
        (c) => !claimed.has(c) && usable(c, root, true),
      );
      if (all.length === 0) {
        continue;
      }
      const allNamelessRadios = all.every(
        (c) => isInput(c) && c.type === "radio" && !collapse(c.getAttribute("name")),
      );
      if (!allNamelessRadios) {
        break;
      }
      if (all.length >= 2) {
        best = cur;
      }
    }
    return best;
  };

  for (const el of root.querySelectorAll<Control>(CONTROLS)) {
    if (claimed.has(el) || !usable(el, root, generic)) {
      continue;
    }
    if (generic && isInput(el) && el.type === "radio" && !collapse(el.getAttribute("name"))) {
      const container = namelessRadioContainer(el);
      if (container) {
        const list = namelessRadioGroups.get(container);
        if (list) {
          list.push(el);
        } else {
          namelessRadioGroups.set(container, [el]);
        }
        continue;
      }
    }
    const key = keyOf(el, root, layout);
    if (key === null) {
      if (generic) {
        standalone.push({ key: null, control: el });
      }
      continue;
    }
    const group = groups.get(key);
    if (group) {
      if (generic && !isCheckable(el)) {
        // Repeated non-checkable controls sharing a name/testid (e.g. two `school` inputs) are
        // distinct fields, not a choice group.
        standalone.push({ key, control: el });
      } else {
        group.push(el);
      }
    } else {
      groups.set(key, [el]);
    }
  }
  for (const [key, controls] of groups) {
    add(key, widgetFor(controls), controls);
  }
  for (const radios of namelessRadioGroups.values()) {
    add(null, widgetFor(radios), radios);
  }
  for (const { key, control } of standalone) {
    if (key !== null && usedKeys.has(key)) {
      let suffix = 2;
      while (usedKeys.has(`${key}#${suffix}`)) {
        suffix += 1;
      }
      add(`${key}#${suffix}`, widgetFor([control]), [control]);
    } else {
      add(key, widgetFor([control]), [control]);
    }
  }

  if (fields.length === 0 && generic) {
    return null;
  }
  fields.sort((a, b) => byDocumentOrder(widgetAnchor(a.widget), widgetAnchor(b.widget)));
  return { frameUrl: doc.URL, fields };
}
