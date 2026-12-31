import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ApplicationField, FieldAnswer, FormField, ResumeDocument } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { DatabaseHandle } from "../db/client.js";
import {
  listApplicationFields,
  updateFieldAnswerByUser,
  upsertFormFields,
  writeFieldAnswers,
} from "../db/fields-repo.js";
import { upsertPostingDescription } from "../db/posting-storage.js";
import { applications, candidateProfiles, knowledgeDocs, tailoredResumes } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import type { ProviderRunRequest, StructuredProviderRunner } from "../providers/index.js";
import { captureFormSchema } from "./capture-form.js";
import { researchCompanyBrief } from "./company-research.js";
import {
  draftAnswers,
  isSubstantiveProseField,
  resolveProfileAnswers,
  reviseAnswerText,
  selectDraftEvidenceCards,
  selectRevisionEvidenceCards,
} from "./draft-answers.js";
import {
  DEFAULT_DRAFT_ANSWERS_PROMPT,
  HUMANIZER_EDITOR_SYSTEM_PROMPT,
  PROSE_WRITER_SYSTEM_PROMPT,
} from "./draft-prompt.js";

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
  const handle = openTestDatabase();
  handles.push(handle);
  seedTestScenario(handle.db, handle.sqlite, "active-autopilot");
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

function adaptProseAnswers(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || !("answers" in raw) || !Array.isArray(raw.answers)) {
    return raw;
  }
  return {
    answers: raw.answers.map((entry: Record<string, unknown>) => {
      if (entry.answer === "blank") {
        return { key: entry.key, blank: true };
      }
      if (typeof entry.text === "string") {
        return { key: entry.key, text: entry.text };
      }
      return entry;
    }),
  };
}

function extractHumanizerDrafts(prompt: string): Array<{ key: string; text: string }> {
  const results: Array<{ key: string; text: string }> = [];
  const pattern =
    /### key ("(?:[^"\\]|\\.)*")\nQuestion:[^\n]*(?:\nHelp:[^\n]*)?\nDraft:\n([\s\S]*?)(?=\n\n### key |$)/g;
  for (const match of prompt.matchAll(pattern)) {
    const key = JSON.parse(match[1] as string) as string;
    const text = (match[2] as string).trim();
    results.push({ key, text });
  }
  return results;
}

/** A model double that records what it was asked and replies with the given answers. */
function stubRunner(
  reply: (prompt: string) => unknown,
  options: { brief?: string | (() => unknown) } = {},
): StructuredProviderRunner & {
  prompts: string[];
  systemPrompts: string[];
  webSearches: Array<boolean | undefined>;
  researchPrompts: string[];
  humanizerPrompts: string[];
} {
  const prompts: string[] = [];
  const systemPrompts: string[] = [];
  const webSearches: Array<boolean | undefined> = [];
  const researchPrompts: string[] = [];
  const humanizerPrompts: string[] = [];
  return {
    prompts,
    systemPrompts,
    webSearches,
    researchPrompts,
    humanizerPrompts,
    async runStructured<T>(request: ProviderRunRequest<T>) {
      if (request.userPrompt.includes("## Draft answers to humanize")) {
        humanizerPrompts.push(request.userPrompt);
        return {
          data: request.schema.parse({ answers: extractHumanizerDrafts(request.userPrompt) }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 3,
          retries: 0,
          rawOutput: "",
        };
      }
      if (request.userPrompt.includes("## Questions to write")) {
        prompts.push(request.userPrompt);
        systemPrompts.push(request.systemPrompt);
        webSearches.push(request.webSearch);
        return {
          data: request.schema.parse(adaptProseAnswers(reply(request.userPrompt))),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 4,
          retries: 0,
          rawOutput: "",
        };
      }
      if (
        !request.userPrompt.includes("## Application form") &&
        !request.userPrompt.includes("## Revision")
      ) {
        researchPrompts.push(request.userPrompt);
        const briefReply =
          typeof options.brief === "function"
            ? options.brief()
            : { brief: options.brief ?? "- Builds developer workflow tools." };
        return {
          data: request.schema.parse(briefReply),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 2,
          retries: 0,
          rawOutput: "",
        };
      }
      prompts.push(request.userPrompt);
      systemPrompts.push(request.systemPrompt);
      webSearches.push(request.webSearch);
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

/** Keys the prompt asked the model to draft (Pass 1 structured or Pass 2 prose). */
function draftedKeys(prompt: string): string[] {
  const structured = [
    ...prompt.matchAll(/- key "([^"]+)":[^\n]*\n(?: {2}options:[^\n]*\n)? {2}TO DRAFT/g),
  ].map((match) => match[1] as string);
  const proseSection = prompt.split("## Questions to write\n")[1] ?? "";
  const prose = [...proseSection.matchAll(/^- key "([^"]+)":/gm)].map(
    (match) => match[1] as string,
  );
  return [...structured, ...prose];
}

function allDraftedKeys(prompts: readonly string[]): string[] {
  return prompts.flatMap((prompt) => draftedKeys(prompt));
}

describe("reviseAnswerText", () => {
  it("makes one revision call without company research or web search", async () => {
    const { db } = await setup();
    const runner = stubRunner(() => ({ text: "I build developer tools." }));
    await reviseAnswerText(
      { db, applicationId: APP_ID, runner, target: { provider: "codex" } },
      {
        fieldKey: "why",
        fieldLabel: "Why Linear?",
        currentText: "I enjoy building tools.",
        instruction: "Shorten",
        messages: [],
      },
    );
    expect(runner.researchPrompts).toEqual([]);
    expect(runner.webSearches).toEqual([undefined]);
    expect(runner.prompts).toHaveLength(1);
    expect(runner.prompts[0]).not.toContain("## Company brief");
  });
});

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
    const asked = allDraftedKeys(runner.prompts);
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

    expect(answerOf(fields, "q_salary")).toMatchObject({
      status: "ready",
      origin: "profile",
      value: { kind: "text", text: "232500" },
    });
    for (const key of ["q_uk", "q_ssn"]) {
      expect(answerOf(fields, key)).toEqual({ status: "unresolved", value: null, origin: null });
      expect(allDraftedKeys(runner.prompts)).not.toContain(key);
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
    expect(answerOf(fields, "question_68699587")).toEqual({
      status: "ready",
      origin: "profile",
      value: { kind: "choice", optionIds: ["0"] },
    });
    expect(answerOf(fields, "question_68699588")).toMatchObject({
      status: "ready",
      origin: "profile",
      value: { kind: "text" },
    });
    expect(answerOf(fields, "question_68699589")).toMatchObject({
      status: "ready",
      origin: "profile",
      value: { kind: "text" },
    });
    const asked = allDraftedKeys(runner.prompts);
    for (const decided of [
      "question_68699585",
      "question_68699584",
      "veteran_status",
      "question_68699587",
      "question_68699588",
      "question_68699589",
    ]) {
      expect(asked).not.toContain(decided);
    }
    expect(asked).toEqual(expect.arrayContaining(["question_68699586", "question_68699590"]));
  });

  it("keeps only model answers that fit the field, including ready essays and choices", async () => {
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
        {
          key: "question_65173359",
          answer: "value",
          kind: "choice",
          optionIds: ["672526811"],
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
      status: "ready",
      origin: "ai",
    });
    expect(answerOf(fields, "question_65173360")).toEqual({
      status: "ready",
      value: null,
      origin: "ai",
    });
    expect(answerOf(fields, "q_why")).toMatchObject({ status: "ready", origin: "ai" });
    expect(answerOf(fields, "question_65173358").status).toBe("unresolved");
    // A field the model skipped is unresolved, never guessed.
    expect(answerOf(fields, "question_65173352").status).toBe("unresolved");
    expect(fieldOf(fields, "question_65173353").kind).toBe("single_choice");
  });

  it("answers whether the candidate worked at a company from the resume without AI, and falls back to AI without a resume", async () => {
    const handle = await setup();
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "worked_here",
          label: "Have you previously worked at Linear?",
          helpText: "Include temporary and contingent roles.",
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
    const deterministicRunner = stubRunner(() => ({ answers: [] }));
    const deterministic = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      fieldKeys: ["worked_here"],
      runner: deterministicRunner,
      target: { provider: "codex" },
    });
    expect(deterministic.draftedKeys).toEqual([]);
    expect(answerOf(deterministic.fields, "worked_here")).toEqual({
      status: "ready",
      origin: "profile",
      value: { kind: "choice", optionIds: ["0"] },
    });

    handle.db.delete(knowledgeDocs).where(eq(knowledgeDocs.kind, "base_resume")).run();
    handle.db.delete(tailoredResumes).where(eq(tailoredResumes.applicationId, APP_ID)).run();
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
    expect(prompt).toContain("Include temporary and contingent roles.");
    expect(system).toContain("The resume's experience is the candidate's employment history.");
    expect(system).toContain('answer "No" for a company it doesn\'t list');
  });

  it("refreshes profile facts without redrafting cached text or overwriting manual edits", async () => {
    const { db } = await setup();
    const fields = ["ZIP Code", "Address Line 1", "Why this role?", "County"].map(
      (label): FormField => ({
        key: label,
        label,
        source: "page",
        kind: "text",
        required: true,
        options: null,
      }),
    );
    upsertFormFields(db, APP_ID, fields, { replace: false, now: new Date().toISOString() });
    writeFieldAnswers(
      db,
      APP_ID,
      new Map<string, FieldAnswer>([
        ["ZIP Code", { status: "ready", origin: "ai", value: { kind: "text", text: "M" } }],
        [
          "Address Line 1",
          { status: "ready", origin: "profile", value: { kind: "text", text: "Old address" } },
        ],
        [
          "Why this role?",
          { status: "ready", origin: "ai", value: { kind: "text", text: "Already drafted" } },
        ],
        [
          "County",
          { status: "ready", origin: "user", value: { kind: "text", text: "Manual county" } },
        ],
      ]),
      new Date().toISOString(),
    );
    db.update(candidateProfiles)
      .set({
        detailsJson: JSON.stringify({
          address: {
            line1: "12 Oak St",
            line2: "",
            city: "Ottawa",
            region: "Ontario",
            postalCode: "K1A 0B1",
            country: "Canada",
            county: "",
          },
        }),
      })
      .run();
    const refreshed = resolveProfileAnswers({
      db,
      applicationId: APP_ID,
      fieldKeys: fields.map((field) => field.key),
      refreshProfile: true,
    });
    expect(refreshed.toDraft).toEqual([]);
    const saved = listApplicationFields(db, APP_ID);
    expect(answerOf(saved, "ZIP Code")).toMatchObject({
      origin: "profile",
      value: { text: "K1A 0B1" },
    });
    expect(answerOf(saved, "Address Line 1")).toMatchObject({
      origin: "profile",
      value: { text: "12 Oak St" },
    });
    expect(answerOf(saved, "Why this role?")).toMatchObject({
      origin: "ai",
      value: { text: "Already drafted" },
    });
    expect(answerOf(saved, "County")).toMatchObject({
      origin: "user",
      value: { text: "Manual county" },
    });
  });

  it("never overwrites a user's answer and drafts only the requested fields", async () => {
    const handle = await setup();
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "q_custom",
          label: "Why do you want to work at Robinhood?",
          kind: "textarea",
          required: true,
          source: "api",
          options: null,
        },
      ],
      { replace: false, now: new Date().toISOString() },
    );
    updateFieldAnswerByUser(handle.db, {
      applicationId: APP_ID,
      fieldKey: "q_custom",
      value: { kind: "text", text: "I use the trading API daily." },
    });
    const runner = stubRunner(() => ({
      answers: [{ key: "q_custom", answer: "value", kind: "text", text: "AI answer" }],
    }));
    await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner,
      target: { provider: "codex" },
    });
    expect(answerOf(listApplicationFields(handle.db, APP_ID), "q_custom")).toEqual({
      status: "ready",
      value: { kind: "text", text: "I use the trading API daily." },
      origin: "user",
    });

    const redraft = stubRunner(() => ({
      answers: [{ key: "q_custom", answer: "value", kind: "text", text: "AI answer" }],
    }));
    const result = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      fieldKeys: ["q_custom"],
      runner: redraft,
      target: { provider: "codex" },
    });
    expect(result.draftedKeys).toEqual(["q_custom"]);
    expect(answerOf(result.fields, "q_custom")).toMatchObject({
      status: "ready",
      value: { kind: "text", text: "AI answer" },
      origin: "ai",
    });
  });

  it("prefers the application's tailored resume and includes portfolio_snapshot evidence cards", async () => {
    const handle = await setup();
    const tailoredDoc: ResumeDocument = {
      header: {
        name: "Alex Rivera",
        email: "alex.rivera@example.com",
        phone: "(415) 555-0142",
      },
      education: [],
      experience: [
        {
          id: "exp-tailored",
          company: "TailoredCo",
          location: "San Francisco, CA",
          roles: [
            {
              id: "role-tailored",
              title: "Staff Frontend Engineer",
              dates: "2023 - Present",
              bullets: [
                {
                  id: "b-tailored-1",
                  text: "Tailored bullet: cut GraphQL hydration latency by 48% across 200K users.",
                },
              ],
            },
          ],
        },
      ],
      projects: [],
      skills: [{ id: "sk-1", category: "Languages", items: ["TypeScript", "GraphQL"] }],
    };
    handle.db
      .update(tailoredResumes)
      .set({ resumeJson: JSON.stringify(tailoredDoc) })
      .where(eq(tailoredResumes.applicationId, APP_ID))
      .run();
    handle.db
      .insert(knowledgeDocs)
      .values({
        id: "doc-portfolio-snap",
        kind: "portfolio_snapshot",
        title: "Portfolio: SyncEngine",
        content:
          "# SyncEngine\n- Built a CRDT offline sync engine in TypeScript and SQLite for collaborative editing.\n- Handled 10K concurrent edits per second with deterministic conflict resolution.",
        sourceUrl: "https://github.com/alex/sync-engine",
        updatedAt: new Date().toISOString(),
      })
      .run();

    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "q_project",
          label: "Tell us about a technical project you are proud of.",
          kind: "textarea",
          required: true,
          source: "api",
          options: null,
        },
      ],
      { replace: true, now: new Date().toISOString() },
    );

    const runner = stubRunner(() => ({
      answers: [
        {
          key: "q_project",
          answer: "value",
          kind: "text",
          text: "Built SyncEngine using TypeScript and SQLite.",
        },
      ],
    }));
    await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner,
      target: { provider: "codex" },
    });

    const [prompt = ""] = runner.prompts;
    expect(prompt).toContain("TailoredCo");
    expect(prompt).toContain("Tailored bullet: cut GraphQL hydration latency by 48%");
    expect(prompt).toContain("## Candidate evidence");
    expect(prompt).toContain("SyncEngine");
    expect(prompt).toContain("CRDT offline sync engine");
    expect(prompt).not.toContain("## Stories");
  });

  it("fetches and caches the company brief when external research is needed, and skips it for choice-only forms", async () => {
    const handle = await setup();
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "q_choice",
          label: "Have you worked here before?",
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
      ],
      { replace: true, now: new Date().toISOString() },
    );

    // 1. Choice-only form: no company brief fetch, webSearch not enabled.
    const choiceRunner = stubRunner(() => ({
      answers: [{ key: "q_choice", answer: "value", kind: "choice", optionIds: ["n"] }],
    }));
    await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner: choiceRunner,
      target: { provider: "codex" },
    });
    expect(choiceRunner.researchPrompts).toHaveLength(0);
    expect(choiceRunner.webSearches).toEqual([undefined]);
    expect(choiceRunner.prompts[0]).not.toContain("## Company brief");

    // 2. Textarea form: runs fresh role-anchored company research with role/skill context.
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "q_why_company",
          label: "Why do you want to work at Linear?",
          kind: "textarea",
          required: true,
          source: "api",
          options: null,
        },
      ],
      { replace: true, now: new Date().toISOString() },
    );
    const firstRunner = stubRunner(
      () => ({
        answers: [
          {
            key: "q_why_company",
            answer: "value",
            kind: "text",
            text: "Linear's local-first sync architecture matches my background.",
          },
        ],
      }),
      { brief: "- Linear builds issue tracking with a local-first sync engine." },
    );
    await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner: firstRunner,
      target: { provider: "codex" },
    });
    expect(firstRunner.researchPrompts).toHaveLength(1);
    expect(firstRunner.researchPrompts[0]).toContain("Company: Linear");
    expect(firstRunner.researchPrompts[0]).toContain("Role:");
    expect(firstRunner.webSearches).toEqual([true]);
    expect(firstRunner.prompts[0]).toContain("## Company brief");
    expect(firstRunner.prompts[0]).toContain("local-first sync engine");

    // 3. Second call runs fresh research again instead of reading from a DB cache.
    const secondRunner = stubRunner(
      () => ({
        answers: [
          {
            key: "q_why_company",
            answer: "value",
            kind: "text",
            text: "Fresh brief included.",
          },
        ],
      }),
      { brief: "- Linear recently launched sync engine v2." },
    );
    await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      fieldKeys: ["q_why_company"],
      runner: secondRunner,
      target: { provider: "codex" },
    });
    expect(secondRunner.researchPrompts).toHaveLength(1);
    expect(secondRunner.webSearches).toEqual([true]);
    expect(secondRunner.prompts[0]).toContain("sync engine v2");

    // 4. Graceful degradation when company brief fetch fails.
    const failingBriefRunner = stubRunner(
      () => ({
        answers: [
          {
            key: "q_why_company",
            answer: "value",
            kind: "text",
            text: "Draft still succeeds without brief.",
          },
        ],
      }),
      {
        brief: () => {
          throw new Error("search timed out");
        },
      },
    );
    const degraded = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      fieldKeys: ["q_why_company"],
      runner: failingBriefRunner,
      target: { provider: "codex" },
    });
    expect(failingBriefRunner.researchPrompts).toHaveLength(1);
    expect(failingBriefRunner.prompts[0]).not.toContain("## Company brief");
    expect(answerOf(degraded.fields, "q_why_company")).toMatchObject({
      status: "ready",
      value: { kind: "text", text: "Draft still succeeds without brief." },
      origin: "ai",
    });
  });

  it("sends Passport Country to AI draft while blocking Passport Number and SSN, and resolves Country of Residence", async () => {
    const handle = await setup();
    handle.db.update(candidateProfiles).set({ location: "Toronto, ON" }).run();
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "passport_country",
          label: "Passport Country",
          kind: "text",
          required: true,
          source: "api",
          options: null,
        },
        {
          key: "passport_number",
          label: "Passport Number",
          kind: "text",
          required: true,
          source: "api",
          options: null,
        },
        {
          key: "ssn",
          label: "SSN",
          kind: "text",
          required: true,
          source: "api",
          options: null,
        },
        {
          key: "country_of_residence",
          label: "Country of Residence",
          kind: "text",
          required: true,
          source: "api",
          options: null,
        },
        {
          key: "current_location",
          label: "Current Location",
          kind: "text",
          required: true,
          source: "api",
          options: null,
        },
      ],
      { replace: true, now: new Date().toISOString() },
    );

    const runner = stubRunner(() => ({
      answers: [
        {
          key: "passport_country",
          answer: "value",
          kind: "text",
          text: "Canada",
        },
      ],
    }));
    const { fields } = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      runner,
      target: { provider: "codex" },
    });

    expect(draftedKeys(runner.prompts[0] ?? "")).toEqual(["passport_country"]);
    expect(answerOf(fields, "passport_country")).toEqual({
      status: "ready",
      value: { kind: "text", text: "Canada" },
      origin: "ai",
    });
    expect(answerOf(fields, "passport_number")).toEqual({
      status: "unresolved",
      value: null,
      origin: null,
    });
    expect(answerOf(fields, "ssn")).toEqual({
      status: "unresolved",
      value: null,
      origin: null,
    });
    expect(answerOf(fields, "country_of_residence")).toEqual({
      status: "ready",
      value: { kind: "text", text: "Canada" },
      origin: "profile",
    });
    expect(answerOf(fields, "current_location")).toEqual({
      status: "ready",
      value: { kind: "text", text: "Toronto, ON" },
      origin: "profile",
    });
  });

  it("resolves Workday roleDescription fields in page order without queueing AI drafts and preserves user edits on refresh", async () => {
    const { db } = await setup();
    const tailoredDoc: ResumeDocument = {
      header: {
        name: "Alex Rivera",
        email: "alex.rivera@example.com",
        phone: "(415) 555-0142",
      },
      education: [],
      experience: [
        {
          id: "exp-1",
          company: "Acme Corp",
          location: "San Francisco, CA",
          roles: [
            {
              id: "role-1",
              title: "Senior Software Engineer",
              dates: "2023 - Present",
              bullets: [
                { id: "b1", text: "Built **GraphQL** hydration pipeline for 200K users." },
                { id: "b2", text: "Reduced p95 latency by **48%**." },
              ],
            },
            {
              id: "role-2",
              title: "Software Engineer",
              dates: "2021 - 2023",
              bullets: [
                { id: "b3", text: "Engineered **payment form** checkout and retry state machine." },
              ],
            },
          ],
        },
      ],
      projects: [],
      skills: [{ id: "sk-1", category: "Languages", items: ["TypeScript"] }],
    };
    db.update(tailoredResumes)
      .set({ resumeJson: JSON.stringify(tailoredDoc) })
      .where(eq(tailoredResumes.applicationId, APP_ID))
      .run();

    const workdayFields: FormField[] = [
      {
        key: "workExperience-11--jobTitle",
        label: "Job Title",
        kind: "text",
        required: true,
        source: "page",
        options: null,
      },
      {
        key: "workExperience-11--roleDescription",
        label: "Role Description",
        kind: "textarea",
        required: false,
        source: "page",
        options: null,
      },
      {
        key: "workExperience-12--jobTitle",
        label: "Job Title",
        kind: "text",
        required: true,
        source: "page",
        options: null,
      },
      {
        key: "workExperience-12--roleDescription",
        label: "Role Description",
        kind: "textarea",
        required: false,
        source: "page",
        options: null,
      },
    ];
    upsertFormFields(db, APP_ID, workdayFields, { replace: true, now: new Date().toISOString() });

    const first = resolveProfileAnswers({
      db,
      applicationId: APP_ID,
      fieldKeys: workdayFields.map((field) => field.key),
      refreshProfile: true,
    });
    expect(first.toDraft).toEqual([]);
    const saved = listApplicationFields(db, APP_ID);
    expect(answerOf(saved, "workExperience-11--roleDescription")).toEqual({
      status: "ready",
      origin: "profile",
      value: {
        kind: "text",
        text: "- Built GraphQL hydration pipeline for 200K users.\n- Reduced p95 latency by 48%.",
      },
    });
    expect(answerOf(saved, "workExperience-12--roleDescription")).toEqual({
      status: "ready",
      origin: "profile",
      value: {
        kind: "text",
        text: "- Engineered payment form checkout and retry state machine.",
      },
    });

    updateFieldAnswerByUser(db, {
      applicationId: APP_ID,
      fieldKey: "workExperience-12--roleDescription",
      value: { kind: "text", text: "My custom edited description." },
    });
    const refreshed = resolveProfileAnswers({
      db,
      applicationId: APP_ID,
      fieldKeys: workdayFields.map((field) => field.key),
      refreshProfile: true,
    });
    expect(refreshed.toDraft).toEqual([]);
    const afterRefresh = listApplicationFields(db, APP_ID);
    expect(answerOf(afterRefresh, "workExperience-12--roleDescription")).toEqual({
      status: "ready",
      origin: "user",
      value: { kind: "text", text: "My custom edited description." },
    });
  });
});

describe("selectDraftEvidenceCards", () => {
  it("caps cards to 6, deduplicates per source document, drops boilerplate headings, and reserves personal/story slots", () => {
    const cards = [
      // 3 headings from the same large work doc (should yield only 1 card)
      {
        id: "work-doc1-tech",
        kind: "skill_group" as const,
        title: "Tech Stack & Infrastructure",
        skills: ["Go", "PostgreSQL", "Kafka"],
        facts: ["Uses Go and PostgreSQL."],
        link: "uploads/supporting-docs/monorepo.md",
      },
      {
        id: "work-doc1-arch",
        kind: "experience" as const,
        title: "Monorepo Migration Architecture",
        skills: ["Go", "PostgreSQL"],
        facts: ["Migrated 1.4M files.", "Fact 2", "Fact 3", "Fact 4"],
        link: "uploads/supporting-docs/monorepo.md",
      },
      {
        id: "work-doc1-routing",
        kind: "experience" as const,
        title: "Namespace Routing",
        skills: ["Go"],
        facts: ["Routed CI namespaces."],
        link: "uploads/supporting-docs/monorepo.md",
      },
      // 4 more distinct work docs outranking personal projects
      ...["ci", "mergeability", "kafka", "bfcm", "delta"].map((slug) => ({
        id: `work-${slug}`,
        kind: "experience" as const,
        title: `Work ${slug}`,
        skills: ["Go", "PostgreSQL"],
        facts: [`Built ${slug} service.`],
        link: `uploads/supporting-docs/${slug}.md`,
      })),
      // Boilerplate README headings on personal project (should be skipped)
      {
        id: "proj-rust-install",
        kind: "project" as const,
        title: "**Installation**",
        skills: ["Rust"],
        facts: ["Run cargo run --release."],
        link: "https://github.com/candidate/fluid-sim",
      },
      // Substantive personal project + personal story
      {
        id: "proj-rust-main",
        kind: "project" as const,
        title: "Fluid Simulation in Rust",
        skills: ["Rust"],
        facts: ["Built a real-time particle fluid solver in Rust."],
        link: "https://github.com/candidate/fluid-sim",
      },
      {
        id: "story-curiosity",
        kind: "story" as const,
        title: "CI/CD Prototype Handoff",
        skills: ["Go"],
        facts: ["Prototyped dependency pruning from a hunch and handed off to staff eng."],
        link: null,
      },
      // Empty skill group (should never appear)
      {
        id: "skills-empty",
        kind: "skill_group" as const,
        title: "Verified Profile Skills",
        skills: ["Go", "Rust"],
        facts: [],
        link: "https://candidate.dev/",
      },
    ];

    const selected = selectDraftEvidenceCards({
      rankedCards: cards.map((card, idx) => ({
        card,
        score: 100 - idx,
        missingMatches: [],
        hits: [],
      })),
      allCards: cards,
    });

    expect(selected).toHaveLength(6);
    const ids = selected.map((c) => c.id);
    // Only one card from monorepo.md, skipping Tech Stack & Infrastructure and Namespace Routing
    expect(ids).toContain("work-doc1-arch");
    expect(ids).not.toContain("work-doc1-tech");
    expect(ids).not.toContain("work-doc1-routing");
    // Top 4 distinct work docs
    expect(ids).toEqual(
      expect.arrayContaining(["work-doc1-arch", "work-ci", "work-mergeability", "work-kafka"]),
    );
    expect(ids).not.toContain("work-bfcm");
    // 2 reserved personal/story slots, skipping Installation and empty skill group
    expect(ids).toContain("proj-rust-main");
    expect(ids).toContain("story-curiosity");
    expect(ids).not.toContain("proj-rust-install");
    expect(ids).not.toContain("skills-empty");
  });
});

describe("draft and humanize pipeline", () => {
  it("classifies substantive open-ended prose fields separately from logistical fields", () => {
    expect(
      isSubstantiveProseField({
        key: "why",
        label: "Why are you interested in joining Tailscale?",
        kind: "textarea",
        required: true,
        source: "api",
        options: null,
      }),
    ).toBe(true);
    expect(
      isSubstantiveProseField({
        key: "ashby_proud",
        label: "What is your most significant technical achievement?",
        kind: "text",
        required: true,
        source: "api",
        options: null,
      }),
    ).toBe(true);
    expect(
      isSubstantiveProseField({
        key: "other_specify",
        label: "If other, please specify below",
        kind: "textarea",
        required: false,
        source: "api",
        options: null,
      }),
    ).toBe(false);
    expect(
      isSubstantiveProseField({
        key: "attn",
        label: "Attention check: Write 'blue' to confirm you read this posting.",
        kind: "text",
        required: true,
        source: "api",
        options: null,
      }),
    ).toBe(false);
  });

  it("stays single-pass when a form has no substantive open-ended prose fields", async () => {
    const handle = await setup();
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "used_product",
          label: "Have you used Linear before?",
          kind: "single_choice",
          required: true,
          source: "api",
          options: {
            mode: "static",
            options: [
              { id: "yes", label: "Yes" },
              { id: "no", label: "No" },
            ],
          },
        },
        {
          key: "start_date",
          label: "When can you start?",
          kind: "text",
          required: true,
          source: "api",
          options: null,
        },
      ],
      { replace: true, now: new Date().toISOString() },
    );

    const calls: string[] = [];
    const runner: StructuredProviderRunner = {
      async runStructured<T>(request: ProviderRunRequest<T>) {
        calls.push(request.userPrompt);
        return {
          data: request.schema.parse({
            answers: [
              { key: "used_product", answer: "value", kind: "choice", optionIds: ["no"] },
              { key: "start_date", answer: "value", kind: "text", text: "2 weeks" },
            ],
          }),
          provider: request.provider,
          model: "test-model",
          durationMs: 7,
          retries: 0,
          rawOutput: "",
        };
      },
    };

    const result = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      allowCompanyResearch: false,
      runner,
      target: { provider: "codex" },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("## Application form");
    expect(answerOf(result.fields, "used_product").value).toEqual({
      kind: "choice",
      optionIds: ["no"],
    });
    expect(answerOf(result.fields, "start_date").value).toEqual({
      kind: "text",
      text: "2 weeks",
    });
  });

  it("runs structured Pass 1, prose Pass 2 with Pass 1 context, and JD-free humanizer Pass 3", async () => {
    const handle = await setup();
    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "used_product",
          label: "Have you used Linear before?",
          kind: "single_choice",
          required: true,
          source: "api",
          options: {
            mode: "static",
            options: [
              { id: "yes", label: "Yes" },
              { id: "no", label: "I haven't used it yet" },
            ],
          },
        },
        {
          key: "why_company",
          label: "Why are you interested in joining Linear?",
          kind: "textarea",
          required: true,
          source: "api",
          options: null,
        },
      ],
      { replace: true, now: new Date().toISOString() },
    );

    const calls: Array<{ userPrompt: string; webSearch?: boolean }> = [];
    const runner: StructuredProviderRunner = {
      async runStructured<T>(request: ProviderRunRequest<T>) {
        calls.push({ userPrompt: request.userPrompt, webSearch: request.webSearch });
        if (request.userPrompt.includes("## Draft answers to humanize")) {
          return {
            data: request.schema.parse({
              answers: [
                {
                  key: "why_company",
                  text: "What stands out about Linear is how fast the app stays even on huge backlogs.",
                },
              ],
            }),
            provider: request.provider,
            model: "test-model",
            durationMs: 15,
            retries: 0,
            rawOutput: "",
          };
        }
        if (request.userPrompt.includes("## Questions to write")) {
          return {
            data: request.schema.parse({
              answers: [
                {
                  key: "why_company",
                  text: "Linear turns issue tracking into core infrastructure.",
                },
              ],
            }),
            provider: request.provider,
            model: "test-model",
            durationMs: 10,
            retries: 0,
            rawOutput: "",
          };
        }
        return {
          data: request.schema.parse({
            answers: [{ key: "used_product", answer: "value", kind: "choice", optionIds: ["no"] }],
          }),
          provider: request.provider,
          model: "test-model",
          durationMs: 5,
          retries: 0,
          rawOutput: "",
        };
      },
    };

    const result = await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      allowCompanyResearch: false,
      runner,
      target: { provider: "codex" },
    });

    expect(calls).toHaveLength(3);
    // Pass 1 drafts only structured fields
    expect(draftedKeys(calls[0]?.userPrompt ?? "")).toEqual(["used_product"]);
    // Pass 2 sees Pass 1's answer and lean role overview
    expect(calls[1]?.userPrompt).toContain("## Questions to write");
    expect(calls[1]?.userPrompt).toContain("I haven't used it yet");
    expect(calls[1]?.userPrompt).toContain("## Role overview");
    // Pass 3 humanizes prose without raw JD
    expect(calls[2]?.userPrompt).toContain("## Draft answers to humanize");
    expect(calls[2]?.userPrompt).not.toContain("## Posting");
    expect(calls[2]?.userPrompt).not.toContain("## Role overview");
    expect(calls[2]?.webSearch).toBeUndefined();
    expect(answerOf(result.fields, "used_product").value).toEqual({
      kind: "choice",
      optionIds: ["no"],
    });
    expect(answerOf(result.fields, "why_company").value).toEqual({
      kind: "text",
      text: "What stands out about Linear is how fast the app stays even on huge backlogs.",
    });
    expect(result.run?.durationMs).toBe(30);
  });

  it("pins instruction-matched projects in selectRevisionEvidenceCards and uses lean prose context in reviseAnswerText", async () => {
    const cards = [
      ...["monorepo", "ci", "mergeability", "kafka", "bfcm", "delta"].map((slug) => ({
        id: `work-${slug}`,
        kind: "experience" as const,
        title: `Shopify ${slug}`,
        skills: ["Go", "PostgreSQL"],
        facts: [`Built ${slug} service at Shopify.`],
        link: `uploads/supporting-docs/${slug}.md`,
      })),
      {
        id: "proj-rust-fluid",
        kind: "project" as const,
        title: "Fluid/Particle Simulation in Rust",
        skills: ["Rust"],
        facts: ["Built a real-time 2D particle fluid solver in Rust with spatial hashing."],
        link: "https://github.com/candidate/fluid-simulation",
      },
      {
        id: "proj-handtex",
        kind: "project" as const,
        title: "Handtex Math to LaTeX",
        skills: ["Python", "React"],
        facts: ["Converted handwritten math expressions into LaTeX."],
        link: "https://github.com/candidate/handtex",
      },
    ];

    const picked = selectRevisionEvidenceCards({
      query: "Switch this to talk about my Handtex math to LaTeX project instead",
      rankedCards: cards.map((card, idx) => ({
        card,
        score: 100 - idx,
        missingMatches: [],
        hits: [],
      })),
      allCards: cards,
    });

    expect(picked[0]?.id).toBe("proj-handtex");
    expect(picked).toHaveLength(6);

    const { db } = await setup();
    db.insert(knowledgeDocs)
      .values({
        id: "doc-handtex-rev",
        kind: "uploaded_doc",
        title: "Handtex Math to LaTeX",
        content:
          "# Handtex Math to LaTeX\n- Built a neural recognizer that turns handwritten equations into LaTeX in React.",
        sourceUrl: "https://github.com/candidate/handtex",
        updatedAt: new Date().toISOString(),
      })
      .run();

    const runner = stubRunner(() => ({
      text: "One project I really enjoyed building was Handtex, which converts handwritten math into LaTeX.",
    }));
    const revised = await reviseAnswerText(
      { db, applicationId: APP_ID, runner, target: { provider: "codex" } },
      {
        fieldKey: "proud",
        fieldLabel: "What is your proudest project?",
        currentText: "I worked on Shopify CI APIs.",
        instruction: "Switch to my Handtex math project instead",
        messages: [],
      },
    );

    expect(revised).toContain("Handtex");
    expect(runner.prompts).toHaveLength(1);
    expect(runner.prompts[0]).toContain("Handtex Math to LaTeX");
    expect(runner.prompts[0]).toContain("## Role overview");
    expect(runner.prompts[0]).not.toContain("## Posting");
    expect(runner.systemPrompts[0]).toContain("conversational human voice");
  });

  it("passes evidenceCards to Pass 3 humanizer and full JD text beyond 1,800 chars (up to 12,000) to Pass 2 prose writer", async () => {
    const handle = await setup();
    const appRow = handle.db
      .select({ jobPostingId: applications.jobPostingId })
      .from(applications)
      .where(eq(applications.id, APP_ID))
      .get();
    if (!appRow) {
      throw new Error("missing app row");
    }

    const earlyPadding = "A".repeat(2_200);
    const deepMarker = "DEEP_ROLE_DETAIL_SYNC_PROTOCOL_V4";
    const overflowPadding = "B".repeat(10_500);
    const truncatedMarker = "SHOULD_BE_TRUNCATED_PAST_12K";
    upsertPostingDescription(
      handle.db,
      appRow.jobPostingId,
      `${earlyPadding}\n${deepMarker}\n${overflowPadding}\n${truncatedMarker}`,
    );

    handle.db
      .insert(knowledgeDocs)
      .values({
        id: "doc-humanizer-evidence",
        kind: "uploaded_doc",
        title: "CRDT Sync Engine",
        content:
          "# CRDT Sync Engine\n- Built an incremental Merkle-tree sync protocol in TypeScript reducing diff payloads by 68%.",
        sourceUrl: "https://github.com/candidate/crdt-sync",
        updatedAt: new Date().toISOString(),
      })
      .run();

    upsertFormFields(
      handle.db,
      APP_ID,
      [
        {
          key: "why_company",
          label: "Why do you want to join Linear?",
          kind: "textarea",
          required: true,
          source: "api",
          options: null,
        },
      ],
      { replace: true, now: new Date().toISOString() },
    );

    const runner = stubRunner(() => ({
      answers: [
        {
          key: "why_company",
          answer: "value",
          kind: "text",
          text: "I built a Merkle-tree sync protocol and like Linear's fast client.",
        },
      ],
    }));

    await draftAnswers({
      db: handle.db,
      applicationId: APP_ID,
      allowCompanyResearch: false,
      runner,
      target: { provider: "codex" },
    });

    expect(runner.prompts).toHaveLength(1);
    expect(runner.prompts[0]).toContain(deepMarker);
    expect(runner.prompts[0]).not.toContain(truncatedMarker);

    expect(runner.humanizerPrompts).toHaveLength(1);
    expect(runner.humanizerPrompts[0]).toContain("## Candidate evidence");
    expect(runner.humanizerPrompts[0]).toContain("CRDT Sync Engine");
    expect(runner.humanizerPrompts[0]).toContain("Merkle-tree sync protocol");
    expect(runner.humanizerPrompts[0]).not.toContain(deepMarker);
  });

  it("runs fresh role-anchored web search in researchCompanyBrief with role, overview, and skills", async () => {
    const requests: Array<{ userPrompt: string; systemPrompt: string; webSearch?: boolean }> = [];
    const runner: StructuredProviderRunner = {
      async runStructured<T>(request: ProviderRunRequest<T>) {
        requests.push({
          userPrompt: request.userPrompt,
          systemPrompt: request.systemPrompt,
          webSearch: request.webSearch,
        });
        return {
          data: request.schema.parse({
            brief: "- Builds distributed SQL storage and instant branching.",
          }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 12,
          retries: 0,
          rawOutput: "",
        };
      },
    };

    const brief = await researchCompanyBrief({
      company: "Neon",
      roleTitle: "Staff Storage Engineer",
      postingOverview: "Own page server compaction and Rust storage pipelines.",
      candidateSkills: ["Rust", "PostgreSQL", "Linux"],
      runner,
      target: { provider: "codex", model: "gpt-test" },
    });

    expect(brief).toBe("- Builds distributed SQL storage and instant branching.");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.webSearch).toBe(true);
    expect(requests[0]?.userPrompt).toContain("Company: Neon");
    expect(requests[0]?.userPrompt).toContain("Role: Staff Storage Engineer");
    expect(requests[0]?.userPrompt).toContain("Candidate skills: Rust, PostgreSQL, Linux");
    expect(requests[0]?.userPrompt).toContain(
      "Own page server compaction and Rust storage pipelines.",
    );
  });

  it("removes fictional Acme Cloud few-shot examples and enforces direct product & evidence rules in draft prompts", () => {
    for (const prompt of [DEFAULT_DRAFT_ANSWERS_PROMPT, PROSE_WRITER_SYSTEM_PROMPT]) {
      expect(prompt).not.toContain("Acme Cloud");
      expect(prompt).not.toContain("Style examples");
      expect(prompt).toContain("never announce 'I haven't used it yet'");
      expect(prompt).toContain("Never cite internal evidence source URLs or filenames inline");
    }

    expect(HUMANIZER_EDITOR_SYSTEM_PROMPT).toContain("evidence cards");
    expect(HUMANIZER_EDITOR_SYSTEM_PROMPT).toContain("concrete technical");
    expect(HUMANIZER_EDITOR_SYSTEM_PROMPT).toContain("I haven't used X yet");
    expect(HUMANIZER_EDITOR_SYSTEM_PROMPT).toContain(
      "never cite evidence card source URLs or filenames inline",
    );
  });

  it("resolves all Greenhouse repeating employment cards (0..2) from resume roles without AI", () => {
    const handle = openTestDatabase();
    handles.push(handle);
    seedTestScenario(handle.db, handle.sqlite, "active-autopilot");

    const resume: ResumeDocument = {
      header: {
        name: "Alex Rivera",
        phone: "415-555-0142",
        email: "alex@example.com",
        linkedin: "https://linkedin.com/in/alexrivera",
        github: "https://github.com/alexrivera",
        website: "https://alexrivera.dev/",
      },
      experience: [
        {
          id: "exp-1",
          company: "Shopify",
          location: "Toronto, ON",
          roles: [
            {
              id: "r1",
              title: "Software Engineer II",
              dates: "Sept 2025 – Nov 2026",
              bullets: [{ id: "b1", text: "Built Go services." }],
            },
            {
              id: "r2",
              title: "Software Engineering Intern",
              dates: "May 2025 – Sept 2025",
              bullets: [{ id: "b2", text: "Improved release CLI." }],
            },
          ],
        },
        {
          id: "exp-2",
          company: "Scotiabank",
          location: "Toronto, ON",
          roles: [
            {
              id: "r3",
              title: "Software Developer Intern",
              dates: "Jan 2024 – Apr 2024",
              bullets: [{ id: "b3", text: "Built C# dashboard." }],
            },
          ],
        },
      ],
      education: [],
      projects: [],
      skills: [],
    };
    handle.db.delete(tailoredResumes).where(eq(tailoredResumes.applicationId, APP_ID)).run();
    handle.db
      .update(knowledgeDocs)
      .set({ content: JSON.stringify(resume) })
      .where(eq(knowledgeDocs.kind, "base_resume"))
      .run();

    const makeCard = (idx: number): FormField[] => [
      {
        key: `company-name-${idx}`,
        label: "Company name",
        kind: "text",
        required: true,
        source: "page",
        options: null,
      },
      {
        key: `title-${idx}`,
        label: "Title",
        kind: "text",
        required: true,
        source: "page",
        options: null,
      },
      {
        key: `start-date-month-${idx}`,
        label: "Start date month",
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      },
      {
        key: `start-date-year-${idx}`,
        label: "Start date year",
        kind: "text",
        required: true,
        source: "page",
        options: null,
      },
      {
        key: `end-date-month-${idx}`,
        label: "End date month",
        kind: "single_choice",
        required: false,
        source: "page",
        options: { mode: "search" },
      },
      {
        key: `end-date-year-${idx}`,
        label: "End date year",
        kind: "text",
        required: false,
        source: "page",
        options: null,
      },
      {
        key: `current-role-${idx}`,
        label: "Current role",
        kind: "boolean",
        required: false,
        source: "page",
        options: null,
      },
    ];
    const fields = [...makeCard(0), ...makeCard(1), ...makeCard(2)];
    upsertFormFields(handle.db, APP_ID, fields, { replace: true, now: new Date().toISOString() });

    const { toDraft } = resolveProfileAnswers({ db: handle.db, applicationId: APP_ID });
    expect(toDraft).toEqual([]);

    const saved = new Map(
      listApplicationFields(handle.db, APP_ID).map((entry) => [
        entry.field.key,
        entry.answer.value,
      ]),
    );
    expect(saved.get("company-name-0")).toEqual({ kind: "text", text: "Shopify" });
    expect(saved.get("title-0")).toEqual({ kind: "text", text: "Software Engineer II" });
    expect(saved.get("start-date-month-0")).toEqual({
      kind: "search_choice",
      query: "September",
      accept: ["September"],
    });
    expect(saved.get("company-name-1")).toEqual({ kind: "text", text: "Shopify" });
    expect(saved.get("title-1")).toEqual({ kind: "text", text: "Software Engineering Intern" });
    expect(saved.get("start-date-month-1")).toEqual({
      kind: "search_choice",
      query: "May",
      accept: ["May"],
    });
    expect(saved.get("end-date-month-1")).toEqual({
      kind: "search_choice",
      query: "September",
      accept: ["September"],
    });
    expect(saved.get("company-name-2")).toEqual({ kind: "text", text: "Scotiabank" });
    expect(saved.get("title-2")).toEqual({ kind: "text", text: "Software Developer Intern" });
    expect(saved.get("start-date-month-2")).toEqual({
      kind: "search_choice",
      query: "January",
      accept: ["January"],
    });
    expect(saved.get("start-date-year-2")).toEqual({ kind: "text", text: "2024" });
    expect(saved.get("end-date-month-2")).toEqual({
      kind: "search_choice",
      query: "April",
      accept: ["April"],
    });
    expect(saved.get("end-date-year-2")).toEqual({ kind: "text", text: "2024" });
  });
});
