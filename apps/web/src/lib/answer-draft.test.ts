import type { FormField } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { draftFromValue, valueFromDraft } from "./answer-draft";

const choice: FormField = {
  key: "question_65173355",
  label: "Are you legally work authorized to work in the US?",
  kind: "single_choice",
  required: true,
  source: "api",
  options: {
    mode: "static",
    options: [
      { id: "1", label: "Yes" },
      { id: "0", label: "No" },
    ],
  },
};

const phone: FormField = {
  key: "phone",
  label: "Phone",
  kind: "phone",
  required: true,
  source: "api",
  options: null,
};

describe("answer drafts", () => {
  it("round-trips every answer kind through the editor", () => {
    const school: FormField = {
      key: "f_school",
      label: "School",
      kind: "single_choice",
      required: false,
      source: "api",
      options: { mode: "search" },
    };
    const search = {
      kind: "search_choice" as const,
      query: "Waterloo",
      accept: ["University of Waterloo"],
      fallbackOptionLabel: "Other",
    };
    expect(valueFromDraft(school, draftFromValue(search))).toEqual({ ok: true, value: search });
    const picked = { kind: "choice" as const, optionIds: ["1"] };
    expect(valueFromDraft(choice, draftFromValue(picked))).toEqual({ ok: true, value: picked });
    const number = { kind: "phone" as const, e164: "+16475128096", region: "CA" };
    expect(valueFromDraft(phone, draftFromValue(number))).toEqual({ ok: true, value: number });
  });

  it("keeps typeahead labels that contain commas whole", () => {
    const city: FormField = {
      key: "candidate-location",
      label: "Location",
      kind: "single_choice",
      required: true,
      source: "api",
      options: { mode: "search" },
    };
    const place = {
      kind: "search_choice" as const,
      query: "Toronto, Ontario, Canada",
      accept: ["Toronto, Ontario, Canada", "Toronto, ON"],
    };
    expect(valueFromDraft(city, draftFromValue(place))).toEqual({ ok: true, value: place });
  });

  it("reads a typed phone number for the chosen region", () => {
    const draft = { ...draftFromValue(null), region: "CA", phone: "647-512-8096" };
    expect(valueFromDraft(phone, draft)).toEqual({
      ok: true,
      value: { kind: "phone", e164: "+16475128096", region: "CA" },
    });
    expect(valueFromDraft(phone, { ...draft, phone: "512-8096" })).toEqual({
      ok: false,
      message: "Not a CA phone number",
    });
  });

  it("treats an empty draft as no answer and rejects options the field doesn't offer", () => {
    expect(valueFromDraft(choice, draftFromValue(null))).toEqual({ ok: true, value: null });
    expect(valueFromDraft(choice, { ...draftFromValue(null), optionIds: ["7"] })).toMatchObject({
      ok: false,
    });
  });
});
