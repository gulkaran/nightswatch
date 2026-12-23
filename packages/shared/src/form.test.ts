import { describe, expect, it } from "vitest";
import {
  AnswerStatusSchema,
  type ApplicationField,
  ApplicationFieldSchema,
  FieldAnswerSchema,
  type FormField,
  describeAnswerMismatch,
  fieldKeyForShape,
  formatAnswerValue,
  parsePhoneFlexible,
  parsePhoneForRegion,
  preparedNeedsInputReason,
} from "./index.js";

const NOW = "2026-12-12T03:00:00.000Z";

const countryField: FormField = {
  key: "question_70262900",
  label: "Please select the country where you currently reside.",
  kind: "single_choice",
  required: true,
  source: "api",
  options: {
    mode: "static",
    options: [
      { id: "758609807", label: "Australia" },
      { id: "758609810", label: "Canada" },
    ],
  },
};

const anywhereField: FormField = {
  ...countryField,
  key: "question_70262901[]",
  kind: "multi_choice",
};

const schoolField: FormField = {
  key: "f_school",
  label: "School",
  kind: "single_choice",
  required: true,
  source: "api",
  options: { mode: "search" },
};

const essayField: FormField = {
  key: "question_39233357002",
  label: "Why do you want to work at Discord?",
  kind: "textarea",
  required: true,
  source: "api",
  options: null,
};

describe("describeAnswerMismatch", () => {
  it("accepts a choice that names the field's own option ids", () => {
    expect(
      describeAnswerMismatch(countryField, { kind: "choice", optionIds: ["758609810"] }),
    ).toBeNull();
    expect(
      describeAnswerMismatch(anywhereField, {
        kind: "choice",
        optionIds: ["758609807", "758609810"],
      }),
    ).toBeNull();
  });

  it("rejects unknown ids, two picks on a single choice, and the wrong answer kind", () => {
    expect(describeAnswerMismatch(countryField, { kind: "choice", optionIds: ["Canada"] })).toBe(
      'Field "question_70262900" has no option "Canada"',
    );
    expect(
      describeAnswerMismatch(countryField, {
        kind: "choice",
        optionIds: ["758609807", "758609810"],
      }),
    ).toBe('Field "question_70262900" takes exactly one option');
    expect(describeAnswerMismatch(countryField, { kind: "text", text: "Canada" })).toBe(
      'Field "question_70262900" takes a choice answer, not text',
    );
  });

  it("takes a typeahead query on a search choice field", () => {
    expect(
      describeAnswerMismatch(schoolField, {
        kind: "search_choice",
        query: "McMaster",
        accept: ["McMaster University"],
        fallbackOptionLabel: "Other",
      }),
    ).toBeNull();
    expect(
      describeAnswerMismatch(schoolField, { kind: "choice", optionIds: ["1"] }),
    ).not.toBeNull();
  });
});

describe("formatAnswerValue", () => {
  it("derives display text from option labels, never storing it", () => {
    expect(formatAnswerValue(countryField, { kind: "choice", optionIds: ["758609810"] })).toBe(
      "Canada",
    );
    expect(formatAnswerValue(essayField, { kind: "boolean", value: false })).toBe("No");
    expect(
      formatAnswerValue(essayField, { kind: "phone", e164: "+16475128096", region: "CA" }),
    ).toBe("+16475128096 (CA)");
  });
});

describe("fieldKeyForShape", () => {
  it("is stable across label punctuation and case, and changes with kind or options", () => {
    const shape = { label: "First Name *", kind: "text" as const, options: null };
    const key = fieldKeyForShape(shape);
    expect(key.length).toBeGreaterThan(0);
    expect(fieldKeyForShape({ ...shape, label: "first   name" })).toBe(key);
    expect(fieldKeyForShape({ ...shape, kind: "textarea" })).not.toBe(key);

    const canadaStatic = fieldKeyForShape({
      label: "Country",
      kind: "single_choice",
      options: { mode: "static", options: [{ id: "1", label: "Canada" }] },
    });
    const usaStatic = fieldKeyForShape({
      label: "Country",
      kind: "single_choice",
      options: { mode: "static", options: [{ id: "1", label: "United States" }] },
    });
    const searchChoice = fieldKeyForShape({
      label: "Country",
      kind: "single_choice",
      options: { mode: "search" },
    });
    expect(canadaStatic).not.toBe(usaStatic);
    expect(canadaStatic).not.toBe(searchChoice);
  });
});

describe("parsePhoneForRegion", () => {
  it("reads a Canadian number typed without a country code as +1 in CA", () => {
    expect(parsePhoneForRegion("647-512-8096", "CA")).toEqual({
      kind: "phone",
      e164: "+16475128096",
      region: "CA",
    });
    expect(parsePhoneForRegion("+1 (647) 512-8096", "CA")?.e164).toBe("+16475128096");
  });

  it("refuses numbers that don't fit the region", () => {
    expect(parsePhoneForRegion("+44 20 7946 0958", "CA")).toBeNull();
    expect(parsePhoneForRegion("512-8096", "US")).toBeNull();
    expect(parsePhoneForRegion("020 7946 0958", "GB")?.e164).toBe("+442079460958");
  });

  it("strips extensions and parses weird formats flexibly", () => {
    expect(parsePhoneForRegion("(647) 512.8096 ext. 42", "CA")).toEqual({
      kind: "phone",
      e164: "+16475128096",
      region: "CA",
    });
    expect(parsePhoneFlexible("+44 20 7946 0958", "CA")).toEqual({
      kind: "phone",
      e164: "+442079460958",
      region: "GB",
    });
    expect(parsePhoneFlexible("1-416-555-0134 x9", "CA")).toEqual({
      kind: "phone",
      e164: "+14165550134",
      region: "CA",
    });
  });
});

describe("ApplicationFieldSchema", () => {
  it("only accepts ready answers and unresolved fields", () => {
    expect(AnswerStatusSchema.options).toEqual(["ready", "unresolved"]);
    expect(
      FieldAnswerSchema.safeParse({
        status: "pending",
        origin: "ai",
        value: { kind: "text", text: "Draft" },
      }).success,
    ).toBe(false);
  });

  const row = (answer: unknown) =>
    ApplicationFieldSchema.safeParse({
      applicationId: "app-1",
      field: countryField,
      answer,
      submittedValue: null,
      updatedAt: NOW,
    });

  it("rejects a required field left blank and an answer naming an unknown option", () => {
    expect(row({ status: "ready", value: null, origin: "user" }).success).toBe(false);
    expect(
      row({ status: "ready", value: { kind: "choice", optionIds: ["nope"] }, origin: "ai" })
        .success,
    ).toBe(false);
    expect(row({ status: "unresolved", value: null, origin: null }).success).toBe(true);
    expect(
      row({
        status: "unresolved",
        value: { kind: "choice", optionIds: ["758609810"] },
        origin: null,
      }).success,
    ).toBe(false);
  });
});

describe("preparedNeedsInputReason", () => {
  const field = (required: boolean, status: "ready" | "unresolved"): ApplicationField =>
    ApplicationFieldSchema.parse({
      applicationId: "app-1",
      field: { ...essayField, required },
      answer:
        status === "ready"
          ? { status, value: { kind: "text", text: "Because." }, origin: "ai" }
          : { status, value: null, origin: null },
      submittedValue: null,
      updatedAt: NOW,
    });

  it("waits on unresolved required fields first, then on the board's submit path", () => {
    expect(preparedNeedsInputReason("automatic", [field(true, "unresolved")])).toBe(
      "unresolved_fields",
    );
    expect(preparedNeedsInputReason("assisted", [field(true, "unresolved")])).toBe(
      "unresolved_fields",
    );
    expect(preparedNeedsInputReason("automatic", [field(false, "unresolved")])).toBe(
      "review_before_submit",
    );
    expect(preparedNeedsInputReason("assisted", [field(true, "ready")])).toBe("extension_required");
  });
});
