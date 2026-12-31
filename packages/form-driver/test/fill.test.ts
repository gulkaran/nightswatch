import {
  type AnswerValue,
  type FieldAnswer,
  FillReportSchema,
  type FormField,
} from "@nightswatch/shared";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  type Actuator,
  BOARD_LAYOUTS,
  type BoardLayout,
  type FillPlan,
  type FillStep,
  type PlannedField,
  check,
  domActuator,
  expandRepeatingSections,
  extract,
  fill,
  isConfirmed,
  layoutForSource,
  probePageFields,
} from "../src/index.js";
import {
  FAST,
  type FixtureName,
  loadHtml,
  loadPage,
  ready,
  reported,
  storedSchema,
} from "./page.js";
import {
  type SelectOption,
  emulateAshbyYesNo,
  emulateGreenhousePhone,
  emulateGreenhouseUpload,
  emulateIntlTelInput,
  emulateReactSelect,
  filtered,
  selectItiCountry,
} from "./widgets.js";

const UNRESOLVED: FieldAnswer = { status: "unresolved", value: null, origin: null };
const CANADIAN_PHONE: AnswerValue = { kind: "phone", e164: "+14165550134", region: "CA" };

function layout(name: FixtureName): BoardLayout {
  const found = BOARD_LAYOUTS[name];
  if (!found) {
    throw new Error(`No layout for ${name}`);
  }
  return found;
}

/** Every field of a schema, answered where `values` has an entry and unresolved otherwise. */
function plan(
  schema: readonly FormField[],
  values: Record<string, AnswerValue | null>,
): PlannedField[] {
  return schema.map((field) => ({
    field,
    answer: field.key in values ? ready(values[field.key] ?? null) : UNRESOLVED,
  }));
}

function run(
  dom: JSDOM,
  name: FixtureName,
  rest: Omit<FillPlan, "doc" | "layout" | "actuator"> & {
    actuator?: Actuator;
  },
) {
  return fill({
    doc: dom.window.document,
    layout: layout(name),
    actuator: domActuator(),
    timing: FAST,
    ...rest,
  });
}

/** The fields the page renders, as `extract` hands them to Prepare for an assisted board. */
function pageSchema(dom: JSDOM, name: FixtureName): FormField[] {
  return extract(dom.window.document, layout(name))?.fields.map((entry) => entry.field) ?? [];
}

function query<T extends Element>(dom: JSDOM, selector: string): T {
  const el = dom.window.document.querySelector<T>(selector);
  if (!el) {
    throw new Error(`No ${selector}`);
  }
  return el;
}

const RESUME = {
  name: "ada-lovelace.pdf",
  type: "application/pdf",
  bytes: new Uint8Array([37, 80, 68, 70]),
};

/** jsdom has no DataTransfer, so this actuator hands a file input its file list directly. */
function fileActuator(dom: JSDOM): Actuator {
  return {
    ...domActuator(),
    async setFiles(el, file) {
      const win = dom.window;
      const files = [new win.File([file.bytes], file.name, { type: file.type })];
      Object.defineProperty(el, "files", { configurable: true, get: () => files });
      el.dispatchEvent(new win.Event("change", { bubbles: true }));
    },
  };
}

const LANGUAGES = "cards[a69a985a-eae9-4c14-90fb-b5a4b891523e][field0]";
const AUTHORIZED = "cards[1c719ca9-5069-4afe-9e82-39ca420e0edb][field0]";
const UNIVERSITY = "cards[3da58b41-acf5-40a1-945e-c7f047ef8050][field0]";
const HEARD = "cards[a6197d84-549e-4a91-8bb0-6af972510013][field0]";

describe("fill on Lever's native controls", () => {
  it("writes each control and reads the typed values back", async () => {
    const dom = loadPage("lever");
    const report = await run(dom, "lever", {
      fields: plan(pageSchema(dom, "lever"), {
        name: { kind: "text", text: "Ada Lovelace" },
        email: { kind: "text", text: "ada@example.com" },
        phone: { kind: "text", text: "+1 416 555 0134" },
        org: null,
        [LANGUAGES]: { kind: "choice", optionIds: ["English (ENG)", "French (FRA)"] },
        [AUTHORIZED]: { kind: "choice", optionIds: ["Yes"] },
        [UNIVERSITY]: { kind: "choice", optionIds: ["McMaster University"] },
        [HEARD]: { kind: "choice", optionIds: ["Glassdoor"] },
        comments: { kind: "text", text: "Line one.\nLine two." },
      }),
    });

    // The report is the shared contract the extension and the Submit Runner send to the engine.
    expect(FillReportSchema.parse(report)).toEqual(report);
    expect(report).toMatchObject({ frameUrl: dom.window.location.href, passes: 1, stable: true });
    for (const key of [
      "name",
      "email",
      "phone",
      LANGUAGES,
      AUTHORIZED,
      UNIVERSITY,
      HEARD,
      "comments",
    ]) {
      expect(reported(report, key)).toMatchObject({ status: "verified", detail: null });
    }
    expect(reported(report, LANGUAGES).observed).toEqual({
      kind: "choice",
      optionIds: ["English (ENG)", "French (FRA)"],
    });
    expect(query<HTMLSelectElement>(dom, `select[name="${UNIVERSITY}"]`).value).toBe(
      "McMaster University",
    );
    // An optional field left blank on purpose holds nothing, which is what was asked.
    expect(reported(report, "org")).toMatchObject({ status: "verified", observed: null });
    // A field the plan never answered isn't guessed at.
    expect(reported(report, "location")).toMatchObject({
      status: "unresolved",
      observed: null,
      detail: "The field has no answer yet",
    });
  });

  it("chooses nothing when the page lacks the stored option", async () => {
    const dom = loadPage("lever");
    // The stored schema still lists a school the posting has since dropped.
    const schema = pageSchema(dom, "lever").map((field) =>
      field.key === UNIVERSITY && field.kind === "single_choice" && field.options.mode === "static"
        ? {
            ...field,
            options: {
              mode: "static" as const,
              options: [...field.options.options, { id: "closed-u", label: "Closed University" }],
            },
          }
        : field,
    );
    const report = await run(dom, "lever", {
      fields: plan(schema, { [UNIVERSITY]: { kind: "choice", optionIds: ["closed-u"] } }),
    });
    expect(reported(report, UNIVERSITY)).toMatchObject({
      status: "unresolved",
      observed: null,
      detail: 'The page offers no option "Closed University"',
    });
  });

  it("holds the walk on a step's promise, so a caller can pace it", async () => {
    const dom = loadPage("lever");
    const name = query<HTMLInputElement>(dom, 'input[name="name"]');
    const email = query<HTMLInputElement>(dom, 'input[name="email"]');
    let release = () => {};
    let reachedHold = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const atHold = new Promise<void>((resolve) => {
      reachedHold = resolve;
    });
    const filling = run(dom, "lever", {
      fields: plan(pageSchema(dom, "lever"), {
        name: { kind: "text", text: "Ada Lovelace" },
        email: { kind: "text", text: "ada@example.com" },
      }),
      onStep: (step) => {
        if (step.phase === "done" && step.field.key === "name") {
          reachedHold();
          return held;
        }
        return undefined;
      },
    });
    await atHold;
    for (let i = 0; i < 5; i += 1) {
      await Promise.resolve();
    }
    expect(name.value).toBe("Ada Lovelace");
    expect(email.value).toBe("");

    release();
    const report = await filling;
    expect(email.value).toBe("ada@example.com");
    expect(reported(report, "email").status).toBe("verified");
  });

  it("reports one field that fails to fill and still fills the rest", async () => {
    const dom = loadPage("lever");
    const base = domActuator();
    const actuator: Actuator = {
      ...base,
      async setValue(el, text) {
        if (el.getAttribute("name") === "email") {
          throw new Error("The page swallowed the write");
        }
        await base.setValue(el, text);
      },
    };
    const report = await run(dom, "lever", {
      actuator,
      fields: plan(pageSchema(dom, "lever"), {
        name: { kind: "text", text: "Ada Lovelace" },
        email: { kind: "text", text: "ada@example.com" },
        [AUTHORIZED]: { kind: "choice", optionIds: ["No"] },
      }),
    });
    expect(reported(report, "email")).toMatchObject({
      status: "mismatch",
      observed: null,
      detail: "Filling the field failed: The page swallowed the write",
    });
    expect(reported(report, "name").status).toBe("verified");
    expect(reported(report, AUTHORIZED)).toMatchObject({
      status: "verified",
      observed: { kind: "choice", optionIds: ["No"] },
    });
  });
});

describe("fill reads the typed value a widget holds, not what it displays", () => {
  it("fills a Canadian phone into intl-tel-input that shows +1", async () => {
    const dom = loadPage("workable");
    const iti = query(dom, `form[data-ui="application-form"] .iti`);
    // The saved page opened on Canada; start from the United States, which shares +1.
    selectItiCountry(iti, "us", "1", "United States");
    emulateIntlTelInput(dom.window.document, iti);
    const steps: FillStep[] = [];

    const report = await run(dom, "workable", {
      fields: plan(storedSchema("workable"), { phone: CANADIAN_PHONE }),
      onStep: (step) => {
        steps.push(step);
      },
    });

    expect(reported(report, "phone")).toMatchObject({
      status: "verified",
      expected: CANADIAN_PHONE,
      observed: { kind: "phone", e164: "+14165550134", region: "CA" },
    });
    expect(query(dom, ".iti__selected-dial-code").textContent).toBe("+1");
    expect(query<HTMLInputElement>(dom, 'input[name="phone"]').value).toBe("(416) 555-0134");
    expect(
      steps
        .filter((step) => step.field.key === "phone")
        .map((step) => (step.phase === "done" ? step.report.status : step.phase)),
    ).toEqual(["start", "verified"]);
  });

  it("fills a United States number when the widget already shows +1 for Canada", async () => {
    const dom = loadPage("workable");
    emulateIntlTelInput(dom.window.document, query(dom, `form[data-ui="application-form"] .iti`));
    const us: AnswerValue = { kind: "phone", e164: "+14155550134", region: "US" };
    const report = await run(dom, "workable", {
      fields: plan(storedSchema("workable"), { phone: us }),
    });
    expect(reported(report, "phone")).toMatchObject({ status: "verified", observed: us });
  });

  it("chooses Canada in Greenhouse's country picker, which shows only the flag and +1", async () => {
    const dom = loadPage("greenhouse");
    emulateGreenhousePhone(dom.window.document);
    const report = await run(dom, "greenhouse", {
      fields: plan(storedSchema("greenhouse"), { phone: CANADIAN_PHONE }),
    });
    expect(reported(report, "phone")).toMatchObject({
      status: "verified",
      observed: { kind: "phone", e164: "+14165550134", region: "CA" },
    });
    expect(query(dom, ".phone-input__country .select__single-value").textContent).toBe("+1");
  });
});

/** A school list far longer than the ten options the typeahead shows for any one query. */
const SCHOOLS: SelectOption[] = [
  ...[
    "Aalborg University",
    "Aalto University",
    "Aarhus University",
    "Abertay University",
    "Aberystwyth University",
    "Abilene Christian University",
    "Acadia University",
    "Adelphi University",
    "Agnes Scott College",
    "Albion College",
    "Alfred University",
    "Algoma University",
    "Christian Brothers University",
    "McGill University",
    "McMaster Divinity College",
    "McMaster University",
    "McMurry University",
    "Other",
  ].map((label) => ({ label })),
];

/** Greenhouse's school field: each query is a network request answered with at most ten schools. */
function emulateSchoolSearch(dom: JSDOM, onSelect?: (option: SelectOption) => void) {
  const queries: string[] = [];
  emulateReactSelect(dom.window.document, "school--0", {
    load: (text) => {
      queries.push(text);
      return new Promise((resolve) =>
        dom.window.setTimeout(() => resolve(filtered(SCHOOLS, text).slice(0, 10)), 15),
      );
    },
    onSelect,
  });
  return queries;
}

const SCHOOL = "f_9f9c02162a6ae191";
const FOLLOW_UP = "question_70000001";

/**
 * A follow-up question the board renders once "Other" is chosen. Synthetic: Discord's posting has
 * none, so this clones the page's own text question markup under a new id.
 */
function revealFollowUp(dom: JSDOM) {
  const template = query(dom, "#question_39233360002").closest(".field-wrapper");
  const copy = template?.cloneNode(true) as HTMLElement;
  const label = copy.querySelector("label") as HTMLLabelElement;
  const input = copy.querySelector("input") as HTMLInputElement;
  label.id = `${FOLLOW_UP}-label`;
  label.htmlFor = FOLLOW_UP;
  label.textContent = "If your school isn't listed, enter its name";
  input.id = FOLLOW_UP;
  input.setAttribute("aria-label", label.textContent);
  query(dom, "#school--0").closest(".education--container")?.after(copy);
}

describe("fill on a search typeahead", () => {
  it("finds McMaster University after typing though only ten schools show", async () => {
    const dom = loadPage("greenhouse");
    const queries = emulateSchoolSearch(dom);
    const answer: AnswerValue = {
      kind: "search_choice",
      query: "McMaster",
      accept: ["McMaster University"],
      fallbackOptionLabel: "Other",
    };
    const report = await run(dom, "greenhouse", {
      fields: plan(storedSchema("greenhouse"), { [SCHOOL]: answer }),
    });

    expect(queries.at(-1)).toBe("McMaster");
    expect(reported(report, SCHOOL)).toMatchObject({
      status: "verified",
      observed: {
        kind: "search_choice",
        query: "McMaster University",
        accept: ["McMaster University"],
      },
    });
    expect(
      query(dom, "#school--0").closest(".select")?.querySelector(".select__single-value")
        ?.textContent,
    ).toBe("McMaster University");
  });

  it("takes the first of identical places the geocoder lists twice", async () => {
    const dom = loadPage("greenhouse");
    // Greenhouse's geocoder lists Seattle twice for this query.
    const seattle = "Seattle, Washington, United States";
    const firstSeattle: SelectOption = { label: seattle };
    const secondSeattle: SelectOption = { label: seattle };
    let picked: SelectOption | undefined;
    emulateReactSelect(dom.window.document, "candidate-location", {
      load: () => [
        firstSeattle,
        secondSeattle,
        { label: "South Seattle, Washington, United States" },
      ],
      onSelect: (option) => {
        picked = option;
      },
    });
    const report = await run(dom, "greenhouse", {
      fields: plan(storedSchema("greenhouse"), {
        "candidate-location": {
          kind: "search_choice",
          query: seattle,
          accept: [seattle, "Seattle, WA"],
        },
      }),
    });
    expect(reported(report, "candidate-location")).toMatchObject({ status: "verified" });
    expect(picked).toBe(firstSeattle);
    expect(
      query(dom, "#candidate-location").closest(".select")?.querySelector(".select__single-value")
        ?.textContent,
    ).toBe(seattle);
  });

  it("never takes an option that only contains the accepted label", async () => {
    const dom = loadPage("greenhouse");
    emulateSchoolSearch(dom);
    const report = await run(dom, "greenhouse", {
      fields: plan(storedSchema("greenhouse"), {
        [SCHOOL]: { kind: "search_choice", query: "McMaster", accept: ["McMaster"] },
      }),
    });
    expect(reported(report, SCHOOL)).toMatchObject({ status: "unresolved", observed: null });
    expect(query<HTMLInputElement>(dom, "#school--0").getAttribute("aria-expanded")).toBe("false");
  });

  it("picks Other for an unlisted school and fills the follow-up it reveals", async () => {
    const dom = loadPage("greenhouse");
    emulateSchoolSearch(dom, (option) => {
      if (option.label === "Other") {
        revealFollowUp(dom);
      }
    });
    const drafted: string[][] = [];
    const report = await run(dom, "greenhouse", {
      fields: plan(storedSchema("greenhouse"), {
        [SCHOOL]: {
          kind: "search_choice",
          query: "Wilfrid Polytechnic",
          accept: ["Wilfrid Polytechnic"],
          fallbackOptionLabel: "Other",
        },
      }),
      draft: async (gaps) => {
        drafted.push(gaps.map((gap) => gap.key));
        return gaps
          .filter((gap) => gap.key === FOLLOW_UP)
          .map((gap) => ({
            key: gap.key,
            answer: {
              status: "ready",
              value: { kind: "text", text: "Wilfrid Polytechnic" },
              origin: "ai",
            },
          }));
      },
    });

    expect(report).toMatchObject({ passes: 2, stable: true });
    expect(reported(report, SCHOOL)).toMatchObject({
      status: "verified",
      observed: { kind: "search_choice", query: "Other", accept: ["Other"] },
    });
    expect(drafted).toEqual([["gdpr_demographic_data_consent_given"], [FOLLOW_UP]]);
    expect(reported(report, FOLLOW_UP)).toMatchObject({
      status: "verified",
      field: { kind: "text", source: "page", label: "If your school isn't listed, enter its name" },
      observed: { kind: "text", text: "Wilfrid Polytechnic" },
    });
  });

  it("fills Ashby's API phone answer directly into its plain text box without re-drafting", async () => {
    const dom = loadPage("ashby");
    const drafted: FormField[][] = [];
    const report = await run(dom, "ashby", {
      fields: plan(storedSchema("ashby"), { phone: CANADIAN_PHONE }),
      draft: async (gaps) => {
        drafted.push(gaps);
        return [];
      },
    });
    expect(drafted.flat().find((gap) => gap.key === "phone")).toBeUndefined();
    expect(reported(report, "phone")).toMatchObject({
      status: "verified",
      observed: CANADIAN_PHONE,
    });

    const freshDom = loadPage("ashby");
    const phoneInput =
      freshDom.window.document.querySelector<HTMLInputElement>('input[name="phone"]');
    if (!phoneInput) throw new Error("Expected Ashby phone input");
    phoneInput.value = "+14165550134";
    const checked = check({
      doc: freshDom.window.document,
      layout: layoutForSource("ashby"),
      fields: plan(storedSchema("ashby"), { phone: CANADIAN_PHONE }),
    });
    expect(reported(checked, "phone")).toMatchObject({
      status: "verified",
      observed: CANADIAN_PHONE,
    });
  });

  it("drafts again a stored answer the page's field can't hold", async () => {
    const dom = loadPage("ashby");
    const drafted: FormField[][] = [];
    const schema: FormField[] = storedSchema("ashby").map((field) =>
      field.key === "_systemfield_name"
        ? { ...field, kind: "date" as const, options: null }
        : field,
    );
    const report = await run(dom, "ashby", {
      fields: plan(schema, { _systemfield_name: { kind: "date", iso: "2026-01-01" } }),
      draft: async (gaps) => {
        drafted.push(gaps);
        return gaps
          .filter((gap) => gap.key === "_systemfield_name")
          .map((gap) => ({ key: gap.key, answer: ready({ kind: "text", text: "Ada Lovelace" }) }));
      },
    });
    expect(drafted.flat().find((gap) => gap.key === "_systemfield_name")).toMatchObject({
      kind: "text",
      source: "page",
    });
    expect(reported(report, "_systemfield_name")).toMatchObject({
      status: "verified",
      observed: { kind: "text", text: "Ada Lovelace" },
    });
  });

  it("stops at the pass cap and says which fields came after it", async () => {
    const dom = loadPage("greenhouse");
    emulateSchoolSearch(dom, (option) => {
      if (option.label === "Other") {
        revealFollowUp(dom);
      }
    });
    const report = await run(dom, "greenhouse", {
      maxPasses: 1,
      fields: plan(storedSchema("greenhouse"), {
        [SCHOOL]: {
          kind: "search_choice",
          query: "Nowhere",
          accept: ["Nowhere"],
          fallbackOptionLabel: "Other",
        },
      }),
      draft: async () => [],
    });
    expect(report).toMatchObject({ passes: 1, stable: false });
    expect(reported(report, FOLLOW_UP)).toMatchObject({
      status: "unresolved",
      detail: "Prepare never saw this field",
    });
  });

  it("probes closed Greenhouse comboboxes closing via blur while skipping explicit API typeaheads", async () => {
    const dom = loadPage("greenhouse");
    const doc = dom.window.document;
    const template = query(dom, "#question_39233361002").closest(".select");
    const clone = template?.cloneNode(true) as HTMLElement;
    const cloneLabel = clone.querySelector("label") as HTMLLabelElement;
    const cloneInput = clone.querySelector("input[role='combobox']") as HTMLInputElement;
    cloneLabel.id = "hispanic_ethnicity-label";
    cloneLabel.htmlFor = "hispanic_ethnicity";
    cloneLabel.textContent = "Are you Hispanic/Latino?";
    cloneInput.id = "hispanic_ethnicity";
    cloneInput.setAttribute("aria-labelledby", "hispanic_ethnicity-label");
    cloneInput.setAttribute("aria-required", "false");
    cloneInput.setAttribute("aria-expanded", "false");
    template?.after(clone);

    const hispanicOptions: SelectOption[] = [
      { label: "Yes" },
      { label: "No" },
      { label: "Decline To Self Identify" },
    ];
    emulateReactSelect(doc, "hispanic_ethnicity", {
      load: (q) => filtered(hispanicOptions, q),
      closeOn: "blur",
    });

    let schoolProbed = 0;
    emulateReactSelect(doc, "school--0", {
      load: (q) => {
        schoolProbed += 1;
        return filtered(SCHOOLS, q).slice(0, 10);
      },
    });
    let locationProbed = 0;
    emulateReactSelect(doc, "candidate-location", {
      load: () => {
        locationProbed += 1;
        return [{ label: "Seattle, Washington, United States" }];
      },
    });

    const draftedBatches: FormField[][] = [];
    const report = await run(dom, "greenhouse", {
      draftUnresolved: true,
      fields: plan(storedSchema("greenhouse"), {}),
      draft: async (gaps) => {
        draftedBatches.push(gaps);
        return gaps.flatMap((gap) => {
          if (
            gap.key === "hispanic_ethnicity" &&
            gap.kind === "single_choice" &&
            gap.options.mode === "static"
          ) {
            return [
              {
                key: gap.key,
                answer: {
                  status: "ready" as const,
                  origin: "profile" as const,
                  value: { kind: "choice" as const, optionIds: ["No"] },
                },
              },
            ];
          }
          return [];
        });
      },
    });

    const hispanicStatic = draftedBatches
      .flat()
      .find(
        (field) =>
          field.key === "hispanic_ethnicity" &&
          field.kind === "single_choice" &&
          field.options.mode === "static",
      );
    expect(hispanicStatic).toMatchObject({
      key: "hispanic_ethnicity",
      options: {
        mode: "static",
        options: [
          { id: "Yes", label: "Yes" },
          { id: "No", label: "No" },
          { id: "Decline To Self Identify", label: "Decline To Self Identify" },
        ],
      },
    });
    expect(query<HTMLInputElement>(dom, "#hispanic_ethnicity").getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(reported(report, "hispanic_ethnicity")).toMatchObject({
      status: "verified",
      observed: { kind: "choice", optionIds: ["No"] },
    });
    expect(schoolProbed).toBe(0);
    expect(locationProbed).toBe(0);
    for (const key of [SCHOOL, "candidate-location"]) {
      const seen = draftedBatches.flat().filter((field) => field.key === key);
      expect(seen.every((field) => field.options?.mode === "search")).toBe(true);
    }
  });
});

describe("probePageFields", () => {
  it("keeps ready API static fields untouched and probes closed page-only comboboxes", async () => {
    const dom = loadPage("greenhouse");
    const doc = dom.window.document;
    const template = query(dom, "#question_39233361002").closest(".select");
    const clone = template?.cloneNode(true) as HTMLElement;
    const cloneLabel = clone.querySelector("label") as HTMLLabelElement;
    const cloneInput = clone.querySelector("input[role='combobox']") as HTMLInputElement;
    cloneLabel.id = "hispanic_ethnicity-label";
    cloneLabel.htmlFor = "hispanic_ethnicity";
    cloneLabel.textContent = "Are you Hispanic/Latino?";
    cloneInput.id = "hispanic_ethnicity";
    cloneInput.setAttribute("aria-labelledby", "hispanic_ethnicity-label");
    cloneInput.setAttribute("aria-required", "false");
    cloneInput.setAttribute("aria-expanded", "false");
    template?.after(clone);

    emulateReactSelect(doc, "hispanic_ethnicity", {
      load: (q) =>
        filtered([{ label: "Yes" }, { label: "No" }, { label: "Decline To Self Identify" }], q),
      closeOn: "blur",
    });

    let schoolOpened = 0;
    emulateReactSelect(doc, "school--0", {
      load: () => {
        schoolOpened += 1;
        return [{ label: "McMaster University" }];
      },
    });

    const fields = plan(storedSchema("greenhouse"), {
      question_39233361002: { kind: "choice", optionIds: ["1"] },
      question_39233362002: { kind: "choice", optionIds: ["0"] },
    });

    const probed = await probePageFields({
      doc,
      layout: layout("greenhouse"),
      fields,
      actuator: domActuator(),
      timing: FAST,
    });

    expect(probed.find((field) => field.key === "question_39233361002")).toBeUndefined();
    expect(probed.find((field) => field.key === "question_39233362002")).toBeUndefined();
    expect(probed.find((field) => field.key === "hispanic_ethnicity")).toMatchObject({
      key: "hispanic_ethnicity",
      source: "page",
      kind: "single_choice",
      options: {
        mode: "static",
        options: [
          { id: "Yes", label: "Yes" },
          { id: "No", label: "No" },
          { id: "Decline To Self Identify", label: "Decline To Self Identify" },
        ],
      },
    });
    expect(cloneInput.getAttribute("aria-expanded")).toBe("false");
    expect(schoolOpened).toBe(0);
    expect(probed.find((field) => field.key === SCHOOL)?.options).toEqual({ mode: "search" });
  });
});

describe("fill reports every field of the stored plan", () => {
  it("marks an answered field the page doesn't render as missing", async () => {
    const dom = loadPage("greenhouse");
    const report = await run(dom, "greenhouse", {
      fields: plan(storedSchema("greenhouse"), {
        first_name: { kind: "text", text: "Ada" },
        cover_letter_text: { kind: "text", text: "Dear Discord" },
        resume_text: null,
        question_39233359002: null,
      }),
    });
    expect(reported(report, "first_name").status).toBe("verified");
    expect(reported(report, "cover_letter_text")).toMatchObject({
      status: "missing",
      expected: { kind: "text", text: "Dear Discord" },
      observed: null,
    });
    // Not rendered and not answered: nothing to report.
    expect(report?.fields.some((entry) => entry.field.key === "resume_text")).toBe(false);
    expect(reported(report, "question_39233359002")).toMatchObject({
      status: "verified",
      observed: null,
    });
    expect(reported(report, "gdpr_demographic_data_consent_given")).toMatchObject({
      status: "unresolved",
      detail: "Prepare never saw this field",
    });
  });

  it("attaches the tailored resume to a native file input", async () => {
    const dom = loadPage("lever");
    const report = await run(dom, "lever", {
      actuator: fileActuator(dom),
      files: { tailored_resume: RESUME },
      fields: plan(pageSchema(dom, "lever"), {
        resume: { kind: "file", asset: "tailored_resume" },
      }),
    });
    expect(reported(report, "resume")).toMatchObject({
      status: "verified",
      observed: { kind: "file", asset: "tailored_resume" },
    });
  });

  it("waits for Greenhouse's uploader to show the uploaded file", async () => {
    const dom = loadPage("greenhouse");
    emulateGreenhouseUpload(dom.window.document, "resume", (finish) =>
      dom.window.setTimeout(finish, 100),
    );
    const report = await run(dom, "greenhouse", {
      actuator: fileActuator(dom),
      files: { tailored_resume: RESUME },
      fields: plan(storedSchema("greenhouse"), {
        resume: { kind: "file", asset: "tailored_resume" },
        cover_letter: { kind: "file", asset: "cover_letter" },
      }),
    });
    expect(reported(report, "resume")).toMatchObject({
      status: "verified",
      observed: { kind: "file", asset: "tailored_resume" },
    });
    expect(query(dom, ".file-upload__filename").textContent).toContain(RESUME.name);
    expect(reported(report, "cover_letter")).toMatchObject({
      status: "unresolved",
      detail: "No cover_letter file was supplied",
    });
  });

  it("reports an upload that never lands", async () => {
    const dom = loadPage("greenhouse");
    emulateGreenhouseUpload(dom.window.document, "resume", () => {});
    const report = await run(dom, "greenhouse", {
      actuator: fileActuator(dom),
      files: { tailored_resume: RESUME },
      fields: plan(storedSchema("greenhouse"), {
        resume: { kind: "file", asset: "tailored_resume" },
      }),
    });
    expect(reported(report, "resume")).toMatchObject({
      status: "mismatch",
      observed: null,
      detail: `Filling the field failed: The upload didn't finish within ${FAST.timeoutMs} ms`,
    });
  });

  it("never counts a file the uploader ignored, though its input holds it", async () => {
    // A page that only takes files a person picked: the input holds the file, the uploader
    // never starts.
    const dom = loadPage("greenhouse");
    const report = await run(dom, "greenhouse", {
      actuator: fileActuator(dom),
      files: { tailored_resume: RESUME },
      fields: plan(storedSchema("greenhouse"), {
        resume: { kind: "file", asset: "tailored_resume" },
      }),
    });
    expect(query<HTMLInputElement>(dom, "#resume").files?.[0]?.name).toBe(RESUME.name);
    expect(reported(report, "resume")).toMatchObject({ status: "mismatch", observed: null });
  });

  it("presses Ashby's Yes and No buttons and maps its radios to stored option ids", async () => {
    const dom = loadPage("ashby");
    emulateAshbyYesNo(dom.window.document, query(dom, ".ashby-application-form-input-yesno"));
    const report = await run(dom, "ashby", {
      fields: plan(storedSchema("ashby"), {
        _systemfield_name: { kind: "text", text: "Ada Lovelace" },
        question_10174615004: { kind: "choice", optionIds: ["32770958004"] },
        question_10174619004: { kind: "boolean", value: false },
        "question_10174616004[]": { kind: "choice", optionIds: ["32770980004", "32770981004"] },
      }),
    });
    expect(reported(report, "question_10174619004")).toMatchObject({
      status: "verified",
      observed: { kind: "boolean", value: false },
    });
    expect(query(dom, 'button[data-option="no"]').getAttribute("aria-pressed")).toBe("true");
    expect(reported(report, "question_10174615004")).toMatchObject({
      status: "verified",
      observed: { kind: "choice", optionIds: ["32770958004"] },
    });
    expect(reported(report, "question_10174616004[]").status).toBe("verified");
  });

  it("returns null for a frame without the board's form", async () => {
    const dom = new JSDOM("<!doctype html><p>Careers</p>", { url: "https://example.com/careers" });
    expect(await run(dom, "greenhouse", { fields: [] })).toBeNull();
  });
});

describe("check", () => {
  it("reports what the page holds against the plan and writes nothing", async () => {
    const dom = loadPage("lever");
    const fields = plan(pageSchema(dom, "lever"), {
      name: { kind: "text", text: "Ada Lovelace" },
      email: { kind: "text", text: "ada@example.com" },
      [AUTHORIZED]: { kind: "choice", optionIds: ["Yes"] },
    });
    const name = query<HTMLInputElement>(dom, 'input[name="name"]');
    const email = query<HTMLInputElement>(dom, 'input[name="email"]');
    name.value = "Ada Lovelace";
    email.value = "someone-else@example.com";

    const report = check({ doc: dom.window.document, layout: layout("lever"), fields });

    expect(FillReportSchema.parse(report)).toEqual(report);
    expect(report).toMatchObject({ passes: 0, stable: true });
    expect(reported(report, "name")).toMatchObject({ status: "verified", detail: null });
    // A person's edit is reported as the page's value, not overwritten.
    expect(reported(report, "email")).toMatchObject({
      status: "mismatch",
      observed: { kind: "text", text: "someone-else@example.com" },
    });
    expect(email.value).toBe("someone-else@example.com");
    expect(reported(report, AUTHORIZED)).toMatchObject({ status: "mismatch", observed: null });
    expect(reported(report, "location")).toMatchObject({ status: "unresolved" });
  });

  it("returns null for a frame without the board's form", () => {
    const dom = new JSDOM("<!doctype html><p>Careers</p>", { url: "https://example.com/careers" });
    expect(check({ doc: dom.window.document, layout: layout("lever"), fields: [] })).toBeNull();
  });
});

describe("isConfirmed", () => {
  it("recognizes Lever's thanks page by URL or DOM marker", () => {
    const thanks = loadHtml(
      "lever-palantir-6ed76ce8-thanks.html",
      "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/thanks",
    );
    expect(isConfirmed(thanks.window.document, layout("lever"))).toBe(true);

    const urlOnly = new JSDOM("<!doctype html><p>Done</p>", {
      url: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/thanks",
    });
    expect(isConfirmed(urlOnly.window.document, layout("lever"))).toBe(true);

    const domOnly = new JSDOM(
      '<!doctype html><div data-qa="msg-submit-success">Application submitted</div>',
      { url: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply" },
    );
    expect(isConfirmed(domOnly.window.document, layout("lever"))).toBe(true);

    const form = new JSDOM("<form></form>", {
      url: "https://jobs.lever.co/company/123/apply?next=/company/123/thanks",
    });
    expect(isConfirmed(form.window.document, layout("lever"))).toBe(false);
    expect(isConfirmed(loadPage("lever").window.document, layout("lever"))).toBe(false);
  });

  it("recognizes Greenhouse's confirmation route, on the board and embedded", () => {
    const at = (url: string) =>
      isConfirmed(
        new JSDOM("<!doctype html><h1>Thank you</h1>", { url }).window.document,
        layout("greenhouse"),
      );
    expect(at("https://job-boards.greenhouse.io/discord/jobs/8942144002/confirmation")).toBe(true);
    expect(
      at(
        "https://job-boards.greenhouse.io/embed/job_app/confirmation?for=discord&token=8942144002",
      ),
    ).toBe(true);
    expect(at("https://job-boards.greenhouse.io/discord/jobs/8942144002")).toBe(false);
  });

  it("expands Greenhouse repeating employment rows up to the target count and is idempotent", async () => {
    const dom = new JSDOM(
      `<!doctype html><form id="application-form">
        <div class="employment--container">
          <div class="employment-form">
            <label for="company-name-0">Company name</label><input id="company-name-0" type="text" />
          </div>
          <button class="add-another-button" type="button">Add another</button>
        </div>
      </form>`,
      { url: "https://job-boards.greenhouse.io/embed/job_app?for=lyft&token=9003112002" },
    );
    const doc = dom.window.document;
    const container = doc.querySelector(".employment--container");
    const button = container?.querySelector<HTMLButtonElement>("button.add-another-button");
    if (!container || !button) {
      throw new Error("Expected employment container and add-another button");
    }
    let nextIdx = 1;
    button.addEventListener("click", () => {
      const card = doc.createElement("div");
      card.className = "employment-form";
      card.innerHTML = `<label for="company-name-${nextIdx}">Company name</label><input id="company-name-${nextIdx}" type="text" />`;
      nextIdx += 1;
      container.insertBefore(card, button);
    });

    const added = await expandRepeatingSections(doc, layout("greenhouse"), { employment: 3 });
    expect(added).toBe(2);
    expect(doc.querySelectorAll('input[id^="company-name-"]')).toHaveLength(3);

    const secondPass = await expandRepeatingSections(doc, layout("greenhouse"), { employment: 3 });
    expect(secondPass).toBe(0);
    expect(doc.querySelectorAll('input[id^="company-name-"]')).toHaveLength(3);
  });
});
