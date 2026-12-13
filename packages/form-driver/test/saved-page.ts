/**
 * Plays a saved application page's missing scripts in a real browser, for the verify harness's
 * ATS fixture server. The widgets come from `./widgets.ts`, which the jsdom suite trusts. The
 * submit button posts the application to the fixture server and then shows the board's real
 * confirmation marker, or, by variant, a CAPTCHA challenge or nothing recognizable.
 */
import type { FieldOption, FormField, SourceId } from "@nightswatch/shared";
import { BOARD_LAYOUTS, type BoardLayout, extract, reconcile } from "../src/index.js";
import {
  type SelectOption,
  emulateAshbyYesNo,
  emulateGreenhousePhone,
  emulateGreenhouseUpload,
  emulateIntlTelInput,
  emulateReactSelect,
  filtered,
} from "./widgets.js";

export type SavedPageVariant = "confirm" | "captcha" | "no_confirmation";

export interface SavedPageConfig {
  board: SourceId;
  variant: SavedPageVariant;
  /** The schema Prepare stores for the posting, for the options a closed dropdown can't show. */
  schema: FormField[];
  /** Where the submit button posts what the form holds. */
  submitUrl: string;
}

/** Greenhouse's school search answers each query with at most ten schools. */
const SCHOOLS: SelectOption[] = [
  "McGill University",
  "McMaster Divinity College",
  "McMaster University",
  "McMurry University",
  "University of California, Berkeley",
  "University of California, Los Angeles",
  "University of Toronto",
  "University of Waterloo",
  "Other",
].map((label) => ({ label }));

/** Greenhouse's location search, a network typeahead of cities. */
const CITIES: SelectOption[] = [
  "Toronto, Ontario, Canada",
  "Toronto, Ohio, United States",
  "San Francisco, California, United States",
  "New York, New York, United States",
].map((label) => ({ label }));

function later<T>(value: T, ms: number): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

function playGreenhouse(doc: Document, layout: BoardLayout, schema: FormField[]): void {
  emulateGreenhousePhone(doc);
  for (const key of ["resume", "cover_letter"]) {
    if (doc.getElementById(key)) {
      emulateGreenhouseUpload(doc, key, (finish) => setTimeout(finish, 400));
    }
  }
  const page = extract(doc, layout)?.fields ?? [];
  for (const entry of reconcile(schema, page).fields) {
    const { widget, field } = entry.page;
    if (widget.kind !== "combobox" || !widget.input.id) {
      continue;
    }
    const stored = entry.field;
    const options =
      (stored.kind === "single_choice" || stored.kind === "multi_choice") &&
      stored.options.mode === "static"
        ? stored.options.options.map((option) => ({ label: option.label }))
        : null;
    const search = /school/i.test(field.label) ? SCHOOLS : CITIES;
    emulateReactSelect(doc, widget.input.id, {
      load: options
        ? (query) => filtered(options, query)
        : (query) => later(filtered(search, query).slice(0, 10), 150),
    });
  }
}

/**
 * Workable's select-only dropdown: a read-only combobox that opens the listbox it owns and shows
 * the chosen option's label in itself, with the option's id in a hidden input beside it.
 */
function emulateWorkableSelect(doc: Document, container: Element, options: FieldOption[]): void {
  const input = container.querySelector<HTMLInputElement>('[role="combobox"]');
  const hidden = container.querySelector<HTMLInputElement>("input[aria-hidden='true']");
  const listboxId = input?.getAttribute("aria-owns");
  if (!input || !hidden || !listboxId) {
    return;
  }
  const close = () => {
    doc.getElementById(listboxId)?.remove();
    input.setAttribute("aria-expanded", "false");
    container.setAttribute("data-open", "false");
  };
  const open = () => {
    if (doc.getElementById(listboxId)) {
      return;
    }
    const list = doc.createElement("ul");
    list.id = listboxId;
    list.setAttribute("role", "listbox");
    list.style.cssText =
      "position: absolute; z-index: 10; margin: 0; padding: 4px 0; list-style: none; background: #fff; border: 1px solid #ccc; min-width: 240px";
    for (const option of options) {
      const item = doc.createElement("li");
      item.setAttribute("role", "option");
      item.style.cssText = "padding: 6px 12px; cursor: pointer";
      item.textContent = option.label;
      item.addEventListener("click", (event) => {
        event.preventDefault();
        input.value = option.label;
        hidden.value = option.id;
        close();
      });
      list.append(item);
    }
    input.closest("label")?.after(list);
    input.setAttribute("aria-expanded", "true");
    container.setAttribute("data-open", "true");
  };
  input.addEventListener("click", (event) => {
    event.preventDefault();
    if (input.getAttribute("aria-expanded") === "true") {
      close();
    } else {
      open();
    }
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      close();
    }
  });
}

function playWorkable(doc: Document, layout: BoardLayout, schema: FormField[]): void {
  const iti = doc.querySelector(`${layout.formRoot} .iti`);
  if (iti) {
    emulateIntlTelInput(doc, iti);
  }
  for (const container of doc.querySelectorAll(`${layout.formRoot} [data-input-type="select"]`)) {
    const key = container.getAttribute("data-ui");
    const field = schema.find((entry) => entry.key === key);
    if (field?.kind === "single_choice" && field.options.mode === "static") {
      emulateWorkableSelect(doc, container, field.options.options);
    }
  }
}

/** Everything the form holds, as a person's browser would send it. */
function formValues(root: Element): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const control of root.querySelectorAll<HTMLInputElement>("input, select, textarea")) {
    const key = control.name || control.id;
    if (!key) {
      continue;
    }
    if (control.type === "file") {
      values[key] = Array.from(control.files ?? [], (file) => ({
        name: file.name,
        size: file.size,
      }));
    } else if (control.type === "checkbox" || control.type === "radio") {
      if (control.checked) {
        values[key] = [...((values[key] as string[] | undefined) ?? []), control.value];
      }
    } else if (control.value) {
      values[key] = control.value;
    }
  }
  for (const shown of root.querySelectorAll(".select__single-value")) {
    const input = shown.closest(".select__control")?.querySelector("input");
    if (input?.id) {
      values[`${input.id} (shown)`] = shown.textContent;
    }
  }
  for (const name of root.querySelectorAll(".file-upload__filename p")) {
    values[`upload: ${name.textContent}`] = true;
  }
  return values;
}

/** A challenge as the vendor's frame shows one. `srcdoc` wins over `src`, so nothing loads. */
function showChallenge(doc: Document): void {
  const frame = doc.createElement("iframe");
  frame.title = "recaptcha challenge expires in two minutes";
  frame.src = "https://www.google.com/recaptcha/enterprise/bframe?hl=en&k=fixture";
  frame.setAttribute("srcdoc", "<p>Select all images with crosswalks</p>");
  frame.style.cssText = "width: 400px; height: 580px; border: 1px solid #ccc";
  doc.body.append(frame);
}

function confirm(doc: Document, board: SourceId, root: Element): void {
  const path = doc.location.pathname.replace(/\/$/, "");
  switch (board) {
    case "greenhouse":
      doc.location.assign(`${path}/confirmation`);
      return;
    case "lever":
      doc.location.assign(path.replace(/\/apply$/, "/thanks"));
      return;
    case "ashby": {
      const done = doc.createElement("div");
      done.className = "ashby-application-form-success-container";
      done.innerHTML = "<h2>Application submitted</h2><p>Thank you for applying.</p>";
      root.replaceWith(done);
      return;
    }
    default: {
      const done = doc.createElement("p");
      done.textContent = "Your application has been submitted successfully.";
      root.replaceWith(done);
    }
  }
}

function wireSubmit(doc: Document, layout: BoardLayout, config: SavedPageConfig): void {
  const root = doc.querySelector(layout.formRoot);
  if (!root) {
    throw new Error(`The saved page has no ${layout.formRoot}`);
  }
  root.addEventListener("submit", (event) => event.preventDefault(), true);
  doc.addEventListener(
    "click",
    (event) => {
      const button = (event.target as Element | null)?.closest(layout.submitButton);
      if (!button) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (config.variant === "captcha") {
        showChallenge(doc);
        return;
      }
      void fetch(config.submitUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          board: config.board,
          variant: config.variant,
          page: doc.location.href,
          values: formValues(root),
        }),
      }).then(() => {
        if (config.variant === "confirm") {
          confirm(doc, config.board, root);
        }
      });
    },
    true,
  );
}

export function playSavedPage(doc: Document, config: SavedPageConfig): void {
  const layout = BOARD_LAYOUTS[config.board];
  if (!layout) {
    throw new Error(`No layout for ${config.board}`);
  }
  switch (config.board) {
    case "greenhouse":
      playGreenhouse(doc, layout, config.schema);
      break;
    case "workable":
      playWorkable(doc, layout, config.schema);
      break;
    case "ashby":
      for (const container of doc.querySelectorAll(".ashby-application-form-input-yesno")) {
        emulateAshbyYesNo(doc, container);
      }
      break;
    default:
      break;
  }
  wireSubmit(doc, layout, config);
}
