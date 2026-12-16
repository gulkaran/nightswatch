import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ApplicationField, FieldAnswer, FormField } from "@nightswatch/shared";
import { afterEach, describe, expect, it } from "vitest";
import { type DatabaseHandle, openDatabase } from "../db/client.js";
import {
  listApplicationFields,
  updateFieldAnswerByUser,
  upsertFormFields,
} from "../db/fields-repo.js";
import { seedScenario } from "../db/fixtures/scenarios.js";
import { candidateProfiles } from "../db/schema.js";
import type { ProviderRunRequest, StructuredProviderRunner } from "../providers/index.js";
import { captureFormSchema } from "./capture-form.js";
import { draftAnswers } from "./draft-answers.js";

const TESTDATA = path.join(path.dirname(fileURLToPath(import.meta.url)), "testdata");
const APP_ID = "app-linear-senior-pe";

function readTestdata(file: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(TESTDATA, file), "utf8"));
}

const handles: DatabaseHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.close();
  }
});

/** A seeded app holding a real Greenhouse form, with a phone on the profile. */
async function setup(
  form: { file: string; boardToken: string; externalId: string } = {
    file: "greenhouse-robinhood-7776330.json",
    boardToken: "robinhood",
    externalId: "7776330",
  },
): Promise<DatabaseHandle> {
  const handle = openDatabase(":memory:");
  handles.push(handle);
  seedScenario(handle.db, handle.sqlite, "active-autopilot");
  const profile = handle.db.select().from(candidateProfiles).get();
  if (!profile) {
    throw new Error("seed has no profile");
  }
  handle.db
    .update(candidateProfiles)
    .set({
      detailsJson: JSON.stringify({ ...JSON.parse(profile.detailsJson), phone: "(415) 555-0142" }),
    })
    .run();
  const payload = readTestdata(form.file);
  const captured = await captureFormSchema(
    { source: "greenhouse", boardToken: form.boardToken, externalId: form.externalId },
    {
      // Greenhouse's degree and discipline lists are shared by every board.
      fetchImpl: (async (url: string | URL) => {
        const href = String(url);
        const body = href.includes("/education/degrees")
          ? readTestdata("greenhouse-discord-degrees.json")
          : href.includes("/education/disciplines")
            ? readTestdata("greenhouse-discord-disciplines.json")
            : payload;
        return new Response(JSON.stringify(body), {
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch,
    },
  );
  upsertFormFields(handle.db, APP_ID, captured.fields, {
    replace: true,
    now: new Date().toISOString(),
  });
  return handle;
}

/** A model double that records what it was asked and replies with the given answers. */
function stubRunner(reply: (prompt: string) => unknown): StructuredProviderRunner & {
  prompts: string[];
  systemPrompts: string[];
} {
  const prompts: string[] = [];
  const systemPrompts: string[] = [];
  return {
    prompts,
    systemPrompts,
    async runStructured<T>(request: ProviderRunRequest<T>) {
      prompts.push(request.userPrompt);
      systemPrompts.push(request.systemPrompt);
      return {
        data: request.schema.parse(reply(request.userPrompt)),
        provider: request.provider,
        model: request.model ?? null,
        durationMs: 5,
        retries: 0,
        rawOutput: "",
      };
    },
  };
}

function answerOf(fields: readonly ApplicationField[], key: string): FieldAnswer {
  const row = fields.find((entry) => entry.field.key === key);
  if (!row) {
    throw new Error(`No field ${key}`);
  }
  return row.answer;
}

function fieldOf(fields: readonly ApplicationField[], key: string): FormField {
  const row = fields.find((entry) => entry.field.key === key);
  if (!row) {
    throw new Error(`No field ${key}`);
  }
  return row.field;
}

/** Keys the prompt asked the model to draft. */
function draftedKeys(prompt: string): string[] {
  return [...prompt.matchAll(/- key "([^"]+)":[^\n]*\n(?: {2}options:[^\n]*\n)? {2}TO DRAFT/g)].map(
    (match) => match[1] as string,
  );
}

describe("draftAnswers", () => {
  it("answers profile fields without AI and never drafts sensitive ones", async () => {
    const handle = await setup();
    const runner = stubRunner(() => ({ answers: [] }));
    const result = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner,
      target: { provider: "codex", model: "gpt-test" },
    });
    const fields = result.fields;

    expect(answerOf(fields, "first_name")).toEqual({
      status: "ready",
      value: { kind: "text", text: "Alex" },
      origin: "profile",
    });
    expect(answerOf(fields, "last_name").value).toEqual({ kind: "text", text: "Rivera" });
    expect(answerOf(fields, "email").value).toEqual({
      kind: "text",
      text: "alex.rivera@example.com",
    });
    // The region comes from the profile's location.
    expect(answerOf(fields, "phone").value).toEqual({
      kind: "phone",
      e164: "+14155550142",
      region: "US",
    });
    expect(answerOf(fields, "resume").value).toEqual({ kind: "file", asset: "tailored_resume" });
    expect(answerOf(fields, "resume_text")).toEqual({
      status: "ready",
      value: null,
      origin: "profile",
    });
    // Greenhouse's geocoder lists places as "City, Region, Country".
    expect(answerOf(fields, "candidate-location").value).toEqual({
      kind: "search_choice",
      query: "San Francisco, California, United States",
      accept: ["San Francisco, California, United States", "San Francisco, CA"],
    });
    // Work authorization and sponsorship come from the profile as option ids.
    expect(answerOf(fields, "question_65173355").value).toEqual({
      kind: "choice",
      optionIds: ["1"],
    });
    expect(answerOf(fields, "question_65173356").value).toEqual({
      kind: "choice",
      optionIds: ["0"],
    });
    // EEO defaults to the decline option.
    expect(answerOf(fields, "1258").value).toEqual({ kind: "choice", optionIds: ["7063"] });
    expect(answerOf(fields, "1465").value).toEqual({ kind: "choice", optionIds: ["8294"] });

    const [prompt] = runner.prompts;
    const asked = draftedKeys(prompt ?? "");
    expect(asked).toEqual(
      expect.arrayContaining(["question_65173353", "question_65173359", "question_65173360"]),
    );
    for (const decided of ["first_name", "phone", "question_65173355", "1258", "resume"]) {
      expect(asked).not.toContain(decided);
    }
    // The model sees each choice's option ids.
    expect(prompt).toContain('"672526805" = "I have never worked at Robinhood"');
    expect(result.run).toMatchObject({ provider: "codex", model: "gpt-test" });
  });

  it("leaves sensitive fields unresolved when the profile can't answer them", async () => {
    const handle = await setup();
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "q_salary",
          label: "What are your salary expectations?",
          kind: "text",
          required: true,
          source: "api",
          options: null,
        },
        {
          key: "q_uk",
          label: "Are you legally authorized to work in the United Kingdom?",
          kind: "single_choice",
          required: true,
          source: "api",
          options: {
            mode: "static",
            options: [
              { id: "y", label: "Yes" },
              { id: "n", label: "No" },
            ],
          },
        },
        {
          key: "q_ssn",
          label: "Social Security Number",
          kind: "text",
          required: false,
          source: "api",
          options: null,
        },
      ],
      { replace: false, now: new Date().toISOString() },
    );
    const runner = stubRunner(() => ({ answers: [] }));
    const { fields } = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner,
      target: { provider: "codex" },
    });

    for (const key of ["q_salary", "q_uk", "q_ssn"]) {
      expect(answerOf(fields, key)).toEqual({ status: "unresolved", value: null, origin: null });
      expect(draftedKeys(runner.prompts[0] ?? "")).not.toContain(key);
    }
  });

  it("answers the real Stripe sponsorship, residence, and camelCase EEO questions from the profile", async () => {
    const handle = await setup({
      file: "greenhouse-stripe-8142764.json",
      boardToken: "stripe",
      externalId: "8142764",
    });
    const runner = stubRunner(() => ({ answers: [] }));
    const { fields } = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner,
      target: { provider: "codex" },
    });

    // "Will you require Stripe to sponsor you for a work permit now or in the future" is No.
    expect(answerOf(fields, "question_68699585")).toEqual({
      status: "ready",
      value: { kind: "choice", optionIds: ["748823952"] },
      origin: "profile",
    });
    // Authorization for "the location(s) you selected" names no country, so nobody guesses.
    expect(answerOf(fields, "question_68699584").status).toBe("unresolved");
    // Greenhouse labels this compliance question "VeteranStatus".
    expect(answerOf(fields, "veteran_status").value).toEqual({ kind: "choice", optionIds: ["3"] });
    expect(answerOf(fields, "race").value).toEqual({ kind: "choice", optionIds: ["8"] });
    // The conditional city follow-up applies because the profile is in the US.
    expect(answerOf(fields, "question_69458370").value).toEqual({
      kind: "text",
      text: "San Francisco, CA",
    });
    const asked = draftedKeys(runner.prompts[0] ?? "");
    for (const sensitive of ["question_68699585", "question_68699584", "veteran_status"]) {
      expect(asked).not.toContain(sensitive);
    }
    expect(asked).toEqual(expect.arrayContaining(["question_68699587", "question_68699588"]));
  });

  it("keeps only model answers that fit the field, and flags essays and doubts for review", async () => {
    const handle = await setup();
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "q_why",
          label: "Why Robinhood?",
          kind: "textarea",
          required: true,
          source: "api",
          options: null,
        },
      ],
      { replace: false, now: new Date().toISOString() },
    );
    const runner = stubRunner(() => ({
      answers: [
        // A real option id, accepted as ready.
        { key: "question_65173353", answer: "value", kind: "choice", optionIds: ["672526805"] },
        // An id the field doesn't offer is dropped, leaving the field unresolved.
        { key: "question_65173357", answer: "value", kind: "choice", optionIds: ["999"] },
        // An attestation the model wants a human to read.
        {
          key: "question_65173359",
          answer: "value",
          kind: "choice",
          optionIds: ["672526811"],
          needsReview: true,
        },
        { key: "question_65173360", answer: "blank" },
        {
          key: "q_why",
          answer: "value",
          kind: "text",
          text: "I have shipped trading apps for years.",
        },
        { key: "question_65173358", answer: "unresolved", reason: "No office preference recorded" },
        { key: "not_a_field", answer: "value", kind: "text", text: "ignored" },
      ],
    }));
    const { fields } = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner,
      target: { provider: "codex" },
    });

    expect(answerOf(fields, "question_65173353")).toEqual({
      status: "ready",
      value: { kind: "choice", optionIds: ["672526805"] },
      origin: "ai",
    });
    expect(answerOf(fields, "question_65173357").status).toBe("unresolved");
    expect(answerOf(fields, "question_65173359")).toMatchObject({
      status: "needs_review",
      origin: "ai",
    });
    expect(answerOf(fields, "question_65173360")).toEqual({
      status: "ready",
      value: null,
      origin: "ai",
    });
    expect(answerOf(fields, "q_why")).toMatchObject({ status: "needs_review", origin: "ai" });
    expect(answerOf(fields, "question_65173358").status).toBe("unresolved");
    // A field the model skipped is unresolved, never guessed.
    expect(answerOf(fields, "question_65173351").status).toBe("unresolved");
    expect(fieldOf(fields, "question_65173353").kind).toBe("single_choice");
  });

  it("asks whether the candidate worked at a company against the resume's work history", async () => {
    const handle = await setup();
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "worked_here",
          label: "Have you previously worked at Linear?",
          required: true,
          source: "api",
          kind: "single_choice",
          options: {
            mode: "static",
            options: [
              { id: "1", label: "Yes" },
              { id: "0", label: "No" },
            ],
          },
        },
      ],
      { replace: false, now: new Date().toISOString() },
    );
    const runner = stubRunner(() => ({ answers: [] }));
    await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      fieldKeys: ["worked_here"],
      runner,
      target: { provider: "codex" },
    });

    const [prompt = "", system = ""] = [runner.prompts[0], runner.systemPrompts[0]];
    expect(draftedKeys(prompt)).toEqual(["worked_here"]);
    expect(prompt).toContain("## Resume\nAlex Rivera");
    expect(prompt).toContain("Led frontend architecture for a multi-tenant developer console");
    // Absence from the resume answers the question; it isn't a missing fact.
    expect(system).toContain("The resume's experience is the candidate's employment history.");
    expect(system).toContain(
      'answer "No" for a company it doesn\'t list, with "needsReview": true',
    );
  });

  it("never overwrites a user's answer and drafts only the requested fields", async () => {
    const handle = await setup();
    updateFieldAnswerByUser(handle.db, {
      applicationId: APP_ID,
      fieldKey: "question_65173351",
      value: { kind: "text", text: "A friend at Robinhood" },
    });
    const runner = stubRunner(() => ({
      answers: [{ key: "question_65173351", answer: "value", kind: "text", text: "LinkedIn" }],
    }));
    await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner,
      target: { provider: "codex" },
    });
    expect(answerOf(listApplicationFields(handle.db, APP_ID), "question_65173351")).toEqual({
      status: "ready",
      value: { kind: "text", text: "A friend at Robinhood" },
      origin: "user",
    });

    // A caller may redraft named fields, as the extension's draft endpoint will.
    const redraft = stubRunner(() => ({
      answers: [{ key: "question_65173351", answer: "value", kind: "text", text: "LinkedIn" }],
    }));
    const result = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      fieldKeys: ["question_65173351"],
      runner: redraft,
      target: { provider: "codex" },
    });
    expect(result.draftedKeys).toEqual(["question_65173351"]);
    expect(answerOf(result.fields, "question_65173351")).toMatchObject({
      status: "ready",
      value: { kind: "text", text: "LinkedIn" },
      origin: "ai",
    });
  });
});
