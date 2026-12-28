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

const PROFILE_LABEL_GROUPS: Readonly<Record<string, readonly string[]>> = {
  first_name: ["first name", "legal first name", "given name"],
  last_name: ["last name", "legal last name", "family name", "surname"],
  email: ["email", "email address", "e mail", "e mail address"],
  location: [
    "location",
    "current location",
    "location city",
    "city",
    "current city",
    "city of residence",
  ],
  linkedin: [
    "linkedin profile",
    "linkedin",
    "linkedin url",
    "linkedin profile url",
    "linkedin link",
  ],
  github: ["github", "github url", "github profile", "github link"],
  website: [
    "website",
    "website url",
    "personal website",
    "portfolio",
    "portfolio url",
    "portfolio website",
    "personal website portfolio",
  ],
  resume: [
    "resume cv",
    "resume",
    "cv",
    "resume or cv",
    "attach resume",
    "attach resume cv",
    "upload resume",
    "upload cv",
    "upload your resume",
    "resume file",
  ],
};

const ALIAS_TO_GROUP: ReadonlyMap<string, string> = new Map(
  Object.entries(PROFILE_LABEL_GROUPS).flatMap(([group, aliases]) =>
    aliases.map((alias) => [alias, group] as const),
  ),
);

/** Maps common wording variants of standard profile/resume labels to one canonical group. */
function canonicalGroup(field: FormField): string | null {
  const normalized = normalizeLabel(field.label);
  const direct = ALIAS_TO_GROUP.get(normalized);
  if (direct) {
    return direct;
  }
  // File upload labels often include format hints like "Upload Resume (PDF, DOCX)".
  if (
    field.kind === "file" &&
    /\b(?:resume|cv)\b/.test(normalized) &&
    !/\bcover\s+letter\b/.test(normalized)
  ) {
    return "resume";
  }
  return null;
}

const SCOPED_KEY_PREFIX =
  /^((?:workExperience|timelineExperience|education|timelineEducation)-\d+)--/i;

function scopePrefix(key: string): string | null {
  const match = SCOPED_KEY_PREFIX.exec(key);
  return match?.[1] ? match[1].toLowerCase() : null;
}

export interface ReconcileOptions {
  /**
   * When true (generic board layouts), also pair unpaired `source: "profile"` fields across
   * common label wording aliases such as "Email Address" or "Upload Resume (PDF, DOCX)".
   */
  aliases?: boolean;
}

/**
 * Merges the stored schema with the live page. The page decides which fields exist. A stored
 * field pairs with the page field carrying its key, or failing that with the one page field
 * sharing its label (or canonical profile alias when `options.aliases` is set), and only when
 * the page's widget can hold its answer. A stored key the page renders with a widget that can't
 * is replaced by the page's field, which comes back as a gap.
 */
export function reconcile(
  schema: readonly FormField[],
  page: readonly PageField[],
  options: ReconcileOptions = {},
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
    const scope = scopePrefix(entry.field.key);
    const rivals = unpairedPage.filter(
      (other) => label(other.field) === wanted && scopePrefix(other.field.key) === scope,
    );
    const candidates = unpairedStored.filter(
      (field) =>
        label(field) === wanted && scopePrefix(field.key) === scope && accepts(entry.widget, field),
    );
    if (rivals.length === 1 && candidates.length === 1) {
      const stored = candidates[0] as FormField;
      pairs.set(entry, stored);
      paired.add(stored);
    }
  }

  if (options.aliases) {
    const stillUnpairedStored = unpairedStored.filter(
      (field) => !paired.has(field) && field.source === "profile",
    );
    const stillUnpairedPage = unpairedPage.filter((entry) => !pairs.has(entry));
    for (const entry of stillUnpairedPage) {
      const group = canonicalGroup(entry.field);
      if (!group) {
        continue;
      }
      const scope = scopePrefix(entry.field.key);
      const rivals = stillUnpairedPage.filter(
        (other) => canonicalGroup(other.field) === group && scopePrefix(other.field.key) === scope,
      );
      const candidates = stillUnpairedStored.filter(
        (field) =>
          canonicalGroup(field) === group &&
          scopePrefix(field.key) === scope &&
          accepts(entry.widget, field),
      );
      if (rivals.length === 1 && candidates.length === 1) {
        const stored = candidates[0] as FormField;
        pairs.set(entry, stored);
        paired.add(stored);
      }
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
