import { type BoardLayout, extract, widgetAnchor } from "@nightswatch/form-driver";

export const NUMBERED_LINK = /^(?:link|url|website)\s*#?\d+$/i;

function linkRows(doc: Document, layout: BoardLayout) {
  return (
    extract(doc, layout)?.fields.filter(
      ({ field }) => field.kind === "text" && NUMBERED_LINK.test(field.label.trim()),
    ) ?? []
  );
}

function addButton(anchor: Element) {
  for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
    const matches = Array.from(
      parent.querySelectorAll<HTMLElement>(
        'button[type="button"], [role="button"]:not(button), button:not([type]):not(form button)',
      ),
    ).filter(
      (button) =>
        !button.matches(":disabled, [aria-disabled=true]") &&
        !button.closest("[hidden], [aria-hidden=true]") &&
        /^\+?\s*add (?:another |a |new )?(?:link|url|website)$/i.test(
          (button.getAttribute("aria-label") || button.textContent).trim(),
        ),
    );
    if (matches.length) return matches.length === 1 ? matches[0] : null;
    if (parent.matches("form,main,body")) break;
  }
  return null;
}

export async function expandLinkRows(doc: Document, layout: BoardLayout, count: number) {
  if (!layout.generic || count < 2) return;
  let rows = linkRows(doc, layout);
  while (rows.length && rows.length < count) {
    const last = rows.at(-1);
    if (!last) return;
    const button = addButton(widgetAnchor(last.widget));
    if (!button) return;
    button.click();
    const previous = rows.length;
    for (let attempt = 0; attempt < 10; attempt++) {
      rows = linkRows(doc, layout);
      if (rows.length > previous) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (rows.length <= previous) return;
  }
}
