import type { AnswerValue } from "@nightswatch/shared";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  answersMatch,
  check,
  detectBlocker,
  domActuator,
  extract,
  fill,
  GENERIC_BOARD_LAYOUT as layout,
} from "../src/index.js";
import { ready, reported } from "./page.js";

const timing = { pollMs: 3, quietMs: 25, timeoutMs: 400 };
const file = { name: "Ada-Resume.pdf", type: "application/pdf", bytes: new Uint8Array([1, 2, 3]) };
const resume = { kind: "file", asset: "tailored_resume" } as const;
const location: AnswerValue = {
  kind: "search_choice",
  query: "Toronto, Ontario, Canada",
  accept: ["Toronto, ON"],
};

function required<T>(value: T | null): T {
  if (value === null) throw new Error("Missing test element");
  return value;
}

function page(markup: string) {
  return new JSDOM(
    `<form><input name="email" type="email"><input name="first" aria-label="First name">${markup}</form>`,
  ).window.document;
}

function plan(doc: Document, answers: Record<string, AnswerValue>) {
  const fields =
    extract(doc, layout)?.fields.flatMap(({ field }) => {
      const value = answers[field.key];
      return value ? [{ field, answer: ready(value) }] : [];
    }) ?? [];
  return { doc, layout, fields, files: { tailored_resume: file }, actuator: domActuator(), timing };
}

describe("open trees and application fields", () => {
  it("fills nested open trees in page order and resolves labels in the control's own tree", async () => {
    const doc = new JSDOM('<span id="label">Wrong</span><job-app></job-app>').window.document;
    const outer = required(doc.querySelector("job-app")).attachShadow({ mode: "open" });
    outer.innerHTML =
      '<form><input name="email" type="email"><candidate-name></candidate-name><input name="last" aria-label="Last name"><input type="password"></form>';
    const inner = required(outer.querySelector("candidate-name")).attachShadow({ mode: "open" });
    inner.innerHTML =
      '<span id="label">First</span><span id="suffix">Name *</span><input name="first" aria-labelledby="label suffix">';
    const config = plan(doc, { first: { kind: "text", text: "Ada" } });
    expect(extract(doc, layout)?.fields.map((entry) => entry.field.key)).toEqual([
      "email",
      "first",
      "last",
    ]);
    expect(reported(await fill(config), "first")).toMatchObject({
      field: { label: "First Name", required: true },
      status: "verified",
    });
    expect(inner.querySelector("input")?.value).toBe("Ada");
    expect(detectBlocker(doc)).toBeNull();
    outer.querySelector("candidate-name")?.setAttribute("hidden", "");
    expect(extract(doc, layout)?.fields.map((entry) => entry.field.key)).toEqual(["email", "last"]);
  });

  it("reads following headings and descriptions without embedded controls, and disambiguates sections", () => {
    const doc =
      page(`<div><input name="city"><h4>City <button>Change</button><span role="alert">Invalid</span></h4></div>
      <input name="bio" aria-describedby="help"><span id="help">Tell us about yourself</span>
      <section><h2>Current role</h2><label>Title<input name="title"></label></section>
      <section><h2>Previous role</h2><label>Title<input name="title"></label></section>`);
    expect(
      extract(doc, layout)
        ?.fields.slice(2)
        .map(({ field }) => field.label),
    ).toEqual(["City", "Tell us about yourself", "Current role - Title", "Previous role - Title"]);
  });

  it("keeps applications with password creation but skips sign-in fields", () => {
    const doc = page(
      '<input type="file" name="resume"><input type="password" aria-label="Create account password">',
    );
    expect(detectBlocker(doc)).toBeNull();
    expect(extract(doc, layout)?.fields.map((entry) => entry.field.key)).toEqual([
      "email",
      "first",
      "resume",
    ]);
    doc.body.innerHTML =
      '<form><input type="email"><input name="username"><input name="code"><input type="password"></form>';
    expect(extract(doc, layout)).toBeNull();
    expect(detectBlocker(doc)?.kind).toBe("login_wall");
  });

  it("drives segmented questions and ARIA radios while leaving navigation alone", async () => {
    const doc =
      page(`<div id="remote"><h3>Work remotely?</h3><button type="button">No</button><button type="button">Yes</button></div>
      <fieldset id="shift"><legend>Shift</legend><button type="button">Day</button><button type="button">Night</button><button type="button">Either</button></fieldset>
      <div role="radiogroup" id="mode" aria-label="Mode"><span role="radio">Office</span><span role="radio">Home</span></div>
      <div><button type="button">Back</button><button type="button">Next</button></div>`);
    doc.querySelector("#remote button:last-child")?.addEventListener("click", (e) => {
      (e.currentTarget as HTMLElement).dataset.state = "on";
    });
    doc
      .querySelector("#shift button:nth-of-type(2)")
      ?.addEventListener("click", (e) =>
        (e.currentTarget as HTMLElement).classList.add("is-selected"),
      );
    doc
      .querySelector("#mode span:last-child")
      ?.addEventListener("click", (e) =>
        (e.currentTarget as HTMLElement).setAttribute("aria-checked", "true"),
      );
    const result = await fill(
      plan(doc, {
        remote: { kind: "boolean", value: true },
        shift: { kind: "choice", optionIds: ["Night"] },
        mode: { kind: "choice", optionIds: ["Home"] },
      }),
    );
    expect(result?.fields.slice(2).map((entry) => [entry.field.label, entry.status])).toEqual([
      ["Work remotely?", "verified"],
      ["Shift", "verified"],
      ["Mode", "verified"],
    ]);
  });
});

describe("file acceptance", () => {
  function upload(
    markup = '<div class="dropzone"><div style="display:none"><input id="cv" type="file" accept=".pdf"></div><span>Drop a document</span><label for="cv">Resume *</label></div>',
  ) {
    const doc = page(markup);
    const input = required(doc.querySelector<HTMLInputElement>("#cv"));
    const zone = required(doc.querySelector<HTMLElement>(".dropzone, .field"));
    const config = plan(doc, { cv: resume });
    // jsdom has no DataTransfer. Exercise the browser path with a native setter and drag events.
    const win = required(doc.defaultView);
    class Transfer {
      files: File[] = [];
      items = { add: (item: File) => this.files.push(item) };
    }
    class Drag extends win.Event {
      dataTransfer: Transfer;
      constructor(name: string, init: EventInit & { dataTransfer: Transfer }) {
        super(name, init);
        this.dataTransfer = init.dataTransfer;
      }
    }
    Object.assign(win, { DataTransfer: Transfer, DragEvent: Drag });
    let files: File[] = [];
    Object.defineProperty(win.HTMLInputElement.prototype, "files", {
      get: () => files,
      set: (value: File[]) => {
        files = value;
      },
    });
    Object.defineProperty(input, "files", {
      get: () => files,
      set: () => {
        throw new Error("shadowed setter");
      },
    });
    return {
      doc,
      zone,
      input,
      config,
      clear: () => {
        files = [];
      },
    };
  }

  it("discovers a hidden input from a visible following label and distinguishes non-resume documents", () => {
    const doc = page(
      '<div hidden><input type="file" id="attachment" accept=".pdf"></div><label for="attachment">Choose a file</label>',
    );
    expect(extract(doc, layout)?.fields.at(-1)?.field).toMatchObject({
      key: "attachment",
      label: "Resume",
    });
    for (const name of ["coverLetter", "transcript", "portfolio"]) {
      doc.querySelector("#attachment")?.setAttribute("name", name);
      expect(extract(doc, layout)?.fields.at(-1)?.field.label).not.toBe("Resume");
    }
  });
  it.each(["clear", "unmount"])("accepts a delayed filename chip after input %s", async (mode) => {
    const { input, zone, config, clear } = upload();
    input.onchange = () => {
      clear();
      if (mode === "unmount") input.remove();
      zone.insertAdjacentHTML("beforeend", "<progress></progress>");
      setTimeout(() => {
        zone.querySelector("progress")?.remove();
        zone.insertAdjacentHTML("beforeend", "<span>Ada-Resume</span>");
      }, 20);
    };
    expect(reported(await fill(config), "cv")).toMatchObject({
      status: "verified",
      field: { label: "Resume", required: true },
    });
    expect(reported(check(config), "cv").observed).toEqual(resume);
  });
  it("drops the actual file when the picker events have no effect", async () => {
    const { doc, zone, config } = upload();
    const events: string[] = [];
    for (const type of ["input", "change", "dragenter", "dragover", "drop"])
      doc.addEventListener(type, (e) => {
        if (e.composed) events.push(e.type);
      });
    zone.ondrop = (e) => {
      zone.insertAdjacentHTML("beforeend", `<span>${e.dataTransfer?.files[0]?.name}</span>`);
    };
    expect(reported(await fill(config), "cv").status).toBe("verified");
    expect(events).toEqual(["input", "change", "dragenter", "dragover", "drop"]);
    expect(zone.textContent).toContain("Ada-Resume.pdf");
  });
  it("forgets a cleared attachment once the remove button disappears", async () => {
    const { input, zone, config, clear } = upload();
    input.onchange = () => {
      clear();
      zone.insertAdjacentHTML(
        "beforeend",
        '<button type="button" aria-label="Remove file">×</button>',
      );
    };
    expect(reported(await fill(config), "cv").status).toBe("verified");
    zone.querySelector("button")?.remove();
    expect(reported(check(config), "cv").status).toBe("mismatch");
  });
  it("attaches through a collapsed file input without invoking its picker", async () => {
    const { input, zone, config } = upload(`<div class="field"><div><a>Attach resume</a></div>
      <div style="display:none"><div><input type="file" id="cv"></div></div>
      <div hidden><textarea></textarea></div></div>`);
    const events: string[] = [];
    for (const type of ["input", "change", "click"])
      zone.addEventListener(type, () => events.push(type));
    expect(reported(await fill(config), "cv").status).toBe("verified");
    expect(events).toEqual(["input", "change"]);
    expect(input.files?.[0]?.name).toBe(file.name);
    expect(reported(check(config), "cv").status).toBe("verified");
  });

  it("uses only the file menu opened by the resume button", async () => {
    const doc = page(`<section><h3 id="heading">Add Resume*</h3><div>
      <button type="button" aria-haspopup="true" aria-labelledby="heading">Select</button>
      </div></section>`);
    doc.body.insertAdjacentHTML(
      "beforeend",
      '<div hidden><input type="file"></div><div hidden><input type="file"></div>',
    );
    const button = required(doc.querySelector("button"));
    const picker = required(doc.querySelector<HTMLInputElement>('input[type="file"]'));
    button.onclick = () => {
      required(picker.parentElement).hidden = false;
    };
    const config = plan(doc, { "generic:resume": resume });
    const assigned: HTMLInputElement[] = [];
    config.actuator.setFiles = async (input, ref) => {
      assigned.push(input);
      button.hidden = true;
      required(button.parentElement).append(ref.name);
      required(picker.parentElement).hidden = true;
    };
    expect(reported(await fill(config), "generic:resume").status).toBe("verified");
    expect(assigned).toEqual([picker]);
    expect(reported(check(config), "generic:resume").status).toBe("verified");
  });

  it("waits for a resume parser to clear and re-enable earlier controls", async () => {
    const { input, doc } = upload('<div class="field"><input type="file" id="cv"></div>');
    const first = required(doc.querySelector<HTMLInputElement>("[name=first]"));
    input.onchange = () => {
      first.disabled = true;
      setTimeout(() => {
        first.value = "";
        first.disabled = false;
      }, 45);
    };
    const config = plan(doc, { cv: resume, first: { kind: "text", text: "Ada" } });
    expect(reported(await fill(config), "first").status).toBe("verified");
    expect(first.value).toBe("Ada");
  });

  it.each([
    "failed to upload",
    "upload failed",
    "error uploading",
    "could not upload",
    "unable to upload",
    "upload error",
  ])("rejects a filename accompanied by %s", async (message) => {
    const { input, zone, config } = upload();
    input.onchange = () =>
      zone.insertAdjacentHTML("beforeend", `<div role="alert">Ada-Resume.pdf ${message}</div>`);
    expect(reported(await fill(config), "cv")).toMatchObject({
      status: "mismatch",
      observed: null,
    });
  });
  it.each(['role="alert"', 'role="status"', 'aria-live="polite"'])(
    "rejects an upload failure in a separate %s notification",
    async (region) => {
      const { input, zone, doc, config } = upload();
      const toast = doc.body.appendChild(doc.createElement("aside")).attachShadow({ mode: "open" });
      input.onchange = () => {
        zone.append(file.name);
        toast.innerHTML = `<div ${region}>${file.name} failed to upload</div>`;
      };
      expect(reported(await fill(config), "cv").status).toBe("mismatch");
    },
  );

  it("ignores unrelated upload failures outside the card", async () => {
    const { input, zone, doc, config } = upload();
    input.onchange = () => {
      zone.append(file.name);
      doc.body.insertAdjacentHTML(
        "beforeend",
        `<p>${file.name} upload failed</p><div role="alert">Other.pdf upload failed</div>`,
      );
    };
    expect(reported(await fill(config), "cv").status).toBe("verified");
  });

  it("never verifies an ignored assignment or a hidden file indicator", async () => {
    const { input, zone, config } = upload();
    zone.insertAdjacentHTML("beforeend", "<span hidden>Ada-Resume.pdf</span>");
    expect(reported(await fill(config), "cv")).toMatchObject({
      status: "mismatch",
      observed: null,
    });
    expect(input.files?.[0]?.name).toBe(file.name);
    expect(reported(check(config), "cv").status).toBe("mismatch");
  });
});

describe("plain phone inputs", () => {
  it.each([
    [
      "Rippling",
      '<div><input role="combobox" aria-label="Search" value="+1 US"></div>',
      "14155550199",
    ],
    [
      "Meta",
      '<div><button type="button" role="combobox" aria-label="Code">+1</button></div>',
      "4155550199",
    ],
    [
      "native select",
      "<select><option>+44</option><option selected>US (+1)</option></select>",
      "(415) 555-0199",
    ],
  ])(
    "writes national digits and verifies the reformatted number on %s",
    async (_, picker, displayed) => {
      const doc = page(
        `<div>${picker}<div><input name="phone" aria-label="Phone number"></div></div>`,
      );
      const input = required(doc.querySelector<HTMLInputElement>("[name=phone]"));
      const config = plan(doc, { phone: { kind: "text", text: "+14155550199" } });
      expect(reported(await fill(config), "phone").status).toBe("verified");
      expect(input.value).toBe("4155550199");
      input.value = displayed;
      expect(reported(check(config), "phone").status).toBe("verified");
      input.value = "(415) 555-0198";
      expect(reported(check(config), "phone").status).toBe("mismatch");
    },
  );

  it.each(['type="tel" placeholder="+1 (000) 000-0000"', 'aria-label="Phone number (+1)"'])(
    "recognizes a calling code in %s",
    async (attrs) => {
      const doc = page(`<input name="phone" ${attrs}>`);
      const config = plan(doc, { phone: { kind: "text", text: "+14155550199" } });
      expect(reported(await fill(config), "phone")).toMatchObject({
        field: { label: "Phone number" },
        status: "verified",
        observed: { text: "4155550199" },
      });
    },
  );

  it("keeps the international prefix without a matching selector and only normalizes phone fields", async () => {
    const doc = page(
      '<select><option>+44</option><option>+1</option></select><input name="phone" aria-label="Phone"><input name="id" aria-label="Employee ID">',
    );
    const value = { kind: "text", text: "+14155550199" } as const;
    const config = plan(doc, { phone: value, id: value });
    await fill(config);
    const phone = required(doc.querySelector<HTMLInputElement>("[name=phone]"));
    expect(phone.value).toBe(value.text);
    phone.value = "(415) 555-0199";
    required(doc.querySelector<HTMLInputElement>("[name=id]")).value = phone.value;
    expect(reported(check(config), "phone").status).toBe("verified");
    expect(reported(check(config), "id").status).toBe("mismatch");
  });
});

it.each(["-- No answer --", "--- Select ---", "- Choose one -"])(
  "reads JazzHR's %s as unset",
  (label) => {
    const doc = page(
      `<select name="shift" aria-label="Shift"><option value="resumator_no_selection">${label}</option><option value="night">Night</option></select>`,
    );
    const result = reported(check(plan(doc, {})), "shift");
    expect(result.observed).toBeNull();
    expect(result.field.options).toEqual({
      mode: "static",
      options: [{ id: "night", label: "Night" }],
    });
  },
);

describe("portals and location searches", () => {
  it.each([
    "Toronto, ON, Canada",
    "Toronto, Ontario, Canada",
    "Toronto, Ontario",
    "Toronto, Canada",
  ])("matches %s", (label) => {
    expect(answersMatch(location, { kind: "search_choice", query: label, accept: [label] })).toBe(
      true,
    );
  });
  it.each(["North Toronto, ON", "Ottawa, Ontario, Canada", "Toronto, Ohio, US", "Toronto, BC"])(
    "refuses %s",
    (label) => {
      expect(answersMatch(location, { kind: "search_choice", query: label, accept: [label] })).toBe(
        false,
      );
    },
  );
  it.each(["chip", "writable"])(
    "selects a portaled result and reads the %s value",
    async (mode) => {
      const doc = page('<div><input role="combobox" name="city" aria-label="Location"></div>');
      doc.body.insertAdjacentHTML(
        "beforeend",
        '<ul role="listbox"><li role="option">Toronto, ON</li></ul>',
      );
      const input = required(doc.querySelector<HTMLInputElement>("[role=combobox]"));
      const menu = doc.createElement("div");
      menu.setAttribute("role", "menu");
      input.oninput = () => {
        doc.body.append(menu);
        menu.innerHTML =
          '<button role="menuitem">Ottawa, ON</button><button role="menuitem">Toronto, Ontario, Canada</button>';
        menu.lastElementChild?.addEventListener("click", () => {
          menu.remove();
          input.value = mode === "writable" ? "Toronto, Ontario, Canada" : "";
          if (mode === "chip")
            input.insertAdjacentHTML(
              "afterend",
              '<span class="chip">Toronto, Ontario, Canada<button>×</button></span>',
            );
        });
      };
      const config = plan(doc, { city: location });
      expect(reported(await fill(config), "city").status).toBe("verified");
      expect(menu.isConnected).toBe(false);
      expect(reported(check(config), "city").observed).toMatchObject({
        accept: ["Toronto, Ontario, Canada"],
      });
    },
  );
  it("uses the city query after empty long and abbreviated searches in a Places-style input", async () => {
    const doc = page('<input name="city" aria-label="Location" class="pac-target-input">');
    const input = required(doc.querySelector<HTMLInputElement>("[name=city]"));
    const queries: string[] = [];
    let picked = false;
    const menu = doc.createElement("div");
    menu.className = "pac-container";
    input.oninput = () => {
      queries.push(input.value);
      menu.remove();
      if (input.value !== "Toronto") return;
      menu.innerHTML = '<div class="pac-item"><span>Toronto</span><span>ON, Canada</span></div>';
      doc.body.append(menu);
      menu.onclick = () => {
        picked = true;
        input.value = "Toronto, ON, Canada";
        menu.remove();
      };
    };
    const report = await fill(plan(doc, { city: { kind: "text", text: "Toronto, ON" } }));
    expect(queries).toContain("Toronto, Ontario, Canada");
    expect(queries.at(-1)).toBe("Toronto");
    expect(picked).toBe(true);
    expect(reported(report, "city")).toMatchObject({
      status: "verified",
      observed: { text: "Toronto, ON, Canada" },
    });
  });
  it("pairs a stored search with a plain text location and ignores a distant popup", async () => {
    const doc = page('<input name="city" aria-label="Location">');
    const input = required(doc.querySelector<HTMLInputElement>("[name=city]"));
    const config = plan(doc, {});
    config.fields.push({
      field: {
        key: "city",
        kind: "single_choice",
        options: { mode: "search" },
        label: "Location",
        required: true,
        source: "profile",
      },
      answer: ready(location),
    });
    const rect = (top: number) => ({
      top,
      bottom: top + 24,
      left: 5,
      right: 205,
      width: 200,
      height: 24,
      x: 5,
      y: top,
      toJSON: () => ({}),
    });
    input.getBoundingClientRect = () => rect(10);
    let selected = "";
    input.oninput = () => {
      if (input.value !== location.query) return;
      for (const top of [700, 35]) {
        const list = doc.createElement("ul");
        list.innerHTML = "<li>Toronto, ON, Canada</li>";
        list.getBoundingClientRect = () => rect(top);
        list.onclick = () => {
          selected = String(top);
          input.value = "Toronto, ON, Canada";
          list.remove();
        };
        doc.body.append(list);
      }
    };
    expect(reported(await fill(config), "city").status).toBe("verified");
    expect(selected).toBe("35");
  });

  it("opens an unlinked button select and reads its visible selection", async () => {
    const doc = page(
      '<button id="city" type="button" role="combobox" aria-label="Location" aria-haspopup="listbox"><span data-placeholder>Select city</span></button>',
    );
    const trigger = required(doc.querySelector<HTMLButtonElement>("#city"));
    const popup = doc.createElement("div");
    popup.setAttribute("role", "listbox");
    popup.innerHTML = '<div role="option">Toronto, Ontario</div>';
    trigger.onclick = () => doc.body.append(popup);
    trigger.onkeydown = (e) => {
      if (e.key === "Escape") popup.remove();
    };
    popup.onclick = () => {
      trigger.innerHTML = "<span>Toronto, Ontario</span><svg><title>Expand</title></svg>";
      popup.remove();
    };
    const config = plan(doc, { city: location });
    expect(reported(await fill(config), "city")).toMatchObject({
      status: "verified",
      observed: { accept: ["Toronto, Ontario"] },
    });
  });
  it("recognizes state and country aliases without accepting a different state", () => {
    const search = (label: string): AnswerValue => ({
      kind: "search_choice",
      query: label,
      accept: [label],
    });
    expect(answersMatch(search("Portland, OR"), search("Portland, Oregon, USA"))).toBe(true);
    expect(answersMatch(search("Portland, OR"), search("Portland, Maine, USA"))).toBe(false);
    expect(answersMatch(search("United States of America"), search("US"))).toBe(true);
    expect(answersMatch(search("Oakland, CA"), search("Oakland, Canada"))).toBe(false);
    expect(answersMatch(search("Indianapolis, IN"), search("Indianapolis, Indiana, USA"))).toBe(
      true,
    );
  });
  it("retains the exact plain text when no autocomplete appears", async () => {
    const doc = page('<input name="city" aria-label="City">');
    const report = await fill(plan(doc, { city: { kind: "text", text: "Toronto, ON" } }));
    expect(reported(report, "city")).toMatchObject({
      status: "verified",
      observed: { text: "Toronto, ON" },
    });
  });
});

it("uses the visible question above a placeholder aria-label", () => {
  const doc = page(
    `<div><span>Authorized to work? *</span>${"<div>".repeat(7)}
      <div role="combobox" id="work" aria-label="Select">Select</div>
    ${"</div>".repeat(7)}</div>`,
  );
  expect(extract(doc, layout)?.fields.at(-1)?.field).toMatchObject({
    label: "Authorized to work?",
    required: true,
  });
});

it("reads a selected combobox with a transparent editor only while its container shows", () => {
  const doc = page('<div><input role="combobox" name="city" aria-label="Location"></div>');
  const config = plan(doc, { city: location });
  const input = required(doc.querySelector<HTMLInputElement>("[name=city]"));
  input.style.opacity = "0";
  input.insertAdjacentHTML("beforebegin", '<span class="select__single-value">Toronto, ON</span>');
  expect(reported(check(config), "city").status).toBe("verified");
  required(input.parentElement).hidden = true;
  expect(reported(check(config), "city").status).toBe("missing");
});

it("excludes sentinel options from available choices and from readback", () => {
  const doc =
    page(`<select name="choice" aria-label="Eligibility"><option value="resumator_no_selection">No answer</option>
    <option value="-1">Please select...</option><option value="0">---</option><option value="1">Yes</option></select>`);
  const config = plan(doc, { choice: { kind: "choice", optionIds: ["1"] } });
  expect(reported(check(config), "choice")).toMatchObject({
    field: { options: { mode: "static", options: [{ id: "1", label: "Yes" }] } },
    observed: null,
    status: "mismatch",
  });
});

it.each(["USA", "U.S.A."])(
  "picks the exact city inside an existing nested suggestion list (%s)",
  async (country) => {
    const doc = page(
      '<div><div><input name="city" aria-label="Current location"></div><div class="dropdown-container"><div class="dropdown-results"></div></div></div>',
    );
    const input = required(doc.querySelector<HTMLInputElement>("[name=city]"));
    const list = required(doc.querySelector<HTMLElement>(".dropdown-results"));
    const picked = `San Francisco, CA, ${country}`;
    input.oninput = () => {
      list.innerHTML = `<div class="dropdown-location">South San Francisco, CA, USA</div><div class="dropdown-location">${picked}</div>`;
      list.lastElementChild?.addEventListener("click", () => {
        input.value = picked;
        list.parentElement?.remove();
      });
    };
    const config = plan(doc, { city: { kind: "text", text: "San Francisco, CA" } });
    expect(reported(await fill(config), "city").status).toBe("verified");
    expect(input.value).toBe(picked);
  },
);

it("searches an editable list opened by a combobox button", async () => {
  const doc = page(
    '<button type="button" role="combobox" id="city" aria-label="Location" aria-controls="popover">Select</button>',
  );
  const button = required(doc.querySelector("button"));
  button.onclick = () => {
    const popup = doc.createElement("div");
    popup.id = "popover";
    popup.innerHTML =
      '<input aria-autocomplete="list" aria-controls="results"><div id="results" role="listbox"></div>';
    doc.body.append(popup);
    const search = required(popup.querySelector("input"));
    search.oninput = () => {
      if (search.value !== location.query) return;
      const option = doc.createElement("div");
      option.setAttribute("role", "option");
      option.textContent = "Toronto, ON";
      option.onclick = () => {
        button.textContent = option.textContent;
        popup.remove();
      };
      popup.lastElementChild?.append(option);
    };
  };
  expect(reported(await fill(plan(doc, { city: location })), "city")).toMatchObject({
    status: "verified",
    observed: { accept: ["Toronto, ON"] },
  });
});

describe("application context", () => {
  it("keeps instructions separate and groups individually keyed demographics", async () => {
    const doc =
      page(`<div><label for="outside">Outside work?</label><div class="help-text">Answer No if none.</div><textarea id="outside" aria-describedby="policy"></textarea><p id="policy">Review the policy.</p></div>
    <fieldset><legend>Ethnicity</legend><label><input id="one" type="checkbox" value="true">Asian</label><label><input id="two" type="checkbox" value="true">White</label></fieldset>
    <label><input type="checkbox" id="consent">Marketing</label>`);
    const fields = extract(doc, layout)?.fields.map((entry) => entry.field) ?? [];
    expect(fields.find((f) => f.key === "outside")).toMatchObject({
      label: "Outside work?",
      helpText: expect.stringContaining("Answer No if none."),
    });
    expect(fields.find((f) => f.key === "outside")?.helpText).toContain("Review the policy.");
    const group = required(fields.find((f) => f.label === "Ethnicity") ?? null);
    expect(group.kind).toBe("multi_choice");
    expect(fields.find((f) => f.key === "consent")?.kind).toBe("boolean");
    expect(
      reported(
        await fill(plan(doc, { [group.key]: { kind: "choice", optionIds: ["one"] } })),
        group.key,
      ).status,
    ).toBe("verified");
  });
  it.each([false, true])(
    "drafts from live labels, including after a failed search (%s)",
    async (filtered) => {
      const doc = page(
        '<input id="prior" role="combobox" aria-label="Prior employment" aria-controls="menu"><div role="listbox" id="menu" hidden></div>',
      );
      const input = required(doc.querySelector<HTMLInputElement>("#prior"));
      const menu = required(doc.querySelector<HTMLElement>("#menu"));
      const label = "I have never worked for this company";
      function show() {
        menu.hidden = false;
        menu.innerHTML = `<div role="option">${label}</div><div role="option">Current employee</div>`;
      }
      input.onclick = () => {
        if (!filtered) show();
      };
      input.oninput = () => {
        if (input.value) show();
      };
      input.onkeydown = (event) => {
        if (event.key === "Escape") menu.hidden = true;
      };
      menu.onclick = () => {
        input.value = label;
        menu.hidden = true;
      };
      const report = await fill({
        ...plan(
          doc,
          filtered ? { prior: { kind: "search_choice", query: "No", accept: ["No"] } } : {},
        ),
        draft: async (gaps) =>
          gaps
            .filter(
              (f) =>
                f.key === "prior" &&
                f.options?.mode === "static" &&
                f.options.options.some((o) => o.label === label),
            )
            .map((f) => ({ key: f.key, answer: ready({ kind: "choice", optionIds: [label] }) })),
      });
      expect(reported(report, "prior").status).toBe("verified");
      expect(input.value).toBe(label);
    },
  );
});

it("searches an editable city instead of restricting it to the initial suggestion", async () => {
  const doc = page(
    '<input role="combobox" aria-autocomplete="list" aria-label="City" id="city" aria-controls="cities"><div id="cities" role="listbox" hidden><div role="option">Seattle</div></div>',
  );
  const input = required(doc.querySelector<HTMLInputElement>("#city"));
  const cities = required(doc.querySelector<HTMLElement>("#cities"));
  input.onclick = () => {
    cities.hidden = false;
  };
  input.oninput = () => {
    cities.hidden = false;
    cities.innerHTML = '<div role="option">Toronto</div>';
  };
  cities.onclick = () => {
    input.value = "Toronto";
    cities.hidden = true;
  };
  const report = await fill({
    ...plan(doc, {}),
    draft: async (fields) =>
      fields
        .filter((field) => field.key === "city" && field.options?.mode === "search")
        .map((field) => ({
          key: field.key,
          answer: ready({ kind: "search_choice", query: "Toronto", accept: ["Toronto"] }),
        })),
  });
  expect(reported(report, "city").status).toBe("verified");
});

it("detects wrapped button groups and sibling-span radio labels", async () => {
  const doc = page(`
    <div id="wrapped">
      <h4>Are you 18 or older?</h4>
      <div class="grid">
        <div><button type="button">Yes</button></div>
        <div><button type="button">No</button></div>
      </div>
    </div>
    <fieldset>
      <legend>Work arrangement</legend>
      <div><input type="radio" name="work_mode" value="on"><span>Remote</span></div>
      <div><input type="radio" name="work_mode" value="on"><span>Hybrid</span></div>
    </fieldset>
  `);
  doc.querySelector("#wrapped button")?.addEventListener("click", (e) => {
    (e.currentTarget as HTMLElement).setAttribute("aria-pressed", "true");
  });
  const fields = extract(doc, layout)?.fields ?? [];
  const age = required(fields.find((f) => f.field.label === "Are you 18 or older?") ?? null);
  expect(age.widget.kind).toBe("yes_no_buttons");
  const mode = required(fields.find((f) => f.field.key === "work_mode") ?? null);
  expect(mode.field.options).toEqual({
    mode: "static",
    options: [
      { id: "Remote", label: "Remote" },
      { id: "Hybrid", label: "Hybrid" },
    ],
  });
  const report = await fill(
    plan(doc, {
      [age.field.key]: { kind: "boolean", value: true },
      work_mode: { kind: "choice", optionIds: ["Hybrid"] },
    }),
  );
  expect(reported(report, age.field.key).status).toBe("verified");
  expect(reported(report, "work_mode").status).toBe("verified");
});

describe("slotted Shadow DOM widgets and DataDome blockers", () => {
  it("reads slotted dropdown options, slotted button values, and national phone digits across Shadow DOM", async () => {
    const dom = new JSDOM(
      `<main>
        <div class="personal">
          <spl-input id="first-name-input"></spl-input>
          <spl-input id="email-input"></spl-input>
          <spl-autocomplete id="city-auto"></spl-autocomplete>
          <spl-phone-field id="phone-field"></spl-phone-field>
        </div>
      </main>`,
    );
    const doc = dom.window.document;

    const firstHost = required(doc.querySelector("#first-name-input"));
    firstHost.attachShadow({ mode: "open" }).innerHTML =
      '<label for="first-name-input">First name*</label><input id="first-name-input" type="text">';
    const emailHost = required(doc.querySelector("#email-input"));
    emailHost.attachShadow({ mode: "open" }).innerHTML =
      '<label for="email-input">Email*</label><input id="email-input" type="email">';

    // SmartRecruiters-style slotted autocomplete: menu is slotted inside a display:none wrapper when closed,
    // and each option's [role="option"] wraps a <slot> inside a nested shadow root.
    const cityHost = required(doc.querySelector("#city-auto"));
    const cityShadow = cityHost.attachShadow({ mode: "open" });
    cityShadow.innerHTML =
      '<spl-dropdown><div slot="trigger"><spl-input id="city-in"></spl-input></div><div slot="menu" id="menu-city" role="listbox"></div></spl-dropdown>';
    const cityDropdown = required(cityShadow.querySelector("spl-dropdown"));
    const cityDropdownShadow = cityDropdown.attachShadow({ mode: "open" });
    cityDropdownShadow.innerHTML =
      '<slot name="trigger"></slot><div class="menu-wrapper" style="display:none"><slot name="menu"></slot></div>';
    const cityInputHost = required(cityShadow.querySelector("#city-in"));
    const cityInputShadow = cityInputHost.attachShadow({ mode: "open" });
    cityInputShadow.innerHTML =
      '<label for="spl-city">City*</label><input id="spl-city" role="combobox" aria-controls="menu-city" aria-expanded="false" type="text">';
    const cityInput = required(cityInputShadow.querySelector<HTMLInputElement>("#spl-city"));
    const cityMenu = required(cityShadow.querySelector<HTMLElement>("#menu-city"));
    const cityMenuWrapper = required(
      cityDropdownShadow.querySelector<HTMLElement>(".menu-wrapper"),
    );
    cityInput.addEventListener("input", () => {
      cityMenuWrapper.style.display = "block";
      cityInput.setAttribute("aria-expanded", "true");
      cityMenu.innerHTML = "";
      for (const label of ["Denver, CO, US", "Detroit, MI, US"]) {
        const item = doc.createElement("spl-dropdown-item");
        item.textContent = label;
        const itemShadow = item.attachShadow({ mode: "open" });
        itemShadow.innerHTML = '<div role="option"><slot></slot></div>';
        itemShadow.querySelector('[role="option"]')?.addEventListener("click", () => {
          cityInput.value = label;
          cityMenuWrapper.style.display = "none";
          cityInput.setAttribute("aria-expanded", "false");
        });
        cityMenu.append(item);
      }
    });

    // SmartRecruiters-style spl-phone-field: country trigger uses <slot name="triggerPrefix"> with Lit
    // comments splitting "+1", and the phone input sits inside a nested <spl-input> shadow root.
    const phoneHost = required(doc.querySelector("#phone-field"));
    const phoneShadow = phoneHost.attachShadow({ mode: "open" });
    phoneShadow.innerHTML =
      '<div class="phone-content"><div class="select-wrap"><spl-select><div slot="triggerPrefix"><span dir="ltr">+<!--?lit$1$-->1</span></div><spl-select-option><span class="country">United States</span><span>+<!--?lit$1$-->1</span></spl-select-option><spl-select-option><span class="country">United Kingdom</span><span>+<!--?lit$1$-->44</span></spl-select-option></spl-select></div><div class="input-wrap"><spl-input id="phone-in"></spl-input></div></div>';
    const splSelect = required(phoneShadow.querySelector("spl-select"));
    const splSelectShadow = splSelect.attachShadow({ mode: "open" });
    splSelectShadow.innerHTML =
      '<button id="country-btn" role="combobox" aria-haspopup="listbox" aria-label="Country code" aria-controls="country-menu"><slot name="triggerPrefix"></slot></button><div class="select-menu-wrap" style="display:none"><div id="country-menu" role="listbox"><slot></slot></div></div>';
    const phoneInputHost = required(phoneShadow.querySelector("#phone-in"));
    const phoneInputShadow = phoneInputHost.attachShadow({ mode: "open" });
    phoneInputShadow.innerHTML = '<input id="spl-phone" type="tel" aria-label="Phone number">';
    const phoneInput = required(phoneInputShadow.querySelector<HTMLInputElement>("#spl-phone"));

    const report = await fill(
      plan(doc, {
        "first-name-input": { kind: "text", text: "Alex" },
        "email-input": { kind: "text", text: "alex@example.com" },
        "spl-city": { kind: "search_choice", query: "Denver, CO", accept: ["Denver, CO, US"] },
        "country-btn": {
          kind: "search_choice",
          query: "United States (+1)",
          accept: ["United States (+1)", "United States", "+1"],
        },
        "spl-phone": { kind: "text", text: "+14155550199" },
      }),
    );

    expect(reported(report, "spl-city")).toMatchObject({ status: "verified" });
    expect(cityInput.value).toBe("Denver, CO, US");
    expect(reported(report, "country-btn")).toMatchObject({ status: "verified" });
    expect(reported(report, "spl-phone")).toMatchObject({ status: "verified" });
    expect(phoneInput.value).toBe("4155550199");
  });

  it("detects DataDome challenge frames and full-page restrictions as captcha blockers", () => {
    const frameDoc = new JSDOM(
      '<iframe src="https://geo.captcha-delivery.com/captcha/?initialCid=abc"></iframe>',
    ).window.document;
    expect(detectBlocker(frameDoc)).toMatchObject({ kind: "captcha" });

    const blockedDoc = new JSDOM(
      '<title>smartrecruiters.com</title><script src="https://ct.captcha-delivery.com/c.js"></script><h1>Access is temporarily restricted</h1><p>We detected unusual activity from your device or network.</p>',
    ).window.document;
    expect(detectBlocker(blockedDoc)).toMatchObject({ kind: "captcha" });
  });
});
