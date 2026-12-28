import {
  type AnswerAsset,
  type AnswerKind,
  type AnswerValue,
  type FieldOption,
  type FormField,
  PHONE_CALLING_CODES,
  answerKindForField,
  bestMatchingOption,
  locationQueries,
  normalizeLabel,
  parsePhoneFlexible,
  parsePhoneForRegion,
  placeScore,
} from "@nightswatch/shared";
import type { Actuator, FileRef } from "./actuator.js";
import {
  collapse,
  getElementByIdDeep,
  isInput,
  isRendered,
  isSelect,
  nonPlaceholderOptionElements,
  optionLabelText,
  ownLabelElement,
  parentDeep,
  placeholderOption,
  queryAllDeep,
  queryDeep,
  referenced,
  sleep,
  textWithout,
  waitUntil,
} from "./dom.js";
import { type Widget, type WidgetKind, buttonLabel } from "./extract.js";
import {
  isOpen,
  listboxOf,
  optionText,
  optionsOf,
  shownLabels,
  unwatchPopup,
  watchPopup,
} from "./popup.js";
import { fileAdapter } from "./uploads.js";
import {
  answersMatch,
  labelsFor,
  nationalPhoneDigits,
  promptLabelScore,
  valueFromLabels,
} from "./values.js";

export interface Timing {
  /** How often a widget is re-read while waiting on it. */
  pollMs: number;
  /** How long a typeahead's options must stay unchanged to count as settled. */
  quietMs: number;
  /** The longest any single wait lasts. */
  timeoutMs: number;
}

export const DEFAULT_TIMING: Timing = Object.freeze({ pollMs: 50, quietMs: 400, timeoutMs: 6000 });
export const MAX_STATIC_OPTIONS = 50;

export interface AdapterEnv {
  files: Partial<Record<AnswerAsset, FileRef>>;
  timing: Timing;
  phoneRegion?: string;
}

/** `ok: false` means the page offers nothing that answers the value, so nothing was chosen. */
export type WriteResult = { ok: true } | { ok: false; reason: string; offered?: FieldOption[] };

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
  text: ["text", "search_choice", "phone"],
  textarea: ["text"],
  select: ["choice", "search_choice", "boolean"],
  radio_group: ["choice", "search_choice", "boolean"],
  checkbox_group: ["choice", "boolean"],
  combobox: ["choice", "search_choice", "boolean", "text"],
  intl_phone: ["phone"],
  date: ["date"],
  date_sections: ["date"],
  file: ["file"],
  yes_no_buttons: ["boolean", "choice", "search_choice"],
  button_group: ["choice", "search_choice", "boolean"],
  list_button: ["choice", "search_choice", "boolean", "text"],
  prompt: ["choice", "search_choice"],
};

/** Whether the page's widget can hold an answer to the field. */
export function accepts(widget: Widget, field: FormField): boolean {
  if (!HOLDS[widget.kind].includes(answerKindForField(field))) {
    return false;
  }
  if (
    (field.kind === "text" && (widget.kind === "combobox" || widget.kind === "list_button")) ||
    (widget.kind === "text" && field.kind === "single_choice")
  )
    return /\b(city|location|country|school|university)\b/i.test(field.label);
  if (field.kind === "multi_choice") {
    return (
      widget.kind === "checkbox_group" || widget.kind === "combobox" || widget.kind === "prompt"
    );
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
  if (value.kind === "text") {
    const option = bestMatchingOption(options, labelOf, value.text);
    return option ? [option] : "The list has no matching option";
  }
  if (value.kind === "search_choice") {
    const { accept, fallbackOptionLabel: fallback } = value;
    for (const wanted of fallback ? [...accept, fallback] : accept) {
      const option = bestMatchingOption(options, labelOf, wanted);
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
    const normalized = normalizeLabel(label);
    let option = pickByLabel(options, labelOf, normalized);
    if (!option && value.kind === "boolean") {
      const alt = value.value ? "true" : "false";
      const candidates = options.filter((candidate) => {
        const candidateLabel = normalizeLabel(labelOf(candidate));
        return candidateLabel.startsWith(`${normalized} `) || candidateLabel === alt;
      });
      if (candidates.length === 1) {
        option = candidates[0] as T;
      }
    }
    if (!option) {
      return `The page offers no option "${label}"`;
    }
    chosen.push(option);
  }
  return chosen;
}

function adjacentPlusOne(input: HTMLInputElement): boolean {
  let node: HTMLElement | null = input;
  for (let depth = 0; depth < 6 && node; depth += 1, node = parentDeep(node)) {
    if (node.matches('form, main, body, [data-automation-id^="applyFlow"]')) break;
    for (const sibling of [node.previousElementSibling, node.nextElementSibling]) {
      if (!sibling || !isRendered(sibling)) continue;
      const selector = 'select, [role="combobox"], [data-automation-id="selectedItem"]';
      const picker = sibling.matches(selector)
        ? sibling
        : (queryAllDeep(sibling, selector).find(isRendered) ?? null);
      const text =
        picker && isSelect(picker)
          ? picker.selectedOptions[0]?.label
          : picker && (isInput(picker) || picker.getAttribute("role") === "combobox")
            ? shownLabels(picker as HTMLElement).join(" ")
            : textWithout(
                picker ?? sibling,
                '[role="listbox"], [role="menu"], [slot="menu"], spl-select-option, svg, style, script',
              );
      if (text && /\+1\b/.test(text)) return true;
    }
  }
  return false;
}

function formatPhoneForTextInput(
  widget: Extract<Widget, { kind: "text" }>,
  value: Extract<AnswerValue, { kind: "phone" }>,
): string {
  const { input } = widget;
  const code = PHONE_CALLING_CODES[value.region];
  const national =
    code && value.e164.startsWith(`+${code}`)
      ? value.e164.slice(code.length + 1)
      : value.e164.replace(/^\+/, "");
  const wantsNational =
    widget.showsPlusOne ||
    adjacentPlusOne(input) ||
    (input.maxLength > 0 &&
      input.maxLength < value.e164.length &&
      national.length <= input.maxLength) ||
    (code === "1" &&
      /^(?:\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\d{10})$/.test(input.placeholder.trim()));
  return wantsNational ? national : value.e164;
}

function textAdapter(
  widget: Extract<Widget, { kind: "text" | "textarea" }>,
  field: FormField,
  env: AdapterEnv,
): Adapter {
  const { input } = widget;
  const { timing } = env;
  return {
    async write(value, actuator) {
      if (value.kind === "phone" && widget.kind === "text") {
        const formatted = formatPhoneForTextInput(widget, value);
        if (input.value !== formatted) {
          await actuator.setValue(input, formatted);
        }
        return OK;
      }
      if (value.kind !== "text" && value.kind !== "search_choice") {
        return cannot(`A text box can't hold a ${value.kind} answer`);
      }
      const text = value.kind === "text" ? value.text : value.query;
      if (value.kind === "text" && widget.kind === "text") {
        const digits = nationalPhoneDigits(field, text);
        if (digits && (widget.showsPlusOne || adjacentPlusOne(widget.input))) {
          if (input.value !== digits) await actuator.setValue(input, digits);
          return OK;
        }
      }
      const wanted = value.kind === "text" ? [text] : value.accept;
      if (input.value === text) return OK;
      if (
        isInput(input) &&
        ["text", "search"].includes(input.type) &&
        (value.kind === "search_choice" ||
          /\b(city|location|country|school|university|college|search|address-level[12]|organization|pac-target-input)\b/i.test(
            [field.label, input.placeholder, input.autocomplete, input.className, input.type].join(
              " ",
            ),
          ))
      ) {
        watchPopup(input);
        const queries = locationQueries(text);
        for (const query of queries) {
          if (input.value) await actuator.setValue(input, "");
          await actuator.type(input, query, Math.min(12, timing.pollMs));
          const options = await settle(input, "", wanted, timing);
          const option = firstWanted(options, wanted);
          if (option) {
            await actuator.click(option);
            await waitUntil(() => !isOpen(input), { ...timing, timeoutMs: timing.quietMs });
            return OK;
          }
          if (options.length) {
            await actuator.press(input, "Escape");
            await actuator.setValue(input, "");
            return cannot("The suggestions did not match the answer");
          }
        }
        await actuator.press(input, "Escape");
      } else if (
        isInput(input) &&
        (input.getAttribute("role") === "combobox" || input.hasAttribute("aria-autocomplete"))
      ) {
        input.focus();
        if (input.value !== text) await actuator.setValue(input, text);
        if (isOpen(input)) {
          await actuator.press(input, "Escape");
        }
        input.blur();
        return OK;
      }
      if (input.value !== text) await actuator.setValue(input, text);
      return OK;
    },
    read() {
      if (field.kind === "phone" && widget.kind === "text") {
        return input.value.trim() ? parsePhoneFlexible(input.value, env.phoneRegion ?? "US") : null;
      }
      if (field.kind === "single_choice")
        return input.value ? valueFromLabels(field, [input.value]) : null;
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

function dateSectionsAdapter(widget: Extract<Widget, { kind: "date_sections" }>): Adapter {
  const { month, year, day } = widget;
  const readPart = (el: HTMLInputElement): number | null => {
    const raw = el.value.trim();
    if (!/^\d+$/.test(raw)) return null;
    const num = Number(raw);
    return Number.isInteger(num) ? num : null;
  };
  return {
    async write(value, actuator) {
      if (value.kind !== "date") {
        return cannot(`A date input can't hold a ${value.kind} answer`);
      }
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.iso);
      const y = match?.[1];
      const m = match?.[2];
      const d = match?.[3];
      if (!y || !m || !d) return cannot(`Invalid date "${value.iso}"`);
      const setSection = async (el: HTMLInputElement, text: string) => {
        if (el.value.trim().padStart(text.length, "0") === text) return;
        el.focus();
        await actuator.setValue(el, text);
        el.blur();
      };
      await setSection(month, m);
      if (day) await setSection(day, d);
      await setSection(year, y);
      return OK;
    },
    read() {
      const m = readPart(month);
      const y = readPart(year);
      if (m === null || m < 1 || m > 12 || y === null || y < 1900 || y > 2999) {
        return null;
      }
      let d = 1;
      if (day) {
        const parsedDay = readPart(day);
        if (parsedDay === null || parsedDay < 1 || parsedDay > 31) return null;
        d = parsedDay;
      }
      return {
        kind: "date",
        iso: `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      };
    },
  };
}

function selectAdapter(select: HTMLSelectElement, field: FormField): Adapter {
  const labelOf = (option: HTMLOptionElement) => collapse(option.label);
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
      return option && !placeholderOption(option)
        ? valueFromLabels(field, [labelOf(option)])
        : null;
    },
  };
}

async function clickCheckable(control: HTMLInputElement, actuator: Actuator): Promise<void> {
  const before = control.checked;
  await actuator.click(control);
  if (control.checked === before) {
    const label = ownLabelElement(control);
    if (label && isRendered(label)) {
      await actuator.click(label);
    }
  }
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
        await clickCheckable(radio, actuator);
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
          await clickCheckable(box, actuator);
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
    listbox?.querySelector('[aria-busy="true"], [class*="loading"]') != null
  );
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
  return bestPromptMatch(options, wanted);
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
  const start = Date.now();
  const deadline = start + timing.timeoutMs;
  const unchangedWait = Math.max(timing.quietMs * 2, timing.pollMs * 3);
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
    if (isLoading(input)) {
      quietSince = Date.now();
      continue;
    }
    const quiet = Date.now() - quietSince;
    if (!signature) {
      if (quiet >= unchangedWait) break;
      continue;
    }
    const changed = signature !== before;
    const matched = firstWanted(optionsOf(input), wanted) !== null;
    if ((changed || matched) && quiet >= timing.quietMs) {
      break;
    }
    if (!changed && !matched && quiet >= unchangedWait) {
      break;
    }
  }
  return optionsOf(input);
}

function searchTermsFor(query: string, accept: readonly string[]): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const candidate of [...locationQueries(query), ...accept]) {
    const key = normalizeLabel(candidate);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    terms.push(candidate);
  }
  return terms;
}

function comboboxAdapter(input: HTMLElement, field: FormField, timing: Timing): Adapter {
  const read = () => valueFromLabels(field, shownLabels(input));
  const shows = (label: string) =>
    shownLabels(input).some((shown) => promptLabelScore(label, shown) > 0);

  const editor = () => {
    if (isInput(input) && !input.readOnly) return input;
    for (const popup of referenced(input, "aria-controls")) {
      const search = queryDeep<HTMLInputElement>(
        popup,
        'input[aria-autocomplete="list"]:not([readonly],:disabled)',
      );
      if (search && isRendered(search)) return search;
    }
    return null;
  };
  const open = async (actuator: Actuator) => {
    if (!isOpen(input)) {
      watchPopup(input);
      await actuator.click(input);
      if (!isInput(input) || input.readOnly) {
        await waitUntil(() => !!editor() || optionsOf(input).length > 0, timing);
      } else {
        await waitUntil(() => isOpen(input), {
          ...timing,
          timeoutMs: Math.min(timing.timeoutMs, timing.quietMs),
        });
      }
    }
    if (isLoading(input)) {
      await waitUntil(() => !isLoading(input), timing);
    }
  };
  const clearQuery = async (actuator: Actuator) => {
    const search = editor();
    if (search?.value) await actuator.setValue(search, "");
  };
  const dismiss = async (actuator: Actuator) => {
    if (isOpen(input)) {
      await clearQuery(actuator);
      await actuator.press(input, "Escape");
      if (isOpen(input)) {
        input.blur();
      }
    }
  };
  const commit = async (option: HTMLElement, value: AnswerValue, actuator: Actuator) => {
    const label = optionText(option);
    await actuator.click(option);
    await waitUntil(
      () => shows(label) || (!isOpen(input) && answersMatch(value, read(), field)),
      timing,
    );
  };
  /** Types a query, waits for the list to settle, and finds the first wanted option in it. */
  const query = async (text: string, wanted: string[], actuator: Actuator) => {
    await open(actuator);
    const search = editor();
    if (!search) return firstWanted(optionsOf(input), wanted);
    await clearQuery(actuator);
    const before = listboxSignature(search);
    await actuator.type(search, text);
    return firstWanted(await settle(search, before, wanted, timing), wanted);
  };

  return {
    read,
    async write(value, actuator) {
      if (answersMatch(value, read(), field)) {
        return OK;
      }
      try {
        if (value.kind === "search_choice" || value.kind === "text") {
          const search =
            value.kind === "text"
              ? {
                  kind: "search_choice" as const,
                  query: value.text,
                  accept: [value.text],
                  fallbackOptionLabel: undefined,
                }
              : value;
          const { accept, fallbackOptionLabel: fallback } = search;
          await open(actuator);
          const unfiltered = offeredOptions(input);
          const initialOffered =
            unfiltered.length > 0 && unfiltered.length <= MAX_STATIC_OPTIONS
              ? unfiltered
              : undefined;
          let option = firstWanted(optionsOf(input), accept);
          if (!option && editor()) {
            const tried = new Set<string>();
            for (const term of searchTermsFor(search.query, accept)) {
              const norm = normalizeLabel(term);
              if (optionsOf(input).length > 0 && [...tried].some((prev) => norm.includes(prev))) {
                continue;
              }
              tried.add(norm);
              option = await query(term, accept, actuator);
              if (option) break;
            }
          }
          if (!option && fallback) {
            option = await query(fallback, [fallback], actuator);
          }
          if (!option) {
            let offered = initialOffered;
            if (
              !offered &&
              unfiltered.length === 0 &&
              !input.matches('[aria-autocomplete="list"], [aria-autocomplete="both"]')
            ) {
              const after = offeredOptions(input);
              if (after.length > 0 && after.length <= MAX_STATIC_OPTIONS) {
                offered = after;
              }
            }
            await dismiss(actuator);
            return {
              ok: false,
              offered,
              reason: `Searching "${search.query}" offered none of ${JSON.stringify(search.accept)}${search.fallbackOptionLabel ? ` and no "${search.fallbackOptionLabel}"` : ""}`,
            };
          }
          await commit(option, value, actuator);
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
          await commit(option, value, actuator);
        }
        return OK;
      } finally {
        unwatchPopup(input);
      }
    },
  };
}

/** The region of the country intl-tel-input shows selected, from its flag's `iti__<region>` class. */
function selectedRegion(iti: Element): string | null {
  const flag = queryDeep(iti, ".iti__selected-country .iti__flag, .iti__selected-flag .iti__flag");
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
    const button = queryDeep<HTMLElement>(iti, ".iti__selected-country, .iti__selected-flag");
    if (!button) {
      return cannot("The phone widget has no country button");
    }
    const lower = region.toLowerCase();
    const selector = `.iti__country[data-country-code="${lower}"], .iti__country[data-iso2="${lower}"]`;
    const listScope = () => {
      const controlled = button.getAttribute("aria-controls");
      return (controlled && getElementByIdDeep(button, controlled)) || iti;
    };
    await actuator.click(button);
    await waitUntil(() => {
      const option = queryDeep(listScope(), selector);
      return option !== null && isRendered(option);
    }, timing);
    const option = queryDeep(listScope(), selector);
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
      watchPopup(picker);
      await actuator.click(picker);
      await waitUntil(() => optionsOf(picker).length > 0, timing);
    }
    const option = optionsOf(picker).find((candidate) => queryDeep(candidate, flagFor(region)));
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

async function openList(button: HTMLElement, actuator: Actuator, timing: Timing): Promise<void> {
  if (optionsOf(button).length === 0) {
    watchPopup(button);
    await actuator.click(button);
    await waitUntil(() => optionsOf(button).length > 0 && !isLoading(button), timing);
  }
}

function offeredOptions(input: HTMLElement, placeholder?: string): FieldOption[] {
  const rows = optionsOf(input);
  if (rows.some((row) => Number(row.getAttribute("aria-setsize")) > rows.length)) return [];
  const skip = placeholder ? normalizeLabel(placeholder) : "";
  const labels = rows
    .map(optionText)
    .filter((label) => Boolean(label) && (!skip || normalizeLabel(label) !== skip));
  return new Set(labels).size === labels.length
    ? labels.map((label) => ({ id: label, label }))
    : [];
}

/**
 * The options a list button offers. Its listbox renders only while it is open, so this opens it,
 * reads each option's label as its id, and closes it again.
 */
export async function listOptions(
  widget: Extract<Widget, { kind: "list_button" | "combobox" }>,
  actuator: Actuator,
  timing: Timing,
): Promise<FieldOption[]> {
  const button = widget.kind === "combobox" ? widget.input : widget.button;
  const placeholder = widget.kind === "list_button" ? widget.layout.placeholder : undefined;
  const probe = widget.kind === "combobox" ? { ...timing, timeoutMs: timing.quietMs } : timing;
  if (isOpen(button)) {
    if (isLoading(button)) {
      await waitUntil(() => !isLoading(button), timing);
    }
    return offeredOptions(button, placeholder);
  }
  try {
    if (widget.kind === "combobox") {
      watchPopup(button);
      await actuator.click(button);
      await waitUntil(
        () => isOpen(button) || optionsOf(button).length > 0 || isLoading(button),
        probe,
      );
      if (isOpen(button) && optionsOf(button).length === 0 && !isLoading(button)) {
        await waitUntil(
          () => optionsOf(button).length > 0 || isLoading(button) || !isOpen(button),
          probe,
        );
      }
      if (isLoading(button)) {
        await waitUntil(() => !isLoading(button), timing);
        if (isOpen(button) && optionsOf(button).length === 0) {
          await waitUntil(() => optionsOf(button).length > 0 || !isOpen(button), probe);
        }
      }
    } else {
      await openList(button, actuator, timing);
    }
    return offeredOptions(button, placeholder);
  } finally {
    if (isOpen(button)) {
      await actuator.press(button, "Escape");
      if (isOpen(button)) {
        button.blur();
      }
      await waitUntil(() => !isOpen(button) && optionsOf(button).length === 0, probe);
    }
    unwatchPopup(button);
  }
}

function listButtonAdapter(
  widget: Extract<Widget, { kind: "list_button" }>,
  field: FormField,
  timing: Timing,
): Adapter {
  const { button, layout } = widget;
  const shown = (): string[] => {
    const labels = shownLabels(button);
    return labels.filter(
      (label) =>
        !layout.placeholder || normalizeLabel(label) !== normalizeLabel(layout.placeholder),
    );
  };
  const read = () => valueFromLabels(field, shown());
  return {
    read,
    async write(value, actuator) {
      if (answersMatch(value, read(), field)) {
        return OK;
      }
      await openList(button, actuator, timing);
      const chosen = chooseOptions(field, value, optionsOf(button), optionText);
      if (typeof chosen === "string") {
        await actuator.press(button, "Escape");
        return cannot(chosen);
      }
      await actuator.click(chosen[0] as HTMLElement);
      await waitUntil(() => answersMatch(value, read(), field), timing);
      return OK;
    },
  };
}

function bestPromptMatch(
  options: readonly HTMLElement[],
  wanted: readonly string[],
): HTMLElement | null {
  for (const label of wanted) {
    let best: HTMLElement | null = null;
    let bestScore = 0;
    let ambiguous = false;
    for (const option of options) {
      const score = promptLabelScore(label, optionText(option));
      if (score > bestScore) {
        bestScore = score;
        best = option;
        ambiguous = false;
      } else if (
        score > 0 &&
        score === bestScore &&
        best &&
        normalizeLabel(optionText(best)) !== normalizeLabel(optionText(option))
      ) {
        ambiguous = true;
      }
    }
    if (best && !ambiguous) return best;
  }
  return null;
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
    Array.from(queryAllDeep(widget.field, layout.chip))
      .map((chip) => collapse(chip.textContent))
      .filter(Boolean);
  const read = () => valueFromLabels(field, chips());
  /** The listed matches, less the ones already picked: a chip's label stays in the list too. */
  const matches = () => {
    const picked = new Set(chips().map(normalizeLabel));
    return Array.from(queryAllDeep<HTMLElement>(input.ownerDocument, layout.option)).filter(
      (option) => isRendered(option) && !picked.has(normalizeLabel(optionText(option))),
    );
  };
  const signature = () => matches().map(optionText).join("|");

  const searchAndPick = async (
    queryText: string,
    wanted: readonly string[],
    actuator: Actuator,
    waitTimeoutMs: number,
  ): Promise<{ picked: boolean; offered: FieldOption[] }> => {
    const beforeCount = chips().length;
    if (input.value) {
      await actuator.setValue(input, "");
    }
    input.focus();
    await actuator.setValue(input, queryText);
    await actuator.press(input, "Enter");
    const stepTiming = { ...timing, timeoutMs: waitTimeoutMs };
    await waitUntil(() => chips().length > beforeCount || matches().length > 0, stepTiming);
    if (chips().length > beforeCount) {
      return { picked: true, offered: [] };
    }
    const deadline = Date.now() + waitTimeoutMs;
    for (let last = signature(); Date.now() < deadline; ) {
      await sleep(timing.quietMs);
      const now = signature();
      if (now === last) {
        break;
      }
      last = now;
    }
    const current = matches();
    const chosen = bestPromptMatch(current, wanted);
    if (!chosen) {
      const labels = current.map(optionText).filter(Boolean);
      const unique = [...new Set(labels)].map((label) => ({ id: label, label }));
      return { picked: false, offered: unique };
    }
    await actuator.click(chosen);
    const landed = await waitUntil(() => chips().length > beforeCount, timing);
    return { picked: landed, offered: [] };
  };

  const dismiss = async (actuator: Actuator) => {
    if (input.value) {
      await actuator.setValue(input, "");
    }
    await actuator.press(input, "Escape");
    input.blur();
    if (input.ownerDocument.body) {
      const MouseCtor = input.ownerDocument.defaultView?.MouseEvent ?? MouseEvent;
      input.ownerDocument.body.dispatchEvent(new MouseCtor("mousedown", { bubbles: true }));
      input.ownerDocument.body.click();
    }
  };

  return {
    read,
    async write(value, actuator) {
      if (answersMatch(value, read(), field)) {
        return OK;
      }
      if (field.kind === "multi_choice" && value.kind === "search_choice") {
        const perItemTimeout = Math.min(timing.timeoutMs, 2000);
        for (const term of value.accept) {
          if (chips().some((chip) => promptLabelScore(term, chip) > 0)) {
            continue;
          }
          await searchAndPick(term, [term], actuator, perItemTimeout);
        }
        await dismiss(actuator);
        return answersMatch(value, read(), field)
          ? OK
          : cannot(`Searching offered none of ${JSON.stringify(value.accept)}`);
      }
      const held = chips();
      if (held.length > 0) {
        // Never replace what someone picked.
        return cannot(`The field already holds "${held.join(", ")}"`);
      }
      const queries =
        value.kind === "search_choice"
          ? [
              ...new Set([
                value.query,
                ...value.accept,
                ...(value.fallbackOptionLabel ? [value.fallbackOptionLabel] : []),
              ]),
            ]
          : (labelsFor(field, value) ?? []);
      if (queries.length === 0) {
        return cannot(`The field has no options for a ${value.kind} answer`);
      }
      const wanted =
        value.kind === "search_choice"
          ? value.fallbackOptionLabel
            ? [...value.accept, value.fallbackOptionLabel]
            : value.accept
          : queries;
      let lastOffered: FieldOption[] = [];
      for (const queryText of queries) {
        const result = await searchAndPick(queryText, wanted, actuator, timing.timeoutMs);
        if (result.picked) {
          if (matches().length > 0) {
            await dismiss(actuator);
          }
          return OK;
        }
        if (result.offered.length > 0) {
          lastOffered = result.offered;
        }
      }
      await dismiss(actuator);
      return {
        ok: false,
        offered: lastOffered,
        reason: `Searching "${queries[0]}" offered none of ${JSON.stringify(wanted)}`,
      };
    },
  };
}

function buttonAdapter(buttons: HTMLElement[], field: FormField, timing: Timing): Adapter {
  const active = (button: HTMLElement) =>
    button.matches(
      '[aria-pressed="true"],[aria-checked="true"],[aria-selected="true"],[data-selected="true"],[data-selected=""],[data-state="checked"],[data-state="on"]',
    ) || /(?:^|[\s_-])(?:selected|active|checked)(?:$|[\s_-])/i.test(button.className);
  const read = () => {
    const selected = buttons.filter(active);
    return selected.length === 1 ? valueFromLabels(field, selected.map(buttonLabel)) : null;
  };
  return {
    read,
    async write(value, actuator) {
      const chosen = chooseOptions(field, value, buttons, buttonLabel);
      if (typeof chosen === "string") return cannot(chosen);
      const button = chosen[0];
      if (!button) return cannot("No matching choice");
      if (!active(button)) {
        await actuator.click(button);
        await waitUntil(() => active(button), timing);
      }
      return OK;
    },
  };
}

/** The adapter that drives a widget for one field. */
export function adapterFor(widget: Widget, field: FormField, env: AdapterEnv): Adapter {
  switch (widget.kind) {
    case "text":
    case "textarea":
      return textAdapter(widget, field, env);
    case "date":
      return dateAdapter(widget.input);
    case "date_sections":
      return dateSectionsAdapter(widget);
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
      return buttonAdapter([widget.yes, widget.no], field, env.timing);
    case "button_group":
      return buttonAdapter(widget.buttons, field, env.timing);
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
