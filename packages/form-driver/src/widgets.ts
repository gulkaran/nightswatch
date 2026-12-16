import {
  type AnswerAsset,
  type AnswerKind,
  type AnswerValue,
  type FieldOption,
  type FormField,
  PHONE_CALLING_CODES,
  answerKindForField,
  normalizeLabel,
  parsePhoneForRegion,
} from "@nightswatch/shared";
import type { Actuator, FileRef } from "./actuator.js";
import {
  collapse,
  isInput,
  isRendered,
  labelText,
  nonPlaceholderOptionElements,
  optionLabelText,
  sleep,
  waitUntil,
} from "./dom.js";
import type { Widget, WidgetKind } from "./extract.js";
import { answersMatch, labelsFor, searchLabels, valueFromLabels } from "./values.js";

export interface Timing {
  /** How often a widget is re-read while waiting on it. */
  pollMs: number;
  /** How long a typeahead's options must stay unchanged to count as settled. */
  quietMs: number;
  /** The longest any single wait lasts. */
  timeoutMs: number;
}

export const DEFAULT_TIMING: Timing = Object.freeze({ pollMs: 50, quietMs: 400, timeoutMs: 6000 });

export interface AdapterEnv {
  files: Partial<Record<AnswerAsset, FileRef>>;
  timing: Timing;
}

/** `ok: false` means the page offers nothing that answers the value, so nothing was chosen. */
export type WriteResult = { ok: true } | { ok: false; reason: string };

/** Drives one field's widget: writes a typed value and reads back the typed value it holds. */
export interface Adapter {
  write(value: AnswerValue, actuator: Actuator): Promise<WriteResult>;
  read(): AnswerValue | null;
}

const OK: WriteResult = Object.freeze({ ok: true });

function cannot(reason: string): WriteResult {
  return { ok: false, reason };
}

/** The answer kinds each widget can hold. */
const HOLDS: Readonly<Record<WidgetKind, readonly AnswerKind[]>> = {
  text: ["text"],
  textarea: ["text"],
  select: ["choice", "search_choice", "boolean"],
  radio_group: ["choice", "search_choice", "boolean"],
  checkbox_group: ["choice", "boolean"],
  combobox: ["choice", "search_choice", "boolean"],
  intl_phone: ["phone"],
  date: ["date"],
  file: ["file"],
  yes_no_buttons: ["boolean"],
  list_button: ["choice", "search_choice", "boolean"],
  prompt: ["choice", "search_choice"],
};

/** Whether the page's widget can hold an answer to the field. */
export function accepts(widget: Widget, field: FormField): boolean {
  if (!HOLDS[widget.kind].includes(answerKindForField(field))) {
    return false;
  }
  if (field.kind === "multi_choice") {
    return widget.kind === "checkbox_group" || widget.kind === "combobox";
  }
  if (widget.kind === "checkbox_group") {
    // A lone checkbox is a yes or no; several are a multi-choice.
    return field.kind === "boolean" && widget.boxes.length === 1;
  }
  return true;
}

/** The one option whose normalized label is `wanted`. Two such options choose neither. */
function pickByLabel<T>(
  options: readonly T[],
  labelOf: (option: T) => string,
  wanted: string,
): T | null {
  const matches = options.filter((option) => normalizeLabel(labelOf(option)) === wanted);
  return matches.length === 1 ? (matches[0] as T) : null;
}

/** The options of a list the page shows in full that a choice-family value selects, or why none. */
function chooseOptions<T>(
  field: FormField,
  value: AnswerValue,
  options: readonly T[],
  labelOf: (option: T) => string,
): T[] | string {
  if (value.kind === "search_choice") {
    const { accept, fallback } = searchLabels(value);
    for (const wanted of fallback ? [...accept, fallback] : accept) {
      const option = pickByLabel(options, labelOf, wanted);
      if (option) {
        return [option];
      }
    }
    return `No option is one of ${JSON.stringify(value.accept)}${value.fallbackOptionLabel ? ` or "${value.fallbackOptionLabel}"` : ""}`;
  }
  const labels = labelsFor(field, value);
  if (!labels) {
    return `The field has no options for a ${value.kind} answer`;
  }
  const chosen: T[] = [];
  for (const label of labels) {
    const option = pickByLabel(options, labelOf, normalizeLabel(label));
    if (!option) {
      return `The page offers no option "${label}"`;
    }
    chosen.push(option);
  }
  return chosen;
}

function textAdapter(input: HTMLInputElement | HTMLTextAreaElement): Adapter {
  return {
    async write(value, actuator) {
      if (value.kind !== "text") {
        return cannot(`A text box can't hold a ${value.kind} answer`);
      }
      if (input.value !== value.text) {
        await actuator.setValue(input, value.text);
      }
      return OK;
    },
    read() {
      return input.value ? { kind: "text", text: input.value } : null;
    },
  };
}

function dateAdapter(input: HTMLInputElement): Adapter {
  return {
    async write(value, actuator) {
      if (value.kind !== "date") {
        return cannot(`A date input can't hold a ${value.kind} answer`);
      }
      if (input.value !== value.iso) {
        await actuator.setValue(input, value.iso);
      }
      return OK;
    },
    read() {
      return /^\d{4}-\d{2}-\d{2}$/.test(input.value) ? { kind: "date", iso: input.value } : null;
    },
  };
}

function selectAdapter(select: HTMLSelectElement, field: FormField): Adapter {
  const labelOf = (option: HTMLOptionElement) => collapse(option.text);
  return {
    async write(value, actuator) {
      const options = nonPlaceholderOptionElements(select);
      const chosen = chooseOptions(field, value, options, labelOf);
      if (typeof chosen === "string") {
        return cannot(chosen);
      }
      const [option] = chosen as [HTMLOptionElement];
      if (select.value !== option.value) {
        await actuator.setValue(select, option.value);
      }
      return OK;
    },
    read() {
      const option = select.selectedOptions[0];
      return option && option.value !== "" ? valueFromLabels(field, [labelOf(option)]) : null;
    },
  };
}

function radioAdapter(radios: HTMLInputElement[], field: FormField): Adapter {
  return {
    async write(value, actuator) {
      const chosen = chooseOptions(field, value, radios, optionLabelText);
      if (typeof chosen === "string") {
        return cannot(chosen);
      }
      const [radio] = chosen as [HTMLInputElement];
      if (!radio.checked) {
        await actuator.click(radio);
      }
      return OK;
    },
    read() {
      const checked = radios.find((radio) => radio.checked);
      return checked ? valueFromLabels(field, [optionLabelText(checked)]) : null;
    },
  };
}

function checkboxAdapter(boxes: HTMLInputElement[], field: FormField): Adapter {
  return {
    async write(value, actuator) {
      let wanted: HTMLInputElement[];
      if (value.kind === "boolean" && boxes.length === 1) {
        wanted = value.value ? boxes : [];
      } else {
        const chosen = chooseOptions(field, value, boxes, optionLabelText);
        if (typeof chosen === "string") {
          return cannot(chosen);
        }
        wanted = chosen;
      }
      for (const box of boxes) {
        if (box.checked !== wanted.includes(box)) {
          await actuator.click(box);
        }
      }
      return OK;
    },
    read() {
      if (field.kind === "boolean") {
        const checked = (boxes[0] as HTMLInputElement).checked;
        return field.required && !checked ? null : { kind: "boolean", value: checked };
      }
      const checked = boxes.filter((box) => box.checked);
      return checked.length > 0 ? valueFromLabels(field, checked.map(optionLabelText)) : null;
    },
  };
}

const COMBOBOX = '[role="combobox"]';
const SINGLE_VALUE = '[class*="single-value"], [class*="singleValue"]';
const MULTI_VALUE = '[class*="multi-value__label"], [class*="MultiValueLabel"]';

/** The listbox a combobox names as its own through `aria-controls` or `aria-owns`. */
function listboxOf(input: Element): Element | null {
  const ids =
    `${input.getAttribute("aria-controls") ?? ""} ${input.getAttribute("aria-owns") ?? ""}`
      .split(/\s+/)
      .filter(Boolean);
  for (const id of ids) {
    const el = input.ownerDocument.getElementById(id);
    if (el && (el.getAttribute("role") === "listbox" || el.querySelector('[role="option"]'))) {
      return el;
    }
  }
  return null;
}

function isOpen(input: Element): boolean {
  const expanded = input.getAttribute("aria-expanded");
  if (expanded !== null) {
    return expanded === "true";
  }
  const listbox = listboxOf(input);
  return listbox !== null && isRendered(listbox);
}

function optionsOf(input: Element): HTMLElement[] {
  const listbox = listboxOf(input);
  if (!listbox || !isRendered(listbox)) {
    return [];
  }
  return Array.from(listbox.querySelectorAll<HTMLElement>('[role="option"]')).filter(
    (option) => isRendered(option) && option.getAttribute("aria-disabled") !== "true",
  );
}

function optionText(option: Element): string {
  return collapse(option.textContent);
}

/** What the listbox shows right now: its options, a "Loading..." or a "No options" notice. */
function listboxSignature(input: Element): string {
  const listbox = listboxOf(input);
  return listbox ? `${listbox.childElementCount}|${collapse(listbox.textContent)}` : "";
}

function isLoading(input: Element): boolean {
  const listbox = listboxOf(input);
  return (
    input.getAttribute("aria-busy") === "true" ||
    listbox?.getAttribute("aria-busy") === "true" ||
    listbox?.querySelector('[class*="loading"]') != null
  );
}

/**
 * The labels a combobox displays as chosen. A react-select keeps its value in its own markup, so
 * this walks up from the input to the value node, stopping before an ancestor that holds a second
 * combobox so a neighbour's value is never read as this one's.
 */
function shownLabels(input: HTMLElement): string[] {
  for (let el = input.parentElement; el; el = el.parentElement) {
    if (el.querySelectorAll(COMBOBOX).length > 1) {
      break;
    }
    const multi = Array.from(el.querySelectorAll(MULTI_VALUE))
      .map((node) => collapse(node.textContent))
      .filter(Boolean);
    if (multi.length > 0) {
      return multi;
    }
    const single = el.querySelector(SINGLE_VALUE);
    if (single) {
      const text = collapse(single.textContent);
      return text ? [text] : [];
    }
  }
  // A select-only combobox shows its choice in its own read-only input.
  return isInput(input) && input.readOnly && input.value ? [collapse(input.value)] : [];
}

/**
 * The typeahead's first suggestion for the most wanted label. Unlike a full list, a search may
 * suggest one label twice, such as Greenhouse's geocoder listing "Seattle, Washington, United
 * States" for two records, and a person would take the first.
 */
function firstWanted(
  options: readonly HTMLElement[],
  wanted: readonly string[],
): HTMLElement | null {
  for (const label of wanted) {
    const option = options.find((candidate) => normalizeLabel(optionText(candidate)) === label);
    if (option) {
      return option;
    }
  }
  return null;
}

/**
 * Waits for a typeahead's listbox to settle: it shows something other than it did before the
 * query (or already shows a wanted option), nothing is loading, and it stays unchanged for the
 * quiet window. Network-loaded lists settle when their response lands.
 */
async function settle(
  input: Element,
  before: string,
  wanted: readonly string[],
  timing: Timing,
): Promise<HTMLElement[]> {
  const deadline = Date.now() + timing.timeoutMs;
  let last = listboxSignature(input);
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    await sleep(timing.pollMs);
    const signature = listboxSignature(input);
    if (signature !== last) {
      last = signature;
      quietSince = Date.now();
      continue;
    }
    const ready = signature !== before || firstWanted(optionsOf(input), wanted) !== null;
    if (
      signature !== "" &&
      ready &&
      !isLoading(input) &&
      Date.now() - quietSince >= timing.quietMs
    ) {
      break;
    }
  }
  return optionsOf(input);
}

function comboboxAdapter(input: HTMLElement, field: FormField, timing: Timing): Adapter {
  const read = () => valueFromLabels(field, shownLabels(input));
  const shows = (label: string) => shownLabels(input).map(normalizeLabel).includes(label);

  const open = async (actuator: Actuator) => {
    if (!isOpen(input)) {
      await actuator.click(input);
      await waitUntil(() => isOpen(input) && listboxOf(input) !== null, timing);
    }
  };
  const clearQuery = async (actuator: Actuator) => {
    if (isInput(input) && !input.readOnly && input.value) {
      await actuator.setValue(input, "");
    }
  };
  const dismiss = async (actuator: Actuator) => {
    await clearQuery(actuator);
    await actuator.press(input, "Escape");
  };
  const commit = async (option: HTMLElement, actuator: Actuator) => {
    const label = normalizeLabel(optionText(option));
    await actuator.click(option);
    await waitUntil(() => shows(label), timing);
  };
  /** Types a query, waits for the list to settle, and finds the first wanted option in it. */
  const query = async (text: string, wanted: string[], actuator: Actuator) => {
    await open(actuator);
    await clearQuery(actuator);
    const before = listboxSignature(input);
    await actuator.type(input, text);
    return firstWanted(await settle(input, before, wanted, timing), wanted);
  };

  return {
    read,
    async write(value, actuator) {
      if (answersMatch(value, read())) {
        return OK;
      }
      if (value.kind === "search_choice") {
        const { accept, fallback } = searchLabels(value);
        let option = await query(value.query, accept, actuator);
        if (!option && fallback && value.fallbackOptionLabel) {
          option = await query(value.fallbackOptionLabel, [fallback], actuator);
        }
        if (!option) {
          await dismiss(actuator);
          return cannot(
            `Searching "${value.query}" offered none of ${JSON.stringify(value.accept)}${value.fallbackOptionLabel ? ` and no "${value.fallbackOptionLabel}"` : ""}`,
          );
        }
        await commit(option, actuator);
        return OK;
      }
      const labels = labelsFor(field, value);
      if (!labels) {
        return cannot(`The field has no options for a ${value.kind} answer`);
      }
      for (const label of labels) {
        const wanted = normalizeLabel(label);
        if (shows(wanted)) {
          continue;
        }
        await open(actuator);
        let option = pickByLabel(optionsOf(input), optionText, wanted);
        if (!option) {
          // A long list may only render what matches the typed text. The option is still clicked.
          option = await query(label, [wanted], actuator);
        }
        if (!option) {
          await dismiss(actuator);
          return cannot(`The list offers no option "${label}"`);
        }
        await commit(option, actuator);
      }
      return OK;
    },
  };
}

/** The region of the country intl-tel-input shows selected, from its flag's `iti__<region>` class. */
function selectedRegion(iti: Element): string | null {
  const flag = iti.querySelector(
    ".iti__selected-country .iti__flag, .iti__selected-flag .iti__flag",
  );
  for (const name of Array.from(flag?.classList ?? [])) {
    const region = /^iti__([a-z]{2})$/.exec(name)?.[1];
    if (region) {
      return region.toUpperCase();
    }
  }
  return null;
}

function phoneAdapter(widget: Extract<Widget, { kind: "intl_phone" }>, timing: Timing): Adapter {
  const { input, iti, country } = widget;
  const flagFor = (region: string) => `.iti__flag.iti__${region.toLowerCase()}`;

  /** Picks the country in intl-tel-input's own dropdown, by the option's region code. */
  const chooseInWidget = async (region: string, actuator: Actuator): Promise<WriteResult> => {
    const button = iti.querySelector<HTMLElement>(".iti__selected-country, .iti__selected-flag");
    if (!button) {
      return cannot("The phone widget has no country button");
    }
    const lower = region.toLowerCase();
    const selector = `.iti__country[data-country-code="${lower}"], .iti__country[data-iso2="${lower}"]`;
    const listScope = () => {
      const controlled = button.getAttribute("aria-controls");
      return (controlled && iti.ownerDocument.getElementById(controlled)) || iti;
    };
    await actuator.click(button);
    await waitUntil(() => {
      const option = listScope().querySelector(selector);
      return option !== null && isRendered(option);
    }, timing);
    const option = listScope().querySelector(selector);
    if (!option || !isRendered(option)) {
      return cannot(`The phone widget's country list didn't offer ${region}`);
    }
    await actuator.click(option);
    await waitUntil(() => selectedRegion(iti) === region, timing);
    return OK;
  };

  /** Picks the country in the board's own picker, by the flag its option shows. */
  const chooseInPicker = async (
    picker: HTMLElement,
    region: string,
    actuator: Actuator,
  ): Promise<WriteResult> => {
    if (!isOpen(picker)) {
      await actuator.click(picker);
      await waitUntil(() => optionsOf(picker).length > 0, timing);
    }
    const option = optionsOf(picker).find((candidate) => candidate.querySelector(flagFor(region)));
    if (!option) {
      await actuator.press(picker, "Escape");
      return cannot(`The country picker offers no ${region}`);
    }
    await actuator.click(option);
    await waitUntil(() => selectedRegion(iti) === region, timing);
    return OK;
  };

  const read = (): AnswerValue | null => {
    const region = selectedRegion(iti);
    return region && input.value.trim() ? parsePhoneForRegion(input.value, region) : null;
  };

  return {
    read,
    async write(value, actuator) {
      if (value.kind !== "phone") {
        return cannot(`A phone input can't hold a ${value.kind} answer`);
      }
      const code = PHONE_CALLING_CODES[value.region];
      if (!code || !value.e164.startsWith(`+${code}`)) {
        return cannot(`No calling code is known for ${value.region}`);
      }
      if (selectedRegion(iti) !== value.region) {
        const chose = country
          ? await chooseInPicker(country, value.region, actuator)
          : await chooseInWidget(value.region, actuator);
        if (!chose.ok) {
          return chose;
        }
      }
      if (!answersMatch(value, read())) {
        // The national number: the widget shows the country's calling code itself.
        await actuator.setValue(input, value.e164.slice(code.length + 1));
      }
      return OK;
    },
  };
}

function fileAdapter(widget: Extract<Widget, { kind: "file" }>, env: AdapterEnv): Adapter {
  const { uploader } = widget;
  /** The file input now: an uploader renders a new one each time it shows its buttons again. */
  const input = () =>
    uploader
      ? uploader.container.querySelector<HTMLInputElement>('input[type="file"]')
      : widget.input;
  const busy = () => uploader?.container.querySelector(uploader.layout.busy) != null;
  /**
   * The name of the file the field holds. An uploader's input can hold a file the page never
   * took, so there only the name the uploader shows counts.
   */
  const heldName = (): string | null => {
    if (uploader) {
      const shown = uploader.container.querySelector(uploader.layout.filename);
      return shown ? labelText(shown) || null : null;
    }
    return widget.input?.files?.[0]?.name ?? null;
  };
  const read = (): AnswerValue | null => {
    const name = heldName();
    const asset = (Object.keys(env.files) as AnswerAsset[]).find(
      (key) => env.files[key]?.name === name,
    );
    return name && asset ? { kind: "file", asset } : null;
  };

  return {
    read,
    async write(value, actuator) {
      if (value.kind !== "file") {
        return cannot(`A file input can't hold a ${value.kind} answer`);
      }
      const file = env.files[value.asset];
      if (!file) {
        return cannot(`No ${value.asset} file was supplied`);
      }
      if (answersMatch(value, read())) {
        return OK;
      }
      if (busy()) {
        return cannot("The field is still uploading another file");
      }
      const held = heldName();
      if (held !== null) {
        // Never replace a file someone else attached.
        return cannot(`The field already holds "${held}"`);
      }
      const target = input();
      if (!target) {
        return cannot("The uploader shows no file input");
      }
      await actuator.setFiles(target, file);
      if (uploader) {
        const landed = await waitUntil(() => !busy() && heldName() !== null, env.timing);
        if (!landed) {
          throw new Error(`The upload didn't finish within ${env.timing.timeoutMs} ms`);
        }
      }
      return OK;
    },
  };
}

async function openList(button: HTMLElement, actuator: Actuator, timing: Timing): Promise<void> {
  if (optionsOf(button).length === 0) {
    await actuator.click(button);
    await waitUntil(() => optionsOf(button).length > 0, timing);
  }
}

/**
 * The options a list button offers. Its listbox renders only while it is open, so this opens it,
 * reads each option's label as its id, and closes it again.
 */
export async function listOptions(
  widget: Extract<Widget, { kind: "list_button" }>,
  actuator: Actuator,
  timing: Timing,
): Promise<FieldOption[]> {
  const { button } = widget;
  await openList(button, actuator, timing);
  const labels = optionsOf(button)
    .map(optionText)
    .filter((label) => label.length > 0);
  await actuator.press(button, "Escape");
  await waitUntil(() => optionsOf(button).length === 0, timing);
  return labels.map((label) => ({ id: label, label }));
}

const GENERIC_LIST_PLACEHOLDER = /^(?:please\s+)?(?:select|choose)(?:\s+(?:one|an?(?:\s+\w+)?))?$/;
const DASH_ONLY = /^[-–—]+$/;

/** A button that opens a listbox: it shows the chosen option's label, or a placeholder. */
function listButtonAdapter(
  widget: Extract<Widget, { kind: "list_button" }>,
  field: FormField,
  timing: Timing,
): Adapter {
  const { button, layout } = widget;
  const shown = (): string[] => {
    const text = collapse(button.textContent);
    if (!text) {
      return [];
    }
    const normalized = normalizeLabel(text);
    if (layout.placeholder) {
      return normalized !== normalizeLabel(layout.placeholder) ? [text] : [];
    }
    if (DASH_ONLY.test(text) || !normalized || GENERIC_LIST_PLACEHOLDER.test(normalized)) {
      return [];
    }
    return [text];
  };
  const read = () => valueFromLabels(field, shown());
  return {
    read,
    async write(value, actuator) {
      if (answersMatch(value, read())) {
        return OK;
      }
      await openList(button, actuator, timing);
      const chosen = chooseOptions(field, value, optionsOf(button), optionText);
      if (typeof chosen === "string") {
        await actuator.press(button, "Escape");
        return cannot(chosen);
      }
      await actuator.click(chosen[0] as HTMLElement);
      await waitUntil(() => answersMatch(value, read()), timing);
      return OK;
    },
  };
}

/**
 * A search box that lists matches on Enter and keeps each pick as a chip. Only the chips count as
 * the answer: text left in the box is a search nobody committed.
 */
function promptAdapter(
  widget: Extract<Widget, { kind: "prompt" }>,
  field: FormField,
  timing: Timing,
): Adapter {
  const { input, layout } = widget;
  const chips = () =>
    Array.from(widget.field.querySelectorAll(layout.chip))
      .map((chip) => collapse(chip.textContent))
      .filter(Boolean);
  const read = () => valueFromLabels(field, chips());
  /** The listed matches, less the ones already picked: a chip's label stays in the list too. */
  const matches = () => {
    const picked = new Set(chips().map(normalizeLabel));
    return Array.from(input.ownerDocument.querySelectorAll<HTMLElement>(layout.option)).filter(
      (option) => isRendered(option) && !picked.has(normalizeLabel(optionText(option))),
    );
  };
  const signature = () => matches().map(optionText).join("|");

  return {
    read,
    async write(value, actuator) {
      if (answersMatch(value, read())) {
        return OK;
      }
      const held = chips();
      if (held.length > 0) {
        // Never replace what someone picked.
        return cannot(`The field already holds "${held.join(", ")}"`);
      }
      const query = value.kind === "search_choice" ? value.query : labelsFor(field, value)?.[0];
      if (!query) {
        return cannot(`The field has no options for a ${value.kind} answer`);
      }
      await actuator.setValue(input, query);
      await actuator.press(input, "Enter");
      await waitUntil(() => matches().length > 0, timing);
      // The list fills in as results land: wait for it to hold still.
      const deadline = Date.now() + timing.timeoutMs;
      for (let last = signature(); Date.now() < deadline; ) {
        await sleep(timing.quietMs);
        const now = signature();
        if (now === last) {
          break;
        }
        last = now;
      }
      const chosen = chooseOptions(field, value, matches(), optionText);
      if (typeof chosen === "string") {
        await actuator.setValue(input, "");
        await actuator.press(input, "Escape");
        return cannot(chosen);
      }
      await actuator.click(chosen[0] as HTMLElement);
      await waitUntil(() => answersMatch(value, read()), timing);
      return OK;
    },
  };
}

function yesNoAdapter(yes: HTMLElement, no: HTMLElement): Adapter {
  const pressed = (button: HTMLElement) => button.getAttribute("aria-pressed") === "true";
  return {
    async write(value, actuator) {
      if (value.kind !== "boolean") {
        return cannot(`Yes and No buttons can't hold a ${value.kind} answer`);
      }
      const button = value.value ? yes : no;
      if (!pressed(button)) {
        await actuator.click(button);
      }
      return OK;
    },
    read() {
      if (pressed(yes) === pressed(no)) {
        return null;
      }
      return { kind: "boolean", value: pressed(yes) };
    },
  };
}

/** The adapter that drives a widget for one field. */
export function adapterFor(widget: Widget, field: FormField, env: AdapterEnv): Adapter {
  switch (widget.kind) {
    case "text":
    case "textarea":
      return textAdapter(widget.input);
    case "date":
      return dateAdapter(widget.input);
    case "select":
      return selectAdapter(widget.select, field);
    case "radio_group":
      return radioAdapter(widget.radios, field);
    case "checkbox_group":
      return checkboxAdapter(widget.boxes, field);
    case "combobox":
      return comboboxAdapter(widget.input, field, env.timing);
    case "intl_phone":
      return phoneAdapter(widget, env.timing);
    case "file":
      return fileAdapter(widget, env);
    case "yes_no_buttons":
      return yesNoAdapter(widget.yes, widget.no);
    case "list_button":
      return listButtonAdapter(widget, field, env.timing);
    case "prompt":
      return promptAdapter(widget, field, env.timing);
    default: {
      const _exhaustive: never = widget;
      return _exhaustive;
    }
  }
}
