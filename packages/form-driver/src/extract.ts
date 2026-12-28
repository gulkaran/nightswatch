import { type FieldOption, type FormField, normalizeLabel } from "@nightswatch/shared";
import type { BoardLayout, FileUploadLayout, ListButtonLayout, PromptLayout } from "./boards.js";
import {
  byDocumentOrder,
  closestDeep,
  collapse,
  containsDeep,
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
  parentDeep,
  queryAllDeep,
  queryDeep,
  referenced,
} from "./dom.js";
import { type Dropzone, dropzoneOf, uploadFields, uploadedField } from "./uploads.js";

/** The controls one field's widget drives, by the kind of widget the page renders. */
export type Widget =
  | { kind: "text"; input: HTMLInputElement; showsPlusOne?: boolean }
  | { kind: "textarea"; input: HTMLTextAreaElement }
  | { kind: "select"; select: HTMLSelectElement }
  | { kind: "radio_group"; radios: HTMLInputElement[] }
  | { kind: "checkbox_group"; boxes: HTMLInputElement[] }
  /** A react-select style combobox; a typeahead when its options load as the user types. */
  | { kind: "combobox"; input: HTMLElement }
  /** intl-tel-input, with the board's own country picker when it hides the widget's. */
  | { kind: "intl_phone"; input: HTMLInputElement; iti: Element; country: HTMLElement | null }
  | { kind: "date"; input: HTMLInputElement }
  | {
      kind: "date_sections";
      wrapper: HTMLElement;
      month: HTMLInputElement;
      year: HTMLInputElement;
      day?: HTMLInputElement;
    }
  /**
   * A file input, inside the board's uploader when it has one. The uploader removes the input
   * while a file uploads and shows the file's name instead once it lands.
   */
  | {
      kind: "file";
      input: HTMLInputElement | null;
      zone?: Dropzone;
      uploader: { container: HTMLElement; layout: FileUploadLayout } | null;
    }
  | { kind: "button_group"; buttons: HTMLElement[] }
  | { kind: "yes_no_buttons"; yes: HTMLElement; no: HTMLElement }
  | { kind: "list_button"; button: HTMLElement; layout: ListButtonLayout }
  | {
      kind: "prompt";
      input: HTMLInputElement;
      field: Element;
      layout: PromptLayout;
      multi?: boolean;
    };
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
    case "button_group":
      return widget.buttons[0] as HTMLElement;
    case "yes_no_buttons":
      return widget.yes;
    case "list_button":
      return widget.button;
    case "date_sections":
      return widget.wrapper;
    case "file":
      return (
        widget.zone?.container ?? widget.uploader?.container ?? (widget.input as HTMLInputElement)
      );
    default:
      return widget.input;
  }
}

export function buttonLabel(el: HTMLElement): string {
  return collapse(el.getAttribute("aria-label")) || labelText(el);
}

function labelTextOfHeading(section: Element) {
  return fromLabelElement(queryDeep(section, 'legend,h1,h2,h3,h4,h5,h6,[role="heading"]'))?.text;
}

const SKIPPED_INPUT_TYPES = new Set(["hidden", "submit", "button", "reset", "image", "password"]);
const CONTROLS = 'input, select, textarea, [role="combobox"]';
const CHROME_LANDMARKS = 'header, nav, footer, [role="search"], [role="navigation"]';
const CAPTCHA_FIELD = /(?:g-recaptcha-response|h-captcha-response|cf-turnstile-response)/i;
const PROFILE_IMPORT_FILE =
  /\b(?:import\s+(?:your\s+)?profile\s+from|autofill\s+(?:with|from)\s+(?:your\s+)?(?:resume|cv)|parse\s+(?:your\s+)?(?:resume|cv))\b/i;

type Control = HTMLElement;

function keyOf(el: Element, root: Element, layout: BoardLayout): string | null {
  for (const source of layout.controlKey) {
    const host = source.closest ? closestDeep(el, source.closest) : el;
    const value =
      host && containsDeep(root, host) ? collapse(host.getAttribute(source.attribute)) : "";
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
    if (
      isInput(el) &&
      el.type === "file" &&
      (closestDeep(el, ".apply-flow-profile-import") !== null ||
        PROFILE_IMPORT_FILE.test(
          [el.getAttribute("aria-label"), ownLabel(el)?.text].filter(Boolean).join(" "),
        ))
    ) {
      return false;
    }
    if (
      isInput(el) &&
      el.readOnly &&
      el.getAttribute("role") !== "combobox" &&
      !el.hasAttribute("aria-haspopup") &&
      el.value.trim().length > 0
    ) {
      return false;
    }
    if (
      isInput(el) &&
      el.type === "search" &&
      el.getAttribute("role") !== "combobox" &&
      !/city|school|location|country|university/i.test(
        [el.name, el.placeholder, ownLabel(el)?.text].join(" "),
      )
    ) {
      return false;
    }
    const landmark = closestDeep(el, CHROME_LANDMARKS);
    if (landmark && landmark !== root && containsDeep(root, landmark)) {
      return false;
    }
  }
  const owner = (el as HTMLInputElement).form;
  if (owner && owner !== root && !containsDeep(root, owner)) {
    // A control answering another form, such as a job-alert signup beside the application.
    return false;
  }
  // Custom checkboxes and uploaders hide the native control itself; their container still shows.
  const nativeHidden = isCheckable(el) || (isInput(el) && el.type === "file");
  if (!nativeHidden && el.getAttribute("aria-hidden") === "true") {
    return false;
  }
  if (isInput(el) && el.type === "file" && !isRendered(el)) {
    return !!dropzoneOf(el, root) || (!generic && isRendered(parentDeep(el) ?? el));
  }
  if (isCheckable(el)) {
    if (isRendered(parentDeep(el) ?? el)) return true;
    const label = ownLabelElement(el);
    return label !== null && isRendered(label);
  }
  return isRendered(nativeHidden ? (parentDeep(el) ?? el) : el);
}

export function isLoginForm(
  container: Element,
  controls = queryAllDeep<Control>(container, CONTROLS).filter((el) => usable(el, container)),
): boolean {
  const passwords = queryAllDeep<HTMLInputElement>(container, 'input[type="password"]').filter(
    (input) => !input.disabled && isRendered(input),
  );
  if (
    !passwords.length ||
    controls.length + passwords.length > 4 ||
    controls.some(
      (el) =>
        (isInput(el) && el.type === "file") ||
        /resume|\bcv\b|linkedin|portfolio|work authori|sponsorship|first.?name|last.?name|phone/i.test(
          [el.id, el.getAttribute("name"), ownLabel(el)?.text].join(" "),
        ),
    ) ||
    /apply now|submit application/i.test(container.textContent ?? "")
  )
    return false;
  return true;
}

function candidateControlsIn(container: Element, layout: BoardLayout): Control[] {
  const selector = layout.listButton ? `${CONTROLS}, ${layout.listButton.button}` : CONTROLS;
  const controls = queryAllDeep<Control>(container, selector).filter((el) =>
    usable(el, container, true),
  );
  for (const node of queryAllDeep<HTMLElement>(container, "*")) {
    if (uploadedField(node)) controls.push(node);
  }
  for (const group of buttonGroups(container)) controls.push(group.container);
  return controls;
}

const APPLICATION_SIGNAL_LABEL =
  /\b(?:resume|cv|first\s*name|last\s*name|full\s*name|email|phone|linkedin|portfolio|github|work\s*authori|sponsorship)\b/i;

function looksLikeApplicationControl(el: Control): boolean {
  if (
    uploadedField(el) ||
    (isInput(el) && (el.type === "file" || el.type === "email" || el.type === "tel"))
  ) {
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
  if (substantive.length >= 3 || controls.some((el) => uploadedField(el))) {
    return true;
  }
  return (
    controls.length >= 2 && substantive.length >= 1 && controls.some(looksLikeApplicationControl)
  );
}

function findFormRoots(doc: Document, layout: BoardLayout): Element[] {
  if (!layout.generic) {
    const matched = queryAllDeep(doc, layout.formRoot);
    return matched.filter(
      (el) => !matched.some((other) => other !== el && containsDeep(other, el)),
    );
  }
  let bestForm: Element | null = null;
  let bestCount = 0;
  for (const form of queryAllDeep(doc, "form")) {
    if (!isRendered(form) || closestDeep(form, CHROME_LANDMARKS) !== null) {
      continue;
    }
    const controls = candidateControlsIn(form, layout);
    if (
      !isLoginForm(form, controls) &&
      qualifiesAsGenericForm(controls) &&
      controls.length > bestCount
    ) {
      bestForm = form;
      bestCount = controls.length;
    }
  }
  if (bestForm) {
    return [bestForm];
  }
  const fallback = queryDeep(doc, 'main, [role="main"]') ?? doc.body;
  if (!fallback || !isRendered(fallback)) {
    return [];
  }
  const controls = candidateControlsIn(fallback, layout);
  if (isLoginForm(fallback, controls)) return [];
  const substantive = controls.filter(
    (el) => !(isInput(el) && (el.type === "checkbox" || el.type === "radio")),
  );
  return substantive.length >= 3 ? [fallback] : [];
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
  const names = referenced(el, "aria-labelledby");
  const text = collapse(names.map(labelText).join(" "));
  if (text) return { text, required: names.some(hasRequiredMark) };
  const labelled = ownLabelElement(el);
  if (labelled) {
    return fromLabelElement(labelled);
  }
  const aria = collapse(el.getAttribute("aria-label"));
  const strippedAria = normalizeLabel(aria).replace(/\s+required$/, "");
  const buttonText =
    el.tagName === "BUTTON" && el.getAttribute("aria-haspopup") === "listbox"
      ? normalizeLabel(collapse(el.textContent))
      : "";
  if (
    /^(?:select(?: one| an option)?|choose(?: one)?|text ?box|(?:text )?input|combobox|dropdown|search|enter text)$/.test(
      strippedAria,
    ) ||
    (buttonText !== "" && strippedAria === buttonText)
  )
    return null;
  return aria ? { text: aria, required: /\brequired$/i.test(aria) } : null;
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
    container !== null && controls.every((control) => containsDeep(container, control));

  // Start at the lowest common ancestor of all controls in this field.
  let branch: Element = first;
  while (parentDeep(branch) && !encloses(branch) && branch !== root) {
    branch = parentDeep(branch) as Element;
  }

  while (branch !== root) {
    const parent = parentDeep(branch);
    if (!parent) {
      break;
    }
    const parentHoldsOthers = parent !== root && holdsOthers(parent);
    if (parentHoldsOthers) {
      break;
    }
    for (let sib = branch.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.matches(CONTROLS) || queryDeep(sib, CONTROLS) !== null) {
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
    if (parent !== root && !parentHoldsOthers) {
      for (const node of queryAllDeep(
        parent,
        'label, legend, h1,h2,h3,h4,h5,h6,[role="heading"], [class*="label" i]',
      )) {
        if (
          !isRendered(node) ||
          closestDeep(node, '[role="alert"],button,[role="option"],[role="radio"]') ||
          controls.some((control) => containsDeep(control, node)) ||
          (controls.length > 1 &&
            node.matches("label") &&
            (node.hasAttribute("for") || queryDeep(node, CONTROLS)))
        )
          continue;
        const found = fromLabelElement(node);
        if (found && found.text.length <= 300) return found;
      }
      if (
        controls.length === 1 &&
        !isCheckable(first) &&
        !first.matches('[role="combobox"]') &&
        !parent.matches("form")
      ) {
        const found = fromLabelElement(parent);
        if (found && found.text.length <= 300) return found;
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
    container !== null && controls.every((control) => containsDeep(container, control));

  if (layout.questionLabel) {
    const container = closestDeep(first, layout.questionLabel.container);
    if (encloses(container)) {
      const found = fromLabelElement(queryDeep(container, layout.questionLabel.label));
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
  const group = closestDeep(first, 'fieldset, [role="radiogroup"], [role="group"]');
  if (encloses(group) && !holdsOthers(group)) {
    const legend = Array.from(group.children).find((child) => child.tagName === "LEGEND");
    const found = ownLabel(group as HTMLElement) ?? fromLabelElement(legend);
    if (found) {
      if (controls.length === 1 && !lone) {
        const own = ownLabel(first);
        if (
          own &&
          normalizeLabel(own.text) !== normalizeLabel(found.text) &&
          !/^(?:yes|no)$/.test(normalizeLabel(own.text))
        ) {
          return {
            text: `${found.text} - ${own.text}`,
            required:
              found.required || own.required || group.getAttribute("aria-required") === "true",
          };
        }
      }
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
  return {
    text:
      collapse(first.getAttribute("placeholder")) ||
      collapse(
        referenced(first, "aria-describedby")
          .filter((el) => !el.matches('[role="alert"]'))
          .map(labelText)
          .join(" "),
      ),
    required: false,
  };
}

/** An option's platform id: its value, unless the value is the browser's "on" default. */
function optionFor(id: string, label: string): FieldOption | null {
  const text = collapse(label);
  const value = id && id !== "on" ? id : text;
  return value ? { id: value, label: text || value } : null;
}

function choiceOptions(controls: HTMLInputElement[]): FieldOption[] {
  const values = new Set(controls.map((control) => control.value));
  return controls.flatMap((control) => {
    const option = optionFor(
      values.size === controls.length ? control.value : control.id,
      optionLabelText(control),
    );
    return option ? [option] : [];
  });
}

function selectOptions(select: HTMLSelectElement): FieldOption[] {
  const result: FieldOption[] = [];
  for (const option of nonPlaceholderOptionElements(select)) {
    const parsed = optionFor(option.value, option.label);
    if (parsed) {
      result.push(parsed);
    }
  }
  return result;
}

function isMultiCombobox(input: Element): boolean {
  return (
    closestDeep(
      input,
      '[class*="value-container--is-multi"], [class*="ValueContainer--isMulti"]',
    ) !== null
  );
}

/** The widget a group of same-key controls makes up, by the controls the page rendered. */
function widgetFor(controls: Control[], root: Element): Widget {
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
    if (isInput(first) && /auto-?suggest/i.test(first.className)) {
      return { kind: "text", input: first };
    }
    const editor =
      !isInput(first) && queryDeep<HTMLInputElement>(first, 'input:not([type="hidden"])');
    return { kind: "combobox", input: editor || first };
  }
  const input = first as HTMLInputElement;
  if (input.type === "file") {
    return {
      kind: "file",
      input,
      uploader: null,
      zone: dropzoneOf(input, root) ?? undefined,
    };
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
          control.getAttribute("aria-required") === "true" ||
          /\brequired$/i.test(collapse(control.getAttribute("aria-label"))),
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
    case "date_sections":
      return { ...base, kind: "date", options: null };
    case "file":
      return { ...base, kind: "file", options: null };
    case "button_group":
      return choice(
        "single_choice",
        widget.buttons.map((button) => ({ id: buttonLabel(button), label: buttonLabel(button) })),
      );
    case "yes_no_buttons":
      return { ...base, kind: "boolean", options: null };
    case "list_button":
      return { ...base, kind: "single_choice", options: { mode: "search" } };
    case "prompt":
      return {
        ...base,
        kind: widget.multi ? "multi_choice" : "single_choice",
        options: { mode: "search" },
      };
    default: {
      const _exhaustive: never = widget;
      return _exhaustive;
    }
  }
}

function* buttonGroups(root: Element, includeNativeButtons = true) {
  const groups = new Set<HTMLElement>();
  const candidateSelector = includeNativeButtons
    ? '[role="radio"]:not(input), button[type="button"], button[aria-pressed], button:not([type])'
    : '[role="radio"]:not(input)';
  const isNativeOptionButton = (el: HTMLElement): boolean => {
    if (el.matches('[role="radio"]:not(input)')) return false;
    if (el.matches('[aria-haspopup], [role="combobox"]')) return false;
    if (el.tagName !== "BUTTON") return false;
    const type = el.getAttribute("type");
    if (type === "button" || el.hasAttribute("aria-pressed")) return true;
    return (
      type === null &&
      (el as HTMLButtonElement).form === null &&
      !el.hasAttribute("form") &&
      closestDeep(el, "form") === null
    );
  };
  for (const button of queryAllDeep<HTMLElement>(root, candidateSelector)) {
    const isAriaRadio = button.matches('[role="radio"]:not(input)');
    if (!isAriaRadio && !isNativeOptionButton(button)) continue;
    if (
      !usable(button, root, includeNativeButtons) ||
      closestDeep(
        button,
        '[role="menu"], [role="listbox"], [role="option"], [role="toolbar"], [role="combobox"]',
      )
    )
      continue;
    let group = closestDeep<HTMLElement>(button, '[role="radiogroup"]') ?? parentDeep(button);
    if (!group) continue;
    const aria = group.matches('[role="radiogroup"]');
    if (!aria) {
      const direct = queryAllDeep<HTMLElement>(
        group,
        'button[type="button"], button[aria-pressed], button:not([type])',
      ).filter(
        (el) => parentDeep(el) === group && isNativeOptionButton(el) && usable(el, root, true),
      );
      if (direct.length < 2) {
        const outer = parentDeep(group);
        if (
          outer &&
          outer !== root &&
          containsDeep(root, outer) &&
          !outer.matches("form,main,body")
        ) {
          group = outer;
        }
      }
    }
    if (groups.has(group)) continue;
    groups.add(group);
    const buttons = queryAllDeep<HTMLElement>(
      group,
      aria
        ? '[role="radio"]:not(input)'
        : 'button[type="button"], button[aria-pressed], button:not([type])',
    ).filter((el) => {
      if (!usable(el, root, includeNativeButtons)) return false;
      if (aria) return true;
      if (!isNativeOptionButton(el)) return false;
      const p = parentDeep(el);
      return p === group || (p !== null && parentDeep(p) === group);
    });
    if (buttons.length < 2 || (!aria && buttons.length > 10)) continue;
    if (
      aria &&
      queryAllDeep<HTMLElement>(group, 'input[type="radio"]').some((radio) =>
        usable(radio, root, includeNativeButtons),
      )
    )
      continue;
    if (
      !aria &&
      queryAllDeep<HTMLElement>(group, CONTROLS).some(
        (control) =>
          usable(control, root, true) && !buttons.some((button) => containsDeep(button, control)),
      )
    )
      continue;
    const labels = buttons.map(buttonLabel);
    if (
      !labels.every(Boolean) ||
      new Set(labels).size !== labels.length ||
      (!aria &&
        labels.some((label) =>
          /^(back|next|cancel|submit|apply|save|upload|remove|delete|continue|add|clear|reset|browse|sign\s*in|log\s*in)\b/i.test(
            label,
          ),
        ))
    )
      continue;
    const yes = buttons.find((button) => normalizeLabel(buttonLabel(button)) === "yes");
    const no = buttons.find((button) => normalizeLabel(buttonLabel(button)) === "no");
    const question =
      ownLabel(group) ??
      fromLabelElement(queryDeep(group, "legend, h1,h2,h3,h4,h5,h6,[role=heading],label")) ??
      fromLabelElement(group) ??
      ancestorSiblingLabel(buttons, root, (el) => !!queryDeep(el, CONTROLS));
    if (!question && !aria) continue;
    yield { container: group, buttons, yes, no, question };
  }
}

const TIMELINE_SUBFORM_EXPLICIT =
  'timeline-form-inline, .standard-apply-flow-timeline-form, [role="dialog"]';
const EXPERIENCE_FIELD_KEY = /(?:employerName|jobTitle|currentJobFlag)/i;
const EDUCATION_FIELD_KEY = /(?:educationalEstablishment|graduatedFlag|fieldOfStudy)/i;
const PERSONAL_INFO_FIELD_KEY = /(?:firstName|lastName|email|addressLine1|postalCode)/i;
const EXPERIENCE_LABEL =
  /^(?:employer(?: name)?|company(?: name)?|job title|current (?:job|role|position)|i currently work here)$/i;
const EDUCATION_LABEL =
  /^(?:school|university|college|institution|degree|degree type|field of study|major|graduated)$/i;
const PERSONAL_INFO_LABEL =
  /^(?:(?:legal )?(?:first|last) name|e ?mail(?: address)?|(?:street )?address(?: line)? ?1|postal code|zip(?: code)?)$/i;

interface TimelineScope {
  kind: "experience" | "education";
  index: number;
}

function classifyTimelineSubform(subform: Element): TimelineScope | null {
  const controls = queryAllDeep<Control>(subform, CONTROLS);
  const hasPersonalInfo = controls.some((control) => {
    const keyHint = `${control.getAttribute("name") ?? ""} ${control.getAttribute("id") ?? ""}`;
    if (PERSONAL_INFO_FIELD_KEY.test(keyHint)) return true;
    const text = ownLabel(control)?.text;
    return text ? PERSONAL_INFO_LABEL.test(normalizeLabel(text)) : false;
  });
  if (hasPersonalInfo) return null;

  const actionLabels = queryAllDeep<HTMLElement>(
    subform,
    'button, input[type="submit"], h1, h2, h3, h4, [role="heading"]',
  ).map(buttonLabel);
  const hasExpAction = actionLabels.some((t) =>
    /\b(?:add|edit|save|update)?\s*(?:work\s+)?experience\b/i.test(t),
  );
  const hasEduAction = actionLabels.some((t) =>
    /\b(?:add|edit|save|update)?\s*education\b/i.test(t),
  );

  const labelTexts = [
    ...controls.map((control) => ownLabel(control)?.text ?? ""),
    ...queryAllDeep<HTMLElement>(subform, "label, legend").map(labelText),
  ].map(normalizeLabel);
  const keyHints = controls.map(
    (control) => `${control.getAttribute("name") ?? ""} ${control.getAttribute("id") ?? ""}`,
  );

  const hasExpField =
    keyHints.some((hint) => EXPERIENCE_FIELD_KEY.test(hint)) ||
    labelTexts.some((text) => EXPERIENCE_LABEL.test(text));
  const hasEduField =
    keyHints.some((hint) => EDUCATION_FIELD_KEY.test(hint)) ||
    labelTexts.some((text) => EDUCATION_LABEL.test(text));

  const isExp = (hasExpAction || hasExpField) && !(hasEduAction || hasEduField);
  const isEdu = (hasEduAction || hasEduField) && !(hasExpAction || hasExpField);
  if (!isExp && !isEdu) return null;

  const kind = isExp ? "experience" : "education";
  const buttons = queryAllDeep<HTMLElement>(subform, 'button, input[type="submit"]').map(
    buttonLabel,
  );
  const isAdding = buttons.some((text) => /^add\b/i.test(text));
  let index = 0;
  if (isAdding) {
    const column = queryDeep(
      subform.ownerDocument,
      kind === "experience"
        ? ".beautiful-timeline__column--left"
        : ".beautiful-timeline__column--right",
    );
    if (column) {
      index = Array.from(column.children).filter(
        (child) =>
          isRendered(child) && !containsDeep(child, subform) && !containsDeep(subform, child),
      ).length;
    }
  }
  return { kind, index };
}

/**
 * Reads the application form this frame renders into fields, scoped to the board's form root(s) so
 * a job-alert signup beside the application is never read or written. Null when this frame
 * doesn't render the board's form.
 */
export function extract(doc: Document, layout: BoardLayout): PageForm | null {
  const roots = findFormRoots(doc, layout);
  if (roots.length === 0) {
    return null;
  }
  const generic = layout.generic === true;
  const claimed = new Set<Element>();
  const usedKeys = new Set<string>();
  const fields: PageField[] = [];
  const subformScopes = new Map<Element, TimelineScope | null>();
  let syntheticIndex = 0;

  const timelineScopeOf = (el: Element): TimelineScope | null => {
    if (!generic) return null;
    const explicit = closestDeep(el, TIMELINE_SUBFORM_EXPLICIT);
    const form = explicit ? null : closestDeep(el, "form");
    if (form && queryDeep(form, `${TIMELINE_SUBFORM_EXPLICIT}, form`) !== null) {
      return null;
    }
    const subform = explicit ?? form;
    if (!subform) return null;
    if (
      !explicit &&
      !closestDeep(subform, ".beautiful-timeline") &&
      !closestDeep(parentDeep(subform) ?? subform, "form") &&
      !queryAllDeep<HTMLElement>(subform, 'button, input[type="submit"]')
        .map(buttonLabel)
        .some((t) => /\b(?:add|edit|save|update)\s+(?:(?:work\s+)?experience|education)\b/i.test(t))
    ) {
      return null;
    }
    let scope = subformScopes.get(subform);
    if (scope === undefined) {
      scope = classifyTimelineSubform(subform);
      subformScopes.set(subform, scope);
    }
    return scope;
  };

  const scopeKeyPrefix = (scope: TimelineScope) =>
    scope.kind === "experience"
      ? `timelineExperience-${scope.index}--`
      : `timelineEducation-${scope.index}--`;

  const applyScopePrefix = (key: string, scope: TimelineScope | null): string => {
    if (!scope) return key;
    const prefix = scopeKeyPrefix(scope);
    if (key.startsWith(prefix)) return key;
    const cleaned = key.replace(/^(af-checkbox-.+)-\d+$/i, "$1");
    return `${prefix}${cleaned}`;
  };

  const syntheticKey = (label: QuestionLabel, scope: TimelineScope | null): string => {
    const slug = normalizeLabel(label.text).replace(/\s+/g, "_").slice(0, 48);
    const rawBase = slug ? `generic:${slug}` : `generic:field_${++syntheticIndex}`;
    const base = scope ? `${scopeKeyPrefix(scope)}${rawBase}` : rawBase;
    if (!usedKeys.has(base)) {
      return base;
    }
    let suffix = 2;
    while (usedKeys.has(`${base}_${suffix}`)) {
      suffix += 1;
    }
    return `${base}_${suffix}`;
  };

  for (const root of roots) {
    const fileInputs = generic ? queryAllDeep<HTMLInputElement>(root, 'input[type="file"]') : [];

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
      const scope = timelineScopeOf(controls[0] as Control);
      const scopedKey = key === null ? null : applyScopePrefix(key, scope);
      const own = new Set<Element>(controls);
      const holdsOthers = (container: Element) =>
        queryAllDeep<Control>(container, CONTROLS).some((el) => {
          if (own.has(el) || claimed.has(el) || !usable(el, root, generic)) return false;
          if (scopedKey === null) return true;
          const otherRaw = keyOf(el, root, layout);
          const otherKey =
            otherRaw === null ? null : applyScopePrefix(otherRaw, timelineScopeOf(el));
          return otherKey !== scopedKey;
        });
      let label = knownLabel ?? questionLabel(controls, layout, root, holdsOthers);
      if (widget.kind === "text") {
        const { input } = widget;
        widget.showsPlusOne = /\+1\b/.test(`${label.text} ${input.placeholder}`);
        if (generic) {
          const phone =
            input.type === "tel" || input.autocomplete === "tel" || /phone/i.test(input.name);
          if (
            (phone && (!label.text || /^\+1\b/.test(label.text))) ||
            /^(?:phone|mobile|cell|telephone)(?: number)?\s*\(?\+1\)?$/i.test(label.text)
          ) {
            label = { ...label, text: "Phone number" };
          }
        }
      }
      if (generic && widget.kind === "file" && widget.input) {
        const input = widget.input;
        const card = widget.zone?.container;
        const hints = normalizeLabel(
          [label.text, input.name, input.id, input.getAttribute("aria-label"), card?.textContent]
            .join(" ")
            .replace(/([a-z])([A-Z])/g, "$1 $2"),
        );
        const other = /\b(cover ?letter|transcript|portfolio|photo|headshot|image|passport)\b/.exec(
          hints,
        );
        const resume = /\b(resume|cv|curriculum vitae)\b/.test(hints);
        const acceptsDocument = !input.accept || /pdf|doc|text|rtf|\*\/\*/i.test(input.accept);
        if (other) label = { ...label, text: other[0] };
        else if (resume || (fileInputs.length === 1 && acceptsDocument)) {
          label = { text: "Resume", required: label.required || (!!card && hasRequiredMark(card)) };
        }
      }
      const resolvedKey =
        scopedKey && !usedKeys.has(scopedKey) ? scopedKey : syntheticKey(label, scope);
      usedKeys.add(resolvedKey);
      const field = fieldFor(resolvedKey, widget, label, controls);
      const help = controls.flatMap((control) => referenced(control, "aria-describedby"));
      let container = parentDeep(controls[0] as Control);
      while (container && container !== root && !holdsOthers(container)) {
        const hints = queryAllDeep(
          container,
          'small,blockquote,[class*="help" i],[class*="hint" i],[class*="description" i],[class*="instruction" i]',
        ).filter((el) => isRendered(el) && !queryDeep(el, CONTROLS));
        if (hints.length) {
          help.push(...hints);
          break;
        }
        container = parentDeep(container);
      }
      const text = [...new Set(help.map(labelText).filter((text) => text && text !== field.label))]
        .join(" ")
        .slice(0, 2000);
      if (text) field.helpText = text;
      if (widget.kind === "file" && widget.zone) uploadFields.set(widget.zone.container, field);
      fields.push({ field, widget });
    };

    // Composite widgets first, so their inner controls are never read as fields of their own.
    for (const iti of queryAllDeep(root, ".iti")) {
      const input = queryDeep<HTMLInputElement>(iti, 'input[type="tel"]');
      if (!input || !usable(input, root, generic)) {
        continue;
      }
      for (const inner of queryAllDeep(iti, CONTROLS)) {
        claimed.add(inner);
      }
      const country = layout.phoneCountry
        ? queryDeep<HTMLElement>(root, layout.phoneCountry)
        : null;
      if (country) {
        claimed.add(country);
      }
      add(keyOf(input, root, layout), { kind: "intl_phone", input, iti, country }, [input]);
    }
    if (layout.yesNoButtons) {
      const { container: selector, yes: yesSelector, no: noSelector } = layout.yesNoButtons;
      for (const container of queryAllDeep(root, selector)) {
        const yes = queryDeep<HTMLElement>(container, yesSelector);
        const no = queryDeep<HTMLElement>(container, noSelector);
        if (!yes || !no || !isRendered(container)) {
          continue;
        }
        for (const inner of queryAllDeep(container, CONTROLS)) {
          claimed.add(inner);
        }
        add(keyOf(container, root, layout), { kind: "yes_no_buttons", yes, no }, [yes, no]);
      }
    }

    for (const container of queryAllDeep<HTMLElement>(root, "*")) {
      const previous = uploadedField(container);
      if (previous) {
        const widget: Widget = {
          kind: "file",
          input: null,
          uploader: null,
          zone: { container, target: container },
        };
        fields.push({ widget, field: previous });
        usedKeys.add(previous.key);
      }
    }
    if (generic) {
      // A labelled attachment menu can render its file picker in a portal outside the form.
      for (const button of queryAllDeep<HTMLButtonElement>(
        root,
        'button[type="button"]:is([aria-haspopup="true"],[aria-haspopup="menu"])',
      )) {
        const label = ownLabel(button);
        if (
          !label ||
          !/^(?:add |attach |upload )?(?:resume|cv)$/i.test(normalizeLabel(label.text)) ||
          !usable(button, root, true)
        )
          continue;
        const heading = firstReferenced(button, "aria-labelledby");
        const container = heading?.parentElement ?? parentDeep(button);
        if (
          !container ||
          container === root ||
          !containsDeep(container, button) ||
          queryDeep(container, 'input[type="file"]') ||
          uploadedField(container)
        )
          continue;
        add(
          null,
          {
            kind: "file",
            input: null,
            uploader: null,
            zone: { container, target: button, menuButton: button },
          },
          [button],
          { ...label, text: "Resume" },
        );
      }
    }
    for (const { container: group, buttons, yes, no, question } of buttonGroups(root, generic)) {
      const groupKey = keyOf(group, root, layout) ?? keyOf(buttons[0] as HTMLElement, root, layout);
      if (!generic && groupKey === null) continue;
      for (const button of buttons) {
        claimed.add(button);
        for (const inner of queryAllDeep(button, CONTROLS)) claimed.add(inner);
      }
      add(
        groupKey,
        yes && no && buttons.length === 2
          ? { kind: "yes_no_buttons", yes, no }
          : { kind: "button_group", buttons },
        buttons,
        question,
      );
    }

    if (layout.prompt) {
      const prompt = layout.prompt;
      for (const container of queryAllDeep(root, prompt.container)) {
        const input = queryDeep<HTMLInputElement>(container, "input");
        if (!input || !usable(input, root, generic)) {
          continue;
        }
        for (const inner of queryAllDeep(container, CONTROLS)) {
          claimed.add(inner);
        }
        const field = closestDeep(container, prompt.field) ?? container;
        const promptKey = keyOf(input, root, layout);
        const promptLabelText = ownLabel(input)?.text ?? "";
        const multi =
          (promptKey !== null && /\bskills\b/i.test(promptKey)) ||
          /\b(?:add )?skills\b/i.test(promptLabelText);
        add(promptKey, { kind: "prompt", input, field, layout: prompt, multi }, [input]);
      }
    }
    if (layout.listButton) {
      const listButton = layout.listButton;
      for (const button of queryAllDeep<HTMLElement>(root, listButton.button)) {
        if (usable(button, root, generic)) {
          claimed.add(button);
          // Workday renders a hidden backing <input> sibling inside the listbox button wrapper.
          const wrap = parentDeep(button);
          if (wrap) {
            for (const sib of Array.from(wrap.children)) {
              if (
                isInput(sib) &&
                sib.type === "text" &&
                !sib.id &&
                !sib.name &&
                !sib.getAttribute("aria-label")
              ) {
                claimed.add(sib);
              }
            }
          }
          add(keyOf(button, root, layout), { kind: "list_button", button, layout: listButton }, [
            button,
          ]);
        }
      }
    }

    for (const wrapper of queryAllDeep<HTMLElement>(
      root,
      '[data-automation-id="dateInputWrapper"]',
    )) {
      if (!isRendered(wrapper)) continue;
      const month = queryDeep<HTMLInputElement>(
        wrapper,
        '[data-automation-id="dateSectionMonth-input"]',
      );
      const year = queryDeep<HTMLInputElement>(
        wrapper,
        '[data-automation-id="dateSectionYear-input"]',
      );
      if (!month || !year) continue;
      const day =
        queryDeep<HTMLInputElement>(wrapper, '[data-automation-id="dateSectionDay-input"]') ??
        undefined;
      for (const inner of queryAllDeep(wrapper, CONTROLS)) {
        claimed.add(inner);
      }
      const fieldset = closestDeep(wrapper, "fieldset");
      const legend = fieldset
        ? Array.from(fieldset.children).find((child) => child.tagName === "LEGEND")
        : null;
      const fieldWrap = closestDeep(wrapper, '[data-automation-id^="formField-"]');
      const dateLabel =
        fromLabelElement(legend) ??
        fromLabelElement(fieldWrap ? queryDeep(fieldWrap, "label") : null);
      add(
        keyOf(wrapper, root, layout),
        { kind: "date_sections", wrapper, month, year, day },
        [month, year, ...(day ? [day] : [])],
        dateLabel,
      );
    }

    if (layout.fileUpload) {
      const upload = layout.fileUpload;
      for (const container of queryAllDeep<HTMLElement>(root, upload.container)) {
        if (!isRendered(container)) {
          continue;
        }
        let uploadKey: string | null = null;
        let uploadLabel: QuestionLabel | null = null;
        if (upload.key) {
          const named = collapse(container.getAttribute(upload.key.attribute));
          if (!named.startsWith(upload.key.prefix)) {
            continue;
          }
          uploadKey = named.slice(upload.key.prefix.length) || null;
          uploadLabel = fromLabelElement(firstReferenced(container, upload.key.attribute));
        } else {
          uploadKey = keyOf(container, root, layout);
          const ownRef = fromLabelElement(firstReferenced(container, "aria-labelledby"));
          const group = closestDeep(container, '[role="group"][aria-labelledby]');
          const groupLabel =
            group && containsDeep(root, group) ? ownLabel(group as HTMLElement) : null;
          const required = Boolean(ownRef?.required || groupLabel?.required);
          const chosen =
            (ownRef && /\b(resume|cv|cover letter|transcript|portfolio)\b/i.test(ownRef.text)
              ? ownRef
              : null) ??
            groupLabel ??
            ownRef ??
            (upload.defaultLabel ? { text: upload.defaultLabel, required } : null);
          uploadLabel = chosen ? { text: chosen.text, required } : null;
        }
        // Only the file input: "Enter manually" renders a text field of its own in the uploader.
        const input = queryDeep<HTMLInputElement>(container, 'input[type="file"]');
        if (input) {
          claimed.add(input);
        }
        add(
          uploadKey,
          { kind: "file", input, uploader: { container, layout: upload } },
          [container],
          uploadLabel,
        );
      }
    }

    if (generic) {
      for (const heading of queryAllDeep<HTMLElement>(
        root,
        'legend,h1,h2,h3,h4,h5,h6,[role="heading"],[role="group"][aria-label],[role="group"][aria-labelledby],label',
      )) {
        const group = heading.matches('[role="group"]');
        const question = group ? ownLabel(heading) : fromLabelElement(heading);
        if (!question || !/\b(races?|ethnicity|racial|ethnic)\b/i.test(question.text)) continue;
        let container: Element | null = group ? heading : parentDeep(heading);
        while (container && container !== root) {
          const controls = queryAllDeep<Control>(container, CONTROLS).filter(
            (c) => !claimed.has(c) && usable(c, root, true),
          );
          if (!controls.every((c) => isInput(c) && c.type === "checkbox")) break;
          if (controls.length >= 2) {
            for (const box of controls) claimed.add(box);
            add(keyOf(container, root, layout), widgetFor(controls, root), controls, question);
            break;
          }
          container = parentDeep(container);
        }
      }
    }
    const groups = new Map<string, Control[]>();
    const namelessRadioGroups = new Map<Element, HTMLInputElement[]>();
    const standalone: Array<{ key: string | null; control: Control }> = [];

    const namelessRadioContainer = (radio: HTMLInputElement): Element | null => {
      let best: Element | null = null;
      let cur = parentDeep(radio);
      for (let depth = 0; depth < 4 && cur && cur !== root; depth++, cur = parentDeep(cur)) {
        const all = queryAllDeep<Control>(cur, CONTROLS).filter(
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

    for (const el of queryAllDeep<Control>(root, CONTROLS)) {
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
      if (generic && isInput(el) && closestDeep(parentDeep(el) ?? el, '[role="combobox"]'))
        continue;
      const rawKey = keyOf(el, root, layout);
      const key = rawKey === null ? null : applyScopePrefix(rawKey, timelineScopeOf(el));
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
      add(key, widgetFor(controls, root), controls);
    }
    for (const radios of namelessRadioGroups.values()) {
      add(null, widgetFor(radios, root), radios);
    }
    for (const { key, control } of standalone) {
      if (key !== null && usedKeys.has(key)) {
        let suffix = 2;
        while (usedKeys.has(`${key}#${suffix}`)) {
          suffix += 1;
        }
        add(`${key}#${suffix}`, widgetFor([control], root), [control]);
      } else {
        add(key, widgetFor([control], root), [control]);
      }
    }

    if (generic) {
      const labels = fields.map(({ field }) => normalizeLabel(field.label));
      for (const { field, widget } of fields) {
        const label = normalizeLabel(field.label);
        if (labels.indexOf(label) === labels.lastIndexOf(label)) continue;
        const section = closestDeep(
          widgetAnchor(widget),
          'section,fieldset,[role="group"],[role="region"]',
        );
        if (!section || section === root) continue;
        const context = ownLabel(section as HTMLElement)?.text ?? labelTextOfHeading(section);
        if (context && normalizeLabel(context) !== label)
          field.label = `${context} - ${field.label}`;
      }
    }
  }
  if (fields.length === 0 && generic) {
    return null;
  }
  fields.sort((a, b) => byDocumentOrder(widgetAnchor(a.widget), widgetAnchor(b.widget)));
  return { frameUrl: doc.URL, fields };
}
