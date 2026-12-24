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

export function placeholderOption(option: HTMLOptionElement): boolean {
  const label = collapse(option.label).replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, "");
  return (
    !option.value ||
    !label ||
    /^(?:(?:please )?(?:select|choose)(?: one| an option)?|no answer|none selected)$/i.test(label)
  );
}

export function nonPlaceholderOptionElements(select: HTMLSelectElement): HTMLOptionElement[] {
  const options = select.options;
  const result: HTMLOptionElement[] = [];
  for (let i = 0, len = options.length; i < len; i += 1) {
    const option = options[i];
    if (option && !placeholderOption(option)) {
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

export function parentDeep(el: Element): HTMLElement | null {
  return (
    el.parentElement ?? ((el.getRootNode() as ShadowRoot).host as HTMLElement | undefined) ?? null
  );
}

export function closestDeep<T extends Element = Element>(el: Element, selector: string): T | null {
  for (let node: Element | null = el; node; node = parentDeep(node)) {
    if (node.matches(selector)) return node as T;
  }
  return null;
}

export function containsDeep(root: Element, el: Element): boolean {
  for (let node: Element | null = el; node; node = parentDeep(node)) {
    if (node === root) return true;
  }
  return false;
}

/** Query each open tree, including the root's own shadow tree. Never cross a frame. */
export function queryAllDeep<T extends Element = Element>(
  root: Document | ShadowRoot | Element,
  selector: string,
): T[] {
  const result = Array.from(root.querySelectorAll<T>(selector));
  const hosts = selector === "*" ? [...result] : root.querySelectorAll("*");
  if ("shadowRoot" in root && root.shadowRoot)
    result.push(...queryAllDeep<T>(root.shadowRoot, selector));
  for (const host of hosts) {
    if (host.shadowRoot) result.push(...queryAllDeep<T>(host.shadowRoot, selector));
  }
  return result;
}

export function queryDeep<T extends Element = Element>(
  root: Document | ShadowRoot | Element,
  selector: string,
): T | null {
  return root.querySelector<T>(selector) ?? queryAllDeep<T>(root, selector)[0] ?? null;
}

/** IDs are scoped to a tree. A portaled menu can live in a different tree. */
export function getElementByIdDeep(el: Element, id: string): Element | null {
  const tree = el.getRootNode() as Document | ShadowRoot;
  return tree.getElementById?.(id) ?? queryDeep(el.ownerDocument, idSelector(id));
}

export function referenced(el: Element, attribute: string): Element[] {
  return (el.getAttribute(attribute) ?? "").split(/\s+/).flatMap((id) => {
    const target = id && getElementByIdDeep(el, id);
    return target ? [target] : [];
  });
}

/** A selected combobox may hide only its editor with opacity while the selected label remains visible. */
export function isRendered(el: Element): boolean {
  const view = el.ownerDocument.defaultView;
  for (let node: Element | null = el; node; node = node.assignedSlot ?? parentDeep(node)) {
    if (node.hasAttribute("hidden")) {
      return false;
    }
    const inline = node.getRootNode() !== node.ownerDocument ? (node as HTMLElement).style : null;
    const style = view?.getComputedStyle(node);
    const display = inline?.display || style?.display;
    const visibility = inline?.visibility || style?.visibility;
    const opacity = inline?.opacity || style?.opacity;
    if (
      display === "none" ||
      (node === el && visibility === "hidden") ||
      (opacity === "0" && !(node === el && isInput(el) && el.getAttribute("role") === "combobox"))
    ) {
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
  return textWithout(
    el,
    'input, select, textarea, button, [role="combobox"], [role="radio"], [role="option"], [role="menu"], [role="listbox"], [role="alert"], .required',
  ).replace(REQUIRED_MARK, "");
}

const INLINE_TEXT_TAGS = new Set([
  "SPAN",
  "MARK",
  "B",
  "STRONG",
  "I",
  "EM",
  "U",
  "S",
  "SMALL",
  "SUB",
  "SUP",
  "ABBR",
  "CODE",
  "FONT",
  "TIME",
  "BDI",
  "BDO",
]);

function separatesText(el: Element): boolean {
  if (!INLINE_TEXT_TAGS.has(el.tagName)) return true;
  const display = el.ownerDocument.defaultView?.getComputedStyle(el).display;
  return Boolean(display && display !== "inline" && display !== "contents");
}

export function textWithout(el: Element, exclude: string): string {
  const seen = new Set<Node>();
  const parts: string[] = [];
  let run = "";
  const flush = () => {
    if (run) {
      parts.push(run);
      run = "";
    }
  };
  function visit(node: Node) {
    if (seen.has(node)) return;
    seen.add(node);
    if (node.nodeType === 3) {
      run += node.textContent ?? "";
      return;
    }
    if (node.nodeType === 1) {
      const element = node as Element;
      const separate = element !== el && separatesText(element);
      if (separate) flush();
      if (
        element !== el &&
        element.matches(`[aria-hidden="true"], [hidden], svg, style, script, ${exclude}`)
      )
        return;
      if (element.tagName === "SLOT") {
        const assigned = (element as HTMLSlotElement).assignedNodes({ flatten: true });
        if (assigned.length > 0) {
          for (const assignedNode of assigned) visit(assignedNode);
          if (separate) flush();
          return;
        }
      }
      if (element.shadowRoot) {
        visit(element.shadowRoot);
        if (separate) flush();
        return;
      }
      for (const child of element.childNodes) visit(child);
      if (separate) flush();
      return;
    }
    for (const child of node.childNodes) visit(child);
  }
  visit(el);
  flush();
  return collapse(parts.join(" "));
}

export function hasRequiredMark(el: Element): boolean {
  if (el.querySelector('abbr[title="required" i], .requiredAsterisk') !== null) {
    return true;
  }
  const text = collapse(el.textContent);
  return text.includes("✱") || text.endsWith("*") || text.startsWith("*");
}

/** The first element an `aria-labelledby`-style id list names, when it exists. */
export function firstReferenced(el: Element, attribute: string): Element | null {
  const id = el.getAttribute(attribute)?.split(/\s+/).find(Boolean);
  return id ? getElementByIdDeep(el, id) : null;
}

/** The element that names a control: its `aria-labelledby` target, else its first `<label>`. */
export function ownLabelElement(el: Element): Element | null {
  const labelled = firstReferenced(el, "aria-labelledby");
  if (labelled && labelText(labelled)) {
    return labelled;
  }
  const label =
    (el as HTMLInputElement).labels?.[0] ??
    closestDeep(el, "label") ??
    (el.id &&
      el.getRootNode() !== el.ownerDocument &&
      queryDeep(el.ownerDocument, `label[for="${escapeAttrValue(el.id)}"]`));
  return label && labelText(label) ? label : null;
}

export function optionLabelText(el: HTMLInputElement): string {
  const label = ownLabelElement(el);
  if (label) {
    return labelText(label);
  }
  const aria = collapse(el.getAttribute("aria-label"));
  if (aria) {
    return aria;
  }
  let container = parentDeep(el);
  for (let depth = 0; depth < 2 && container; depth += 1, container = parentDeep(container)) {
    const others = queryAllDeep(
      container,
      'input:not([type="hidden"]), select, textarea, [role="combobox"]',
    ).filter((control) => control !== el);
    if (others.length > 0) {
      break;
    }
    const text = labelText(container);
    if (text && text.length <= 160) {
      return text;
    }
  }
  return el.value;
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
  if (a.getRootNode() !== b.getRootNode()) {
    const ancestors = (el: Element) => {
      const nodes: Element[] = [];
      for (let node: Element | null = el; node; node = parentDeep(node)) nodes.unshift(node);
      return nodes;
    };
    const left = ancestors(a);
    const right = ancestors(b);
    const i = left.findIndex((node, index) => node !== right[index]);
    if (i < 0) return -1;
    if (!right[i]) return 1;
    return (left[i] as Element).compareDocumentPosition(right[i]) & DOCUMENT_POSITION_FOLLOWING
      ? -1
      : 1;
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
