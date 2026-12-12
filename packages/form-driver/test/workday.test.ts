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
  "country--country": { kind: "search_choice", query: "Canada", accept: ["Canada"] },
  "address--city": { kind: "text", text: "Toronto" },
  "phoneNumber--phoneType": { kind: "search_choice", query: "Mobile", accept: ["Mobile"] },
  "phoneNumber--phoneNumber": { kind: "text", text: "4165550134" },
};

const draft: DraftGaps = async (gaps) =>
  gaps.flatMap((gap) => {
    const value = DRAFTS[gap.key];
    return value ? [{ key: gap.key, answer: { status: "needs_review", value, origin: "ai" } }] : [];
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
    const report = await fill({
      doc: dom.window.document,
      layout: WORKDAY,
      fields: PROFILE,
      actuator: domActuator(),
      timing: FAST,
      draft: async (gaps) =>
        gaps
          .filter((gap) => gap.key === "country--country")
          .map((gap) => ({
            key: gap.key,
            answer: {
              status: "needs_review",
              value: { kind: "search_choice", query: "Narnia", accept: ["Narnia"] },
              origin: "ai",
            },
          })),
    });

    expect(reported(report, "country--country")).toMatchObject({
      status: "unresolved",
      observed: null,
      detail: 'No option is one of ["Narnia"]',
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
