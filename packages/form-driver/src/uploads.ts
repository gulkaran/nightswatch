import type { AnswerAsset, AnswerValue, FormField } from "@nightswatch/shared";

import {
  collapse,
  containsDeep,
  isRendered,
  labelText,
  parentDeep,
  queryAllDeep,
  queryDeep,
  sleep,
  waitUntil,
} from "./dom.js";
import type { Widget } from "./extract.js";
import { answersMatch } from "./values.js";
import type { Adapter, AdapterEnv } from "./widgets.js";

type FileWidget = Extract<Widget, { kind: "file" }>;
const FILE = 'input[type="file"]';
const BUSY =
  'progress, [role="progressbar"], [aria-busy="true"], [class*="spinner" i], [class*="uploading" i]';
const ACTION = /\b(remove|delete|replace)\b/i;
const ZONE =
  /drop[\s_-]?(?:zone|area|target)|upload(?:er|[\s_-]?(?:area|zone|card))|file[\s_-]?picker/i;

export interface Dropzone {
  container: HTMLElement;
  target: HTMLElement;
  native?: boolean;
  menuButton?: HTMLElement;
}

/** Stop before a neighbouring field. A drop target and its eventual file chip can be siblings. */
export function dropzoneOf(input: HTMLInputElement, root: Element): Dropzone | null {
  const label = Array.from(input.labels ?? []).find(isRendered);
  const hidden =
    !isRendered(input) ||
    input.matches('[class*="visually-hidden"], [class~="sr-only"]') ||
    input.style.clipPath.startsWith("inset(");
  let target: HTMLElement | undefined;
  let container: HTMLElement | undefined;
  for (let node = parentDeep(input); node && node !== root; node = parentDeep(node)) {
    if (
      queryAllDeep(node, 'input:not([type="hidden"]), textarea, select, [role="combobox"]').some(
        (el) => el !== input && (el.matches(FILE) || isRendered(el)),
      )
    )
      break;
    if (!isRendered(node)) continue;
    const text = collapse(node.textContent);
    const marked =
      ZONE.test(
        `${node.id} ${node.className} ${node.dataset.testid ?? ""} ${node.dataset.automationId ?? ""}`,
      ) ||
      node.matches('[data-dropzone], [role="button"], [ondrop]') ||
      /\b(?:drop|drag|browse)\b/i.test(text);
    if (hidden && !marked && !target && !isRendered(parentDeep(input) ?? input)) {
      const trigger = queryAllDeep<HTMLElement>(node, 'a, button, [role="button"]').find(
        (el) =>
          isRendered(el) &&
          /^(?:attach|upload|select|choose|browse)\b/i.test(collapse(el.textContent)),
      );
      if (trigger) return { target: trigger, container: node, native: true };
    }
    if (marked || (hidden && (text || node.querySelector("button")))) {
      target ??= node;
    }
    if (target) container = node;
    if (container && node.matches('fieldset, [role="group"], [class*="field" i]')) break;
  }
  if (target && container) return { target, container };
  if (label && hidden) return { target: label, container: label };
  return null;
}

interface Attempt {
  name: string;
  before: string;
  input: HTMLInputElement;
  assigned?: File;
  phase: "assigned" | "uploading" | "settled" | "rejected";
}

const attempts = new WeakMap<HTMLElement, Attempt>();
// Some uploaders remove the input entirely. Retain its field only while its card shows the upload.
export const uploadFields = new WeakMap<HTMLElement, FormField>();

function visibleText(container: HTMLElement) {
  const parts: string[] = [];
  function visit(node: Node) {
    if (node.nodeType === 3) parts.push(node.textContent ?? "");
    if (node.nodeType === 1) {
      const el = node as Element;
      if (el.matches('script, style, svg, [aria-hidden="true"]') || !isRendered(el)) return;
      if (el.shadowRoot) visit(el.shadowRoot);
    }
    for (const child of node.childNodes) visit(child);
  }
  visit(container);
  return collapse(parts.join(" "));
}

function removal(container: HTMLElement) {
  return (
    queryAllDeep(container, 'button, [role="button"], a, [title], [aria-label]').find(
      (el) =>
        ACTION.test(
          [el.getAttribute("aria-label"), el.getAttribute("title"), el.textContent].join(" "),
        ) && isRendered(el),
    ) ?? null
  );
}

function busy(widget: FileWidget) {
  const container = widget.uploader?.container ?? widget.zone?.container;
  return (
    !!container && queryAllDeep(container, widget.uploader?.layout.busy ?? BUSY).some(isRendered)
  );
}

function rejected(text: string) {
  return /\b(?:failed|rejected|invalid|too large|unsupported|upload error|error uploading|(?:could not|unable to) upload)\b/i.test(
    text,
  );
}

export function uploadedField(container: HTMLElement) {
  const field = uploadFields.get(container);
  const attempt = attempts.get(container);
  return field &&
    attempt &&
    !containsDeep(container, attempt.input) &&
    container.isConnected &&
    !queryDeep(container, FILE) &&
    indicator(container, attempt.name)
    ? field
    : null;
}

function indicator(container: HTMLElement, name: string): Element | null {
  const attempt = attempts.get(container);
  if (!name) return null;
  const stem = name.replace(/\.[^.]+$/, "");
  const text = visibleText(container);
  if (!text && !isRendered(container)) return null;
  if (rejected(text)) return null;
  const match = [name, stem].find(
    (part) =>
      part &&
      text.includes(part) &&
      !attempt?.before.includes(part) &&
      (part === name || (part.length >= 3 && !/^(resume|file|upload|cv)$/i.test(part))),
  );
  if (match) {
    return (
      queryAllDeep(container, "*")
        .reverse()
        .find((el) => el.textContent?.includes(match) && isRendered(el)) ?? container
    );
  }
  if (attempt?.name !== name) return null;
  const action = removal(container);
  if (action) return action;
  // A transient spinner alone cannot keep a removed file verified.
  if (
    attempt.phase === "settled" &&
    (text !== attempt.before || (attempt.assigned && attempt.input.files?.[0] === attempt.assigned))
  )
    return container;
  return null;
}

export function fileInput(widget: FileWidget): HTMLInputElement | null {
  const container = widget.uploader?.container ?? widget.zone?.container;
  return container
    ? (queryDeep<HTMLInputElement>(container, FILE) ??
        (widget.input?.isConnected ? widget.input : null))
    : widget.input;
}

/** Identity used by the extension to distinguish a previous or manually replaced file. */
export function heldFile(widget: FileWidget, name: string): File | Element | null {
  if (widget.uploader) return queryDeep(widget.uploader.container, widget.uploader.layout.filename);
  const file = fileInput(widget)?.files?.[0];
  if (!widget.zone || widget.zone.native) return file ?? null;
  const { container } = widget.zone;
  if (file && file !== attempts.get(container)?.assigned) return file;
  return indicator(container, name) ?? removal(container);
}

export function fileAdapter(widget: FileWidget, env: AdapterEnv): Adapter {
  const { zone, uploader } = widget;
  const read = (): AnswerValue | null => {
    if (busy(widget)) return null;
    const container = uploader?.container ?? zone?.container;
    if (container && rejected(visibleText(container))) return null;
    for (const asset of Object.keys(env.files) as AnswerAsset[]) {
      const name = env.files[asset]?.name;
      if (!name) continue;
      const shown =
        uploader &&
        queryAllDeep(uploader.container, uploader.layout.filename).find(
          (el) => labelText(el) === name,
        );
      const accepted =
        zone && !zone.native
          ? indicator(zone.container, name)
          : uploader
            ? Boolean(shown)
            : fileInput(widget)?.files?.[0]?.name === name;
      if (!accepted) continue;
      // A failed upload can leave an accepted-looking card and report the error in a toast.
      const doc = container?.ownerDocument ?? widget.input?.ownerDocument;
      const notices = doc ? queryAllDeep(doc, '[role="alert"], [role="status"], [aria-live]') : [];
      if (container) notices.push(container);
      if (
        notices.some((el) => {
          const text = el.textContent ?? "";
          return text.includes(name) && rejected(text);
        })
      )
        continue;
      return { kind: "file", asset };
    }
    return null;
  };
  return {
    read,
    async write(value, actuator) {
      if (value.kind !== "file")
        return { ok: false, reason: `A file input can't hold a ${value.kind} answer` };
      const file = env.files[value.asset];
      if (!file) return { ok: false, reason: `No ${value.asset} file was supplied` };
      if (answersMatch(value, read())) return { ok: true };
      if (busy(widget)) return { ok: false, reason: "The field is still uploading another file" };
      if (heldFile(widget, file.name))
        return { ok: false, reason: "The field already holds a file" };
      let target = fileInput(widget);
      if (!target && zone?.menuButton) {
        // Match only the picker revealed by this menu, never an unrelated attachment.
        const doc = zone.menuButton.ownerDocument;
        const visible = () => queryAllDeep<HTMLInputElement>(doc, FILE).filter(isRendered);
        const before = new Set(visible());
        await actuator.click(zone.menuButton);
        const opened = () => visible().filter((el) => !before.has(el) && !el.disabled);
        await waitUntil(() => opened().length > 0, env.timing);
        const inputs = opened();
        if (inputs.length === 1) target = inputs[0] ?? null;
      }
      if (!target) return { ok: false, reason: "The uploader shows no file input" };
      const attempt: Attempt = {
        name: file.name,
        before: zone ? visibleText(zone.container) : "",
        input: target,
        phase: "assigned",
      };
      const previous = zone && attempts.get(zone.container);
      if (
        previous?.phase === "rejected" &&
        previous.name === file.name &&
        previous.input === target &&
        previous.assigned &&
        target.files?.[0] === previous.assigned
      ) {
        throw new Error("The dropzone ignored the file");
      }
      if (zone) attempts.set(zone.container, attempt);
      const beforeMarkup = zone?.container.innerHTML;
      await actuator.setFiles(target, file);
      if (zone?.native || (!zone && !uploader)) return { ok: true };
      attempt.assigned = target.files?.[0];
      const { pollMs, quietMs, timeoutMs } = env.timing;
      const start = Date.now();
      const grace = Math.min(timeoutMs / 2, Math.max(quietMs, pollMs * 2));
      let dropped = false;
      for (;;) {
        const elapsed = Date.now() - start;
        if (busy(widget)) {
          attempt.phase = "uploading";
        } else if (!zone) {
          if (read()) return { ok: true };
        } else {
          const text = visibleText(zone.container);
          if (text !== attempt.before && rejected(text)) {
            attempt.phase = "rejected";
            throw new Error("The upload was rejected");
          }
          if (attempt.phase === "uploading") attempt.phase = "settled";
          if (indicator(zone.container, file.name)) return { ok: true };
          const unchanged =
            attempt.phase === "assigned" &&
            target.isConnected &&
            text === attempt.before &&
            zone.container.innerHTML === beforeMarkup;
          if (unchanged && !dropped && elapsed >= grace) {
            dropped = true;
            await actuator.dropFiles?.(zone.target, file);
            continue;
          }
          if (unchanged && dropped && elapsed >= 2 * grace) {
            attempt.phase = "rejected";
            throw new Error("The dropzone ignored the file");
          }
        }
        if (elapsed >= timeoutMs) break;
        await sleep(pollMs);
      }
      throw new Error(`The upload didn't finish within ${timeoutMs} ms`);
    },
  };
}
