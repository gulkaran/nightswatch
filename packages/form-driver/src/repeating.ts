import type { BoardLayout } from "./boards.js";
import { isRendered, queryAllDeep, sleep } from "./dom.js";

export interface RepeatingSectionCounts {
  employment?: number;
  education?: number;
}

const MAX_REPEATING_ENTRIES = 10;
const EXPAND_POLL_ATTEMPTS = 24;
const EXPAND_POLL_MS = 50;

interface GreenhouseSectionSpec {
  containerSelector: string;
  entrySelector: string;
  target: number;
}

function visibleAddButton(container: Element): HTMLElement | null {
  const buttons = queryAllDeep<HTMLElement>(container, "button.add-another-button").filter(
    (button) =>
      isRendered(button) &&
      !button.matches(':disabled, [aria-disabled="true"]') &&
      !button.closest('[hidden], [aria-hidden="true"]'),
  );
  return buttons.length === 1 ? (buttons[0] ?? null) : null;
}

async function expandGreenhouseSection(
  doc: Document,
  spec: GreenhouseSectionSpec,
): Promise<number> {
  const target = Math.min(Math.max(0, Math.floor(spec.target)), MAX_REPEATING_ENTRIES);
  if (target < 2) return 0;

  let added = 0;
  for (;;) {
    const container = doc.querySelector(spec.containerSelector);
    if (!container) break;
    const before = queryAllDeep(container, spec.entrySelector).filter(isRendered).length;
    if (before === 0 || before >= target) break;
    const button = visibleAddButton(container);
    if (!button) break;
    button.click();
    let after = before;
    for (let attempt = 0; attempt < EXPAND_POLL_ATTEMPTS; attempt += 1) {
      await sleep(EXPAND_POLL_MS);
      const currentContainer = doc.querySelector(spec.containerSelector);
      if (!currentContainer) break;
      after = queryAllDeep(currentContainer, spec.entrySelector).filter(isRendered).length;
      if (after > before) break;
    }
    if (after <= before) break;
    added += after - before;
  }
  return added;
}

/**
 * Clicks repeating-section "Add another" buttons on recorded boards (such as Greenhouse
 * employment and education sections) until the rendered entry count matches the candidate's
 * resume/profile entries. Returns the total number of newly added entries.
 */
export async function expandRepeatingSections(
  doc: Document,
  layout: BoardLayout,
  counts: RepeatingSectionCounts,
): Promise<number> {
  if (layout.generic || layout.formRoot !== "form#application-form") {
    return 0;
  }
  const specs: GreenhouseSectionSpec[] = [
    {
      containerSelector: ".employment--container",
      entrySelector: 'input[id^="company-name-"]',
      target: counts.employment ?? 0,
    },
    {
      containerSelector: ".education--container",
      entrySelector: 'input[id^="school--"]',
      target: counts.education ?? 0,
    },
  ];
  let totalAdded = 0;
  for (const spec of specs) {
    totalAdded += await expandGreenhouseSection(doc, spec);
  }
  return totalAdded;
}
