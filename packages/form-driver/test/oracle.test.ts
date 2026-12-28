import type { AnswerValue, FieldAnswer, FormField } from "@nightswatch/shared";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  domActuator,
  extract,
  fill,
  GENERIC_BOARD_LAYOUT as layout,
  probePageFields,
} from "../src/index.js";
import { listboxOf, optionText, optionsOf, shownLabels } from "../src/popup.js";
import { listOptions } from "../src/widgets.js";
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
  popupVariant?: "listbox" | "grid";
  initialValue?: string;
  initialOptions: readonly CxOption[];
  searchMode?: "startsWith" | "contains";
  initialLoadMs?: number;
  debounceMs?: number;
  remoteSearch?: (term: string) => CxOption[];
  onSelect?: (option: CxOption) => void;
}

function mountCxSelect(doc: Document, container: HTMLElement, config: CxSelectConfig) {
  const isGrid = config.popupVariant === "grid";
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
              role="combobox" aria-autocomplete="list" aria-haspopup="${isGrid ? "grid" : "listbox"}"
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
      listbox.id = `${config.id}-listbox`;
      listbox.className = "cx-select__list";
      if (isGrid) listbox.tabIndex = -1;
      host.append(listbox);
    }
    listbox.setAttribute("role", busy && isGrid ? "status" : isGrid ? "grid" : "listbox");
    listbox.setAttribute("aria-busy", String(busy));
    listbox.innerHTML = "";
    if (busy) return;
    if (options.length === 0) {
      listbox.textContent = "No results were found.";
      return;
    }
    for (const opt of options) {
      const item = doc.createElement("div");
      item.setAttribute("role", isGrid ? "gridcell" : "option");
      item.tabIndex = -1;
      item.className = "cx-select__list-item";
      item.innerHTML = `<div class="cx-select__list-item-container"><span class="cx-select__list-item--content">${highlightHtml(opt.display, term)}</span></div>`;
      item.addEventListener("click", () => {
        selected = opt;
        input.value = opt.value;
        close();
        config.onSelect?.(opt);
      });
      if (isGrid) {
        const gridRow = doc.createElement("div");
        gridRow.setAttribute("role", "row");
        gridRow.append(item);
        listbox.append(gridRow);
      } else {
        listbox.append(item);
      }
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
          addressFields.innerHTML = "";
          setTimeout(mountCanadianAddress, 25);
        }
      },
    });
    mountUsAddress();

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
            return { key: field.key, answer: { status: "unresolved", value: null, origin: null } };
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

  it("handles live Oracle ARIA grid comboboxes, async role=status loading, single-option gridcell clicks, and ignores unrelated data grids", async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <div role="grid" id="unrelated-table"><div role="row"><div role="gridcell" tabindex="-1">Unrelated Cell</div></div></div>
        <form class="apply-flow__content apply-flow__content-form">
          <div id="gender-host"></div>
          <div id="county-host"></div>
          <div id="other-host"></div>
          <div class="input-row"><label for="fn-1">First Name</label><input id="fn-1" name="firstName" type="text"></div>
        </form>
      </body></html>`,
      {
        url: "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/1",
      },
    );
    const doc = dom.window.document;

    function mountGridCxSelect(
      container: HTMLElement,
      config: {
        id: string;
        name: string;
        label: string;
        initialOptions: CxOption[];
        initialLoadMs?: number;
        remoteSearch?: (term: string) => CxOption[];
      },
    ) {
      const row = doc.createElement("div");
      row.className = "input-row input-row--has-picker";
      row.innerHTML = `
        <label class="input-row__label cx-select__label" for="${config.id}">${config.label}</label>
        <div class="cx-select-container">
          <input autocomplete="none" name="${config.name}" id="${config.id}" type="text"
            role="combobox" aria-autocomplete="list" aria-haspopup="grid"
            aria-controls="${config.id}-listbox" aria-expanded="false" class="cx-select-input">
          <div class="cx-select__listbox" id="${config.id}-listbox-container"></div>
        </div>`;
      container.append(row);
      const input = required(row.querySelector<HTMLInputElement>(`#${config.id}`));
      const box = required(row.querySelector<HTMLElement>(`#${config.id}-listbox-container`));
      let open = false;
      let loaded = false;
      let gridClicks = 0;

      const renderLoading = () => {
        box.innerHTML = `<div role="status" id="${config.id}-listbox" aria-busy="true" tabindex="-1" class="cx-select__list">Loading...</div>`;
      };

      const renderGrid = (options: readonly CxOption[]) => {
        box.innerHTML = "";
        const grid = doc.createElement("div");
        grid.setAttribute("role", "grid");
        grid.id = `${config.id}-listbox`;
        grid.setAttribute("aria-busy", "false");
        grid.tabIndex = -1;
        grid.className = "cx-select__list";
        grid.addEventListener("click", (event) => {
          if (event.target === grid) gridClicks += 1;
        });
        options.forEach((opt, idx) => {
          const r = doc.createElement("div");
          r.setAttribute("role", "row");
          const cell = doc.createElement("div");
          cell.tabIndex = -1;
          cell.setAttribute("role", "gridcell");
          cell.id = `${config.id}-listitem-${idx}`;
          cell.setAttribute("aria-selected", "false");
          cell.className = "cx-select__list-item";
          cell.textContent = opt.display;
          cell.addEventListener("click", () => {
            input.value = opt.value;
            open = false;
            input.setAttribute("aria-expanded", "false");
            box.innerHTML = "";
          });
          r.append(cell);
          grid.append(r);
        });
        box.append(grid);
      };

      input.addEventListener("click", () => {
        if (open) return;
        open = true;
        input.setAttribute("aria-expanded", "true");
        if (!loaded && config.initialLoadMs) {
          renderLoading();
          setTimeout(() => {
            loaded = true;
            if (open) renderGrid(config.initialOptions);
          }, config.initialLoadMs);
          return;
        }
        loaded = true;
        renderGrid(config.initialOptions);
      });

      input.addEventListener("input", () => {
        open = true;
        input.setAttribute("aria-expanded", "true");
        const term = input.value;
        const results = config.remoteSearch
          ? config.remoteSearch(term)
          : config.initialOptions.filter((o) =>
              o.display.toLowerCase().includes(term.toLowerCase()),
            );
        renderGrid(results);
      });

      input.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
          open = false;
          input.setAttribute("aria-expanded", "false");
          box.innerHTML = "";
        }
      });

      return { input, getGridClicks: () => gridClicks };
    }

    const gender = mountGridCxSelect(required(doc.querySelector("#gender-host")), {
      id: "gender-10",
      name: "gender",
      label: "Gender",
      initialLoadMs: timing.quietMs * 3,
      initialOptions: [
        { display: "Female", value: "Female" },
        { display: "Male", value: "Male" },
        { display: "Nonbinary", value: "Nonbinary" },
      ],
    });

    const county = mountGridCxSelect(required(doc.querySelector("#county-host")), {
      id: "region1-11",
      name: "region1",
      label: "County",
      initialOptions: Array.from({ length: 60 }, (_, i) => ({
        display: `County ${i + 1}, MA`,
        value: `County ${i + 1}`,
      })),
      remoteSearch: (term) =>
        term.trim().toLowerCase() === "middlesex"
          ? [{ display: "Middlesex", value: "Middlesex" }]
          : [],
    });

    const otherHost = required(doc.querySelector("#other-host"));
    otherHost.innerHTML = `<label for="plain-cb">Other</label><input id="plain-cb" name="other" role="combobox" aria-haspopup="listbox">`;
    const plainCb = required(doc.querySelector<HTMLInputElement>("#plain-cb"));
    expect(listboxOf(plainCb)).toBeNull();

    const probedGender = await listOptions(
      { kind: "combobox", input: gender.input },
      domActuator(),
      timing,
    );
    expect(probedGender.map((o) => o.label)).toEqual(["Female", "Male", "Nonbinary"]);

    gender.input.click();
    expect(optionsOf(gender.input).map(optionText)).toEqual(["Female", "Male", "Nonbinary"]);
    expect(shownLabels(gender.input)).toEqual([]);
    gender.input.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );

    const report = await fill({
      doc,
      layout,
      fields: [],
      actuator: domActuator(),
      timing,
      draftUnresolved: true,
      draft: async (gaps: FormField[]) =>
        gaps.flatMap((field) => {
          if (field.key === "region1") {
            return [
              {
                key: field.key,
                answer: ready({
                  kind: "search_choice",
                  query: "Middlesex",
                  accept: ["Middlesex, MA", "Middlesex"],
                }),
              },
            ];
          }
          if (field.key === "gender" && field.options?.mode === "static") {
            const male = field.options.options.find((o) => o.label === "Male");
            if (male)
              return [{ key: field.key, answer: ready({ kind: "choice", optionIds: [male.id] }) }];
          }
          if (field.key === "firstName") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "Ada" }) }];
          }
          return [];
        }),
    });

    expect(county.getGridClicks()).toBe(0);
    expect(county.input.value).toBe("Middlesex");
    expect(reported(report, "region1").status).toBe("verified");
    expect(gender.input.value).toBe("Male");
    expect(reported(report, "gender").status).toBe("verified");
  });

  it("extracts cx-select-input--auto-suggest as free-text, commits on blur, and clears aria-invalid without wiping", async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <form class="apply-flow__content apply-flow__content-form">
          <div class="input-row"><label for="firstName-1">First Name</label><input id="firstName-1" name="firstName" type="text"></div>
          <div class="input-row"><label for="lastName-2">Last Name</label><input id="lastName-2" name="lastName" type="text"></div>
          <div class="input-row">
            <label for="addressLine1-38">Address Line 1 *</label>
            <div class="cx-select-container">
              <input name="addressLine1" id="addressLine1-38" type="text"
                role="combobox" aria-autocomplete="list" aria-haspopup="grid"
                aria-controls="addressLine1-38-listbox" aria-expanded="false"
                aria-invalid="true" aria-required="true"
                class="cx-select-input cx-select-input--auto-suggest">
              <div class="cx-select__listbox" id="addressLine1-38-listbox-container"></div>
            </div>
          </div>
        </form>
      </body></html>`,
      {
        url: "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/1",
      },
    );
    const doc = dom.window.document;
    const addrInput = required(doc.querySelector<HTMLInputElement>("#addressLine1-38"));
    const box = required(doc.querySelector<HTMLElement>("#addressLine1-38-listbox-container"));
    let blurred = false;
    let committedValue = "";

    // Simulate Oracle Maps auto-suggest offering a differently formatted suggestion while open,
    // and Knockout committing the free-text value + clearing aria-invalid ONLY on blur.
    addrInput.addEventListener("input", () => {
      addrInput.setAttribute("aria-expanded", "true");
      box.innerHTML = `<div role="grid" id="addressLine1-38-listbox" tabindex="-1"><div role="row"><div role="gridcell" tabindex="-1">150 2nd St, CAMBRIDGE, MASSACHUSETTS, 02141</div></div></div>`;
    });
    addrInput.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        addrInput.setAttribute("aria-expanded", "false");
        box.innerHTML = "";
      }
    });
    addrInput.addEventListener("blur", () => {
      blurred = true;
      committedValue = addrInput.value;
      if (committedValue.trim()) {
        addrInput.setAttribute("aria-invalid", "false");
      }
    });

    const extracted = extract(doc, layout);
    const addrField = extracted?.fields.find((f) => f.field.key === "addressLine1");
    expect(addrField?.widget.kind).toBe("text");
    expect(addrField?.field.kind).toBe("text");

    const report = await fill({
      doc,
      layout,
      fields: [],
      actuator: domActuator(),
      timing,
      draftUnresolved: true,
      draft: async (gaps: FormField[]) =>
        gaps.flatMap((field) => {
          if (field.key === "addressLine1") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "150 Second St" }) }];
          }
          if (field.key === "firstName") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "Ada" }) }];
          }
          if (field.key === "lastName") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "Lovelace" }) }];
          }
          return [];
        }),
    });

    expect(blurred).toBe(true);
    expect(committedValue).toBe("150 Second St");
    expect(addrInput.value).toBe("150 Second St");
    expect(addrInput.getAttribute("aria-invalid")).toBe("false");
    expect(addrInput.getAttribute("aria-expanded")).toBe("false");
    expect(reported(report, "addressLine1").status).toBe("verified");
  });

  it("never corrupts large search comboboxes into static options after a filtered search refusal", async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <form class="apply-flow__content apply-flow__content-form">
          <div id="postal-host"></div>
          <div class="input-row"><label for="fn-2">First Name</label><input id="fn-2" name="firstName" type="text"></div>
          <div class="input-row"><label for="ln-2">Last Name</label><input id="ln-2" name="lastName" type="text"></div>
        </form>
      </body></html>`,
      {
        url: "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/1",
      },
    );
    const doc = dom.window.document;

    const manyPostals: CxOption[] = Array.from({ length: 60 }, (_, i) => ({
      display: `${String(10001 + i)}, TOWN ${i}, MA`,
      value: String(10001 + i),
    }));

    mountCxSelect(doc, required(doc.querySelector("#postal-host")), {
      id: "postalCode-1",
      name: "postalCode",
      label: "Postal Code",
      required: true,
      initialOptions: manyPostals,
      remoteSearch: () => [
        { display: "02141, CAMBRIDGE, MA", value: "02141" },
        { display: "02142, CAMBRIDGE, MA", value: "02142" },
      ],
    });

    const draftedModesForPostal: string[] = [];
    const report = await fill({
      doc,
      layout,
      fields: [],
      actuator: domActuator(),
      timing,
      draftUnresolved: true,
      draft: async (gaps: FormField[]) =>
        gaps.flatMap((field) => {
          if (field.key === "postalCode") {
            draftedModesForPostal.push(field.options?.mode ?? "none");
            return [
              {
                key: field.key,
                answer: ready({
                  kind: "search_choice",
                  query: "99999",
                  accept: ["99999"],
                }),
              },
            ];
          }
          if (field.key === "firstName") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "Ada" }) }];
          }
          if (field.key === "lastName") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "Lovelace" }) }];
          }
          return [];
        }),
    });

    expect(draftedModesForPostal).toEqual(["search"]);
    expect(reported(report, "postalCode").field.options).toEqual({ mode: "search" });
  });

  it("waits for cascading remount spinners to clear before re-extracting newly mounted address fields", async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <form class="apply-flow__content apply-flow__content-form">
          <div id="country-host"></div>
          <div id="address-fields"></div>
          <div id="spinner-host"></div>
          <div class="input-row"><label for="fn-3">First Name</label><input id="fn-3" name="firstName" type="text"></div>
        </form>
      </body></html>`,
      {
        url: "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/1",
      },
    );
    const doc = dom.window.document;
    const addressFields = required(doc.querySelector<HTMLElement>("#address-fields"));
    const spinnerHost = required(doc.querySelector<HTMLElement>("#spinner-host"));

    mountCxSelect(doc, addressFields, {
      id: "region2-1",
      name: "region2",
      label: "State",
      required: true,
      initialOptions: [{ display: "MA", value: "MA" }],
    });

    mountCxSelect(doc, required(doc.querySelector("#country-host")), {
      id: "country-1",
      name: "country",
      label: "Country",
      required: true,
      initialValue: "United States",
      initialOptions: [
        { display: "United States", value: "United States" },
        { display: "Canada", value: "Canada" },
      ],
      onSelect: () => {
        addressFields.innerHTML = "";
        spinnerHost.innerHTML = `<div class="inline-spinner--loading" aria-busy="true">Loading...</div>`;
        setTimeout(() => {
          spinnerHost.innerHTML = "";
          mountCxSelect(doc, addressFields, {
            id: "region3-2",
            name: "region3",
            label: "Province",
            required: true,
            initialOptions: [
              { display: "ON", value: "ON" },
              { display: "BC", value: "BC" },
            ],
          });
        }, timing.quietMs * 3);
      },
    });

    const report = await fill({
      doc,
      layout,
      fields: [],
      actuator: domActuator(),
      timing,
      draftUnresolved: true,
      draft: async (gaps: FormField[]) =>
        gaps.flatMap((field) => {
          if (field.key === "country") {
            return [
              {
                key: field.key,
                answer: ready({ kind: "search_choice", query: "Canada", accept: ["Canada"] }),
              },
            ];
          }
          if (field.key === "region3") {
            if (field.options?.mode === "static") {
              const on = field.options.options.find((o) => o.label === "ON");
              if (on) {
                return [{ key: field.key, answer: ready({ kind: "choice", optionIds: [on.id] }) }];
              }
            }
            return [
              {
                key: field.key,
                answer: ready({ kind: "search_choice", query: "ON", accept: ["ON"] }),
              },
            ];
          }
          if (field.key === "firstName") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "Ada" }) }];
          }
          return [];
        }),
    });

    expect(reported(report, "region3").status).toBe("verified");
    expect(doc.querySelector<HTMLInputElement>('input[name="region3"]')?.value).toBe("ON");
  });

  it("scopes Step 3 Add Experience and Add Education inline subforms by section, saved card count, and strips volatile checkbox suffixes", async () => {
    const expDom = new JSDOM(
      `<!doctype html><html><body>
        <div class="beautiful-timeline">
          <div class="beautiful-timeline__column beautiful-timeline__column--left" data-bind="foreach: experiences">
            <div class="timeline-card">Saved Experience 1</div>
          </div>
          <div class="beautiful-timeline__column beautiful-timeline__column--right" data-bind="foreach: educations"></div>
          <timeline-form-inline>
            <div class="standard-apply-flow-timeline-form">
              <div class="timeline-form-content">
                <form novalidate="">
                  <label for="employerName-10">Employer Name</label>
                  <input id="employerName-10" name="employerName" type="text">
                  <label for="jobTitle-11">Job Title</label>
                  <input id="jobTitle-11" name="jobTitle" type="text">
                  <label for="month-startDate-12">Start Date Month</label>
                  <input id="month-startDate-12" name="startDate" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                  <label for="year-startDate-13">Start Date Year</label>
                  <input id="year-startDate-13" name="startDate" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                  <label for="month-endDate-14">End Date Month</label>
                  <input id="month-endDate-14" name="endDate" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                  <label for="year-endDate-15">End Date Year</label>
                  <input id="year-endDate-15" name="endDate" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                  <input id="af-checkbox-currentJobFlag-57" type="checkbox">
                  <label for="af-checkbox-currentJobFlag-57">Current Job</label>
                  <button type="submit">Add Experience</button>
                </form>
              </div>
            </div>
          </timeline-form-inline>
        </div>
      </body></html>`,
      {
        url: "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/3",
      },
    );
    const expForm = extract(expDom.window.document, layout);
    expect(expForm?.fields.map(({ field }) => field.key)).toEqual([
      "timelineExperience-1--employerName",
      "timelineExperience-1--jobTitle",
      "timelineExperience-1--startDate",
      "timelineExperience-1--startDate#2",
      "timelineExperience-1--endDate",
      "timelineExperience-1--endDate#2",
      "timelineExperience-1--af-checkbox-currentJobFlag",
    ]);

    const editBtn = required(expDom.window.document.querySelector('button[type="submit"]'));
    editBtn.textContent = "Save Experience";
    const editForm = extract(expDom.window.document, layout);
    expect(editForm?.fields.map(({ field }) => field.key)).toEqual([
      "timelineExperience-0--employerName",
      "timelineExperience-0--jobTitle",
      "timelineExperience-0--startDate",
      "timelineExperience-0--startDate#2",
      "timelineExperience-0--endDate",
      "timelineExperience-0--endDate#2",
      "timelineExperience-0--af-checkbox-currentJobFlag",
    ]);

    const eduDom = new JSDOM(
      `<!doctype html><html><body>
        <div class="beautiful-timeline">
          <div class="beautiful-timeline__column beautiful-timeline__column--left" data-bind="foreach: experiences">
            <div class="timeline-card">Saved Experience 1</div>
          </div>
          <div class="beautiful-timeline__column beautiful-timeline__column--right" data-bind="foreach: educations"></div>
          <timeline-form-inline>
            <div class="standard-apply-flow-timeline-form">
              <div class="timeline-form-content">
                <form novalidate="">
                  <div role="radiogroup" aria-labelledby="deg-lbl">
                    <label id="deg-lbl">Degree</label>
                    <button type="button" role="radio">High School Diploma</button>
                    <button type="button" role="radio">Associate Degree</button>
                    <button type="button" role="radio">Bachelor's Degree</button>
                    <button type="button" role="radio">Master's Degree</button>
                    <button type="button" role="radio">MBA</button>
                    <button type="button" role="radio">Doctorate Degree</button>
                    <button type="button" role="radio">PhD</button>
                    <button type="button" role="radio">Other</button>
                  </div>
                  <label for="school-20">School</label>
                  <input id="school-20" name="educationalEstablishment" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                  <label for="month-startDate-21">Start Date Month</label>
                  <input id="month-startDate-21" name="startDate" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                  <label for="year-startDate-22">Start Date Year</label>
                  <input id="year-startDate-22" name="startDate" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                  <label for="month-endDate-23">End Date Month</label>
                  <input id="month-endDate-23" name="endDate" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                  <label for="year-endDate-24">End Date Year</label>
                  <input id="year-endDate-24" name="endDate" role="combobox" aria-autocomplete="list" aria-haspopup="grid">
                  <label for="city-25">City</label>
                  <input id="city-25" name="city" type="text">
                  <input id="af-checkbox-graduatedFlag-89" type="checkbox">
                  <label for="af-checkbox-graduatedFlag-89">Graduated</label>
                  <button type="submit">Add Education</button>
                </form>
              </div>
            </div>
          </timeline-form-inline>
        </div>
      </body></html>`,
      {
        url: "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/3",
      },
    );
    const eduForm = extract(eduDom.window.document, layout);
    expect(eduForm?.fields.map(({ field }) => field.key)).toEqual([
      "timelineEducation-0--generic:degree",
      "timelineEducation-0--educationalEstablishment",
      "timelineEducation-0--startDate",
      "timelineEducation-0--startDate#2",
      "timelineEducation-0--endDate",
      "timelineEducation-0--endDate#2",
      "timelineEducation-0--city",
      "timelineEducation-0--af-checkbox-graduatedFlag",
    ]);

    const probed = await probePageFields({
      doc: eduDom.window.document,
      layout,
      fields: [],
      actuator: domActuator(),
      timing: { pollMs: 5, quietMs: 10, timeoutMs: 50 },
    });
    expect(probed.map((f) => f.key)).toEqual([
      "timelineEducation-0--generic:degree",
      "timelineEducation-0--educationalEstablishment",
      "timelineEducation-0--startDate",
      "timelineEducation-0--startDate#2",
      "timelineEducation-0--endDate",
      "timelineEducation-0--endDate#2",
      "timelineEducation-0--city",
      "timelineEducation-0--af-checkbox-graduatedFlag",
    ]);
  });

  it("ignores toggle dropdown arrow buttons after commit and re-drafts fields whose kind changes on Country remount", async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <form class="apply-flow__content apply-flow__content-form">
          <div id="country-host"></div>
          <div id="address-fields"></div>
          <div class="input-row"><label for="fn-4">First Name</label><input id="fn-4" name="firstName" type="text"></div>
        </form>
      </body></html>`,
      {
        url: "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/1",
      },
    );
    const doc = dom.window.document;
    const addressFields = required(doc.querySelector<HTMLElement>("#address-fields"));

    const mountUsComboboxesWithArrows = () => {
      addressFields.innerHTML = "";
      const postal = mountCxSelect(doc, addressFields, {
        id: "postalCode-10",
        name: "postalCode",
        label: "ZIP Code",
        required: true,
        popupVariant: "grid",
        initialOptions: [{ display: "02141, Cambridge, Middlesex, MA", value: "02141" }],
        onSelect: () => {
          const right = postal.closest(".input-field-container");
          if (right && !right.querySelector(".icon-dropdown-arrow")) {
            const btn = doc.createElement("button");
            btn.type = "button";
            btn.className = "icon-dropdown-arrow";
            btn.setAttribute("aria-label", "Open the drop-down list for ZIP Code.");
            right.append(btn);
          }
        },
      });
      mountCxSelect(doc, addressFields, {
        id: "city-11",
        name: "city",
        label: "City",
        required: true,
        popupVariant: "grid",
        initialOptions: [{ display: "Cambridge, Middlesex, MA", value: "Cambridge" }],
      });
    };

    const mountCanadianTextAddress = () => {
      addressFields.innerHTML = `
        <div class="input-row"><label for="city-20">City</label><input id="city-20" name="city" type="text"></div>
        <div class="input-row"><label for="postal-21">Postal Code</label><input id="postal-21" name="postalCode" type="text"></div>
      `;
    };

    mountCxSelect(doc, required(doc.querySelector("#country-host")), {
      id: "country-10",
      name: "country",
      label: "Country",
      required: true,
      popupVariant: "grid",
      initialValue: "United States",
      initialOptions: [
        { display: "United States", value: "United States" },
        { display: "Canada", value: "Canada" },
      ],
      onSelect: (opt) => {
        if (opt.value === "Canada") {
          addressFields.innerHTML = "";
          setTimeout(mountCanadianTextAddress, 15);
        }
      },
    });
    mountUsComboboxesWithArrows();

    const usReport = await fill({
      doc,
      layout,
      fields: [],
      actuator: domActuator(),
      timing,
      draftUnresolved: true,
      draft: async (gaps: FormField[]) =>
        gaps.flatMap((field) => {
          if (field.key === "country") {
            return [
              {
                key: field.key,
                answer: ready({
                  kind: "search_choice",
                  query: "United States",
                  accept: ["United States"],
                }),
              },
            ];
          }
          if (field.key === "postalCode") {
            return [
              {
                key: field.key,
                answer: ready({
                  kind: "search_choice",
                  query: "02141",
                  accept: ["02141, Cambridge, MA", "02141"],
                }),
              },
            ];
          }
          if (field.key === "city") {
            return [
              {
                key: field.key,
                answer: ready({
                  kind: "search_choice",
                  query: "Cambridge",
                  accept: ["Cambridge, MA", "Cambridge"],
                }),
              },
            ];
          }
          if (field.key === "firstName") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "Ada" }) }];
          }
          return [];
        }),
    });
    expect(reported(usReport, "postalCode").status).toBe("verified");
    expect(reported(usReport, "postalCode").observed).toEqual({
      kind: "search_choice",
      query: "02141",
      accept: ["02141"],
    });

    const caReport = await fill({
      doc,
      layout,
      fields: [],
      actuator: domActuator(),
      timing,
      draftUnresolved: true,
      draft: async (gaps: FormField[]) =>
        gaps.flatMap((field) => {
          if (field.key === "country") {
            return [
              {
                key: field.key,
                answer: ready({ kind: "search_choice", query: "Canada", accept: ["Canada"] }),
              },
            ];
          }
          if (field.key === "city") {
            return [
              {
                key: field.key,
                answer: ready(
                  field.kind === "text"
                    ? { kind: "text", text: "Toronto" }
                    : { kind: "search_choice", query: "Toronto", accept: ["Toronto"] },
                ),
              },
            ];
          }
          if (field.key === "postalCode") {
            return [
              {
                key: field.key,
                answer: ready(
                  field.kind === "text"
                    ? { kind: "text", text: "M5V 2T6" }
                    : { kind: "search_choice", query: "M5V 2T6", accept: ["M5V 2T6"] },
                ),
              },
            ];
          }
          if (field.key === "firstName") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "Ada" }) }];
          }
          return [];
        }),
    });
    expect(reported(caReport, "country").status).toBe("verified");
    expect(reported(caReport, "city").status).toBe("verified");
    expect(reported(caReport, "postalCode").status).toBe("verified");
    expect(doc.querySelector<HTMLInputElement>('input[name="city"]')?.value).toBe("Toronto");
    expect(doc.querySelector<HTMLInputElement>('input[name="postalCode"]')?.value).toBe("M5V 2T6");
  });

  it("matches Oracle school grid options carrying parenthetical acronyms like University of Washington (UW)", async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <timeline-form-inline>
          <div class="standard-apply-flow-timeline-form">
            <div class="timeline-form-content">
              <form novalidate="">
                <div id="school-host"></div>
                <div class="input-row"><label for="edu-city-30">City</label><input id="edu-city-30" name="city" type="text"></div>
                <div class="input-row"><label for="edu-major-30">Major</label><input id="edu-major-30" name="major" type="text"></div>
                <div class="input-row"><input id="af-checkbox-graduatedFlag-30" type="checkbox"><label for="af-checkbox-graduatedFlag-30">Graduated</label></div>
                <button type="submit">Add Education</button>
              </form>
            </div>
          </div>
        </timeline-form-inline>
      </body></html>`,
      {
        url: "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/3",
      },
    );
    const doc = dom.window.document;
    const schoolInput = mountCxSelect(doc, required(doc.querySelector("#school-host")), {
      id: "educationalEstablishment-30",
      name: "educationalEstablishment",
      label: "School",
      popupVariant: "grid",
      debounceMs: 60,
      initialOptions: Array.from({ length: 60 }, (_, i) => ({
        display: `School ${i + 1}`,
        value: `School ${i + 1}`,
      })),
      remoteSearch: (term) =>
        /university of washington/i.test(term)
          ? [
              {
                display: "Michael G. Foster School of Business, University of Washington (UW)",
                value: "Michael G. Foster School of Business, University of Washington (UW)",
              },
              {
                display: "University of Washington (UW)",
                value: "University of Washington (UW)",
              },
              {
                display: "University of Washington, Bothell (UW Bothell)",
                value: "University of Washington, Bothell (UW Bothell)",
              },
            ]
          : [],
    });

    const report = await fill({
      doc,
      layout,
      fields: [],
      actuator: domActuator(),
      timing,
      draftUnresolved: true,
      draft: async (gaps: FormField[]) =>
        gaps.flatMap((field) => {
          if (field.key === "timelineEducation-0--educationalEstablishment") {
            return [
              {
                key: field.key,
                answer: ready({
                  kind: "search_choice",
                  query: "University of Washington",
                  accept: ["University of Washington"],
                  fallbackOptionLabel: "Other",
                }),
              },
            ];
          }
          if (field.key === "timelineEducation-0--city") {
            return [{ key: field.key, answer: ready({ kind: "text", text: "Seattle" }) }];
          }
          return [];
        }),
    });

    expect(reported(report, "timelineEducation-0--educationalEstablishment").status).toBe(
      "verified",
    );
    expect(schoolInput.value).toBe("University of Washington (UW)");
    expect(reported(report, "timelineEducation-0--city").status).toBe("verified");
  });
});
