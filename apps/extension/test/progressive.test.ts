import { type FieldAnswer, type FormField, UNRESOLVED_ANSWER } from "@nightswatch/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FillReply, FrameEvent, FrameJob, FrameRequest, Reply } from "../src/lib/messages.js";
import { unwrap } from "../src/lib/messages.js";
// @vitest-environment jsdom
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

beforeEach(async () => {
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
afterEach(() => {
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
});
