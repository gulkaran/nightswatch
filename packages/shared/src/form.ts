import { z } from "zod";

/** The kind of control a form field is. Choice kinds carry options; no other kind does. */
export const FormFieldKindSchema = z.enum([
  "text",
  "textarea",
  "phone",
  "date",
  "boolean",
  "single_choice",
  "multi_choice",
  "file",
]);
export type FormFieldKind = z.infer<typeof FormFieldKindSchema>;

export const E164PhoneSchema = z.string().regex(/^\+[1-9]\d{6,14}$/);

const ChoiceKindSchema = z.enum(["single_choice", "multi_choice"]);
const PlainKindSchema = z.enum(["text", "textarea", "phone", "date", "boolean", "file"]);

/** One permitted answer. `id` is the platform's own value, kept verbatim to hand back. */
export const FieldOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
});
export type FieldOption = z.infer<typeof FieldOptionSchema>;

/** A choice field either enumerates its options or searches for them as the user types. */
export const FieldOptionsSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("static"), options: z.array(FieldOptionSchema).min(1) }),
  z.object({ mode: z.literal("search") }),
]);
export type FieldOptions = z.infer<typeof FieldOptionsSchema>;

/** Where a field's schema came from: the ATS API, the live page, or the standard profile set. */
export const SchemaSourceSchema = z.enum(["api", "page", "profile"]);
export type SchemaSource = z.infer<typeof SchemaSourceSchema>;

export function profileLinks(profile: {
  website: string;
  linkedin: string;
  github: string;
}): string[] {
  return [
    ...new Set(
      [profile.website, profile.linkedin, profile.github]
        .map((link) => link.trim())
        .filter(Boolean),
    ),
  ];
}

const FormFieldBaseShape = {
  helpText: z.string().max(2000).optional(),
  /** The platform id when one exists (`question_67165648`), otherwise `fieldKeyForShape`. */
  key: z.string().min(1),
  label: z.string().min(1),
  required: z.boolean(),
  source: SchemaSourceSchema,
};

/** One question of an application form. */
export const FormFieldSchema = z.discriminatedUnion("kind", [
  z.object({ ...FormFieldBaseShape, kind: ChoiceKindSchema, options: FieldOptionsSchema }),
  z.object({ ...FormFieldBaseShape, kind: PlainKindSchema, options: z.null() }),
]);
export type FormField = z.infer<typeof FormFieldSchema>;
export type ChoiceFormField = Extract<FormField, { kind: "single_choice" | "multi_choice" }>;

export const AnswerAssetSchema = z.enum(["tailored_resume", "cover_letter"]);
export type AnswerAsset = z.infer<typeof AnswerAssetSchema>;

/** The value chosen for one field, stored by meaning. Display text is derived, never stored. */
export const AnswerValueSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string().min(1) }),
  z.object({ kind: z.literal("choice"), optionIds: z.array(z.string().min(1)).min(1) }),
  z.object({
    kind: z.literal("search_choice"),
    query: z.string().min(1),
    accept: z.array(z.string().min(1)).min(1),
    fallbackOptionLabel: z.string().min(1).optional(),
  }),
  z.object({ kind: z.literal("boolean"), value: z.boolean() }),
  z.object({
    kind: z.literal("phone"),
    e164: E164PhoneSchema,
    region: z.string().regex(/^[A-Z]{2}$/),
  }),
  z.object({ kind: z.literal("file"), asset: AnswerAssetSchema }),
  z.object({ kind: z.literal("date"), iso: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
]);
export type AnswerValue = z.infer<typeof AnswerValueSchema>;
export type AnswerKind = AnswerValue["kind"];

/** Who supplied a field's value. */
export const AnswerOriginSchema = z.enum(["profile", "ai", "user"]);
export type AnswerOrigin = z.infer<typeof AnswerOriginSchema>;

export const AnswerStatusSchema = z.enum(["ready", "unresolved"]);
export type AnswerStatus = z.infer<typeof AnswerStatusSchema>;

/**
 * A field's answer. `ready` with a null value leaves an optional field blank on purpose.
 * `unresolved` means nobody has supplied a value.
 */
export const FieldAnswerSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ready"),
    value: AnswerValueSchema.nullable(),
    origin: AnswerOriginSchema,
  }),
  z.object({ status: z.literal("unresolved"), value: z.null(), origin: z.null() }),
]);
export type FieldAnswer = z.infer<typeof FieldAnswerSchema>;

export const UNRESOLVED_ANSWER: FieldAnswer = Object.freeze({
  status: "unresolved",
  value: null,
  origin: null,
});

/** One field of one application, with its answer. */
export const ApplicationFieldSchema = z
  .object({
    applicationId: z.string().min(1),
    field: FormFieldSchema,
    answer: FieldAnswerSchema,
    /** What the page held at submit time, from the final fill report. */
    submittedValue: AnswerValueSchema.nullable(),
    updatedAt: z.string().datetime({ offset: true }),
  })
  .superRefine((row, ctx) => {
    if (row.answer.value !== null) {
      const problem = describeAnswerMismatch(row.field, row.answer.value);
      if (problem) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["answer", "value"], message: problem });
      }
    } else if (row.answer.status === "ready" && row.field.required) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["answer"],
        message: "A required field can't be left blank",
      });
    }
  });
export type ApplicationField = z.infer<typeof ApplicationFieldSchema>;

/**
 * What the Form Driver found for one field after filling. `verified` means the page holds the
 * expected value, `mismatch` that it holds something else, `missing` that an answered field isn't
 * on the page, and `unresolved` that the field has no answer the page could take.
 */
export const FillStatusSchema = z.enum(["verified", "mismatch", "missing", "unresolved"]);
export type FillStatus = z.infer<typeof FillStatusSchema>;

export const FieldFillReportSchema = z.object({
  /** The field as filled: the stored schema where Prepare saw it, the page's shape for a gap. */
  field: FormFieldSchema,
  status: FillStatusSchema,
  /** The answer the plan asked for, or null when there was none. */
  expected: AnswerValueSchema.nullable(),
  /** The value the page holds, read back from the widget. */
  observed: AnswerValueSchema.nullable(),
  unverifiedFile: z.literal(true).optional(),
  detail: z.string().nullable(),
});
export type FieldFillReport = z.infer<typeof FieldFillReportSchema>;

/** One frame's fill: every field the page renders, then answered fields it doesn't. */
export const FillReportSchema = z.object({
  frameUrl: z.string(),
  /** Fill rounds run. Each round fills the fields the previous round's writes revealed. */
  passes: z.number().int().min(0),
  /** False when new fields were still appearing at the pass cap. */
  stable: z.boolean(),
  fields: z.array(FieldFillReportSchema),
});
export type FillReport = z.infer<typeof FillReportSchema>;

/** The resume's file name, which the employer sees: the candidate's name, never the job's. */
export function resumeFileName(fullName: string | null | undefined): string {
  const name = (fullName ?? "")
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return name ? `${name}-Resume.pdf` : "Resume.pdf";
}

/** The answer kind each field accepts. A search choice field takes a typeahead query. */
export function answerKindForField(field: FormField): AnswerKind {
  switch (field.kind) {
    case "text":
    case "textarea":
      return "text";
    case "phone":
      return "phone";
    case "date":
      return "date";
    case "boolean":
      return "boolean";
    case "file":
      return "file";
    case "single_choice":
    case "multi_choice":
      return field.options.mode === "static" ? "choice" : "search_choice";
    default: {
      const _exhaustive: never = field;
      return _exhaustive;
    }
  }
}

/** Why a value can't answer a field, or null when it can. Choices must name the field's options. */
export function describeAnswerMismatch(field: FormField, value: AnswerValue): string | null {
  const expected = answerKindForField(field);
  if (value.kind !== expected) {
    return `Field "${field.key}" takes a ${expected} answer, not ${value.kind}`;
  }
  if (
    value.kind === "choice" &&
    (field.kind === "single_choice" || field.kind === "multi_choice") &&
    field.options.mode === "static"
  ) {
    if (new Set(value.optionIds).size !== value.optionIds.length) {
      return `Field "${field.key}" lists an option more than once`;
    }
    if (field.kind === "single_choice" && value.optionIds.length !== 1) {
      return `Field "${field.key}" takes exactly one option`;
    }
    const known = new Set(field.options.options.map((option) => option.id));
    const unknown = value.optionIds.find((id) => !known.has(id));
    if (unknown !== undefined) {
      return `Field "${field.key}" has no option "${unknown}"`;
    }
  }
  return null;
}

const ASSET_LABELS: Record<AnswerAsset, string> = {
  tailored_resume: "Tailored resume",
  cover_letter: "Cover letter",
};

/** The text a person reads for an answer, derived from the value and the field's options. */
export function formatAnswerValue(field: FormField, value: AnswerValue): string {
  switch (value.kind) {
    case "text":
      return value.text;
    case "choice": {
      const options =
        (field.kind === "single_choice" || field.kind === "multi_choice") &&
        field.options.mode === "static"
          ? field.options.options
          : [];
      return value.optionIds
        .map((id) => options.find((option) => option.id === id)?.label ?? id)
        .join(", ");
    }
    case "search_choice":
      return field.kind === "multi_choice"
        ? value.accept.join(", ")
        : (value.accept[0] ?? value.query);
    case "boolean":
      return value.value ? "Yes" : "No";
    case "phone":
      return `${value.e164} (${value.region})`;
    case "file":
      return ASSET_LABELS[value.asset];
    case "date":
      return value.iso;
    default: {
      const _exhaustive: never = value;
      return _exhaustive;
    }
  }
}

/** Lowercases, folds accents, and collapses everything but letters and digits to single spaces. */
export function normalizeLabel(label: string): string {
  return label
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** 64-bit FNV-1a, as 16 hex digits. Deterministic in every runtime, so the browser agrees. */
function fnv1a64(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

/** The key of a field with no platform id: a hash of its normalized label, kind, and options. */
export function fieldKeyForShape(shape: {
  label: string;
  kind: FormFieldKind;
  options: FieldOptions | null;
}): string {
  const options =
    shape.options === null
      ? ""
      : shape.options.mode === "search"
        ? "search"
        : shape.options.options.map((option) => normalizeLabel(option.label)).join("|");
  return `f_${fnv1a64(`${normalizeLabel(shape.label)}\u0000${shape.kind}\u0000${options}`)}`;
}

/** Calling codes for the regions a phone answer may carry. */
export const PHONE_CALLING_CODES: Readonly<Record<string, string>> = Object.freeze({
  US: "1",
  CA: "1",
  GB: "44",
  IE: "353",
  AU: "61",
  NZ: "64",
  IN: "91",
  DE: "49",
  FR: "33",
  NL: "31",
  ES: "34",
  MX: "52",
  BR: "55",
  SG: "65",
});

function stripPhoneExtension(raw: string): string {
  return raw.replace(/\s*(?:ext\.?|extension|x|#)\s*\d+\s*$/i, "").trim();
}

/**
 * Parses a typed phone number for a region into a phone answer, or null when it isn't one.
 * A number written with `+` keeps its own country code; otherwise the region's code is added.
 */
export function parsePhoneForRegion(
  raw: string,
  region: string,
): Extract<AnswerValue, { kind: "phone" }> | null {
  const code = PHONE_CALLING_CODES[region];
  if (!code) {
    return null;
  }
  const cleaned = stripPhoneExtension(raw);
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length === 0) {
    return null;
  }
  let national = digits;
  if (cleaned.startsWith("+")) {
    if (!digits.startsWith(code)) {
      return null;
    }
    national = digits.slice(code.length);
  } else if (code === "1" && digits.length === 11 && digits.startsWith("1")) {
    national = digits.slice(1);
  } else if (code !== "1" && digits.startsWith("0")) {
    // A national trunk prefix, dropped in international form.
    national = digits.slice(1);
  }
  if (code === "1" && national.length !== 10) {
    return null;
  }
  const parsed = AnswerValueSchema.safeParse({
    kind: "phone",
    e164: `+${code}${national}`,
    region,
  });
  return parsed.success && parsed.data.kind === "phone" ? parsed.data : null;
}

const CALLING_CODE_REGIONS = Object.entries(PHONE_CALLING_CODES).sort(
  (a, b) => b[1].length - a[1].length,
);

/**
 * Parses a phone number in any recognized format. Tries `fallbackRegion` first so shared
 * calling codes (+1 for US/CA) keep the candidate's region, then falls back to matching
 * an explicit `+` calling code against `PHONE_CALLING_CODES`.
 */
export function parsePhoneFlexible(
  raw: string,
  fallbackRegion = "US",
): Extract<AnswerValue, { kind: "phone" }> | null {
  const direct = parsePhoneForRegion(raw, fallbackRegion);
  if (direct) {
    return direct;
  }
  const cleaned = stripPhoneExtension(raw);
  if (cleaned.startsWith("+")) {
    const digits = cleaned.replace(/\D/g, "");
    for (const [region, code] of CALLING_CODE_REGIONS) {
      if (digits.startsWith(code)) {
        const parsed = parsePhoneForRegion(cleaned, region);
        if (parsed) {
          return parsed;
        }
      }
    }
  }
  if (fallbackRegion !== "US") {
    return parsePhoneForRegion(cleaned, "US");
  }
  return null;
}
