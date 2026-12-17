import { type FillStep, closestDeep, parentDeep, queryAllDeep } from "@nightswatch/form-driver";
import type { FillStatus } from "@nightswatch/shared";

/** How a field is outlined: filling now, filled and read back, or left for the person. */
export type Tone = "active" | "verified" | "flagged";

const TONES: Record<Tone, string> = {
  active: "#2563eb",
  verified: "#16a34a",
  flagged: "#d97706",
};

/** Marks an outline the walk left for the person, so the next walk can clear it. */
const FLAG_ATTRIBUTE = "data-nightswatch-flag";
/** How long a filled field keeps its outline before the page's own style comes back. */
const VERIFIED_HOLD_MS = 700;

interface SavedStyle {
  outline: string;
  outlineOffset: string;
  timer: number | null;
}

// The outline borrows the page's inline style and gives it back. The extension runs on pages it
// doesn't own, where an injected class can collide with the board's own styles.
const saved = new WeakMap<HTMLElement, SavedStyle>();

/** Smaller than this, a box is a widget's inner part, such as react-select's 2px search input. */
const MIN_FIELD_WIDTH = 48;
const MIN_FIELD_HEIGHT = 16;

function fieldSized(el: HTMLElement): boolean {
  const box = el.getBoundingClientRect();
  return (
    box.width >= MIN_FIELD_WIDTH &&
    box.height >= MIN_FIELD_HEIGHT &&
    getComputedStyle(el).opacity !== "0"
  );
}

/**
 * The element a person sees for a field. Radios, checkboxes, and uploaders often hide the native
 * control, and comboboxes render a tiny search input inside their control, so the outline goes
 * on the group or the nearest ancestor the size of a field.
 */
export function visibleTarget(anchor: HTMLElement): HTMLElement {
  const group = anchor.matches('input[type="radio"], input[type="checkbox"]')
    ? closestDeep<HTMLElement>(anchor, 'fieldset, [role="radiogroup"], [role="group"]')
    : null;
  const start = group ?? anchor;
  let candidate: HTMLElement | null = start;
  for (let depth = 0; candidate && depth < 5; depth += 1) {
    if (fieldSized(candidate)) {
      return candidate;
    }
    candidate = parentDeep(candidate);
  }
  // Nothing near is the size of a field: outline the control itself, never a whole section.
  return start;
}

export function outline(el: HTMLElement, tone: Tone): void {
  const previous = saved.get(el);
  if (previous?.timer != null) {
    clearTimeout(previous.timer);
  }
  if (!previous) {
    saved.set(el, {
      outline: el.style.outline,
      outlineOffset: el.style.outlineOffset,
      timer: null,
    });
  }
  el.style.outline = `2px solid ${TONES[tone]}`;
  el.style.outlineOffset = "2px";
  if (tone === "flagged") {
    el.setAttribute(FLAG_ATTRIBUTE, "");
  } else {
    el.removeAttribute(FLAG_ATTRIBUTE);
  }
}

export function restore(el: HTMLElement): void {
  const previous = saved.get(el);
  if (!previous) {
    return;
  }
  if (previous.timer != null) {
    clearTimeout(previous.timer);
  }
  el.style.outline = previous.outline;
  el.style.outlineOffset = previous.outlineOffset;
  el.removeAttribute(FLAG_ATTRIBUTE);
  saved.delete(el);
}

function restoreLater(el: HTMLElement): void {
  const previous = saved.get(el);
  if (previous) {
    previous.timer = window.setTimeout(() => restore(el), VERIFIED_HOLD_MS);
  }
}

/** Gives every field the last walk left outlined its own style back. */
export function clearFlags(doc: Document): void {
  for (const el of queryAllDeep<HTMLElement>(doc, `[${FLAG_ATTRIBUTE}]`)) {
    restore(el);
  }
}

/** A field the person must look at: nothing could answer it, or the page holds something else. */
export function needsAttention(status: FillStatus): boolean {
  return status === "unresolved" || status === "mismatch";
}

export interface WalkOptions {
  /** How long each field stays in view before the next one fills. */
  paceMs: number;
  onProgress: (progress: { key: string; label: string; status: FillStatus | null }) => void;
}

/**
 * The fill as a person watches it: each field scrolls into view and is outlined while it fills,
 * then turns green once it reads back, or amber when it needs the person. The walk is the review.
 */
export function visibleWalk(options: WalkOptions): (step: FillStep) => Promise<void> {
  return async (step) => {
    const target = visibleTarget(step.anchor);
    if (step.phase === "start") {
      target.scrollIntoView({ block: "center", inline: "nearest" });
      outline(target, "active");
      options.onProgress({ key: step.field.key, label: step.field.label, status: null });
      await new Promise((resolve) => setTimeout(resolve, options.paceMs));
      return;
    }
    const { status } = step.report;
    if (needsAttention(status)) {
      outline(target, "flagged");
    } else {
      outline(target, "verified");
      restoreLater(target);
    }
    options.onProgress({ key: step.field.key, label: step.field.label, status });
  };
}
