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
  it("round-trips all seven answer kinds with concrete draft and saved values", () => {
    const textField: FormField = {
      key: "summary",
      label: "Why this role?",
      kind: "textarea",
      required: false,
      source: "api",
      options: null,
    };
    const textValue = { kind: "text" as const, text: "Built distributed systems" };
    const textDraft = draftFromValue(textValue);
    expect(textDraft.text).toBe("Built distributed systems");
    expect(valueFromDraft(textField, textDraft)).toEqual({ ok: true, value: textValue });

    const picked = { kind: "choice" as const, optionIds: ["1"] };
    const choiceDraft = draftFromValue(picked);
    expect(choiceDraft.optionIds).toEqual(["1"]);
    expect(valueFromDraft(choice, choiceDraft)).toEqual({ ok: true, value: picked });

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
    const searchDraft = draftFromValue(search);
    expect(searchDraft).toMatchObject({
      query: "Waterloo",
      accept: "University of Waterloo",
      fallback: "Other",
    });
    expect(valueFromDraft(school, searchDraft)).toEqual({ ok: true, value: search });

    const booleanField: FormField = {
      key: "relocate",
      label: "Willing to relocate?",
      kind: "boolean",
      required: true,
      source: "api",
      options: null,
    };
    const yesValue = { kind: "boolean" as const, value: true };
    const yesDraft = draftFromValue(yesValue);
    expect(yesDraft.boolean).toBe("yes");
    expect(valueFromDraft(booleanField, yesDraft)).toEqual({ ok: true, value: yesValue });
    const noValue = { kind: "boolean" as const, value: false };
    const noDraft = draftFromValue(noValue);
    expect(noDraft.boolean).toBe("no");
    expect(valueFromDraft(booleanField, noDraft)).toEqual({ ok: true, value: noValue });

    const number = { kind: "phone" as const, e164: "+16475128096", region: "CA" };
    const phoneDraft = draftFromValue(number);
    expect(phoneDraft).toMatchObject({ region: "CA", phone: "+16475128096" });
    expect(valueFromDraft(phone, phoneDraft)).toEqual({ ok: true, value: number });

    const fileField: FormField = {
      key: "resume",
      label: "Resume",
      kind: "file",
      required: true,
      source: "api",
      options: null,
    };
    const fileValue = { kind: "file" as const, asset: "tailored_resume" as const };
    const fileDraft = draftFromValue(fileValue);
    expect(fileDraft.asset).toBe("tailored_resume");
    expect(valueFromDraft(fileField, fileDraft)).toEqual({ ok: true, value: fileValue });

    const dateField: FormField = {
      key: "start_date",
      label: "Earliest start date",
      kind: "date",
      required: false,
      source: "api",
      options: null,
    };
    const dateValue = { kind: "date" as const, iso: "2026-06-01" };
    const dateDraft = draftFromValue(dateValue);
    expect(dateDraft.date).toBe("2026-06-01");
    expect(valueFromDraft(dateField, dateDraft)).toEqual({ ok: true, value: dateValue });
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
    const draft = draftFromValue(place);
    expect(draft.accept).toBe("Toronto, Ontario, Canada | Toronto, ON");
    expect(valueFromDraft(city, draft)).toEqual({ ok: true, value: place });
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
