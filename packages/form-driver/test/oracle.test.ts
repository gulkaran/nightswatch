import type { AnswerValue, FieldAnswer, FormField } from "@nightswatch/shared";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { domActuator, extract, fill, GENERIC_BOARD_LAYOUT as layout } from "../src/index.js";
import { optionText } from "../src/popup.js";
import { ready, reported } from "./page.js";

const timing = { pollMs: 5, quietMs: 40, timeoutMs: 1200 };

function required<T>(value: T | null): T {
  if (value === null) throw new Error("Missing test element");
  return value;
}

interface CxOption {
  display: string;
  value: string;
}

interface CxSelectConfig {
  id: string;
  name: string;
  label: string;
  required?: boolean;
  initialValue?: string;
  initialOptions: readonly CxOption[];
  searchMode?: "startsWith" | "contains";
  initialLoadMs?: number;
  debounceMs?: number;
  remoteSearch?: (term: string) => CxOption[];
  onSelect?: (option: CxOption) => void;
}

function mountCxSelect(doc: Document, container: HTMLElement, config: CxSelectConfig) {
  const row = doc.createElement("div");
  row.className = "input-row input-row--has-picker geo-hierarchy-form-element";
  row.innerHTML = `
    <label class="input-row__label cx-select__label" for="${config.id}">
      <span class="input-row__label-text">${config.label}${config.required ? '<span class="cx-select__label--required" aria-hidden="true">*</span>' : ""}</span>
    </label>
    <div class="input-row__control-container">
      <div class="cx-select-container">
        <div class="input-field-container">
          <div class="input-field-container__left">
            <input autocomplete="none" name="${config.name}" id="${config.id}" type="text"
              role="combobox" aria-autocomplete="list" aria-haspopup="listbox"
              aria-controls="${config.id}-listbox" aria-expanded="false"
              ${config.required ? 'aria-required="true"' : ""} class="cx-select-input">
          </div>
        </div>
      </div>
    </div>`;
  container.append(row);

  const input = required(row.querySelector<HTMLInputElement>(`#${config.id}`));
  const host = required(row.querySelector<HTMLElement>(".cx-select-container"));
  let open = false;
  let selected: CxOption | null = config.initialValue
    ? { display: config.initialValue, value: config.initialValue }
    : null;
  if (config.initialValue) input.value = config.initialValue;
  let loaded = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let listbox: HTMLElement | null = null;

  const highlightHtml = (text: string, term: string) => {
    if (!term) return text;
    const idx = text.toLowerCase().indexOf(term.toLowerCase());
    if (idx < 0) return text;
    return `${text.slice(0, idx)}<span class="highlight">${text.slice(idx, idx + term.length)}</span><span>${text.slice(idx + term.length)}</span>`;
  };

  const renderList = (options: readonly CxOption[], term: string, busy = false) => {
    if (!listbox) {
      listbox = doc.createElement("div");
      listbox.setAttribute("role", "listbox");
      listbox.id = `${config.id}-listbox`;
      listbox.className = "cx-select__list";
      host.append(listbox);
    }
    listbox.setAttribute("aria-busy", String(busy));
    listbox.innerHTML = "";
    if (busy) return;
    if (options.length === 0) {
      listbox.textContent = "No results were found.";
      return;
    }
    for (const opt of options) {
      const item = doc.createElement("div");
      item.setAttribute("role", "option");
      item.tabIndex = -1;
      item.className = "cx-select__list-item";
      item.innerHTML = `<div class="cx-select__list-item-container"><span class="cx-select__list-item--content">${highlightHtml(opt.display, term)}</span></div>`;
      item.addEventListener("click", () => {
        selected = opt;
        input.value = opt.value;
        close();
        config.onSelect?.(opt);
      });
      listbox.append(item);
    }
  };

  const close = () => {
    open = false;
    input.setAttribute("aria-expanded", "false");
    listbox?.remove();
    listbox = null;
  };

  const filterLocal = (term: string) => {
    const q = term.toLowerCase();
    return config.initialOptions.filter((o) => {
      const label = o.display.toLowerCase();
      return (config.searchMode ?? "contains") === "startsWith"
        ? label.startsWith(q)
        : label.includes(q);
    });
  };

  input.addEventListener("click", () => {
    if (open) return;
    open = true;
    input.setAttribute("aria-expanded", "true");
    if (!loaded && config.initialLoadMs) {
      renderList([], "", true);
      setTimeout(() => {
        loaded = true;
        if (open) renderList(config.initialOptions, "", false);
      }, config.initialLoadMs);
      return;
    }
    loaded = true;
    renderList(config.initialOptions, "", false);
  });

  input.addEventListener("input", () => {
    const term = input.value;
    if (!open) {
      open = true;
      input.setAttribute("aria-expanded", "true");
    }
    if (debounceTimer) clearTimeout(debounceTimer);
    const runSearch = () => {
      const results = config.remoteSearch ? config.remoteSearch(term) : filterLocal(term);
      if (open) renderList(results, term, false);
    };
    if (config.debounceMs) {
      debounceTimer = setTimeout(runSearch, config.debounceMs);
    } else {
      runSearch();
    }
  });

  // Oracle cx-select wipes the selected value if Escape is pressed while closed.
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (!open && selected) {
        selected = null;
        input.value = "";
        return;
      }
      close();
      input.value = selected?.value ?? "";
    }
  });

  return input;
}

describe("Oracle Recruiting Cloud autofill behavior", () => {
  it("reads inline highlight spans without inserting spaces mid-word", () => {
    const doc = new JSDOM(
      `<div role="option" id="o1"><div class="cx-select__list-item-container"><span class="cx-select__list-item--content"><span class="highlight">Can</span><span>ada</span></span></div></div>
       <div role="option" id="o2"><div class="cx-select__list-item-container"><span class="cx-select__list-item--content"><span class="highlight">TORONTO</span><span>, ON</span></span></div></div>`,
    ).window.document;
    expect(optionText(required(doc.querySelector("#o1")))).toBe("Canada");
    expect(optionText(required(doc.querySelector("#o2")))).toBe("TORONTO, ON");
  });

  it("handles cascading Country -> Address remount, debounced geo-hierarchy search, contextual commit values, and phone country codes", async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <form class="apply-flow__content apply-flow__content-form">
          <div class="apply-flow-block apply-flow-block--profile-import">
            <div class="apply-flow-profile-import">
              <input type="file" aria-label="Import your profile from resume" class="apply-flow-profile-import-awli__file-upload">
            </div>
          </div>
          <div class="apply-flow-block apply-flow-block--personal-information-basic">
            <div class="input-row"><label for="firstName-21">First Name</label><input id="firstName-21" name="firstName" type="text"></div>
            <div class="input-row"><label for="lastName-20">Last Name *</label><input id="lastName-20" name="lastName" type="text" aria-required="true"></div>
            <div class="input-row"><label for="email-25">Email Address</label><input id="email-25" name="email" type="email" readonly value="verified@example.com"></div>
            <div id="phone-code-host"></div>
            <div class="input-row"><input type="tel" aria-label="Phone Number" aria-required="true"></div>
          </div>
          <div class="apply-flow-block apply-flow-block--personal-information-address-v2">
            <div id="country-host"></div>
            <div id="address-fields"></div>
          </div>
        </form>
      </body></html>`,
      {
        url: "https://eeho.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/jobsearch/job/355380/apply/section/1",
      },
    );
    const doc = dom.window.document;
    const addressFields = required(doc.querySelector<HTMLElement>("#address-fields"));

    // Phone country code starts as +44 and uses "+1 (Canada)" option format, committing "+1".
    const phoneCodeInput = mountCxSelect(doc, required(doc.querySelector("#phone-code-host")), {
      id: "country-codes-dropdownphoneNumber",
      name: "phoneNumber",
      label: "Country code",
      initialValue: "+44",
      searchMode: "contains",
      initialOptions: [
        { display: "+1 (United States)", value: "+1" },
        { display: "+44 (United Kingdom)", value: "+44" },
      ],
      remoteSearch: (term) => {
        const all = [
          { display: "+1 (United States)", value: "+1" },
          { display: "+1 (Canada)", value: "+1" },
          { display: "+44 (United Kingdom)", value: "+44" },
        ];
        return all.filter((o) => o.display.toLowerCase().includes(term.toLowerCase()));
      },
    });

    let seq = 30;
    const mountUsAddress = () => {
      addressFields.innerHTML = `<div class="input-row"><label for="addressLine1-${++seq}">Address1 *</label><input id="addressLine1-${seq}" name="addressLine1" aria-required="true"></div>`;
      mountCxSelect(doc, addressFields, {
        id: `city-${++seq}`,
        name: "city",
        label: "City",
        required: true,
        initialOptions: [],
      });
      mountCxSelect(doc, addressFields, {
        id: `region2-${++seq}`,
        name: "region2",
        label: "State",
        required: true,
        initialOptions: [{ display: "TX", value: "TX" }],
      });
      mountCxSelect(doc, addressFields, {
        id: `postalCode-${++seq}`,
        name: "postalCode",
        label: "Postal Code",
        required: true,
        initialOptions: [],
      });
    };

    let caProvinceInput: HTMLInputElement | null = null;
    const mountCanadianAddress = () => {
      addressFields.innerHTML = `<div class="input-row"><label for="addressLine1-${++seq}">Address1 *</label><input id="addressLine1-${seq}" name="addressLine1" aria-required="true"></div>`;
      const caCities: CxOption[] = [
        { display: "100 MILE HOUSE, BC", value: "100 MILE HOUSE" },
        { display: "ABBOTSFORD, BC", value: "ABBOTSFORD" },
      ];
      const caPostals: CxOption[] = [
        { display: "A0A 0A1, AVONDALE, NL", value: "A0A 0A1" },
        { display: "A0A 0A2, HOLYROOD, NL", value: "A0A 0A2" },
      ];
      mountCxSelect(doc, addressFields, {
        id: `city-${++seq}`,
        name: "city",
        label: "City",
        required: true,
        initialOptions: caCities,
        initialLoadMs: 15,
        debounceMs: 60, // Exceeds timing.quietMs (40ms), mirroring Oracle's 500ms vs 400ms!
        remoteSearch: (term) => {
          const q = term.trim().toLowerCase();
          if (q === "toronto") {
            return [
              { display: "TORONTO AMF, ON", value: "TORONTO AMF" },
              { display: "TORONTO, M4Y A03", value: "TORONTO" },
              { display: "TORONTO, ON", value: "TORONTO" },
            ];
          }
          return [];
        },
        onSelect: (opt) => {
          if (opt.display === "TORONTO, ON" && caProvinceInput) {
            caProvinceInput.value = "ON";
          }
        },
      });
      mountCxSelect(doc, addressFields, {
        id: `postalCode-${++seq}`,
        name: "postalCode",
        label: "Postal Code",
        required: true,
        initialOptions: caPostals,
        initialLoadMs: 15,
        debounceMs: 60,
        remoteSearch: (term) =>
          term.trim().toUpperCase() === "M5V 2T6"
            ? [{ display: "M5V 2T6, TORONTO, ON", value: "M5V 2T6" }]
            : [],
      });
      caProvinceInput = mountCxSelect(doc, addressFields, {
        id: `region3-${++seq}`,
        name: "region3",
        label: "Province",
        required: true,
        initialOptions: [
          { display: "AB", value: "AB" },
          { display: "BC", value: "BC" },
          { display: "ON", value: "ON" },
          { display: "QC", value: "QC" },
        ],
        debounceMs: 60,
        remoteSearch: (term) =>
          term.trim().toUpperCase() === "ON" ? [{ display: "ON", value: "ON" }] : [],
      });
    };

    mountCxSelect(doc, required(doc.querySelector("#country-host")), {
      id: "country-18",
      name: "country",
      label: "Country",
      required: true,
      initialValue: "United States",
      searchMode: "startsWith",
      initialOptions: [
        { display: "United States", value: "United States" },
        { display: "Afghanistan", value: "Afghanistan" },
        { display: "Canada", value: "Canada" },
      ],
      onSelect: (opt) => {
        if (opt.value === "Canada") {
          // Synchronously detaches the US address inputs and mounts Canadian ones shortly after.
          addressFields.innerHTML = "";
          setTimeout(mountCanadianAddress, 25);
        }
      },
    });
    mountUsAddress();

    // Verify extraction excludes the profile-import resume parser and locked readonly email.
    const initial = extract(doc, layout);
    expect(initial?.fields.some((f) => f.field.kind === "file")).toBe(false);
    expect(initial?.fields.some((f) => f.field.key === "email")).toBe(false);

    const plannedAnswers: Record<string, AnswerValue> = {
      firstName: { kind: "text", text: "Ada" },
      lastName: { kind: "text", text: "Lovelace" },
      phoneNumber: {
        kind: "search_choice",
        query: "Canada (+1)",
        accept: ["Canada (+1)", "Canada", "+1"],
      },
      "generic:phone_number": { kind: "text", text: "+14165550199" },
      country: { kind: "search_choice", query: "Canada", accept: ["Canada"] },
      addressLine1: { kind: "text", text: "100 King St W" },
      city: {
        kind: "search_choice",
        query: "Toronto",
        accept: ["Toronto, ON, Canada", "Toronto, ON", "Toronto"],
      },
      postalCode: {
        kind: "search_choice",
        query: "M5V 2T6",
        accept: ["M5V 2T6, Toronto, ON", "M5V 2T6"],
      },
      region3: { kind: "search_choice", query: "Ontario", accept: ["Ontario", "ON"] },
    };

    const report = await fill({
      doc,
      layout,
      fields: [],
      actuator: domActuator(),
      timing,
      draftUnresolved: true,
      draft: async (gaps: FormField[]) =>
        gaps.flatMap((field) => {
          const value = plannedAnswers[field.key];
          return value ? [{ key: field.key, answer: ready(value) }] : [];
        }),
    });

    expect(reported(report, "country").status).toBe("verified");
    expect(reported(report, "addressLine1").status).toBe("verified");
    expect(reported(report, "city").status).toBe("verified");
    expect(reported(report, "postalCode").status).toBe("verified");
    expect(reported(report, "region3").status).toBe("verified");
    expect(reported(report, "phoneNumber").status).toBe("verified");
    expect(phoneCodeInput.value).toBe("+1");
    expect(doc.querySelector<HTMLInputElement>('input[name="country"]')?.value).toBe("Canada");
    expect(doc.querySelector<HTMLInputElement>('input[name="addressLine1"]')?.value).toBe(
      "100 King St W",
    );
    expect(doc.querySelector<HTMLInputElement>('input[name="city"]')?.value).toBe("TORONTO");
    expect(doc.querySelector<HTMLInputElement>('input[name="postalCode"]')?.value).toBe("M5V 2T6");
    expect(doc.querySelector<HTMLInputElement>('input[name="region3"]')?.value).toBe("ON");
  });

  it("extracts plural races checkbox group, Hispanic lone checkbox, and probes static options for editable EEO comboboxes", async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <form class="apply-flow__content apply-flow__content-form">
          <div class="input-row input-row--radiogroup" role="group" aria-labelledby="eth-label">
            <label id="eth-label">Ethnicity</label>
            <div class="input-row__control-item">
              <input type="checkbox" class="input-row__hidden-control" id="dq-option-4" value="4" aria-labelledby="label-dq-option-4">
              <label for="dq-option-4">I am Hispanic or Latino.</label>
            </div>
          </div>
          <div class="input-row input-row--radiogroup" role="group" aria-labelledby="race-label">
            <label id="race-label">Select the races you identify with.</label>
            <div class="input-row__control-item">
              <input type="checkbox" class="input-row__hidden-control" id="dq-option-5" value="5" aria-labelledby="label-dq-option-5">
              <label for="dq-option-5">Asian</label>
            </div>
            <div class="input-row__control-item">
              <input type="checkbox" class="input-row__hidden-control" id="dq-option-1" value="1" aria-labelledby="label-dq-option-1">
              <label for="dq-option-1">White</label>
            </div>
          </div>
          <div id="gender-host"></div>
          <div id="vet-host"></div>
          <div class="input-row"><label for="fullName-5">Full Name *</label><input id="fullName-5" name="fullName" aria-required="true"></div>
        </form>
      </body></html>`,
    );
    const doc = dom.window.document;
    const genderInput = mountCxSelect(doc, required(doc.querySelector("#gender-host")), {
      id: "US-STANDARD-ORA_GENDER-STANDARD-10",
      name: "US-STANDARD-ORA_GENDER-STANDARD",
      label: "Gender",
      required: true,
      initialOptions: [
        { display: "Female", value: "Female" },
        { display: "Male", value: "Male" },
        { display: "Nonbinary", value: "Nonbinary" },
        { display: "Do not wish to disclose", value: "Do not wish to disclose" },
      ],
    });
    const vetInput = mountCxSelect(doc, required(doc.querySelector("#vet-host")), {
      id: "US-STANDARD-ORA_VETERAN_STATUS-STANDARD-11",
      name: "US-STANDARD-ORA_VETERAN_STATUS-STANDARD",
      label: "Veteran Status",
      required: false,
      initialOptions: [
        { display: "I AM NOT A PROTECTED VETERAN", value: "I AM NOT A PROTECTED VETERAN" },
        { display: "I CHOOSE NOT TO SELF-IDENTIFY", value: "I CHOOSE NOT TO SELF-IDENTIFY" },
      ],
    });

    const extracted = extract(doc, layout);
    const fields = extracted?.fields.map((f) => f.field) ?? [];
    const hispanic = fields.find((f) => /hispanic/i.test(f.label));
    expect(hispanic).toMatchObject({ kind: "boolean" });
    const races = fields.find((f) => /races/i.test(f.label));
    expect(races).toMatchObject({
      kind: "multi_choice",
      options: {
        mode: "static",
        options: [
          { id: "5", label: "Asian" },
          { id: "1", label: "White" },
        ],
      },
    });

    // Emulate server resolve-profile: EEO comboboxes only resolve once static options are discovered!
    const report = await fill({
      doc,
      layout,
      fields: [],
      actuator: domActuator(),
      timing,
      draftUnresolved: true,
      draft: async (gaps: FormField[]): Promise<{ key: string; answer: FieldAnswer }[]> =>
        gaps.map((field) => {
          if (field.key === "US-STANDARD-ORA_GENDER-STANDARD") {
            if (field.options?.mode === "static") {
              const female = field.options.options.find((o) => o.label === "Female");
              if (female)
                return {
                  key: field.key,
                  answer: ready({ kind: "choice", optionIds: [female.id] }),
                };
            }
            return { key: field.key, answer: { status: "unresolved", value: null, origin: null } };
          }
          if (field.key === "US-STANDARD-ORA_VETERAN_STATUS-STANDARD") {
            if (field.options?.mode === "static") {
              const notVet = field.options.options.find((o) => /not a protected/i.test(o.label));
              if (notVet)
                return {
                  key: field.key,
                  answer: ready({ kind: "choice", optionIds: [notVet.id] }),
                };
            }
            return { key: field.key, answer: { status: "ready", value: null, origin: "profile" } };
          }
          if (field.key === "fullName") {
            return { key: field.key, answer: ready({ kind: "text", text: "Ada Lovelace" }) };
          }
          return { key: field.key, answer: { status: "ready", value: null, origin: "profile" } };
        }),
    });

    expect(reported(report, "US-STANDARD-ORA_GENDER-STANDARD").status).toBe("verified");
    expect(reported(report, "US-STANDARD-ORA_VETERAN_STATUS-STANDARD").status).toBe("verified");
    expect(genderInput.value).toBe("Female");
    expect(vetInput.value).toBe("I AM NOT A PROTECTED VETERAN");
  });
});
