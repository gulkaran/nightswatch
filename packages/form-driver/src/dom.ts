/** Whitespace collapsed to single spaces, ends trimmed. */
export function collapse(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

export function isInput(el: Element): el is HTMLInputElement {
  return el.tagName === "INPUT";
}

export function isSelect(el: Element): el is HTMLSelectElement {
  return el.tagName === "SELECT";
}

export function nonPlaceholderOptionElements(select: HTMLSelectElement): HTMLOptionElement[] {
  const options = select.options;
  const result: HTMLOptionElement[] = [];
  for (let i = 0, len = options.length; i < len; i += 1) {
    const option = options[i];
    if (option && option.value !== "") {
      result.push(option);
    }
  }
  return result;
}

export function isTextArea(el: Element): el is HTMLTextAreaElement {
  return el.tagName === "TEXTAREA";
}

export function isCheckable(el: Element): el is HTMLInputElement {
  return isInput(el) && (el.type === "checkbox" || el.type === "radio");
}

/** True unless the element or an ancestor is `hidden`, `display: none`, or `visibility: hidden`. */
export function isRendered(el: Element): boolean {
  const view = el.ownerDocument.defaultView;
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (node.hasAttribute("hidden")) {
      return false;
    }
    const style = view?.getComputedStyle(node);
    if (style?.display === "none" || (node === el && style?.visibility === "hidden")) {
      return false;
    }
  }
  return true;
}

const REQUIRED_MARK = /^[*✱\s]+|[*✱\s]+$/g;

/**
 * The text a person reads in a label: hidden decorations, nested controls, and required marks
 * left out.
 */
export function labelText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const extra of clone.querySelectorAll(
    '[aria-hidden="true"], input, select, textarea, button, svg, .required',
  )) {
    extra.remove();
  }
  return collapse(clone.textContent).replace(REQUIRED_MARK, "");
}

/** True when a label shows a required mark: Lever's ✱, or a trailing asterisk. */
export function hasRequiredMark(el: Element): boolean {
  const text = collapse(el.textContent);
  return text.includes("✱") || text.endsWith("*") || text.startsWith("*");
}

/** The first element an `aria-labelledby`-style id list names, when it exists. */
export function firstReferenced(el: Element, attribute: string): Element | null {
  const id = el.getAttribute(attribute)?.split(/\s+/).find(Boolean);
  return id ? el.ownerDocument.getElementById(id) : null;
}

/** The element that names a control: its `aria-labelledby` target, else its first `<label>`. */
export function ownLabelElement(el: Element): Element | null {
  const labelled = firstReferenced(el, "aria-labelledby");
  if (labelled && labelText(labelled)) {
    return labelled;
  }
  const label = (el as HTMLInputElement).labels?.[0];
  return label && labelText(label) ? label : null;
}

/** The text that names one option control, such as a radio's "Yes". Falls back to its value. */
export function optionLabelText(el: HTMLInputElement): string {
  const label = ownLabelElement(el);
  return label ? labelText(label) : collapse(el.getAttribute("aria-label")) || el.value;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Polls until `probe` holds or the timeout passes. Returns whether it held. */
export async function waitUntil(
  probe: () => boolean,
  timing: { pollMs: number; timeoutMs: number },
): Promise<boolean> {
  const deadline = Date.now() + timing.timeoutMs;
  while (!probe()) {
    if (Date.now() >= deadline) {
      return false;
    }
    await sleep(timing.pollMs);
  }
  return true;
}

/** `Node.DOCUMENT_POSITION_FOLLOWING`, spelled out so no global `Node` is needed. */
const DOCUMENT_POSITION_FOLLOWING = 4;

/** Document order, for sorting elements found by separate queries. */
export function byDocumentOrder(a: Element, b: Element): number {
  if (a === b) {
    return 0;
  }
  return a.compareDocumentPosition(b) & DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

const SIMPLE_CSS_IDENT = /^[A-Za-z_][A-Za-z0-9_-]*$/;

function escapeAttrValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function idSelector(id: string): string {
  return SIMPLE_CSS_IDENT.test(id) ? `#${id}` : `[id="${escapeAttrValue(id)}"]`;
}

/** Builds a CSS selector that uniquely matches `el` inside its owner document. */
export function selectorFor(el: Element): string {
  const doc = el.ownerDocument;
  if (el.id) {
    const byId = idSelector(el.id);
    if (doc.querySelectorAll(byId).length === 1) {
      return byId;
    }
  }
  const tag = el.tagName.toLowerCase();
  const name = el.getAttribute("name");
  if (name) {
    const byName = `${tag}[name="${escapeAttrValue(name)}"]`;
    if (doc.querySelectorAll(byName).length === 1) {
      return byName;
    }
  }
  const segments: string[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (node.id) {
      const byId = idSelector(node.id);
      if (doc.querySelectorAll(byId).length === 1) {
        segments.unshift(byId);
        break;
      }
    }
    const nodeTag = node.tagName.toLowerCase();
    if (!node.parentElement) {
      segments.unshift(nodeTag);
      break;
    }
    let nth = 1;
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.tagName === node.tagName) {
        nth += 1;
      }
    }
    segments.unshift(`${nodeTag}:nth-of-type(${nth})`);
  }
  return segments.join(" > ");
}
