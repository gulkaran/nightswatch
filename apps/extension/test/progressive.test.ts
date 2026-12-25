// @vitest-environment jsdom
import { type FieldAnswer, type FormField, UNRESOLVED_ANSWER } from "@nightswatch/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FillReply, FrameEvent, FrameJob, FrameRequest, Reply } from "../src/lib/messages.js";
import { unwrap } from "../src/lib/messages.js";
import { deferred } from "./deferred.js";

const job: FrameJob = {
  applicationId: "app",
  source: "greenhouse",
  fileNames: { tailored_resume: "Ada.pdf" },
  fields: [],
};
const files = {
  tailored_resume: { name: "Ada.pdf", type: "application/pdf", base64: btoa("%PDF") },
};
function answer(text: string, origin: "ai" | "profile" = "ai"): FieldAnswer {
  return { status: "ready", value: { kind: "text", text }, origin };
}
const why = {
  key: "question_9",
  label: "Why us?",
  source: "api",
  required: true,
  kind: "textarea",
  options: null,
} as const;
let receive: (
  request: FrameRequest,
  sender: { id: string },
  respond: (reply: Reply<FillReply>) => void,
) => void;
function send(request: FrameRequest) {
  return new Promise<Reply<FillReply>>((resolve) => receive(request, { id: "ext" }, resolve)).then(
    unwrap,
  );
}
const requests = vi.fn();
const input = (id: string) => document.getElementById(id) as HTMLInputElement;

let root: ShadowRoot;
let animate: FrameRequestCallback;
beforeEach(async () => {
  vi.spyOn(MutationObserver.prototype, "observe").mockImplementation(() => {});
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, options) {
    root = attach.call(this, options);
    return root;
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(
        private callback: (entries: { target: Element; isIntersecting: boolean }[]) => void,
      ) {}
      observe(target: Element) {
        this.callback([{ target, isIntersecting: true }]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    animate = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  HTMLElement.prototype.checkVisibility = () => true;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 60, y: 80, width: 250, height: 46 }),
  );
  document.body.innerHTML = `<form id="application-form">
    <div class="field"><label for="first_name">First Name*</label><input id="first_name" name="first_name"></div>
    <div class="field"><label for="question_9">Why us?*</label><textarea id="question_9" name="question_9"></textarea></div>
    <div class="field"><label for="resume">Resume*</label><input type="file" name="resume" id="resume"></div>
  </form>`;
  vi.stubGlobal(
    "DataTransfer",
    class {
      files: File[] = [];
      items = { add: (file: File) => this.files.push(file) };
    },
  );
  let held: FileList;
  vi.spyOn(HTMLInputElement.prototype, "files", "set").mockImplementation((value) => {
    if (value) held = value;
  });
  vi.spyOn(HTMLInputElement.prototype, "files", "get").mockImplementation(() => held ?? null);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  requests.mockReset();
  vi.stubGlobal("chrome", {
    runtime: {
      id: "ext",
      getURL: (path: string) => path,
      onMessage: {
        addListener: (listener: typeof receive) => {
          receive = listener;
        },
      },
      sendMessage: async (event: FrameEvent) => ({ ok: true, value: await requests(event) }),
    },
  });
  vi.resetModules();
  await import("../src/content.js");
});
afterEach(async () => {
  await send({ kind: "frame.read", job });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function profile(fields: FormField[]) {
  const answers: Record<string, FieldAnswer> = {
    first_name: answer("Ada", "profile"),
    resume: {
      status: "ready",
      origin: "profile",
      value: { kind: "file", asset: "tailored_resume" },
    },
    last_name: answer("Lovelace", "profile"),
  };
  return {
    fields: fields.map((field) => ({ field, answer: answers[field.key] ?? UNRESOLVED_ANSWER })),
    pendingAiKeys: fields.filter((field) => !answers[field.key]).map((field) => field.key),
  };
}

it("finishes profile, conditional fields and the tailored PDF before a pending draft, without replaying them", async () => {
  const draft = deferred<{ key: string; answer: FieldAnswer }[]>();
  const started = deferred<FormField[]>();
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile") return profile(event.fields);
    if (event.kind === "frame.draft") {
      started.resolve(event.fields);
      return draft.promise;
    }
  });
  input("first_name").addEventListener("change", () => {
    document
      .querySelector("form")
      ?.insertAdjacentHTML(
        "beforeend",
        '<div class="field"><label for="last_name">Last Name*</label><input name="last_name" id="last_name"></div>',
      );
  });
  const result = await send({
    kind: "frame.fill",
    job: { ...job, fields: [{ field: why, answer: UNRESOLVED_ANSWER }] },
    files,
  });
  expect(result.pending).toBe(1);
  const finish = send({ kind: "frame.fill_drafts", applicationId: job.applicationId, files });
  expect(await started.promise).toMatchObject([{ key: "question_9", source: "page" }]);
  expect(input("first_name").value).toBe("Ada");
  expect(input("last_name").value).toBe("Lovelace");
  expect(input("resume").files?.[0]?.name).toBe("Ada.pdf");
  expect(input("question_9").value).toBe("");
  animate(0);
  expect(root.querySelectorAll("button")).toHaveLength(1);
  const badge = root.querySelector("button");
  expect(badge?.title).toBe("Drafting answer…");
  expect(badge?.disabled).toBe(true);
  expect(badge?.hidden).toBe(false);
  input("first_name").value = "Augusta";
  draft.resolve([{ key: "question_9", answer: answer("Your team.") }]);
  const completed = await finish;
  expect(input("question_9").value).toBe("Your team.");
  expect(input("first_name").value).toBe("Augusta");
  expect(completed.report?.fields).toContainEqual(
    expect.objectContaining({
      field: expect.objectContaining({ key: "question_9" }),
      status: "verified",
    }),
  );
  expect(completed.pending).toBe(0);
  expect(badge?.title).toBe("Edit with Nightswatch AI");
  expect(badge?.disabled).toBe(false);
  expect(input("question_9").style.outline).toContain("solid");
});

it("reads AI answers without filling, isolates chat, and revises the live textarea with native events", async () => {
  const form = document.querySelector("form") as HTMLFormElement;
  const control = input("question_9");
  control.value = "The prepared answer";
  input("first_name").value = "Ada";
  const children = [...form.querySelectorAll("*")];
  const revision = deferred<unknown>();
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.field_chat")
      return { messages: [{ role: "user", content: "Earlier instruction" }] };
    if (event.kind === "frame.revise_field") return revision.promise;
  });
  const fields = [
    { field: why, answer: answer(control.value) },
    {
      field: { ...why, key: "first_name", kind: "text" as const, label: "First name" },
      answer: answer("Ada", "profile"),
    },
  ];
  await send({ kind: "frame.read", job: { ...job, fields } });
  animate(0);
  expect(document.querySelectorAll("nightswatch-field-overlays")).toHaveLength(1);
  expect(root.host.parentElement).toBe(document.documentElement);
  expect(root.querySelectorAll("button")).toHaveLength(1);
  expect(root.querySelector("img")?.getAttribute("src")).toBe("nightswatch-crow.png");
  root.querySelector("button")?.click();
  await vi.waitFor(() => expect(root.textContent).toContain("Earlier instruction"));
  const prompt = root.querySelector("textarea") as HTMLTextAreaElement;
  expect(prompt.placeholder).toBe("Ask for an edit…");
  expect([...form.querySelectorAll("*")]).toEqual(children);
  expect((await send({ kind: "frame.read", job: { ...job, fields } })).report?.fields).toHaveLength(
    3,
  );
  control.value = "A manual edit.";
  const events: string[] = [];
  for (const name of ["input", "change"]) control.addEventListener(name, () => events.push(name));
  const setter = vi.fn();
  Object.defineProperty(control, "value", {
    configurable: true,
    get: Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.get,
    set: setter,
  });
  prompt.value = "Make it direct";
  prompt.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true }));
  expect(requests).not.toHaveBeenCalledWith(
    expect.objectContaining({ kind: "frame.revise_field" }),
  );
  prompt.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  expect(requests).toHaveBeenCalledWith({
    kind: "frame.revise_field",
    applicationId: "app",
    fieldKey: why.key,
    edit: { instruction: "Make it direct", fieldLabel: "Why us?", currentText: "A manual edit." },
  });
  expect(root.querySelector<HTMLButtonElement>('[aria-label="Send edit"]')?.disabled).toBe(true);
  revision.resolve({
    text: "Revised.",
    answer: answer("Revised."),
    messages: [
      { role: "user", content: "Make it direct" },
      { role: "assistant", content: "Revised." },
    ],
  });
  await vi.waitFor(() => expect(control.value).toBe("Revised."));
  expect(setter).not.toHaveBeenCalled();
  expect(events).toEqual(["input", "change"]);
  expect(prompt.value).toBe("");
  expect(root.querySelector('[role="log"]')?.textContent).toBe("Make it directRevised.");
  root.querySelector<HTMLButtonElement>(".undo")?.click();
  await vi.waitFor(() => expect(control.value).toBe("A manual edit."));
  expect(events).toEqual(["input", "change", "input", "change"]);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  expect([...form.querySelectorAll("*")]).toEqual(children);
});

it("reopens saved AI chat on a blank form after reload without writing the answer", async () => {
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.field_chat")
      return { messages: [{ role: "assistant", content: "Saved revision" }] };
  });
  const fields = [{ field: why, answer: answer("Saved revision") }];
  await send({ kind: "frame.read", job: { ...job, fields } });
  animate(0);
  const badge = root.querySelector("button");
  expect(badge?.title).toBe("Edit with Nightswatch AI");
  badge?.click();
  await vi.waitFor(() =>
    expect(root.querySelector('[role="log"]')?.textContent).toBe("Saved revision"),
  );
  expect(input("question_9").value).toBe("");
});

it("fills stored AI text immediately, skips deterministic and non-text fields, and switches between questions", async () => {
  const form = document.querySelector("form") as HTMLFormElement;
  const extra = [
    "Last name",
    "Email",
    "Phone",
    "Location",
    "Gender",
    "Consent",
    "Salary",
    "Tell us more",
  ];
  const fields: FrameJob["fields"] = [{ field: why, answer: answer("I build tools.") }];
  for (const [index, label] of extra.entries()) {
    const key = `q${index}`;
    form.insertAdjacentHTML(
      "beforeend",
      `<div class="field"><label for="${key}">${label}</label><input name="${key}" id="${key}"></div>`,
    );
    fields.push({
      field: { ...why, key, label, kind: "text" },
      answer: answer("Example", label === "Tell us more" ? "ai" : "profile"),
    });
  }
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile") return profile(event.fields);
    if (event.kind === "frame.field_chat") return { messages: [] };
  });
  await send({ kind: "frame.fill", job: { ...job, fields }, files });
  animate(0);
  expect(input("question_9").value).toBe("I build tools.");
  expect(requests).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "frame.draft" }));
  const badges = [...root.querySelectorAll("button")];
  expect(badges).toHaveLength(2);
  badges[0]?.click();
  badges[1]?.click();
  expect(root.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  expect(root.querySelector('[role="dialog"]')?.getAttribute("aria-label")).toBe("Tell us more");
  form.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(root.querySelector('[role="dialog"]')).toBeNull();
  input("q7").remove();
  input("question_9").getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 0, y: 10000, width: 300, height: 60 });
  window.dispatchEvent(new Event("scroll"));
  animate(0);
  expect(root.querySelectorAll("button")).toHaveLength(1);
  expect(root.querySelector("button")?.hidden).toBe(true);
});

it("clears processing on a failed draft and leaves the profile and PDF intact", async () => {
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile") return profile(event.fields);
    if (event.kind === "frame.draft") throw new Error("Draft unavailable");
  });
  await send({ kind: "frame.fill", job, files });
  const result = await send({ kind: "frame.fill_drafts", applicationId: job.applicationId, files });
  expect(result.draftError).toBe("Draft unavailable");
  expect(document.querySelector("nightswatch-field-overlays")).toBeNull();
  expect(input("first_name").value).toBe("Ada");
  expect(input("resume").files?.[0]?.name).toBe("Ada.pdf");
});

it("keeps text the person typed while a draft was in flight", async () => {
  const draft = deferred<{ key: string; answer: FieldAnswer }[]>();
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile") return profile(event.fields);
    if (event.kind === "frame.draft") return draft.promise;
  });
  await send({ kind: "frame.fill", job, files });
  const finish = send({ kind: "frame.fill_drafts", applicationId: job.applicationId, files });
  input("question_9").value = "My own answer";
  draft.resolve([{ key: why.key, answer: answer("The AI draft") }]);
  const result = await finish;
  expect(input("question_9").value).toBe("My own answer");
  expect(result.report?.fields.find(({ field }) => field.key === why.key)).toMatchObject({
    observed: { kind: "text", text: "My own answer" },
    expected: { kind: "text", text: "The AI draft" },
    status: "mismatch",
  });
});

it("sends rendered options to the second pass instead of reusing a cached No", async () => {
  document.body.innerHTML = `<form><input type="email" name="email"><input name="first_name" aria-label="First name">
 <input readonly id="prior" role="combobox" aria-label="Prior employment" aria-controls="choices">
 <div role="listbox" id="choices" hidden><div role="option">Never employed here</div><div role="option">Current employee</div></div></form>`;
  const choices = input("choices");
  const prior = input("prior");
  prior.onclick = () => {
    choices.hidden = false;
  };
  prior.onkeydown = (event) => {
    if (event.key === "Escape") choices.hidden = true;
  };
  choices.onclick = (event) => {
    prior.value = (event.target as HTMLElement).textContent ?? "";
    choices.hidden = true;
  };
  let observed: FormField[] = [];
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile")
      return { ...profile(event.fields), pendingAiKeys: ["prior"] };
    if (event.kind === "frame.draft") {
      observed = event.fields;
      return [
        {
          key: "prior",
          answer: {
            status: "ready",
            origin: "ai",
            value: { kind: "choice", optionIds: ["Never employed here"] },
          },
        },
      ];
    }
  });
  const result = await send({
    kind: "frame.fill",
    job: {
      ...job,
      source: "oracle",
      fields: [
        {
          field: {
            key: "prior",
            kind: "single_choice",
            label: "Prior employment",
            source: "page",
            required: true,
            options: { mode: "search" },
          },
          answer: {
            origin: "ai",
            status: "ready",
            value: { kind: "search_choice", query: "No", accept: ["No"] },
          },
        },
      ],
    },
    files: {},
  });
  expect(result.pending).toBe(1);
  expect(prior.value).toBe("");
  const completed = await send({
    kind: "frame.fill_drafts",
    applicationId: job.applicationId,
    files: {},
  });
  expect(observed).toMatchObject([
    {
      key: "prior",
      options: {
        mode: "static",
        options: [{ label: "Never employed here" }, { label: "Current employee" }],
      },
    },
  ]);
  expect(prior.value).toBe("Never employed here");
  expect(completed.report?.fields.find((entry) => entry.field.key === "prior")?.status).toBe(
    "verified",
  );
});

it("keeps manually entered links while filling empty rows", async () => {
  document.body.innerHTML =
    '<form><input name="first_name" aria-label="First name"><label>Link 1<input id="one" value="https://manual.example"></label><label>Link 2<input id="two"></label></form>';
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile")
      return {
        fields: event.fields.map((field) => ({
          field,
          answer: answer("https://profile.example", "profile"),
        })),
        pendingAiKeys: [],
      };
  });
  await send({ kind: "frame.fill", job: { ...job, source: "oracle" }, files: {} });
  expect(input("one").value).toBe("https://manual.example");
  expect(input("two").value).toBe("https://profile.example");
});

it("skips AI drafting and overlays for pre-populated fields and never overlays spinbuttons", async () => {
  document.body.innerHTML = `<form id="application-form">
    <div class="field"><label for="first_name">First Name*</label><input id="first_name" name="first_name"></div>
    <div class="field"><label for="role_desc">Role Description</label><textarea id="role_desc" name="role_desc">Already parsed from resume.</textarea></div>
    <div class="field"><label for="month_spin">Month</label><input id="month_spin" name="month_spin" role="spinbutton" value=""></div>
    <div class="field"><label for="question_9">Why us?*</label><textarea id="question_9" name="question_9"></textarea></div>
  </form>`;
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile") {
      return {
        fields: event.fields.map((field) => ({
          field,
          answer: field.key === "first_name" ? answer("Ada", "profile") : UNRESOLVED_ANSWER,
        })),
        pendingAiKeys: event.fields
          .filter((field) => field.key !== "first_name")
          .map((field) => field.key),
      };
    }
    if (event.kind === "frame.draft") {
      return event.fields.map((field) => ({
        key: field.key,
        answer: answer("Drafted value"),
      }));
    }
  });

  const first = await send({ kind: "frame.fill", job, files: {} });
  expect(input("role_desc").value).toBe("Already parsed from resume.");
  expect(first.report?.fields.find(({ field }) => field.key === "role_desc")).toMatchObject({
    status: "verified",
    observed: { kind: "text", text: "Already parsed from resume." },
  });
  animate(0);
  const badges = [...root.querySelectorAll("button")];
  expect(badges).toHaveLength(1);

  await send({ kind: "frame.fill_drafts", applicationId: job.applicationId, files: {} });
  expect(input("role_desc").value).toBe("Already parsed from resume.");
  expect(requests).not.toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "frame.draft",
      fields: expect.arrayContaining([expect.objectContaining({ key: "role_desc" })]),
    }),
  );
});

it("overwrites truncated Workday roleDescription text with a deterministic profile answer without AI drafting or crow badge", async () => {
  const fullBullets =
    "- Engineered payment form checkout and retry state machine.\n- Reduced failed checkouts by 35%.";
  document.body.innerHTML = `<div data-automation-id="applyFlowMyExpPage">
    <div data-automation-id="formField-roleDescription" data-fkit-id="workExperience-11--roleDescription">
      <label for="workExperience-11--roleDescription">Role Description</label>
      <textarea id="workExperience-11--roleDescription">Engineered payment form</textarea>
    </div>
  </div>`;
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile") {
      return {
        fields: event.fields.map((field) => ({
          field,
          answer:
            field.key === "workExperience-11--roleDescription"
              ? answer(fullBullets, "profile")
              : UNRESOLVED_ANSWER,
        })),
        pendingAiKeys: [],
      };
    }
  });

  const result = await send({
    kind: "frame.fill",
    job: { ...job, source: "workday" },
    files: {},
  });
  animate(0);

  expect(input("workExperience-11--roleDescription").value).toBe(fullBullets);
  expect(result.pending).toBe(0);
  expect(
    result.report?.fields.find(({ field }) => field.key === "workExperience-11--roleDescription"),
  ).toMatchObject({
    status: "verified",
    observed: { kind: "text", text: fullBullets },
  });
  expect(requests).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "frame.draft" }));
  expect(document.querySelector("nightswatch-field-overlays")).toBeNull();
});

it("clears pending and fills a Greenhouse combobox in pass 1 once probing resolves it from profile", async () => {
  document.body.innerHTML = `<form id="application-form">
    <div class="field"><label for="first_name">First Name*</label><input id="first_name" name="first_name"></div>
    <div class="select">
      <div class="select__container">
        <label id="hispanic_ethnicity-label" for="hispanic_ethnicity">Are you Hispanic/Latino?</label>
        <div class="select-shell">
          <div class="select__control">
            <div class="select__value-container">
              <div class="select__placeholder">Select...</div>
              <div class="select__input-container">
                <input id="hispanic_ethnicity" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-labelledby="hispanic_ethnicity-label" type="text" value="">
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </form>`;

  const combo = input("hispanic_ethnicity");
  const shell = combo.closest(".select-shell") as HTMLElement;
  const values = combo.closest(".select__value-container") as HTMLElement;
  let menu: HTMLElement | null = null;
  const close = () => {
    menu?.remove();
    menu = null;
    combo.setAttribute("aria-expanded", "false");
    combo.removeAttribute("aria-controls");
  };
  const open = () => {
    if (menu) return;
    menu = document.createElement("div");
    menu.className = "select__menu";
    const list = document.createElement("div");
    list.setAttribute("role", "listbox");
    list.id = "react-select-hispanic-listbox";
    for (const label of ["Yes", "No", "Decline To Self Identify"]) {
      const opt = document.createElement("div");
      opt.setAttribute("role", "option");
      opt.textContent = label;
      opt.addEventListener("click", () => {
        values.querySelector(".select__placeholder")?.remove();
        values.querySelector(".select__single-value")?.remove();
        const shown = document.createElement("div");
        shown.className = "select__single-value";
        shown.textContent = label;
        values.prepend(shown);
        close();
      });
      list.append(opt);
    }
    menu.append(list);
    shell.append(menu);
    combo.setAttribute("aria-expanded", "true");
    combo.setAttribute("aria-controls", list.id);
  };
  combo.addEventListener("mousedown", open);
  combo.addEventListener("blur", close);

  const resolveCalls: FormField[][] = [];
  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile") {
      resolveCalls.push(event.fields);
      const pendingAiKeys: string[] = [];
      const fields = event.fields.map((field) => {
        if (field.key === "first_name") {
          return { field, answer: answer("Ada", "profile") };
        }
        if (field.key === "hispanic_ethnicity") {
          if (field.kind === "single_choice" && field.options.mode === "static") {
            return {
              field,
              answer: {
                status: "ready" as const,
                origin: "profile" as const,
                value: { kind: "choice" as const, optionIds: ["No"] },
              },
            };
          }
          pendingAiKeys.push(field.key);
        }
        return { field, answer: UNRESOLVED_ANSWER };
      });
      return { fields, pendingAiKeys };
    }
  });

  const result = await send({
    kind: "frame.fill",
    job: { ...job, source: "greenhouse", fields: [] },
    files: {},
  });

  expect(result.pending).toBe(0);
  expect(resolveCalls.flat().filter((f) => f.key === "hispanic_ethnicity")).toEqual([
    expect.objectContaining({
      key: "hispanic_ethnicity",
      options: {
        mode: "static",
        options: [
          { id: "Yes", label: "Yes" },
          { id: "No", label: "No" },
          { id: "Decline To Self Identify", label: "Decline To Self Identify" },
        ],
      },
    }),
  ]);
  expect(
    result.report?.fields.find((entry) => entry.field.key === "hispanic_ethnicity"),
  ).toMatchObject({
    status: "verified",
    observed: { kind: "choice", optionIds: ["No"] },
  });
  expect(values.querySelector(".select__single-value")?.textContent).toBe("No");
  expect(combo.getAttribute("aria-expanded")).toBe("false");
  expect(requests).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "frame.draft" }));
  expect(document.querySelector("nightswatch-field-overlays")).toBeNull();
});

it("clears pending on a generic combobox when second-pass probing resolves it from profile", async () => {
  document.body.innerHTML = `<form>
    <input type="email" name="email" aria-label="Email">
    <input name="first_name" aria-label="First name">
    <input id="hispanic_ethnicity" name="hispanic_ethnicity" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-label="Are you Hispanic/Latino?" type="text" value="">
    <div id="hisp-menu" role="listbox" hidden>
      <div role="option">Yes</div>
      <div role="option">No</div>
      <div role="option">Decline To Self Identify</div>
    </div>
  </form>`;

  const combo = input("hispanic_ethnicity");
  const menu = input("hisp-menu");
  combo.addEventListener("mousedown", () => {
    menu.hidden = false;
    combo.setAttribute("aria-expanded", "true");
    combo.setAttribute("aria-controls", "hisp-menu");
  });
  combo.addEventListener("blur", () => {
    menu.hidden = true;
    combo.setAttribute("aria-expanded", "false");
    combo.removeAttribute("aria-controls");
  });
  menu.addEventListener("click", (event) => {
    combo.value = (event.target as HTMLElement).textContent ?? "";
    menu.hidden = true;
    combo.setAttribute("aria-expanded", "false");
    combo.removeAttribute("aria-controls");
  });

  requests.mockImplementation((event: FrameEvent) => {
    if (event.kind === "frame.resolve_profile") {
      const pendingAiKeys: string[] = [];
      const fields = event.fields.map((field) => {
        if (field.key === "hispanic_ethnicity") {
          if (field.kind === "single_choice" && field.options.mode === "static") {
            return {
              field,
              answer: {
                status: "ready" as const,
                origin: "profile" as const,
                value: { kind: "choice" as const, optionIds: ["No"] },
              },
            };
          }
          pendingAiKeys.push(field.key);
        }
        return { field, answer: UNRESOLVED_ANSWER };
      });
      return { fields, pendingAiKeys };
    }
  });

  const result = await send({
    kind: "frame.fill",
    job: { ...job, source: "oracle", fields: [] },
    files: {},
  });

  expect(result.pending).toBe(0);
  expect(combo.value).toBe("No");
  expect(
    result.report?.fields.find((entry) => entry.field.key === "hispanic_ethnicity"),
  ).toMatchObject({
    status: "verified",
    observed: { kind: "choice", optionIds: ["No"] },
  });
  expect(requests).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "frame.draft" }));
  expect(document.querySelector("nightswatch-field-overlays")).toBeNull();
});
