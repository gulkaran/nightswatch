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
  function upload() {
    const doc = page(
      '<div class="dropzone"><div style="display:none"><input id="cv" type="file" accept=".pdf"></div><span>Drop a document</span><label for="cv">Resume *</label></div>',
    );
    const input = required(doc.querySelector<HTMLInputElement>("#cv"));
    const zone = required(doc.querySelector<HTMLElement>(".dropzone"));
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
  it("does not mistake a rejected filename for a successful upload", async () => {
    const { input, zone, config } = upload();
    input.onchange = () =>
      zone.insertAdjacentHTML(
        "beforeend",
        '<div role="alert">Upload failed for Ada-Resume.pdf</div>',
      );
    expect(reported(await fill(config), "cv")).toMatchObject({
      status: "mismatch",
      observed: null,
    });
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
