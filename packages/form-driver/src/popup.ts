import {
  closestDeep,
  collapse,
  containsDeep,
  isInput,
  isRendered,
  parentDeep,
  queryAllDeep,
  queryDeep,
  referenced,
  textWithout,
} from "./dom.js";

const MENU =
  '[role="listbox"], [role="menu"], .pac-container, [popover], ul, ol, [class*="dropdown" i], [class*="autocomplete" i], [class*="results" i], [class*="typeahead" i], [class*="popover" i], [class*="suggest" i], [class*="menu" i], [class*="listbox" i], [class*="options" i], [style*="absolute"], [style*="fixed"]';
const OPTION =
  '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="gridcell"], .pac-item';
const CONTAINER_ROLES = '[role="grid"],[role="listbox"],[role="menu"],[role="row"],[role="tree"]';
const popups = new WeakMap<Element, { before: Set<Element>; current?: Element }>();

function menus(input: Element) {
  const acceptsGrid = input.getAttribute("aria-haspopup") === "grid";
  const candidates = new Set(queryAllDeep(input.ownerDocument, MENU));
  if (acceptsGrid) {
    for (const grid of queryAllDeep(input.ownerDocument, '[role="grid"]')) {
      candidates.add(grid);
    }
  }
  for (const option of queryAllDeep(input.ownerDocument, OPTION)) {
    if (option.matches('[role="gridcell"]')) {
      if (!acceptsGrid) continue;
      const grid = closestDeep(option, '[role="grid"]');
      if (grid && !grid.matches("body,form,main")) candidates.add(grid);
      continue;
    }
    const parent = parentDeep(option);
    if (parent && !parent.matches("body,form,main")) candidates.add(parent);
  }
  return [...candidates].filter(
    (el) =>
      !el.matches(OPTION) &&
      !el.matches("button, input, textarea, select") &&
      !el.matches('[data-automation-id="selectedItemList"]') &&
      !containsDeep(el, input) &&
      isRendered(el),
  );
}

/** Take the snapshot before focus, since many portals mount synchronously on pointerdown. */
export function watchPopup(input: Element) {
  popups.set(input, { before: new Set(menus(input)) });
}

export function unwatchPopup(input: Element) {
  popups.delete(input);
}

export function listboxOf(input: Element): Element | null {
  for (const el of [...referenced(input, "aria-controls"), ...referenced(input, "aria-owns")]) {
    if (
      !containsDeep(el, input) &&
      (el.matches(MENU) ||
        el.matches('[role="grid"], [role="status"][aria-busy="true"]') ||
        queryDeep(el, `${OPTION},li,button,[data-value]`) !== null)
    )
      return el;
  }
  const watch = popups.get(input);
  if (!watch) return null;
  if (watch.current?.isConnected && isRendered(watch.current)) return watch.current;
  const acceptsGrid = input.getAttribute("aria-haspopup") === "grid";
  const semanticMenu = acceptsGrid
    ? '[role="listbox"],[role="menu"],[role="grid"],.pac-container,[popover]'
    : '[role="listbox"],[role="menu"],.pac-container,[popover]';
  const preferredMenu = acceptsGrid
    ? '[role="listbox"],[role="menu"],[role="grid"],.pac-container'
    : '[role="listbox"],[role="menu"],.pac-container';
  const rect = input.getBoundingClientRect();
  let distance = Number.POSITIVE_INFINITY;
  let best: Element | undefined;
  for (const menu of menus(input)) {
    const box = menu.getBoundingClientRect();
    const measured = rect.width > 0 && box.width > 0;
    const gap = Math.max(0, box.top - rect.bottom, rect.top - box.bottom);
    const horizontal = Math.max(0, box.left - rect.right, rect.left - box.right);
    if (measured && (gap > 100 || horizontal > 60)) continue;
    const existing = watch.before.has(menu);
    const field = parentDeep(input);
    const local =
      field &&
      !field.matches("form,body,main") &&
      (containsDeep(field, menu) ||
        field.nextElementSibling === menu ||
        field.nextElementSibling?.contains(menu)) &&
      !queryDeep(menu, "input,textarea,select") &&
      menu.childElementCount > 0;
    if (existing && !local && (!measured || !menu.matches(semanticMenu))) continue;
    const score =
      gap + horizontal + (existing && !local ? 200 : 0) + (menu.matches(preferredMenu) ? 0 : 20);
    if (score < distance) {
      best = menu;
      distance = score;
    }
  }
  watch.current = best;
  return best ?? null;
}

export function optionsOf(input: Element): HTMLElement[] {
  const list = listboxOf(input);
  if (!list || !isRendered(list) || list.matches('[role="status"][aria-busy="true"]')) return [];
  let options = queryAllDeep<HTMLElement>(list, OPTION);
  if (!options.length)
    options = queryAllDeep<HTMLElement>(
      list,
      'li,button,[role="button"],[data-value],[tabindex]',
    ).filter((el) => !el.matches(CONTAINER_ROLES) && !el.querySelector('button,[role="button"]'));
  if (!options.length) {
    // A single results wrapper may sit between the popup and its clickable rows.
    const rows = Array.from(list.children).filter(
      (el) => isRendered(el) && el.matches(MENU) && el.childElementCount,
    );
    const container = rows.length === 1 ? (rows[0] ?? list) : list;
    options = Array.from(container.children).filter(
      (el): el is HTMLElement =>
        el.tagName === "DIV" &&
        !el.matches(CONTAINER_ROLES) &&
        !/^(loading|no (options|results|matches|suggestions)|nothing found|type to search)\b/i.test(
          optionText(el),
        ),
    );
  }
  return options.filter(
    (el) =>
      !el.matches(
        '[disabled],[aria-disabled="true"],[role="alert"],[role="status"],[type="submit"],[type="reset"]',
      ) &&
      !(
        el.tagName === "BUTTON" &&
        (el as HTMLButtonElement).form &&
        (el as HTMLButtonElement).type === "submit"
      ) &&
      isRendered(el),
  );
}

export function optionText(option: Element): string {
  if (option.matches(".pac-item")) {
    return collapse(Array.from(option.childNodes, (node) => node.textContent).join(" "));
  }
  return textWithout(option, "svg, style, script") || collapse(option.getAttribute("aria-label"));
}

export function isOpen(input: Element) {
  const list = listboxOf(input);
  return input.getAttribute("aria-expanded") === "true" || (!!list && isRendered(list));
}

const VALUE =
  '[class*="single-value"], [class*="selected-value" i], [class*="selectedValue"], [class*="selection-item" i], [class*="singleValue"], [class*="multi-value__label"], [class*="MultiValueLabel"], [class*="chip" i], [class*="pill" i], [class~="tag" i], [class*="-tag" i], [class*="__tag" i], [data-chip], [data-tag], [data-selected-value], [data-slot="value"]';
const OTHER = 'input:not([type="hidden"]),textarea,select,[role="combobox"]';

function displayText(el: Element) {
  const text = textWithout(
    el,
    'label, button, [role="listbox"], [role="menu"], [role="grid"], [class*="placeholder" i], [data-placeholder]',
  );
  return /^(?:please )?(?:select|choose|search|type to search)\b/i.test(text) ||
    /^[-–—]+$/.test(text) ||
    el.hasAttribute("data-placeholder")
    ? ""
    : text;
}

/** Read only this control's selected values, never a neighbouring field or a live search query. */
export function shownLabels(input: HTMLElement): string[] {
  if (!isInput(input)) {
    const label = displayText(input);
    if (label && label !== input.getAttribute("aria-label")) return [label];
  }
  let hidden = "";
  for (let el = parentDeep(input); el && !el.matches("form,body,main"); el = parentDeep(el)) {
    if (queryAllDeep(el, OTHER).some((node) => node !== input && !containsDeep(node, input))) break;
    const nodes = queryAllDeep(el, VALUE).filter(
      (node) =>
        !containsDeep(node, input) &&
        !closestDeep(node, '[role="listbox"],[role="menu"],[role="grid"]') &&
        isRendered(node),
    );
    const values = nodes
      .filter((node) => !nodes.some((other) => other !== node && containsDeep(other, node)))
      .map(displayText)
      .filter(Boolean);
    if (values.length) return values;
    hidden ||=
      queryAllDeep<HTMLInputElement>(el, 'input[type="hidden"]').find((node) => node.value)
        ?.value ?? "";
  }
  const list = listboxOf(input);
  if (list) {
    const selected = queryAllDeep(list, '[aria-selected="true"],[aria-checked="true"]')
      .map(optionText)
      .filter(Boolean);
    if (selected.length) return selected;
  }
  if (isInput(input) && input.value && (input.readOnly || !isOpen(input)))
    return [collapse(input.value)];
  return hidden ? [hidden] : [];
}
