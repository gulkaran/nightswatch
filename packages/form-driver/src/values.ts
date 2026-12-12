import {
  type AnswerValue,
  type FieldOption,
  type FormField,
  normalizeLabel,
} from "@nightswatch/shared";

function staticOptions(field: FormField): FieldOption[] | null {
  return (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "static"
    ? field.options.options
    : null;
}

const YES = normalizeLabel("Yes");
const NO = normalizeLabel("No");

/**
 * The option labels a choice-family answer selects on the page, or null when the field's options
 * can't name them. A boolean selects the page's Yes or No.
 */
export function labelsFor(field: FormField, value: AnswerValue): string[] | null {
  if (value.kind === "boolean") {
    return [value.value ? YES : NO];
  }
  if (value.kind !== "choice") {
    return null;
  }
  const options = staticOptions(field);
  const labels = value.optionIds.map(
    (id) => options?.find((option) => option.id === id)?.label ?? null,
  );
  return labels.every((label): label is string => label !== null) ? labels : null;
}

/**
 * Turns the option labels a widget shows back into a typed value: option ids for a static
 * field, a boolean for a Yes/No field, the picked label for a search field. Null when a label
 * names no option or names several.
 */
export function valueFromLabels(field: FormField, shown: readonly string[]): AnswerValue | null {
  if (shown.length === 0) {
    return null;
  }
  const normalized = shown.map(normalizeLabel);
  if (field.kind === "boolean") {
    const [only] = normalized;
    return normalized.length === 1 && (only === YES || only === NO)
      ? { kind: "boolean", value: only === YES }
      : null;
  }
  if (field.kind !== "single_choice" && field.kind !== "multi_choice") {
    return null;
  }
  if (field.options.mode === "search") {
    const [label] = shown as [string];
    return { kind: "search_choice", query: label, accept: [label] };
  }
  const options = field.options.options;
  const ids: string[] = [];
  for (const label of normalized) {
    const matches = options.filter((option) => normalizeLabel(option.label) === label);
    if (matches.length !== 1) {
      return null;
    }
    ids.push((matches[0] as FieldOption).id);
  }
  return { kind: "choice", optionIds: ids };
}

/** The normalized labels a search answer takes, its accepted labels before its fallback. */
export function searchLabels(value: Extract<AnswerValue, { kind: "search_choice" }>): {
  accept: string[];
  fallback: string | null;
} {
  return {
    accept: value.accept.map(normalizeLabel),
    fallback: value.fallbackOptionLabel ? normalizeLabel(value.fallbackOptionLabel) : null,
  };
}

/**
 * Whether the page holds the expected answer. Typed values are compared, never display text, and
 * a search answer holds when the picked label is one it accepts or its fallback.
 */
export function answersMatch(expected: AnswerValue, observed: AnswerValue | null): boolean {
  if (observed === null || observed.kind !== expected.kind) {
    return false;
  }
  switch (expected.kind) {
    case "text":
      return observed.kind === "text" && observed.text === expected.text;
    case "choice": {
      if (observed.kind !== "choice") return false;
      const wanted = new Set(expected.optionIds);
      return (
        observed.optionIds.length === wanted.size &&
        observed.optionIds.every((id) => wanted.has(id))
      );
    }
    case "search_choice": {
      if (observed.kind !== "search_choice") return false;
      const { accept, fallback } = searchLabels(expected);
      const picked = normalizeLabel(observed.accept[0] ?? "");
      return accept.includes(picked) || picked === fallback;
    }
    case "boolean":
      return observed.kind === "boolean" && observed.value === expected.value;
    case "phone":
      return (
        observed.kind === "phone" &&
        observed.e164 === expected.e164 &&
        observed.region === expected.region
      );
    case "file":
      return observed.kind === "file" && observed.asset === expected.asset;
    case "date":
      return observed.kind === "date" && observed.iso === expected.iso;
    default: {
      const _exhaustive: never = expected;
      return _exhaustive;
    }
  }
}
