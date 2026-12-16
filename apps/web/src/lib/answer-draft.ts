import {
  type AnswerAsset,
  type AnswerValue,
  type FormField,
  answerKindForField,
  describeAnswerMismatch,
  parsePhoneForRegion,
} from "@nightswatch/shared";

/** What an answer editor holds while the user types. Every kind reads only its own slots. */
export interface AnswerDraft {
  text: string;
  optionIds: string[];
  query: string;
  /** Option labels a typeahead may pick, split by "|" since a place label holds commas. */
  accept: string;
  fallback: string;
  boolean: "" | "yes" | "no";
  region: string;
  phone: string;
  date: string;
  asset: "" | AnswerAsset;
}

const EMPTY_DRAFT: AnswerDraft = {
  text: "",
  optionIds: [],
  query: "",
  accept: "",
  fallback: "",
  boolean: "",
  region: "US",
  phone: "",
  date: "",
  asset: "",
};

export function draftFromValue(value: AnswerValue | null): AnswerDraft {
  if (value === null) {
    return { ...EMPTY_DRAFT };
  }
  switch (value.kind) {
    case "text":
      return { ...EMPTY_DRAFT, text: value.text };
    case "choice":
      return { ...EMPTY_DRAFT, optionIds: [...value.optionIds] };
    case "search_choice":
      return {
        ...EMPTY_DRAFT,
        query: value.query,
        accept: value.accept.join(" | "),
        fallback: value.fallbackOptionLabel ?? "",
      };
    case "boolean":
      return { ...EMPTY_DRAFT, boolean: value.value ? "yes" : "no" };
    case "phone":
      return { ...EMPTY_DRAFT, region: value.region, phone: value.e164 };
    case "file":
      return { ...EMPTY_DRAFT, asset: value.asset };
    case "date":
      return { ...EMPTY_DRAFT, date: value.iso };
    default: {
      const _exhaustive: never = value;
      return _exhaustive;
    }
  }
}

export type DraftResult = { ok: true; value: AnswerValue | null } | { ok: false; message: string };

/** The typed answer a draft spells, null when it is empty, or why it can't answer the field. */
export function valueFromDraft(field: FormField, draft: AnswerDraft): DraftResult {
  let value: AnswerValue | null;
  switch (answerKindForField(field)) {
    case "text":
      value = draft.text.trim() ? { kind: "text", text: draft.text.trim() } : null;
      break;
    case "choice":
      value = draft.optionIds.length > 0 ? { kind: "choice", optionIds: draft.optionIds } : null;
      break;
    case "search_choice": {
      const accept = draft.accept
        .split("|")
        .map((label) => label.trim())
        .filter(Boolean);
      if (!draft.query.trim()) {
        value = null;
        break;
      }
      value = {
        kind: "search_choice",
        query: draft.query.trim(),
        accept: accept.length > 0 ? accept : [draft.query.trim()],
        ...(draft.fallback.trim() ? { fallbackOptionLabel: draft.fallback.trim() } : {}),
      };
      break;
    }
    case "boolean":
      value = draft.boolean === "" ? null : { kind: "boolean", value: draft.boolean === "yes" };
      break;
    case "phone": {
      if (!draft.phone.trim()) {
        value = null;
        break;
      }
      const parsed = parsePhoneForRegion(draft.phone, draft.region);
      if (!parsed) {
        return { ok: false, message: `Not a ${draft.region} phone number` };
      }
      value = parsed;
      break;
    }
    case "file":
      value = draft.asset === "" ? null : { kind: "file", asset: draft.asset };
      break;
    case "date":
      value = draft.date ? { kind: "date", iso: draft.date } : null;
      break;
    default:
      value = null;
  }
  const problem = value === null ? null : describeAnswerMismatch(field, value);
  return problem ? { ok: false, message: problem } : { ok: true, value };
}
