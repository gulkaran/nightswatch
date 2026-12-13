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
              ? [{ key: gap.key, answer: { status: "needs_review", value, origin: "ai" } }]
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
