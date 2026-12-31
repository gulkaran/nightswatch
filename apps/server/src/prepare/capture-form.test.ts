import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type FormField, FormFieldSchema, SourceIdSchema } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { captureFormSchema, hasFormApi } from "./capture-form.js";

const TESTDATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "testdata");

/** Real ATS responses saved from public endpoints. */
function readTestdata(name: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(TESTDATA, name), "utf8"));
}

function routeFetch(routes: Record<string, unknown>, requested: string[] = []): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requested.push(url);
    if (!(url in routes)) {
      return new Response("Not Found", { status: 404 });
    }
    return new Response(JSON.stringify(routes[url]), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
}

function byKey(fields: readonly FormField[], key: string): FormField {
  const field = fields.find((entry) => entry.key === key);
  if (!field) {
    throw new Error(`No field ${key} in ${fields.map((entry) => entry.key).join(", ")}`);
  }
  return field;
}

function optionIds(field: FormField): string[] {
  return field.options?.mode === "static" ? field.options.options.map((option) => option.id) : [];
}

describe("captureFormSchema", () => {
  it("reads every Greenhouse question with platform ids, conditional follow-ups included", async () => {
    const captured = await captureFormSchema(
      { source: "greenhouse", boardToken: "robinhood", externalId: "7776330" },
      {
        fetchImpl: routeFetch({
          "https://boards-api.greenhouse.io/v1/boards/robinhood/jobs/7776330?questions=true":
            readTestdata("greenhouse-robinhood-7776330.json"),
        }),
      },
    );

    expect(captured.source).toBe("api");
    for (const field of captured.fields) {
      expect(FormFieldSchema.parse(field)).toEqual(field);
      expect(field.source).toBe("api");
    }
    const keys = captured.fields.map((field) => field.key);
    expect(new Set(keys).size).toBe(keys.length);
    // Hidden coordinates are set by the page, never answered.
    expect(keys).not.toContain("latitude");

    expect(byKey(captured.fields, "phone")).toMatchObject({ kind: "phone", required: true });
    expect(byKey(captured.fields, "resume")).toMatchObject({ kind: "file", required: true });
    // Pasting the resume is an alternative to uploading it, so it isn't required on its own.
    expect(byKey(captured.fields, "resume_text")).toMatchObject({
      kind: "textarea",
      required: false,
    });
    // The board renders the API's text Location as its geocoder typeahead, #candidate-location.
    expect(byKey(captured.fields, "candidate-location")).toMatchObject({
      label: "Location",
      kind: "single_choice",
      required: true,
      options: { mode: "search" },
    });
    expect(keys).not.toContain("location");

    const employment = byKey(captured.fields, "question_65173353");
    expect(employment.kind).toBe("single_choice");
    expect(employment.options).toMatchObject({
      mode: "static",
      options: expect.arrayContaining([
        { id: "672526805", label: "I have never worked at Robinhood" },
      ]),
    });
    // Yes/No values arrive as numbers and are kept as the platform's tokens.
    expect(optionIds(byKey(captured.fields, "question_65173355"))).toEqual(["1", "0"]);
    // "If you answered Yes above..." follow-ups are captured like any other field.
    expect(byKey(captured.fields, "question_65173360")).toMatchObject({
      kind: "text",
      required: false,
      label:
        'If you answered "Yes" to the above question, please provide additional information here:',
    });
    expect(byKey(captured.fields, "question_65173362").required).toBe(false);

    // The demographic survey keys on its numeric question id.
    const race = byKey(captured.fields, "1258");
    expect(race).toMatchObject({ kind: "single_choice", label: "What is your race or ethnicity?" });
    expect(optionIds(race)).toContain("7063");
  });

  it("adds Greenhouse education fields from the board's degree and discipline lists", async () => {
    const requested: string[] = [];
    const captured = await captureFormSchema(
      { source: "greenhouse", boardToken: "discord", externalId: "8942144002" },
      {
        fetchImpl: routeFetch(
          {
            "https://boards-api.greenhouse.io/v1/boards/discord/jobs/8942144002?questions=true":
              readTestdata("greenhouse-discord-8942144002.json"),
            "https://boards-api.greenhouse.io/v1/boards/discord/education/degrees": readTestdata(
              "greenhouse-discord-degrees.json",
            ),
            "https://boards-api.greenhouse.io/v1/boards/discord/education/disciplines":
              readTestdata("greenhouse-discord-disciplines.json"),
          },
          requested,
        ),
      },
    );

    const school = captured.fields.find((field) => field.label === "School");
    const degree = captured.fields.find((field) => field.label === "Degree");
    const discipline = captured.fields.find((field) => field.label === "Discipline");
    // The posting marks education optional.
    expect(school).toMatchObject({
      kind: "single_choice",
      required: false,
      options: { mode: "search" },
    });
    expect(degree?.options).toMatchObject({
      mode: "static",
      options: expect.arrayContaining([{ id: "4331007002", label: "Bachelor's Degree" }]),
    });
    expect(optionIds(discipline as FormField)).toHaveLength(72);
    expect(school?.key).toBe("school--0");
    expect(degree?.key).toBe("degree--0");
    expect(discipline?.key).toBe("discipline--0");
    expect(requested).toHaveLength(3);
  });

  describe("Greenhouse employment", () => {
    const COINBASE_JOB =
      "https://boards-api.greenhouse.io/v1/boards/coinbase/jobs/8401028?questions=true";
    const coinbaseJob = readTestdata("greenhouse-coinbase-8401028.json") as Record<string, unknown>;

    async function captureCoinbase(job: Record<string, unknown>): Promise<FormField[]> {
      const captured = await captureFormSchema(
        { source: "greenhouse", boardToken: "coinbase", externalId: "8401028" },
        {
          fetchImpl: routeFetch({
            [COINBASE_JOB]: job,
            "https://boards-api.greenhouse.io/v1/boards/coinbase/education/degrees": { items: [] },
            "https://boards-api.greenhouse.io/v1/boards/coinbase/education/disciplines": {
              items: [],
            },
          }),
        },
      );
      return captured.fields;
    }

    /** Label, kind, and required for the Employment section and the education field after it. */
    function employmentSection(fields: readonly FormField[]) {
      const start = fields.findIndex((field) => field.label === "Company name");
      return fields
        .slice(start, start + 8)
        .map((field) => [field.label, field.kind, field.required, field.source]);
    }

    it("adds the Employment section before education", async () => {
      const fields = await captureCoinbase(coinbaseJob);

      for (const field of fields) {
        expect(FormFieldSchema.parse(field)).toEqual(field);
      }
      // A current role has no end date, so End date stays optional.
      expect(employmentSection(fields)).toEqual([
        ["Company name", "text", true, "api"],
        ["Title", "text", true, "api"],
        ["Start date month", "single_choice", true, "api"],
        ["Start date year", "text", true, "api"],
        ["End date month", "single_choice", false, "api"],
        ["End date year", "text", false, "api"],
        ["Current role", "boolean", false, "api"],
        ["School", "single_choice", true, "api"],
      ]);
      for (const label of ["Start date month", "End date month"]) {
        const month = fields.find((field) => field.label === label) as FormField;
        expect(month.options).toEqual({
          mode: "static",
          options: [
            { id: "1", label: "January" },
            { id: "2", label: "February" },
            { id: "3", label: "March" },
            { id: "4", label: "April" },
            { id: "5", label: "May" },
            { id: "6", label: "June" },
            { id: "7", label: "July" },
            { id: "8", label: "August" },
            { id: "9", label: "September" },
            { id: "10", label: "October" },
            { id: "11", label: "November" },
            { id: "12", label: "December" },
          ],
        });
      }
    });

    it("marks no employment field required when the posting makes it optional", async () => {
      const fields = await captureCoinbase({ ...coinbaseJob, employment: "employment_optional" });

      expect(employmentSection(fields).slice(0, 7)).toEqual([
        ["Company name", "text", false, "api"],
        ["Title", "text", false, "api"],
        ["Start date month", "single_choice", false, "api"],
        ["Start date year", "text", false, "api"],
        ["End date month", "single_choice", false, "api"],
        ["End date year", "text", false, "api"],
        ["Current role", "boolean", false, "api"],
      ]);
    });

    it("adds no employment fields when the posting doesn't ask", async () => {
      const { employment: _, ...withoutEmployment } = coinbaseJob;
      const labels = (await captureCoinbase(withoutEmployment)).map((field) => field.label);

      expect(labels).toContain("School");
      for (const label of ["Company name", "Title", "Start date month", "Current role"]) {
        expect(labels).not.toContain(label);
      }
    });
  });

  it("reads the Ashby application form and its surveys", async () => {
    const captured = await captureFormSchema(
      { source: "ashby", boardToken: "openai", externalId: "240d459b-696d-43eb-8497-fab3e56ecd9b" },
      {
        fetchImpl: routeFetch({
          "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting": readTestdata(
            "ashby-openai-240d459b.json",
          ),
        }),
      },
    );

    expect(captured.source).toBe("api");
    expect(byKey(captured.fields, "_systemfield_name")).toMatchObject({
      kind: "text",
      label: "Name",
    });
    expect(byKey(captured.fields, "_systemfield_resume")).toMatchObject({
      kind: "file",
      required: true,
    });
    expect(byKey(captured.fields, "phone").kind).toBe("phone");
    const authorization = byKey(captured.fields, "question_10174617004");
    expect(authorization.kind).toBe("single_choice");
    expect(optionIds(authorization)).toEqual(["32770986004", "32770985004", "32770984004"]);
    expect(byKey(captured.fields, "question_10174616004[]").kind).toBe("multi_choice");
    expect(byKey(captured.fields, "question_10174619004").kind).toBe("boolean");
    // The veteran survey comes from surveyForms.
    expect(byKey(captured.fields, "e12ab27d-8b91-4297-9f6b-1de415c76ba7").label).toBe(
      "Veteran Status",
    );
  });

  it("reads the Workable form, skipping repeatable groups", async () => {
    const captured = await captureFormSchema(
      { source: "workable", boardToken: "huggingface", externalId: "19A136F8E2" },
      {
        fetchImpl: routeFetch({
          "https://apply.workable.com/api/v1/jobs/19A136F8E2/form": readTestdata(
            "workable-huggingface-19A136F8E2.json",
          ),
        }),
      },
    );

    const keys = captured.fields.map((field) => field.key);
    expect(keys).toEqual(expect.arrayContaining(["firstname", "email", "resume", "QA_11844065"]));
    expect(keys).not.toContain("education");
    expect(byKey(captured.fields, "phone").kind).toBe("phone");
    expect(byKey(captured.fields, "QA_11844067")).toMatchObject({
      kind: "textarea",
      required: true,
    });
    expect(byKey(captured.fields, "CA_10627").options).toMatchObject({
      mode: "static",
      options: expect.arrayContaining([{ id: "139527", label: "Available immediately" }]),
    });
  });

  it("captures only boards with form APIs", () => {
    expect(SourceIdSchema.options.filter(hasFormApi).sort()).toEqual([
      "ashby",
      "greenhouse",
      "workable",
    ]);
  });

  it("captures Greenhouse question HTML descriptions as plain-text helpText and omits blank ones", async () => {
    const longDescription = `<p>${"a".repeat(2500)}</p>`;
    const captured = await captureFormSchema(
      { source: "greenhouse", boardToken: "axon", externalId: "8242783003" },
      {
        fetchImpl: routeFetch({
          "https://boards-api.greenhouse.io/v1/boards/axon/jobs/8242783003?questions=true": {
            questions: [
              {
                label: "Have you ever been employed by Axon?",
                description:
                  '<p>(<em>Note: Contractors &amp; interns count.)&nbsp;</em></p><div id="extra"></div>',
                required: true,
                fields: [
                  {
                    name: "question_35781727003",
                    type: "multi_value_single_select",
                    values: [
                      { label: "Yes", value: 1 },
                      { label: "No", value: 0 },
                    ],
                  },
                ],
              },
              {
                label: "Why Axon?",
                description: "   <div>  </div> ",
                required: false,
                fields: [{ name: "question_blank_desc", type: "textarea", values: [] }],
              },
              {
                label: "Additional details",
                description: longDescription,
                required: false,
                fields: [{ name: "question_long_desc", type: "input_text", values: [] }],
              },
            ],
            compliance: [],
            location_questions: [],
          },
        }),
      },
    );

    for (const field of captured.fields) {
      expect(FormFieldSchema.parse(field)).toEqual(field);
    }
    expect(byKey(captured.fields, "question_35781727003").helpText).toBe(
      "(Note: Contractors & interns count.)",
    );
    const blankField = byKey(captured.fields, "question_blank_desc");
    expect("helpText" in blankField).toBe(false);
    const longField = byKey(captured.fields, "question_long_desc");
    expect(longField.helpText).toHaveLength(2000);
  });
});
