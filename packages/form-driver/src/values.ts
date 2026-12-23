import {
  type AnswerValue,
  type FieldOption,
  type FormField,
  normalizeLabel,
  parsePhoneForRegion,
  placeScore,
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
  if (field.kind === "text" && shown[0]) return { kind: "text", text: shown[0] };
  const normalized = shown.map(normalizeLabel);
  if (field.kind === "boolean") {
    const [only] = normalized;
    if (normalized.length !== 1 || !only) return null;
    if (only === YES || only.startsWith(`${YES} `) || only === "true") {
      return { kind: "boolean", value: true };
    }
    if (only === NO || only.startsWith(`${NO} `) || only === "false") {
      return { kind: "boolean", value: false };
    }
    return null;
  }
  if (field.kind !== "single_choice" && field.kind !== "multi_choice") {
    return null;
  }
  if (field.options.mode === "search") {
    const [label] = shown as [string];
    return field.kind === "multi_choice"
      ? { kind: "search_choice", query: label, accept: [...shown] }
      : { kind: "search_choice", query: label, accept: [label] };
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

/** US and Canadian numbers can be shown with or without their shared +1 prefix. */
export function nationalPhoneDigits(field: FormField, text: string): string | null {
  if (
    !/\b(phone|telephone|mobile|cell|tel)\b/i.test(field.label) ||
    !/^\s*\+?[\d ().-]+\s*$/.test(text)
  )
    return null;
  return parsePhoneForRegion(text, "US")?.e164.slice(2) ?? null;
}

export function promptLabelScore(wanted: string, candidate: string): number {
  const direct = placeScore(wanted, candidate);
  if (direct > 0) return direct;
  const a = normalizeLabel(wanted);
  const b = normalizeLabel(candidate.replace(/\s*\([^)]*\)\s*/g, " "));
  if (a && b && a === b) return 4;
  return 0;
}

/**
 * Whether the page holds the expected answer. Typed values are compared, never display text, and
 * a search answer holds when the picked label is one it accepts or its fallback.
 */
export function answersMatch(
  expected: AnswerValue,
  observed: AnswerValue | null,
  field?: FormField,
): boolean {
  if (observed === null || observed.kind !== expected.kind) {
    return false;
  }
  switch (expected.kind) {
    case "text": {
      if (observed.kind !== "text") return false;
      if (observed.text === expected.text) return true;
      if (!field) return false;
      const digits = nationalPhoneDigits(field, expected.text);
      if (digits) return digits === nationalPhoneDigits(field, observed.text);
      return (
        /\b(location|city|country)\b/i.test(field.label) &&
        placeScore(expected.text, observed.text) > 0
      );
    }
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
      const { accept, fallbackOptionLabel: fallback } = expected;
      if (field?.kind === "multi_choice") {
        return (
          observed.accept.length > 0 &&
          observed.accept.every((picked) =>
            accept.some((label) => promptLabelScore(label, picked) > 0),
          )
        );
      }
      const picked = observed.accept[0] ?? "";
      return (
        accept.some((label) => promptLabelScore(label, picked) > 0) ||
        (!!fallback && promptLabelScore(fallback, picked) > 0)
      );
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
