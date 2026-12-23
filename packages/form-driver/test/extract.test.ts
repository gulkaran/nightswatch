import { FormFieldSchema } from "@nightswatch/shared";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  BOARD_LAYOUTS,
  type BoardLayout,
  GENERIC_BOARD_LAYOUT,
  extract,
  layoutForSource,
} from "../src/index.js";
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
    expect(fieldByKey(fields, "e12ab27d-8b91-4297-9f6b-1de415c76ba7")).toMatchObject({
      kind: "single_choice",
      label: "Veteran Status",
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

describe("extract with the generic board layout", () => {
  const domOf = (html: string) =>
    new JSDOM(html, { url: "https://jobs.gem.com/acme/eng-123/apply" }).window.document;

  it("picks the application form over search and login forms", () => {
    const doc = domOf(`
      <header>
        <form role="search"><input name="q" type="search" aria-label="Search jobs"></form>
      </header>
      <form id="login">
        <label for="login-email">Email</label><input id="login-email" type="email">
        <label for="login-pw">Password</label><input id="login-pw" type="password">
      </form>
      <form id="gem-apply">
        <label for="fn">Legal First Name*</label><input id="fn" name="firstName" type="text" required>
        <label for="em">Email Address*</label><input id="em" name="email" type="email" required>
        <label for="cv">Upload Resume (PDF, DOCX)</label><input id="cv" name="resume" type="file">
        <textarea name="g-recaptcha-response"></textarea>
        <button type="submit">Submit Application</button>
      </form>
    `);

    const form = extract(doc, layoutForSource("gem"));
    expect(form).not.toBeNull();
    expect(form?.fields.map(({ field }) => field.key)).toEqual(["firstName", "email", "resume"]);
  });

  it("falls back to <main> for form-less SPAs and synthesizes keys for unkeyed inputs", () => {
    const doc = domOf(`
      <nav><input type="search" aria-label="Filter"></nav>
      <main>
        <div><label>First Name <input type="text"></label></div>
        <div><label>Last Name <input type="text"></label></div>
        <div><label>Why Acme? <textarea></textarea></label></div>
      </main>
    `);

    const form = extract(doc, GENERIC_BOARD_LAYOUT);
    expect(form).not.toBeNull();
    expect(form?.fields.map(({ field }) => [field.key, field.label])).toEqual([
      ["generic:first_name", "First Name"],
      ["generic:last_name", "Last Name"],
      ["generic:why_acme", "Why Acme?"],
    ]);
  });

  it("returns null on a job description or standalone login page", () => {
    const description = domOf("<main><h1>Staff Engineer</h1><p>Apply now</p></main>");
    expect(extract(description, GENERIC_BOARD_LAYOUT)).toBeNull();

    const login = domOf(`
      <main>
        <label for="u">Email</label><input id="u" type="email">
        <label for="p">Password</label><input id="p" type="password">
        <label for="r"><input id="r" type="checkbox">Remember me</label>
      </main>
    `);
    expect(extract(login, GENERIC_BOARD_LAYOUT)).toBeNull();

    const newsletter = domOf(`
      <form>
        <label for="topic">Topic</label><input id="topic" name="topic" type="text">
        <label for="opt"><input id="opt" type="checkbox">Subscribe</label>
      </form>
    `);
    expect(extract(newsletter, GENERIC_BOARD_LAYOUT)).toBeNull();
  });

  it("claims combobox listbox buttons once and keeps repeated text inputs distinct", () => {
    const doc = domOf(`
      <form>
        <label for="fn">First Name</label><input id="fn" name="firstName" type="text">
        <label for="country">Country</label>
        <button id="country" type="button" role="combobox" aria-haspopup="listbox">Select a country</button>
        <label for="s1">School 1</label><input id="s1" name="school" type="text">
        <label for="s2">School 2</label><input id="s2" name="school" type="text">
      </form>
    `);

    const form = extract(doc, GENERIC_BOARD_LAYOUT);
    expect(form).not.toBeNull();
    expect(form?.fields.map(({ field, widget }) => [field.key, widget.kind])).toEqual([
      ["firstName", "text"],
      ["country", "list_button"],
      ["school", "text"],
      ["school#2", "text"],
    ]);
  });

  it("reads Gem-style sibling span labels and groups nameless radio buttons", () => {
    const doc = domOf(`
      <main>
        <div class="form">
          <div class="field">
            <span>First name<span> *</span></span>
            <div class="input-wrap"><input type="text"></div>
          </div>
          <div class="field">
            <span>Resume<span> *</span></span>
            <div class="uploader"><input type="file" style="display: none;"></div>
          </div>
          <div class="field">
            <span>Why this role?<span> *</span></span>
            <div class="ta-wrap"><textarea></textarea></div>
          </div>
          <div class="field">
            <span>Are you authorized to work in the US?<span> *</span></span>
            <div class="radios">
              <div><input id="opt-yes" type="radio"><label for="opt-yes">Yes</label></div>
              <div><input id="opt-no" type="radio"><label for="opt-no">No</label></div>
            </div>
          </div>
        </div>
      </main>
    `);

    const form = extract(doc, layoutForSource("gem"));
    expect(form).not.toBeNull();
    expect(
      form?.fields.map(({ field, widget }) => ({
        key: field.key,
        label: field.label,
        kind: field.kind,
        required: field.required,
        widget: widget.kind,
        options:
          field.options?.mode === "static"
            ? field.options.options.map((option) => option.label)
            : null,
      })),
    ).toEqual([
      {
        key: "generic:first_name",
        label: "First name",
        kind: "text",
        required: true,
        widget: "text",
        options: null,
      },
      {
        key: "generic:resume",
        label: "Resume",
        kind: "file",
        required: true,
        widget: "file",
        options: null,
      },
      {
        key: "generic:why_this_role",
        label: "Why this role?",
        kind: "textarea",
        required: true,
        widget: "textarea",
        options: null,
      },
      {
        key: "generic:are_you_authorized_to_work_in_the_us",
        label: "Are you authorized to work in the US?",
        kind: "single_choice",
        required: true,
        widget: "radio_group",
        options: ["Yes", "No"],
      },
    ]);
  });
});
