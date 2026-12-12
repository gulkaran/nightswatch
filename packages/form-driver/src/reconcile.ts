import { type FormField, normalizeLabel } from "@nightswatch/shared";
import type { PageField } from "./extract.js";
import { accepts } from "./widgets.js";

/** A field the live page renders, paired with the stored field it answers when there is one. */
export interface ReconciledField {
  /**
   * The stored field, required when the page or the stored schema says so. A gap keeps the shape
   * the page shows, since nothing stored describes it.
   */
  field: FormField;
  page: PageField;
  /** True when Prepare never saw this field, so it has no stored answer. */
  gap: boolean;
}

export interface Reconciliation {
  /** Every field the page renders, in page order. */
  fields: ReconciledField[];
  /** Stored fields the page doesn't render. */
  absent: FormField[];
}

/**
 * Merges the stored schema with the live page. The page decides which fields exist. A stored
 * field pairs with the page field carrying its key, or failing that with the one page field
 * sharing its label, and only when the page's widget can hold its answer. A stored key the page
 * renders with a widget that can't is replaced by the page's field, which comes back as a gap.
 */
export function reconcile(
  schema: readonly FormField[],
  page: readonly PageField[],
): Reconciliation {
  const pairs = new Map<PageField, FormField>();
  const pageKeys = new Set(page.map((entry) => entry.field.key));
  const byKey = new Map(schema.map((field) => [field.key, field]));
  for (const entry of page) {
    const stored = byKey.get(entry.field.key);
    if (stored && accepts(entry.widget, stored)) {
      pairs.set(entry, stored);
    }
  }

  const paired = new Set(pairs.values());
  const label = (field: FormField) => normalizeLabel(field.label);
  const unpairedStored = schema.filter((field) => !paired.has(field) && !pageKeys.has(field.key));
  const unpairedPage = page.filter((entry) => !pairs.has(entry));
  for (const entry of unpairedPage) {
    const wanted = label(entry.field);
    const rivals = unpairedPage.filter((other) => label(other.field) === wanted);
    const candidates = unpairedStored.filter(
      (field) => label(field) === wanted && accepts(entry.widget, field),
    );
    if (rivals.length === 1 && candidates.length === 1) {
      const stored = candidates[0] as FormField;
      pairs.set(entry, stored);
      paired.add(stored);
    }
  }

  return {
    fields: page.map((entry) => {
      const stored = pairs.get(entry);
      return stored
        ? {
            field: { ...stored, required: stored.required || entry.field.required },
            page: entry,
            gap: false,
          }
        : { field: entry.field, page: entry, gap: true };
    }),
    absent: schema.filter((field) => !paired.has(field) && !pageKeys.has(field.key)),
  };
}
