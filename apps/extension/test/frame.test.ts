// @vitest-environment jsdom
import type { AnswerValue, FieldAnswer, FormField } from "@nightswatch/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { attachInFrame, awaitUpload, fillFrame, readFrame } from "../src/lib/frame.js";
import { ATTACH_MARKER, type FrameJob } from "../src/lib/messages.js";
import { missingFields, resumeAttached } from "../src/lib/reports.js";

// A Greenhouse application form, reduced to the markup the board renders for these fields.
const FORM = `
  <form id="application-form">
    <div class="field"><label for="first_name">First Name*</label>
      <input id="first_name" name="first_name" type="text"></div>
    <div class="field"><label for="email">Email*</label>
      <input id="email" name="email" type="text"></div>
    <div class="field"><label for="question_9">Why this team?*</label>
      <input id="question_9" name="question_9" type="text"></div>
    <button type="submit">Submit application</button>
  </form>`;

function textField(key: string, label: string): FormField {
  return { key, label, required: true, source: "api", kind: "text", options: null };
}

const ready = (text: string): FieldAnswer => ({
  status: "ready",
  value: { kind: "text", text },
  origin: "profile",
});

const JOB: FrameJob = {
  applicationId: "app-1",
  source: "greenhouse",
  fields: [
    { field: textField("first_name", "First Name"), answer: ready("Ada") },
    { field: textField("email", "Email"), answer: ready("ada@example.com") },
  ],
  fileNames: {},
};

const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const hasVisibleOutline = (el: HTMLElement) =>
  /\bsolid\b/.test(el.style.outline) && !/\btransparent\b/.test(el.style.outline);
const outlined = () =>
  [...document.querySelectorAll<HTMLElement>("*")]
    .filter(hasVisibleOutline)
    .map((el) => el.id || el.className);

function statuses(reply: ReturnType<typeof readFrame>) {
  return Object.fromEntries(
    (reply.report?.fields ?? []).map((entry) => [entry.field.key, entry.status]),
  );
}

beforeEach(() => {
  document.body.innerHTML = FORM;
});

describe("reading a frame", () => {
  it("reports where the form stands against the plan and writes nothing", () => {
    input("email").value = "ada@work.example";

    const reply = readFrame(document, JOB);

    expect(reply.supported).toBe(true);
    expect(statuses(reply)).toEqual({
      first_name: "mismatch",
      email: "mismatch",
      question_9: "unresolved",
    });
    expect(reply.report?.fields.find((entry) => entry.field.key === "email")?.observed).toEqual({
      kind: "text",
      text: "ada@work.example",
    });
    expect(input("first_name").value).toBe("");
    expect(input("email").value).toBe("ada@work.example");
  });

  it("counts an unchecked required consent box until the person checks it", () => {
    document
      .querySelector("form")
      ?.insertAdjacentHTML(
        "beforeend",
        '<label for="consent">I agree*</label><input id="consent" name="consent" type="checkbox" required>',
      );
    const missing = () => {
      const { report } = readFrame(document, JOB);
      if (!report) throw new Error("Missing form");
      return missingFields([report]).map((field) => field.label);
    };
    expect(missing()).toContain("I agree");
    input("consent").checked = true;
    expect(missing()).not.toContain("I agree");
  });

  it("falls back to the generic layout on boards without a recorded layout", async () => {
    document.body.innerHTML = `
      <form>
        <label for="legal_first">Legal First Name*</label>
        <input id="legal_first" name="legal_first" type="text">
        <label for="work_email">Email Address*</label>
        <input id="work_email" name="work_email" type="email">
        <label for="why">Why Gem?</label>
        <input id="why" name="why" type="text">
      </form>`;

    const profileJob: FrameJob = {
      ...JOB,
      source: "gem",
      fields: JOB.fields.map((entry) => ({
        ...entry,
        field: { ...entry.field, source: "profile" },
      })),
    };

    const reply = readFrame(document, profileJob);
    expect(reply.supported).toBe(true);
    expect(statuses(reply)).toEqual({
      first_name: "mismatch",
      email: "mismatch",
      why: "unresolved",
    });

    const filled = await fillFrame(
      document,
      profileJob,
      {},
      {
        draft: async (gaps) =>
          gaps.map((gap) => ({
            key: gap.key,
            answer: {
              status: "ready",
              value: { kind: "text", text: "Great team" },
              origin: "ai",
            },
          })),
      },
    );
    expect(statuses(filled.reply)).toEqual({
      first_name: "verified",
      email: "verified",
      why: "verified",
    });
    expect(input("legal_first").value).toBe("Ada");
    expect(input("work_email").value).toBe("ada@example.com");
    expect(input("why").value).toBe("Great team");
  });
});

describe("filling a frame", () => {
  it("fills planned answers and outlines the question nobody answered, leaving it blank", async () => {
    const { reply } = await fillFrame(document, JOB, {}, {});

    expect(statuses(reply)).toEqual({
      first_name: "verified",
      email: "verified",
      question_9: "unresolved",
    });
    expect(input("first_name").value).toBe("Ada");
    expect(input("email").value).toBe("ada@example.com");
    expect(input("question_9").value).toBe("");
    expect(outlined()).toEqual(["question_9"]);
    expect(hasVisibleOutline(input("question_9"))).toBe(true);
  });

  it("fills a drafted answer for a question Prepare never saw", async () => {
    const asked: string[] = [];
    const drafted: AnswerValue = { kind: "text", text: "The data platform is the product." };

    const { reply } = await fillFrame(
      document,
      JOB,
      {},
      {
        draft: async (gaps) => {
          asked.push(...gaps.map((gap) => gap.key));
          return gaps.map((gap) => ({
            key: gap.key,
            answer: { status: "ready", value: drafted, origin: "ai" },
          }));
        },
      },
    );

    expect(asked).toEqual(["question_9"]);
    expect(statuses(reply).question_9).toBe("verified");
    expect(input("question_9").value).toBe("The data platform is the product.");
    expect(outlined()).toEqual([]);
  });

  it("outlines the box a person sees, not a widget's tiny inner input", async () => {
    const wrapper = input("question_9").parentElement as HTMLElement;
    wrapper.getBoundingClientRect = () => DOMRect.fromRect({ width: 480, height: 64 });

    await fillFrame(document, JOB, {}, {});

    expect(outlined()).toEqual(["field"]);
    expect(hasVisibleOutline(wrapper)).toBe(true);
    expect(hasVisibleOutline(input("question_9"))).toBe(false);
  });

  it("clears the last fill's outlines once the field is answered", async () => {
    await fillFrame(document, JOB, {}, {});
    input("question_9").value = "Typed by the person";

    await fillFrame(
      document,
      {
        ...JOB,
        fields: [
          ...JOB.fields,
          {
            field: textField("question_9", "Why this team?"),
            answer: ready("Typed by the person"),
          },
        ],
      },
      {},
      {},
    );

    expect(outlined()).toEqual([]);
    expect(input("question_9").style.outline).toBe("");
  });
});

it.each(["Ada-Resume.pdf", "other.pdf"])(
  "never identifies an existing %s as the tailored upload",
  (name) => {
    document
      .querySelector("form")
      ?.insertAdjacentHTML(
        "afterbegin",
        '<div class="field"><label for="resume">Resume*</label><input type="file" name="resume" id="resume"></div>',
      );
    Object.defineProperty(input("resume"), "files", { value: [new File(["other"], name)] });
    const job: FrameJob = {
      ...JOB,
      fileNames: { tailored_resume: "Ada-Resume.pdf" },
      fields: [
        {
          field: { ...textField("resume", "Resume"), kind: "file", options: null },
          answer: {
            status: "ready",
            value: { kind: "file", asset: "tailored_resume" },
            origin: "profile",
          },
        },
      ],
    };
    const { report } = readFrame(document, job);
    if (!report) throw new Error("Missing form");
    expect(report.fields.find((entry) => entry.field.key === "resume")).toMatchObject({
      unverifiedFile: true,
      observed: null,
    });
    expect(resumeAttached([report])).toBe(false);
    expect(missingFields([report], new Set(["resume"])).map((field) => field.key)).not.toContain(
      "resume",
    );
  },
);

it("verifies a tailored upload it attached, then rejects a same-name replacement", async () => {
  document
    .querySelector("form")
    ?.insertAdjacentHTML(
      "afterbegin",
      '<div class="field"><label for="resume">Resume*</label><input type="file" name="resume" id="resume"></div>',
    );
  const originalDataTransfer = globalThis.DataTransfer;
  class FakeDataTransfer {
    private readonly list: File[] = [];
    readonly items = {
      add: (file: File) => {
        this.list.push(file);
      },
    };
    get files(): FileList {
      return this.list as unknown as FileList;
    }
  }

  let currentFiles: FileList = [] as unknown as FileList;
  const originalFiles = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "files");
  Object.defineProperty(HTMLInputElement.prototype, "files", {
    configurable: true,
    get: () => currentFiles,
    set: (value: FileList) => {
      currentFiles = value;
    },
  });
  globalThis.DataTransfer = FakeDataTransfer as unknown as typeof DataTransfer;

  try {
    const job: FrameJob = {
      ...JOB,
      fileNames: { tailored_resume: "Ada-Resume.pdf" },
      fields: [
        {
          field: { ...textField("resume", "Resume"), kind: "file", options: null },
          answer: {
            status: "ready",
            value: { kind: "file", asset: "tailored_resume" },
            origin: "profile",
          },
        },
      ],
    };

    const resume = input("resume");
    resume.addEventListener(
      "change",
      () => {
        currentFiles = [new File(["rejected"], "rejected.pdf")] as unknown as FileList;
      },
      { once: true },
    );
    const failed = await fillFrame(
      document,
      job,
      {
        tailored_resume: { name: "Ada-Resume.pdf", type: "application/pdf", base64: "YWJj" },
      },
      {},
    );
    const rejected = failed.reply.report?.fields.find((entry) => entry.field.key === "resume");
    expect(rejected?.status).toBe("mismatch");
    expect(rejected?.unverifiedFile).toBeUndefined();
    currentFiles = [] as unknown as FileList;

    const { reply } = await fillFrame(
      document,
      job,
      {
        tailored_resume: {
          name: "Ada-Resume.pdf",
          type: "application/pdf",
          base64: Buffer.from("%PDF-1.4 tailored").toString("base64"),
        },
      },
      {},
    );
    expect(reply.report?.fields.find((entry) => entry.field.key === "resume")).toMatchObject({
      status: "verified",
      observed: { kind: "file", asset: "tailored_resume" },
    });
    expect(resumeAttached(reply.report ? [reply.report] : [])).toBe(true);

    const reread = readFrame(document, job);
    expect(reread.report?.fields.find((entry) => entry.field.key === "resume")).toMatchObject({
      status: "verified",
      observed: { kind: "file", asset: "tailored_resume" },
    });
    expect(resumeAttached(reread.report ? [reread.report] : [])).toBe(true);

    currentFiles = [
      new File(["other content"], "Ada-Resume.pdf", { type: "application/pdf" }),
    ] as unknown as FileList;
    const afterReplace = readFrame(document, job);
    expect(afterReplace.report?.fields.find((entry) => entry.field.key === "resume")).toMatchObject(
      {
        status: "mismatch",
        unverifiedFile: true,
        observed: null,
      },
    );
    expect(resumeAttached(afterReplace.report ? [afterReplace.report] : [])).toBe(false);
  } finally {
    if (originalFiles) Object.defineProperty(HTMLInputElement.prototype, "files", originalFiles);
    globalThis.DataTransfer = originalDataTransfer;
  }
});

it("shows the manual confirmation prompt after reload without reporting or filling a survey", async () => {
  const previous = location.href;
  try {
    history.replaceState(null, "", "/application/confirmation");
    document.body.innerHTML =
      '<form><label>Email<input name="email"></label><input name="feedback"></form>';
    const job: FrameJob = { ...JOB, source: "gem" };
    const receipt = { supported: true, confirmed: true, report: null };
    expect(readFrame(document, job)).toEqual(receipt);
    expect((await fillFrame(document, job, {}, {})).reply).toEqual(receipt);
    expect(document.querySelector("input")?.value).toBe("");
  } finally {
    history.replaceState(null, "", previous);
  }
});

it("hands an ignored shadow dropzone to the debugger and verifies its rendered filename", async () => {
  const job: FrameJob = {
    ...JOB,
    source: "gem",
    fileNames: { tailored_resume: "Ada-Resume.pdf" },
    fields: [
      {
        field: { ...textField("resume", "Resume"), kind: "file", options: null },
        answer: {
          status: "ready",
          origin: "profile",
          value: { kind: "file", asset: "tailored_resume" },
        },
      },
    ],
  };
  const file = { name: "Ada-Resume.pdf", type: "application/pdf", base64: "YWJj" };
  const host = document.createElement("file-card");
  document.querySelector("form")?.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML =
    '<div class="dropzone">Drop resume<input hidden type="file" name="resume"></div>';
  const zone = shadow.querySelector("div");
  const target = shadow.querySelector("input");
  if (!zone || !target) throw new Error("Missing upload fixture");
  host.scrollIntoView = () => {};
  zone.scrollIntoView = () => {};
  const originalFiles = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "files");
  const originalTransfer = globalThis.DataTransfer;
  let files: File[] = [];
  class Transfer {
    files: File[] = [];
    items = { add: (file: File) => this.files.push(file) };
  }
  globalThis.DataTransfer = Transfer as unknown as typeof DataTransfer;
  Object.defineProperty(HTMLInputElement.prototype, "files", {
    configurable: true,
    get: () => files,
    set: (value: File[]) => {
      files = value;
    },
  });
  try {
    const { reply } = await fillFrame(document, job, { tailored_resume: file }, {});
    const entry = reply.report?.fields.find(({ field }) => field.key === "resume");
    expect(entry).toMatchObject({ status: "mismatch", observed: null });
    expect(entry?.unverifiedFile).toBeFalsy();
    expect(files[0]?.name).toBe(file.name);
    const attempt = await attachInFrame(document, job, file);
    expect(attempt).toMatchObject({ kind: "rejected", marker: expect.any(String) });
    expect(target.getAttribute(ATTACH_MARKER)).toBe(
      attempt.kind === "rejected" ? attempt.marker : null,
    );
    files = [];
    zone.insertAdjacentHTML("beforeend", "<span>Ada-Resume.pdf</span>");
    expect(await awaitUpload(document, job)).toBe(true);
    expect(statuses(readFrame(document, job)).resume).toBe("verified");
    expect(statuses(readFrame(document, { ...job, applicationId: "other" })).resume).toBe(
      "mismatch",
    );
  } finally {
    globalThis.DataTransfer = originalTransfer;
    if (originalFiles) Object.defineProperty(HTMLInputElement.prototype, "files", originalFiles);
  }
});
