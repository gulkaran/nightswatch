import { readFileSync } from "node:fs";
import type { AnswerValue, FieldAnswer, FormField } from "@nightswatch/shared";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  type Actuator,
  BOARD_LAYOUTS,
  type BoardLayout,
  type DraftGaps,
  type PlannedField,
  check,
  domActuator,
  extract,
  fill,
} from "../src/index.js";
import { FAST, reported } from "./page.js";

// A constructed page, not a saved one: see the note at the top of the fixture.
const APPLY_URL =
  "https://rbc.wd3.myworkdayjobs.com/en-US/RBCGLOBAL1/job/TORONTO-Ontario-Canada/Full-Stack-Developer_R-0000193354-1/apply/applyManually";
const WORKDAY = BOARD_LAYOUTS.workday as BoardLayout;
const RESUME = {
  name: "Ada-Lovelace-Resume.pdf",
  type: "application/pdf",
  bytes: new Uint8Array([37, 80, 68, 70]),
};

function loadWorkday(): JSDOM {
  const html = readFileSync(new URL("./fixtures/workday-constructed-apply.html", import.meta.url));
  return new JSDOM(html.toString(), { url: APPLY_URL, runScripts: "dangerously" });
}

function nextStep(dom: JSDOM): void {
  const next = dom.window.document.querySelector<HTMLElement>(
    '[data-automation-id="pageFooterNextButton"]',
  );
  next?.click();
}

/** Prepare's standard profile set for an assisted board, as stored for a Workday posting. */
function profileField(label: string, kind: "text" | "file"): FormField {
  return { key: `profile-${label}`, label, required: true, source: "profile", kind, options: null };
}

const ready = (value: AnswerValue): FieldAnswer => ({ status: "ready", value, origin: "profile" });

const PROFILE: PlannedField[] = [
  { field: profileField("First name", "text"), answer: ready({ kind: "text", text: "Ada" }) },
  { field: profileField("Last name", "text"), answer: ready({ kind: "text", text: "Lovelace" }) },
  {
    field: profileField("Resume/CV", "file"),
    answer: ready({ kind: "file", asset: "tailored_resume" }),
  },
];

/** Drafted answers for the questions Prepare never saw, by the page's own keys. */
const DRAFTS: Record<string, AnswerValue> = {
  "source--source": { kind: "search_choice", query: "LinkedIn", accept: ["LinkedIn Jobs"] },
  candidateIsPreviousWorker: { kind: "choice", optionIds: ["false"] },
  "country--country": { kind: "choice", optionIds: ["Canada"] },
  "address--city": { kind: "text", text: "Toronto" },
  "phoneNumber--phoneType": { kind: "choice", optionIds: ["Mobile"] },
  "phoneNumber--phoneNumber": { kind: "text", text: "4165550134" },
};

const draft: DraftGaps = async (gaps) =>
  gaps.flatMap((gap) => {
    const value = DRAFTS[gap.key];
    return value ? [{ key: gap.key, answer: { status: "ready", value, origin: "ai" } }] : [];
  });

function fileActuator(dom: JSDOM): Actuator {
  return {
    ...domActuator(),
    async setFiles(el, file) {
      const files = [new dom.window.File([file.bytes], file.name, { type: file.type })];
      Object.defineProperty(el, "files", { configurable: true, get: () => files });
      el.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    },
  };
}

function text(dom: JSDOM, selector: string): string {
  return dom.window.document.querySelector(selector)?.textContent?.trim() ?? "";
}

describe("Workday's apply flow", () => {
  it("reads only the step on screen, with its dropdowns and prompt as choices", () => {
    const dom = loadWorkday();
    const form = extract(dom.window.document, WORKDAY);

    expect(
      form?.fields.map(({ field, widget }) => [
        field.key,
        field.label,
        widget.kind,
        field.required,
      ]),
    ).toEqual([
      ["source--source", "How Did You Hear About Us?", "prompt", true],
      ["candidateIsPreviousWorker", "Have you previously worked for RBC?", "radio_group", true],
      ["country--country", "Country", "list_button", true],
      ["name--legalName--firstName", "First Name", "text", true],
      ["name--legalName--lastName", "Last Name", "text", true],
      ["address--city", "City", "text", true],
      ["phoneNumber--phoneType", "Phone Device Type", "list_button", true],
      ["phoneNumber--phoneNumber", "Phone Number", "text", true],
    ]);
  });

  it("never reads the sign-in step as an application", () => {
    const dom = new JSDOM(
      `<div data-automation-id="applyFlowPage"><div data-automation-id="signInContent">
        <label for="input-1">Email Address*</label><input id="input-1" type="text">
        <label for="input-2">Password*</label><input id="input-2" type="password">
      </div></div>`,
      { url: APPLY_URL },
    );

    expect(extract(dom.window.document, WORKDAY)).toBeNull();
  });

  it("fills profile answers and drafted ones through Workday's own widgets", async () => {
    const dom = loadWorkday();
    const doc = dom.window.document;

    const report = await fill({
      doc,
      layout: WORKDAY,
      fields: PROFILE,
      actuator: domActuator(),
      timing: FAST,
      draft,
    });

    expect(report?.fields.map((entry) => [entry.field.key, entry.status])).toEqual([
      ["source--source", "verified"],
      ["candidateIsPreviousWorker", "verified"],
      ["country--country", "verified"],
      ["profile-First name", "verified"],
      ["profile-Last name", "verified"],
      ["address--city", "verified"],
      ["phoneNumber--phoneType", "verified"],
      ["phoneNumber--phoneNumber", "verified"],
      ["profile-Resume/CV", "missing"],
    ]);
    expect(text(dom, '[data-automation-id="selectedItem"]')).toBe("LinkedIn Jobs");
    expect(text(dom, "#country--country")).toBe("Canada");
    expect(text(dom, "#phoneNumber--phoneType")).toBe("Mobile");
    expect(doc.querySelector<HTMLInputElement>("#previousWorker-no")?.checked).toBe(true);
    expect(doc.querySelector<HTMLInputElement>("#name--legalName--firstName")?.value).toBe("Ada");
  });

  it("leaves a dropdown alone and says so when no option is the answer", async () => {
    const dom = loadWorkday();
    // Stored from an earlier list that offered Narnia.
    const country: FormField = {
      key: "country--country",
      label: "Country",
      required: true,
      source: "page",
      kind: "single_choice",
      options: { mode: "static", options: [{ id: "Narnia", label: "Narnia" }] },
    };
    const report = await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: [
        ...PROFILE,
        { field: country, answer: ready({ kind: "choice", optionIds: ["Narnia"] }) },
      ],
      actuator: domActuator(),
      timing: FAST,
    });

    expect(reported(report, "country--country")).toMatchObject({
      status: "unresolved",
      observed: null,
      detail: 'The page offers no option "Narnia"',
    });
    expect(text(dom, "#country--country")).toBe("Select One");
  });

  it("never counts a search typed into a prompt but not picked", () => {
    const dom = loadWorkday();
    const input = dom.window.document.querySelector<HTMLInputElement>("#source--source");
    if (input) {
      input.value = "LinkedIn Jobs";
    }

    const report = check({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: [
        ...PROFILE,
        {
          field: {
            key: "source--source",
            label: "How Did You Hear About Us?",
            required: true,
            source: "page",
            kind: "single_choice",
            options: { mode: "search" },
          },
          answer: ready(DRAFTS["source--source"] as AnswerValue),
        },
      ],
    });

    expect(reported(report, "source--source")).toMatchObject({
      status: "mismatch",
      observed: null,
    });
  });

  it("drafts a Yes/No dropdown with the options it lists once opened, and picks one by id", async () => {
    const dom = loadWorkday();
    nextStep(dom);
    nextStep(dom);
    const asked: FormField[] = [];

    const report = await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: PROFILE,
      actuator: domActuator(),
      timing: FAST,
      draft: async (gaps) => {
        asked.push(...gaps);
        return [
          {
            key: "primaryQuestionnaire--q3",
            answer: ready({ kind: "choice", optionIds: ["No"] }),
          },
        ];
      },
    });

    const yesNo = {
      mode: "static",
      options: [
        { id: "Yes", label: "Yes" },
        { id: "No", label: "No" },
      ],
    };
    expect(asked.filter((field) => field.kind === "single_choice")).toEqual([
      expect.objectContaining({ key: "primaryQuestionnaire--q1", options: yesNo }),
      expect.objectContaining({ key: "primaryQuestionnaire--q3", options: yesNo }),
    ]);
    expect(reported(report, "primaryQuestionnaire--q3")).toMatchObject({
      status: "verified",
      observed: { kind: "choice", optionIds: ["No"] },
    });
    expect(text(dom, "#primaryQuestionnaire--q3")).toBe("No");
    expect(text(dom, "#primaryQuestionnaire--q1")).toBe("Select One");
    expect(dom.window.document.querySelector('[role="listbox"]')).toBeNull();
  });

  it("attaches the tailored resume on the next step, in the Resume/CV section", async () => {
    const dom = loadWorkday();
    nextStep(dom);

    const report = await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: PROFILE,
      actuator: fileActuator(dom),
      timing: FAST,
      files: { tailored_resume: RESUME },
    });

    expect(reported(report, "profile-Resume/CV")).toMatchObject({
      status: "verified",
      observed: { kind: "file", asset: "tailored_resume" },
    });
    expect(text(dom, '[data-automation-id="file-upload-successful"]')).toBe(
      "Ada-Lovelace-Resume.pdf Successfully Uploaded",
    );
    expect(reported(report, "socialNetworkAccounts--linkedInAccount")).toMatchObject({
      field: { label: "LinkedIn", required: false },
      status: "unresolved",
    });
  });
});

function loadRealWorkday(): JSDOM {
  const html = readFileSync(new URL("./fixtures/workday-homedepot-apply.html", import.meta.url));
  return new JSDOM(html.toString(), {
    url: "https://homedepot.wd5.myworkdayjobs.com/en-US/CareerDepot/job/GEORGIA---VIRTUAL---GA01/Software-Engineer-II---Backend--Remote-_Req197124/apply/autofillWithResume",
    runScripts: "dangerously",
  });
}

describe("Workday live Canvas Kit DOM extraction and uploads", () => {
  it("extracts and verifies the Autofill with Resume uploader after Workday removes its file input", async () => {
    const dom = loadRealWorkday();
    const form = extract(dom.window.document, WORKDAY);

    expect(form?.fields.map(({ field, widget }) => [field.key, field.label, widget.kind])).toEqual([
      ["resumeUpload", "Resume", "file"],
    ]);

    const report = await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: PROFILE,
      actuator: fileActuator(dom),
      timing: FAST,
      files: { tailored_resume: RESUME },
      draft: async (gaps) =>
        gaps
          .filter((gap) => gap.kind === "file")
          .map((gap) => ({
            key: gap.key,
            answer: ready({ kind: "file", asset: "tailored_resume" }),
          })),
    });

    expect(dom.window.document.querySelectorAll('input[type="file"]').length).toBe(0);
    expect(reported(report, "resumeUpload")).toMatchObject({
      status: "verified",
      observed: { kind: "file", asset: "tailored_resume" },
    });
  });

  it("keeps repeated Work Experience cards and URLs distinct, models date spinbuttons as dates, and reads existing Resume/CV uploads", async () => {
    const dom = loadRealWorkday();
    await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: PROFILE,
      actuator: fileActuator(dom),
      timing: FAST,
      files: { tailored_resume: RESUME },
      draft: async (gaps) =>
        gaps
          .filter((gap) => gap.kind === "file")
          .map((gap) => ({
            key: gap.key,
            answer: ready({ kind: "file", asset: "tailored_resume" }),
          })),
    });
    nextStep(dom);
    nextStep(dom);

    const form = extract(dom.window.document, WORKDAY);
    const byKey = new Map(form?.fields.map((entry) => [entry.field.key, entry]));

    expect(byKey.get("workExperience-11--jobTitle")?.field).toMatchObject({
      label: "Job Title",
      kind: "text",
      required: true,
    });
    expect(byKey.get("workExperience-12--jobTitle")?.field).toMatchObject({
      label: "Job Title",
      kind: "text",
      required: true,
    });
    expect(byKey.get("workExperience-11--currentlyWorkHere")?.field).toMatchObject({
      label: "I currently work here",
      kind: "boolean",
    });
    expect(byKey.get("workExperience-12--currentlyWorkHere")?.field).toMatchObject({
      label: "I currently work here",
      kind: "boolean",
    });
    expect(byKey.get("workExperience-11--startDate")).toMatchObject({
      field: { label: "From", kind: "date", required: true },
      widget: { kind: "date_sections" },
    });
    expect(byKey.get("workExperience-11--endDate")).toMatchObject({
      field: { label: "To", kind: "date", required: true },
      widget: { kind: "date_sections" },
    });
    expect(
      form?.fields.some(({ field }) => field.label === "Month" || field.label === "Year"),
    ).toBe(false);
    expect(byKey.get("webAddress-9--url")?.field).toMatchObject({ label: "URL", kind: "text" });
    expect(byKey.get("webAddress-10--url")?.field).toMatchObject({ label: "URL", kind: "text" });
    expect(byKey.get("resumeAttachments--attachments")).toMatchObject({
      field: { label: "Resume/CV", kind: "file", required: true },
      widget: { kind: "file" },
    });

    const checked = check({
      doc: dom.window.document,
      layout: WORKDAY,
      files: { tailored_resume: RESUME },
      fields: [
        {
          field: (() => {
            const found = byKey.get("workExperience-11--startDate");
            if (!found) throw new Error("Missing workExperience-11--startDate");
            return found.field;
          })(),
          answer: ready({ kind: "date", iso: "2025-09-01" }),
        },
        {
          field: (() => {
            const found = byKey.get("resumeAttachments--attachments");
            if (!found) throw new Error("Missing resumeAttachments--attachments");
            return found.field;
          })(),
          answer: ready({ kind: "file", asset: "tailored_resume" }),
        },
      ],
    });
    expect(reported(checked, "workExperience-11--startDate")).toMatchObject({
      status: "verified",
      observed: { kind: "date", iso: "2025-09-01" },
    });
    expect(reported(checked, "resumeAttachments--attachments")).toMatchObject({
      status: "verified",
      observed: { kind: "file", asset: "tailored_resume" },
    });

    const startDate2 = byKey.get("workExperience-12--startDate");
    if (!startDate2) throw new Error("Missing workExperience-12--startDate");
    const filledDates = await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      actuator: domActuator(),
      timing: FAST,
      fields: [
        {
          field: startDate2.field,
          answer: ready({ kind: "date", iso: "2024-05-01" }),
        },
      ],
    });
    expect(reported(filledDates, "workExperience-12--startDate")).toMatchObject({
      status: "verified",
      observed: { kind: "date", iso: "2024-05-01" },
    });
    expect(
      dom.window.document.querySelector<HTMLInputElement>(
        "#workExperience-12--startDate-dateSectionMonth-input",
      )?.value,
    ).toBe("05");
    expect(
      dom.window.document.querySelector<HTMLInputElement>(
        "#workExperience-12--startDate-dateSectionYear-input",
      )?.value,
    ).toBe("2024");
  });

  it("extracts rich-text Application Questions instead of Select One Required and strips Select One from static options", async () => {
    const dom = loadRealWorkday();
    nextStep(dom);
    nextStep(dom);
    nextStep(dom);

    const asked: FormField[] = [];
    const report = await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: [],
      actuator: domActuator(),
      timing: FAST,
      draft: async (gaps) => {
        asked.push(...gaps);
        return [
          {
            key: "primaryQuestionnaire--1a9bef852e7a1030bd495bd25fdb0000",
            answer: ready({ kind: "choice", optionIds: ["Not Applicable"] }),
          },
          {
            key: "primaryQuestionnaire--1a9bef852e7a1030bd495d058fce0000",
            answer: ready({ kind: "choice", optionIds: ["E-mail"] }),
          },
          {
            key: "primaryQuestionnaire--1a9bef852e7a1030bd495d058fce0005",
            answer: ready({ kind: "choice", optionIds: ["Yes"] }),
          },
        ];
      },
    });

    const employment = asked.find(
      (f) => f.key === "primaryQuestionnaire--1a9bef852e7a1030bd495bd25fdb0000",
    );
    expect(employment?.label).toContain("previously been employed by The Home Depot");
    expect(employment?.required).toBe(true);
    expect(employment?.options).toEqual({
      mode: "static",
      options: [
        {
          id: "Current Associate with The Home Depot",
          label: "Current Associate with The Home Depot",
        },
        {
          id: "Current Associate with a subsidiary of The Home Depot",
          label: "Current Associate with a subsidiary of The Home Depot",
        },
        {
          id: "Former Associate of The Home Depot, or subsidiary",
          label: "Former Associate of The Home Depot, or subsidiary",
        },
        { id: "Not Applicable", label: "Not Applicable" },
      ],
    });

    const contact = asked.find(
      (f) => f.key === "primaryQuestionnaire--1a9bef852e7a1030bd495d058fce0000",
    );
    expect(contact?.label).toBe("Preferred Contact Method");
    expect(contact?.required).toBe(false);
    expect(contact?.options).toEqual({
      mode: "static",
      options: [
        { id: "E-mail", label: "E-mail" },
        { id: "Home Phone", label: "Home Phone" },
        { id: "Cell Phone", label: "Cell Phone" },
      ],
    });

    const auth = asked.find(
      (f) => f.key === "primaryQuestionnaire--1a9bef852e7a1030bd495d058fce0005",
    );
    expect(auth?.label).toContain("eligible to work in the United States");
    expect(auth?.required).toBe(true);

    expect(reported(report, "primaryQuestionnaire--1a9bef852e7a1030bd495bd25fdb0000").status).toBe(
      "verified",
    );
    expect(reported(report, "primaryQuestionnaire--1a9bef852e7a1030bd495d058fce0000").status).toBe(
      "verified",
    );
    expect(reported(report, "primaryQuestionnaire--1a9bef852e7a1030bd495d058fce0005").status).toBe(
      "verified",
    );

    const after = extract(dom.window.document, WORKDAY);
    const afterByKey = new Map(after?.fields.map((entry) => [entry.field.key, entry.field]));
    expect(
      afterByKey.get("primaryQuestionnaire--1a9bef852e7a1030bd495bd25fdb0000")?.label,
    ).toContain("previously been employed by The Home Depot");
    expect(
      afterByKey.get("primaryQuestionnaire--1a9bef852e7a1030bd495d058fce0005")?.label,
    ).toContain("eligible to work in the United States");
  });
});

describe("Workday phone national digits and multi-select prompts", () => {
  it("writes national digits into Phone Number beside Country Phone Code and picks LinkedIn despite other chips and duplicate matches", async () => {
    const dom = loadRealWorkday();
    nextStep(dom);

    const rect = (top: number) => ({
      x: 100,
      y: top,
      top,
      bottom: top + 36,
      left: 100,
      right: 360,
      width: 260,
      height: 36,
      toJSON: () => ({}),
    });
    const phoneTypeBtn = dom.window.document.getElementById("phoneNumber--phoneType");
    const regionBtn = dom.window.document.getElementById("address--countryRegion");
    const chipList = dom.window.document.querySelector(
      '[data-automation-id="formField-countryPhoneCode"] [data-automation-id="selectedItemList"]',
    );
    if (regionBtn) regionBtn.getBoundingClientRect = () => rect(100);
    if (phoneTypeBtn) phoneTypeBtn.getBoundingClientRect = () => rect(145);
    if (chipList) chipList.getBoundingClientRect = () => rect(190);

    const report = await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: [],
      actuator: domActuator(),
      timing: FAST,
      draft: async (gaps) =>
        gaps.flatMap((gap) => {
          if (gap.key === "source--source") {
            return [
              {
                key: gap.key,
                answer: ready({
                  kind: "search_choice",
                  query: "LinkedIn",
                  accept: ["LinkedIn", "LinkedIn Jobs"],
                  fallbackOptionLabel: "Other",
                }),
              },
            ];
          }
          if (gap.key === "address--countryRegion") {
            return [{ key: gap.key, answer: ready({ kind: "choice", optionIds: ["Ontario"] }) }];
          }
          if (gap.key === "phoneNumber--phoneType") {
            return [{ key: gap.key, answer: ready({ kind: "choice", optionIds: ["Mobile"] }) }];
          }
          if (gap.key === "phoneNumber--phoneNumber") {
            return [{ key: gap.key, answer: ready({ kind: "text", text: "+16475128096" }) }];
          }
          return [];
        }),
    });

    expect(
      dom.window.document.querySelector<HTMLInputElement>("#phoneNumber--phoneNumber")?.value,
    ).toBe("6475128096");
    expect(reported(report, "phoneNumber--phoneNumber")).toMatchObject({
      status: "verified",
      observed: { kind: "text", text: "6475128096" },
    });
    expect(reported(report, "address--countryRegion")).toMatchObject({
      status: "verified",
      observed: { kind: "choice", optionIds: ["Ontario"] },
    });
    expect(reported(report, "phoneNumber--phoneType")).toMatchObject({
      status: "verified",
      observed: { kind: "choice", optionIds: ["Mobile"] },
    });
    expect(reported(report, "source--source")).toMatchObject({
      status: "verified",
      observed: { kind: "search_choice", query: "LinkedIn", accept: ["LinkedIn"] },
    });
    expect(
      text(dom, '[data-automation-id="formField-source"] [data-automation-id="selectedItem"]'),
    ).toBe("LinkedIn");
  });

  it("handles Field of Study auto-commit on Enter and adds multiple skills into Type to Add Skills", async () => {
    const dom = loadRealWorkday();
    nextStep(dom);
    nextStep(dom);

    const form = extract(dom.window.document, WORKDAY);
    const skillsField = form?.fields.find(({ field }) => field.key === "skills--skills")?.field;
    expect(skillsField).toMatchObject({
      label: "Type to Add Skills",
      kind: "multi_choice",
      options: { mode: "search" },
    });

    const report = await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: [],
      actuator: domActuator(),
      timing: FAST,
      draft: async (gaps) =>
        gaps.flatMap((gap) => {
          if (gap.key === "education-52--fieldOfStudy") {
            return [
              {
                key: gap.key,
                answer: ready({
                  kind: "search_choice",
                  query: "Computer Science",
                  accept: ["Computer Science", "Computer and Information Science"],
                }),
              },
            ];
          }
          if (gap.key === "skills--skills") {
            return [
              {
                key: gap.key,
                answer: ready({
                  kind: "search_choice",
                  query: "Python",
                  accept: ["Python", "TypeScript", "Go", "NonExistentSkill"],
                }),
              },
            ];
          }
          return [];
        }),
    });

    expect(reported(report, "education-52--fieldOfStudy")).toMatchObject({
      status: "verified",
      observed: {
        kind: "search_choice",
        query: "Computer and Information Science",
        accept: ["Computer and Information Science"],
      },
    });

    const skillChips = Array.from(
      dom.window.document.querySelectorAll(
        '[data-automation-id="formField-skills"] [data-automation-id="selectedItem"]',
      ),
    ).map((el) => el.textContent?.trim());
    expect(skillChips).toEqual([
      "Python (Programming Language)",
      "TypeScript",
      "Go (Programming Language)",
    ]);
    expect(reported(report, "skills--skills").status).toBe("verified");
    expect(
      dom.window.document.querySelector('[data-automation-id="activeListContainer"]'),
    ).toBeNull();
  });
});
