import type { FormField } from "@nightswatch/shared";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  BOARD_LAYOUTS,
  GENERIC_BOARD_LAYOUT,
  type PageField,
  extract,
  reconcile,
} from "../src/index.js";
import { type FixtureName, fieldByKey, loadPage, storedSchema } from "./page.js";

function pageFields(name: FixtureName, edit?: (doc: Document) => void): PageField[] {
  const doc = loadPage(name).window.document;
  edit?.(doc);
  const layout = BOARD_LAYOUTS[name];
  const form = layout ? extract(doc, layout) : null;
  if (!form) {
    throw new Error(`${name} rendered no form`);
  }
  return form.fields;
}

function withRequired(schema: FormField[], key: string, required: boolean): FormField[] {
  return schema.map((field) => (field.key === key ? { ...field, required } : field));
}

describe("reconcile against the schema Prepare stored from the ATS API", () => {
  it("lets the Greenhouse page decide which fields exist", () => {
    const stored = storedSchema("greenhouse");
    const result = reconcile(stored, pageFields("greenhouse"));
    const school = fieldByKey(stored, stored.find((field) => field.label === "School")?.key ?? "");
    const degree = fieldByKey(stored, stored.find((field) => field.label === "Degree")?.key ?? "");

    // Paired by platform key, then by label where the API has no key (education).
    const paired = result.fields.filter((entry) => !entry.gap);
    expect(paired.map((entry) => entry.field.key)).toEqual(
      expect.arrayContaining([
        "first_name",
        "phone",
        "question_39233361002",
        school.key,
        degree.key,
      ]),
    );
    const degreeEntry = result.fields.find((entry) => entry.field.key === degree.key);
    expect(degreeEntry?.page.field.key).toBe("degree--0");
    // The stored options carry the platform's ids; the closed combobox showed none.
    expect(degreeEntry?.field.options).toEqual(degree.options);

    // Prepare captures the API's Location as the page's typeahead, so the two pair by key.
    expect(paired.map((entry) => entry.field.key)).toContain("candidate-location");
    expect(result.fields.filter((entry) => entry.gap).map((entry) => entry.field.key)).toEqual([
      "gdpr_demographic_data_consent_given",
    ]);
    expect(result.absent.map((field) => field.key)).toEqual(["resume_text", "cover_letter_text"]);
  });

  it("requires a field when either the API or the page does", () => {
    const stored = withRequired(
      withRequired(storedSchema("greenhouse"), "first_name", false),
      "question_39233358002",
      true,
    );
    const result = reconcile(stored, pageFields("greenhouse"));
    const required = (key: string) =>
      result.fields.find((entry) => entry.field.key === key)?.field.required;
    // The page marks First Name required; the API marks LinkedIn required.
    expect(required("first_name")).toBe(true);
    expect(required("question_39233358002")).toBe(true);
    expect(required("question_39233359002")).toBe(false);
  });

  it("pairs Ashby's API phone field directly with its plain text input and turns truly incompatible widgets into gaps", () => {
    const result = reconcile(storedSchema("ashby"), pageFields("ashby"));
    const phone = result.fields.find((entry) => entry.field.key === "phone");
    expect(phone?.gap).toBe(false);
    expect(phone?.field).toMatchObject({ kind: "phone", source: "api" });
    expect(result.absent.some((field) => field.key === "phone")).toBe(false);

    const incompatible = reconcile(
      storedSchema("ashby").map((field) =>
        field.key === "_systemfield_name"
          ? { ...field, kind: "date" as const, options: null }
          : field,
      ),
      pageFields("ashby"),
    );
    const name = incompatible.fields.find((entry) => entry.field.key === "_systemfield_name");
    expect(name?.gap).toBe(true);
    expect(name?.field).toMatchObject({ kind: "text", source: "page" });
  });

  it("pairs Workable's boolean questions with the YES and NO radios that render them", () => {
    const result = reconcile(storedSchema("workable"), pageFields("workable"));
    const eligible = result.fields.find((entry) => entry.field.key === "CA_10628");
    expect(eligible?.gap).toBe(false);
    expect(eligible?.field.kind).toBe("boolean");
    expect(eligible?.page.widget.kind).toBe("radio_group");
    expect(result.fields.filter((entry) => entry.gap)).toEqual([]);
  });

  it("pairs by label only when the label is unique on both sides", () => {
    const stored = storedSchema("greenhouse");
    const pageWithTwoSchools = pageFields("greenhouse", (doc) => {
      // A second education row, as "Add another" renders it.
      const row = doc.getElementById("school--0")?.closest(".select");
      const copy = row?.cloneNode(true) as Element;
      copy.querySelector("input")?.setAttribute("id", "school--1");
      copy.querySelector("label")?.setAttribute("for", "school--1");
      copy.querySelector("label")?.setAttribute("id", "school--1-label");
      copy.querySelector("input")?.setAttribute("aria-labelledby", "school--1-label");
      row?.after(copy);
    });
    const ambiguousPage = reconcile(stored, pageWithTwoSchools);
    const pageSchools = ambiguousPage.fields.filter((entry) => entry.page.field.label === "School");
    expect(pageSchools.map((entry) => [entry.field.key, entry.gap])).toEqual([
      ["school--0", true],
      ["school--1", true],
    ]);
    expect(ambiguousPage.absent.map((field) => field.label)).toContain("School");

    const storedSchool = stored.find((field) => field.label === "School");
    if (!storedSchool) {
      throw new Error("Expected a School field in the stored Greenhouse schema");
    }
    const storedWithTwoSchools = [...stored, { ...storedSchool, key: `${storedSchool.key}_2` }];
    const ambiguousStored = reconcile(storedWithTwoSchools, pageFields("greenhouse"));
    const singlePageSchool = ambiguousStored.fields.find(
      (entry) => entry.page.field.key === "school--0",
    );
    expect(singlePageSchool?.gap).toBe(true);
    expect(ambiguousStored.absent.filter((field) => field.label === "School")).toHaveLength(2);
  });

  it("pairs standard profile and resume fields across common wording aliases", () => {
    const doc = new JSDOM(
      `<form>
        <label for="fn">Legal First Name</label><input id="fn" name="fn" type="text">
        <label for="em">Email Address</label><input id="em" name="em" type="email">
        <label for="li">LinkedIn URL</label><input id="li" name="li" type="text">
        <label for="res">Upload Resume (PDF, DOCX)</label><input id="res" name="res" type="file">
        <label for="cl">Cover Letter</label><input id="cl" name="cl" type="file">
      </form>`,
      { url: "https://jobs.gem.com/acme/eng-123/apply" },
    ).window.document;
    const form = extract(doc, GENERIC_BOARD_LAYOUT);
    if (!form) throw new Error("Expected generic form");

    const stored: FormField[] = [
      {
        key: "p-fn",
        label: "First name",
        kind: "text",
        required: true,
        source: "profile",
        options: null,
      },
      {
        key: "p-em",
        label: "Email",
        kind: "text",
        required: true,
        source: "profile",
        options: null,
      },
      {
        key: "p-li",
        label: "LinkedIn profile",
        kind: "text",
        required: false,
        source: "profile",
        options: null,
      },
      {
        key: "p-res",
        label: "Resume/CV",
        kind: "file",
        required: true,
        source: "profile",
        options: null,
      },
    ];

    // Recorded layouts keep aliases off by default so gap-review behavior never changes.
    const strict = reconcile(stored, form.fields);
    expect(strict.fields.every((entry) => entry.gap)).toBe(true);

    const result = reconcile(stored, form.fields, { aliases: true });
    const byPageKey = Object.fromEntries(
      result.fields.map((entry) => [
        entry.page.field.key,
        { key: entry.field.key, gap: entry.gap },
      ]),
    );
    expect(byPageKey).toEqual({
      fn: { key: "p-fn", gap: false },
      em: { key: "p-em", gap: false },
      li: { key: "p-li", gap: false },
      res: { key: "p-res", gap: false },
      cl: { key: "cl", gap: true },
    });
  });

  it("never aliases scoped timeline keys onto Step 1 or other section/index fields", () => {
    const doc = new JSDOM(
      `<div class="beautiful-timeline">
        <div class="beautiful-timeline__column beautiful-timeline__column--left">
          <div class="timeline-card">Existing Role</div>
        </div>
        <div class="beautiful-timeline__column beautiful-timeline__column--right"></div>
        <timeline-form-inline>
          <div class="standard-apply-flow-timeline-form">
            <div class="timeline-form-content">
              <form novalidate="">
                <label for="edu-school">School</label>
                <input id="edu-school" name="educationalEstablishment" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                <label for="edu-start-m">Start Date Month</label>
                <input id="edu-start-m" name="startDate" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                <label for="edu-city">City</label>
                <input id="edu-city" name="city" type="text">
                <button type="submit">Add Education</button>
              </form>
            </div>
          </div>
        </timeline-form-inline>
      </div>`,
      {
        url: "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/3",
      },
    ).window.document;

    const form = extract(doc, GENERIC_BOARD_LAYOUT);
    if (!form) throw new Error("Expected education subform");

    const stored: FormField[] = [
      {
        key: "city",
        label: "City",
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      },
      {
        key: "profile:location",
        label: "Location",
        kind: "text",
        required: false,
        source: "profile",
        options: null,
      },
      {
        key: "timelineExperience-0--startDate",
        label: "Start Date Month",
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      },
      {
        key: "timelineEducation-1--startDate",
        label: "Start Date Month",
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      },
    ];

    const result = reconcile(stored, form.fields, { aliases: true });
    const cityEntry = result.fields.find((entry) => entry.page.field.label === "City");
    const startEntry = result.fields.find((entry) => entry.page.field.label === "Start Date Month");

    expect(cityEntry?.page.field.key).toBe("timelineEducation-0--city");
    expect(cityEntry?.field.key).toBe("timelineEducation-0--city");
    expect(cityEntry?.gap).toBe(true);

    expect(startEntry?.page.field.key).toBe("timelineEducation-0--startDate");
    expect(startEntry?.field.key).toBe("timelineEducation-0--startDate");
    expect(startEntry?.gap).toBe(true);

    const directCityInput = doc.querySelector<HTMLInputElement>("#edu-city");
    const directStartInput = doc.querySelector<HTMLInputElement>("#edu-start-m");
    if (!directCityInput || !directStartInput) throw new Error("Missing inputs");
    const directResult = reconcile(
      stored,
      [
        {
          field: {
            key: "timelineEducation-0--city",
            label: "City",
            kind: "text",
            required: false,
            source: "page",
            options: null,
          },
          widget: { kind: "text", input: directCityInput },
        },
        {
          field: {
            key: "timelineEducation-0--startDate",
            label: "Start Date Month",
            kind: "single_choice",
            required: true,
            source: "page",
            options: { mode: "search" },
          },
          widget: { kind: "combobox", input: directStartInput },
        },
      ],
      { aliases: true },
    );
    expect(directResult.fields.map((entry) => [entry.field.key, entry.gap])).toEqual([
      ["timelineEducation-0--city", true],
      ["timelineEducation-0--startDate", true],
    ]);
  });
});
