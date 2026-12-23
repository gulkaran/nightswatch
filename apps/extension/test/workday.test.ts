// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AnswerValue, FieldAnswer, FormField } from "@nightswatch/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { fillFrame, readFrame } from "../src/lib/frame.js";
import type { FrameJob } from "../src/lib/messages.js";

const FIXTURE = path.join(
  import.meta.dirname,
  "../../../packages/form-driver/test/fixtures/workday-constructed-apply.html",
);

/** Loads the constructed Workday page into this document and runs the script that plays Workday. */
function loadWorkday(): void {
  const html = readFileSync(FIXTURE, "utf8");
  document.documentElement.innerHTML = new DOMParser().parseFromString(
    html,
    "text/html",
  ).documentElement.innerHTML;
  for (const script of document.querySelectorAll("script")) {
    new Function(script.textContent ?? "")();
  }
}

function profileField(label: string): FormField {
  return {
    key: `profile-${label}`,
    label,
    required: true,
    source: "profile",
    kind: "text",
    options: null,
  };
}

const ready = (text: string): FieldAnswer => ({
  status: "ready",
  value: { kind: "text", text },
  origin: "profile",
});

/** What Prepare stored for a Workday posting: the profile fields alone. */
const JOB: FrameJob = {
  applicationId: "app-1",
  source: "workday",
  fields: [
    { field: profileField("First name"), answer: ready("Ada") },
    { field: profileField("Last name"), answer: ready("Lovelace") },
  ],
  fileNames: {},
};

const DRAFTS: Record<string, AnswerValue> = {
  candidateIsPreviousWorker: { kind: "choice", optionIds: ["false"] },
  "country--country": { kind: "choice", optionIds: ["Canada"] },
  "address--city": { kind: "text", text: "Toronto" },
  "phoneNumber--phoneType": { kind: "choice", optionIds: ["Mobile"] },
  "phoneNumber--phoneNumber": { kind: "text", text: "4165550134" },
};

beforeEach(loadWorkday);

describe("reading a Workday step after drafting it", () => {
  it("reads drafted answers back as verified, dropdowns by option id", async () => {
    const filled = await fillFrame(
      document,
      JOB,
      {},
      {
        draft: async (gaps) =>
          gaps.flatMap((gap) => {
            const value = DRAFTS[gap.key];
            return value
              ? [{ key: gap.key, answer: { status: "ready", value, origin: "ai" } }]
              : [];
          }),
      },
    );
    // What the frame reads when the person presses Save and Continue.
    const reply = readFrame(document, filled.job);

    const read = Object.fromEntries(
      (reply.report?.fields ?? []).map((entry) => [
        entry.field.key,
        [entry.status, entry.observed],
      ]),
    );
    expect(read).toMatchObject({
      candidateIsPreviousWorker: ["verified", { kind: "choice", optionIds: ["false"] }],
      "country--country": ["verified", { kind: "choice", optionIds: ["Canada"] }],
      "address--city": ["verified", { kind: "text", text: "Toronto" }],
      "phoneNumber--phoneType": ["verified", { kind: "choice", optionIds: ["Mobile"] }],
      "phoneNumber--phoneNumber": ["verified", { kind: "text", text: "4165550134" }],
      "source--source": ["unresolved", null],
    });
    expect(filled.reply.report?.fields.map((entry) => [entry.field.key, entry.status])).toEqual(
      reply.report?.fields.map((entry) => [entry.field.key, entry.status]),
    );
  });
});

describe("Workday cross-step resume recognition", () => {
  it("recognizes a resume uploaded on Autofill with Resume when rendered on My Experience for the same application", async () => {
    const { JSDOM } = await import("jsdom");
    const realFixture = path.join(
      import.meta.dirname,
      "../../../packages/form-driver/test/fixtures/workday-homedepot-apply.html",
    );
    const dom = new JSDOM(readFileSync(realFixture, "utf8"), {
      url: "https://homedepot.wd5.myworkdayjobs.com/en-US/CareerDepot/job/GEORGIA/SWE_Req1/apply/autofillWithResume",
      runScripts: "dangerously",
    });
    const doc = dom.window.document;
    const win = dom.window;

    class Transfer {
      files: File[] = [];
      items = { add: (file: File) => this.files.push(file) };
    }
    let currentFiles: File[] = [];
    Object.assign(win, { DataTransfer: Transfer });
    Object.defineProperty(win.HTMLInputElement.prototype, "files", {
      configurable: true,
      get: () => currentFiles,
      set: (value: File[]) => {
        currentFiles = value;
      },
    });
    win.HTMLElement.prototype.scrollIntoView = () => {};

    const resumeJob: FrameJob = {
      applicationId: "app-wd-1",
      source: "workday",
      fields: [],
      fileNames: { tailored_resume: "Ada-Lovelace-Resume.pdf" },
    };
    const pdf = {
      tailored_resume: {
        name: "Ada-Lovelace-Resume.pdf",
        type: "application/pdf",
        base64: Buffer.from("%PDF-1.4").toString("base64"),
      },
    };
    const step1 = await fillFrame(doc, resumeJob, pdf, {
      draft: async (gaps) =>
        gaps
          .filter((g) => g.kind === "file")
          .map((g) => ({
            key: g.key,
            answer: {
              status: "ready",
              origin: "profile",
              value: { kind: "file", asset: "tailored_resume" },
            },
          })),
    });
    expect(step1.reply.report?.fields.find((f) => f.field.key === "resumeUpload")?.status).toBe(
      "verified",
    );

    // Advance past My Information to My Experience where Workday shows the uploaded file.
    doc.querySelector<HTMLElement>('[data-automation-id="pageFooterNextButton"]')?.click();
    doc.querySelector<HTMLElement>('[data-automation-id="pageFooterNextButton"]')?.click();

    const step3Job: FrameJob = {
      ...step1.job,
      fields: [
        ...step1.job.fields,
        {
          field: {
            key: "resumeAttachments--attachments",
            label: "Resume/CV",
            kind: "file",
            required: true,
            source: "page",
            options: null,
          },
          answer: {
            status: "ready",
            origin: "profile",
            value: { kind: "file", asset: "tailored_resume" },
          },
        },
      ],
    };
    const readStep3 = readFrame(doc, step3Job);
    expect(
      readStep3.report?.fields.find((f) => f.field.key === "resumeAttachments--attachments"),
    ).toMatchObject({
      status: "verified",
      observed: { kind: "file", asset: "tailored_resume" },
    });
  });
});
