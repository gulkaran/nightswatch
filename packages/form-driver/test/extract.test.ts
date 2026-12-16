import { FormFieldSchema } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { BOARD_LAYOUTS, type BoardLayout, extract } from "../src/index.js";
import { FIXTURES, type FixtureName, fieldByKey, loadPage } from "./page.js";

function layout(name: FixtureName): BoardLayout {
  const recorded = BOARD_LAYOUTS[name];
  if (!recorded) {
    throw new Error(`No layout for ${name}`);
  }
  return recorded;
}

function extracted(name: FixtureName) {
  const form = extract(loadPage(name).window.document, layout(name));
  if (!form) {
    throw new Error(`${name} rendered no form`);
  }
  return form;
}

describe("extract on saved application pages", () => {
  it.each(Object.keys(FIXTURES) as FixtureName[])(
    "reads %s into valid page fields with unique keys",
    (name) => {
      const form = extracted(name);
      expect(form.frameUrl).toBe(FIXTURES[name].url);
      expect(form.fields.length).toBeGreaterThan(10);
      for (const { field } of form.fields) {
        expect(FormFieldSchema.parse(field)).toEqual(field);
        expect(field.source).toBe("page");
      }
      const keys = form.fields.map(({ field }) => field.key);
      expect(new Set(keys).size).toBe(keys.length);
    },
  );

  it("keys Greenhouse fields by the API's field names and reads the phone as one widget", () => {
    const form = extracted("greenhouse");
    const fields = form.fields.map(({ field }) => field);
    const kinds = Object.fromEntries(
      form.fields.map(({ field, widget }) => [field.key, widget.kind]),
    );

    expect(fieldByKey(fields, "first_name")).toMatchObject({
      label: "First Name",
      kind: "text",
      required: true,
    });
    expect(fieldByKey(fields, "question_39233358002")).toMatchObject({
      label: "LinkedIn Profile",
      required: false,
    });
    expect(fieldByKey(fields, "resume")).toMatchObject({ label: "Resume/CV", kind: "file" });
    // The board's Country picker belongs to the phone widget, not a field of its own.
    expect(kinds.phone).toBe("intl_phone");
    expect(fieldByKey(fields, "phone")).toMatchObject({ kind: "phone", required: true });
    expect(fields.some((field) => field.key === "country")).toBe(false);
    // react-select shows no options until opened, so its choices are searched for.
    expect(kinds.question_39233361002).toBe("combobox");
    expect(fieldByKey(fields, "question_39233361002").options).toEqual({ mode: "search" });
    expect(fieldByKey(fields, "4033069002").kind).toBe("multi_choice");
    expect(fieldByKey(fields, "school--0")).toMatchObject({
      label: "School",
      kind: "single_choice",
    });
    expect(fieldByKey(fields, "gdpr_demographic_data_consent_given")).toMatchObject({
      kind: "boolean",
      required: true,
    });
    // The reCAPTCHA response box and the iti search input are never fields.
    expect(fields.some((field) => /recaptcha|iti/.test(field.key))).toBe(false);
  });

  it("keys Lever fields by name and reads the question text above each card", () => {
    const fields = extracted("lever").fields.map(({ field }) => field);
    expect(fieldByKey(fields, "name")).toMatchObject({ label: "Full name", required: true });
    expect(fieldByKey(fields, "phone")).toMatchObject({ kind: "text", required: false });
    expect(fieldByKey(fields, "cards[1c719ca9-5069-4afe-9e82-39ca420e0edb][field0]")).toEqual({
      key: "cards[1c719ca9-5069-4afe-9e82-39ca420e0edb][field0]",
      label: "Are you legally authorized to work in the country for which you are applying?",
      kind: "single_choice",
      required: true,
      source: "page",
      options: {
        mode: "static",
        options: [
          { id: "Yes", label: "Yes" },
          { id: "No", label: "No" },
        ],
      },
    });
    const languages = fieldByKey(fields, "cards[a69a985a-eae9-4c14-90fb-b5a4b891523e][field0]");
    expect(languages.kind).toBe("multi_choice");
    expect(languages.label).toBe("Language Skill(s) (Check all that apply)");
    // Hidden card templates, the hCaptcha response, and tracking inputs aren't fields.
    expect(fields.some((field) => /baseTemplate|captcha|origin|accountId/.test(field.key))).toBe(
      false,
    );
  });

  it("keys Ashby fields by data-field-path and reads Yes and No buttons as a boolean", () => {
    const form = extracted("ashby");
    const fields = form.fields.map(({ field }) => field);
    const yesNo = form.fields.find(({ field }) => field.key === "question_10174619004");
    expect(yesNo?.widget.kind).toBe("yes_no_buttons");
    expect(yesNo?.field).toMatchObject({
      kind: "boolean",
      label: "Are you able to work from our San Francisco HQ 3 days per week?",
    });
    expect(fieldByKey(fields, "question_10174617004")).toMatchObject({
      kind: "single_choice",
      label: "Are you authorized to work lawfully in the US?",
    });
    expect(fieldByKey(fields, "a90e16d2-baaf-4c31-b3e5-70b53f261040")).toMatchObject({
      kind: "boolean",
      label: "Applicant Arbitration Agreement Acknowledgement",
    });
    // The "autofill from resume" uploader above the form has no field path, so it isn't a field.
    expect(fields.filter((field) => field.kind === "file").map((field) => field.key)).toEqual([
      "_systemfield_resume",
      "cover_letter",
    ]);
  });

  it("keys a Workable dropdown by its wrapper and its booleans as YES and NO radios", () => {
    const form = extracted("workable");
    const kinds = Object.fromEntries(
      form.fields.map(({ field, widget }) => [field.key, widget.kind]),
    );
    expect(kinds).toMatchObject({
      phone: "intl_phone",
      resume: "file",
      CA_10627: "combobox",
      CA_10628: "radio_group",
    });
    expect(
      fieldByKey(
        form.fields.map(({ field }) => field),
        "CA_10628",
      ).options,
    ).toEqual({
      mode: "static",
      options: [
        { id: "true", label: "YES" },
        { id: "false", label: "NO" },
      ],
    });
  });

  it("never reads a job-alert signup beside the application", () => {
    const dom = loadPage("greenhouse");
    const doc = dom.window.document;
    doc.body.insertAdjacentHTML(
      "afterbegin",
      '<form id="job-alert"><label for="alert-email">Email</label><input id="alert-email" name="alert-email" type="email"></form>',
    );
    // A control rendered inside the application but owned by the signup form.
    doc
      .querySelector("#application-form")
      ?.insertAdjacentHTML(
        "afterbegin",
        '<input id="alert-frequency" name="alert-frequency" form="job-alert" type="text">',
      );

    const keys = extract(doc, layout("greenhouse"))?.fields.map(({ field }) => field.key) ?? [];
    expect(keys).toContain("email");
    expect(keys).not.toContain("alert-email");
    expect(keys).not.toContain("alert-frequency");
  });

  it("returns null for a frame that doesn't render the board's form", () => {
    // The employer's own careers page around an embedded Greenhouse iframe looks like this.
    const dom = loadPage("ashby");
    expect(extract(dom.window.document, layout("greenhouse"))).toBeNull();
  });

  it("skips fields hidden until a condition shows them", () => {
    const dom = loadPage("greenhouse");
    const doc = dom.window.document;
    const hasField = () =>
      extract(doc, layout("greenhouse"))?.fields.some(
        ({ field }) => field.key === "question_39233360002",
      );
    expect(hasField()).toBe(true);

    const wrapper = doc.getElementById("question_39233360002")?.closest(".field-wrapper");
    wrapper?.setAttribute("hidden", "");
    expect(hasField()).toBe(false);
  });
});
