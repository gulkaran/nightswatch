import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ApplicationDetailSchema,
  BrowserApplicationContextSchema,
  DraftPageFieldsResponseSchema,
  type FieldAnswer,
  FieldChatResponseSchema,
  type FillReport,
  type FormField,
  MarkSubmittedResponseSchema,
  ResolveProfileResponseSchema,
  ReviseFieldResponseSchema,
  type SseEvent,
  UnsubmitExtensionApplicationResponseSchema,
  fieldKeyForShape,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../config.js";
import { listApplicationFields, upsertFormFields, writeFieldAnswers } from "../db/fields-repo.js";
import { candidateProfiles, tailoredResumes } from "../db/schema.js";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { createMobilePairingCode, pairMobileDevice } from "../mobile/pairing.js";
import type { ProviderRunRequest, StructuredProviderRunner } from "../providers/index.js";
import { buildTestPdf } from "../resume/test-pdf.js";
import { createApp } from "./app.js";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

function createHarness(options: { auth?: ServerConfig["auth"] } = {}) {
  const handle = openTestDatabase();
  seedTestScenario(handle.db, handle.sqlite, "manual-review");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "nightswatch-browser-api-test-"));
  cleanups.push(() => {
    handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const structuredRunner: StructuredProviderRunner = {
    async runStructured<T>(request: ProviderRunRequest<T>) {
      if (request.userPrompt.includes("## Revision")) {
        return {
          data: request.schema.parse({ text: "Tighter revised response." }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      if (request.userPrompt.includes("## Draft answers to humanize")) {
        const keys = [...request.userPrompt.matchAll(/### key ("(?:[^"\\]|\\.)*")/g)].map(
          (m) => JSON.parse(m[1] as string) as string,
        );
        return {
          data: request.schema.parse({
            answers: keys.map((key) => ({ key, text: "Built reliable systems at scale." })),
          }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      if (request.userPrompt.includes("## Questions to write")) {
        const keys = [...request.userPrompt.matchAll(/^- key ("(?:[^"\\]|\\.)*"):/gm)].map(
          (m) => JSON.parse(m[1] as string) as string,
        );
        return {
          data: request.schema.parse({
            answers: keys.map((key) => ({ key, text: "Built reliable systems at scale." })),
          }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      if (!request.userPrompt.includes("## Application form")) {
        return {
          data: request.schema.parse({ brief: "- Builds distributed systems." }),
          provider: request.provider,
          model: request.model ?? null,
          durationMs: 1,
          retries: 0,
          rawOutput: "",
        };
      }
      const keys = [
        ...request.userPrompt.matchAll(/^- key ("(?:[^"\\]|\\.)*"):[^\n]*\n {2}TO DRAFT/gm),
      ].map((m) => JSON.parse(m[1] as string) as string);
      return {
        data: request.schema.parse({
          answers: keys.map((key) => ({
            key,
            answer: "value",
            kind: "text",
            text: "Built reliable systems at scale.",
          })),
        }),
        provider: request.provider,
        model: request.model ?? null,
        durationMs: 1,
        retries: 0,
        rawOutput: "",
      };
    },
  };

  const events: SseEvent[] = [];
  const eventBus = new EventBus();
  eventBus.subscribe((event) => events.push(event));

  const config: ServerConfig = {
    host: "127.0.0.1",
    port: 3000,
    dataDir,
    dbPath: ":memory:",
    checkpointsDir: path.join(dataDir, "checkpoints"),
    webDistDir: path.join(dataDir, "web-dist"),
    auth: options.auth ?? { mode: "local" },
    extensionId: null,
    submitUrlRewrites: [],
  };

  const app = createApp({
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    eventBus,
    startScheduler: false,
    structuredRunner,
    providerWhichImpl: () => null,
  });
  cleanups.push(() => app.drainQueues());

  const pairMobile = () => {
    const { code } = createMobilePairingCode(handle.db);
    const paired = pairMobileDevice(handle.db, {
      code,
      deviceName: "iPhone 16 Pro",
      platform: "ios",
    });
    if (!paired) throw new Error("Failed to pair test mobile device");
    return paired.token;
  };

  const writeResumePdf = (applicationId: string) => {
    const rel = path.join("resumes", applicationId, "Alex-Chen-Resume.pdf");
    const abs = path.join(dataDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buildTestPdf([[{ x: 72, y: 720, text: "Alex Chen" }]]));
    handle.db
      .update(tailoredResumes)
      .set({ pdfPath: rel })
      .where(eq(tailoredResumes.applicationId, applicationId))
      .run();
  };

  return { app, db: handle.db, events, pairMobile, writeResumePdf };
}

function pageField(label: string, kind: "text" | "textarea" = "text"): FormField {
  const shape = { label, kind, options: null } as const;
  return {
    ...shape,
    key: fieldKeyForShape(shape),
    required: true,
    source: "page",
  };
}

describe("in-app browser form API", () => {
  it("serves application context with resume URL and profile in local mode", async () => {
    const { app, writeResumePdf } = createHarness();
    writeResumePdf("app-acme-senior-swe");

    const res = await app.request("/api/applications/app-acme-senior-swe/browser/context");
    expect(res.status).toBe(200);
    const context = BrowserApplicationContextSchema.parse(await res.json());
    expect(context.application.id).toBe("app-acme-senior-swe");
    expect(context.source).toBe("workday");
    expect(context.resumeUrl).toBe("/api/applications/app-acme-senior-swe/resume.pdf");
    expect(context.application.resumePath).toBe("/api/applications/app-acme-senior-swe/resume.pdf");
    expect(context.resumeFileName).toMatch(/\.pdf$/);
    expect(context.profile?.email).toBeTruthy();

    const missing = await app.request("/api/applications/does-not-exist/browser/context");
    expect(missing.status).toBe(404);
  });

  it("enforces token auth and accepts paired iOS bearer tokens", async () => {
    const { app, pairMobile } = createHarness({
      auth: { mode: "token", token: "secret-instance-token" },
    });

    const denied = await app.request("/api/applications/app-acme-senior-swe/browser/context");
    expect(denied.status).toBe(401);

    const mobileToken = pairMobile();
    const allowed = await app.request("/api/applications/app-acme-senior-swe/browser/context", {
      headers: { Authorization: `Bearer ${mobileToken}` },
    });
    expect(allowed.status).toBe(200);
    const context = BrowserApplicationContextSchema.parse(await allowed.json());
    expect(context.application.id).toBe("app-acme-senior-swe");
  });

  it("resolves profile fields, drafts custom questions, revises text, and records submission", async () => {
    const { app, events } = createHarness();
    const emailField = pageField("Email");
    const essayField = pageField("Why do you want to join Acme?", "textarea");

    const resolvedRes = await app.request(
      "/api/applications/app-acme-senior-swe/browser/resolve-profile",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: [emailField, essayField] }),
      },
    );
    expect(resolvedRes.status).toBe(200);
    const resolved = ResolveProfileResponseSchema.parse(await resolvedRes.json());
    expect(resolved.fields).toHaveLength(2);
    expect(resolved.pendingAiKeys).toEqual([essayField.key]);

    const draftRes = await app.request("/api/applications/app-acme-senior-swe/browser/draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: [essayField] }),
    });
    expect(draftRes.status).toBe(200);
    const drafted = DraftPageFieldsResponseSchema.parse(await draftRes.json());
    expect(drafted.fields[0]?.answer.status).toBe("ready");

    const reviseRes = await app.request(
      `/api/applications/app-acme-senior-swe/browser/fields/${encodeURIComponent(essayField.key)}/revise`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instruction: "Make it shorter",
          currentText: "Built reliable systems at scale.",
        }),
      },
    );
    expect(reviseRes.status).toBe(200);
    const revised = ReviseFieldResponseSchema.parse(await reviseRes.json());
    expect(revised.text).toBe("Tighter revised response.");
    expect(revised.messages).toHaveLength(2);

    const chatRes = await app.request(
      `/api/applications/app-acme-senior-swe/browser/fields/${encodeURIComponent(essayField.key)}/chat`,
    );
    expect(chatRes.status).toBe(200);
    expect(FieldChatResponseSchema.parse(await chatRes.json()).messages).toHaveLength(2);

    const report: FillReport = {
      frameUrl: "https://acme.wd5.myworkdayjobs.com/apply",
      passes: 1,
      stable: true,
      fields: [
        {
          field: essayField,
          status: "verified",
          expected: { kind: "text", text: "Tighter revised response." },
          observed: { kind: "text", text: "Tighter revised response." },
          detail: null,
        },
      ],
    };

    const submitRes = await app.request("/api/applications/app-acme-senior-swe/browser/submitted", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reports: [report],
        confirmationUrl: "https://acme.wd5.myworkdayjobs.com/apply/confirmation",
      }),
    });
    expect(submitRes.status).toBe(200);
    const submitted = MarkSubmittedResponseSchema.parse(await submitRes.json());
    expect(submitted.application.status).toBe("submitted");

    const detailRes = await app.request("/api/applications/app-acme-senior-swe");
    const detail = ApplicationDetailSchema.parse(await detailRes.json());
    expect(detail.readOnly).toBe(true);
    expect(
      events.some(
        (event) =>
          event.type === "application.updated" &&
          event.applicationId === "app-acme-senior-swe" &&
          event.status === "submitted",
      ),
    ).toBe(true);

    const draftAfterSubmit = await app.request(
      "/api/applications/app-acme-senior-swe/browser/draft",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: [essayField] }),
      },
    );
    expect(draftAfterSubmit.status).toBe(409);

    const unsubmitRes = await app.request(
      "/api/applications/app-acme-senior-swe/browser/unsubmit",
      { method: "POST" },
    );
    expect(unsubmitRes.status).toBe(200);
    const unsubmitted = UnsubmitExtensionApplicationResponseSchema.parse(await unsubmitRes.json());
    expect(unsubmitted.application.status).toBe("needs_input");
  });

  it("preserves static API choice schemas and answers when page probes send search placeholders", async () => {
    const { app, db } = createHarness();
    const applicationId = "app-ramp-senior-fe";
    const now = new Date().toISOString();

    db.update(candidateProfiles)
      .set({
        detailsJson: JSON.stringify({
          authorizedCountries: ["United States"],
          sponsorshipNow: "no",
          sponsorshipLater: "no",
          demographics: {
            gender: "male",
            ethnicity: "asian",
            hispanicLatino: "no",
            veteranStatus: "no",
            disabilityStatus: "no",
            lgbtqStatus: "decline",
          },
        }),
      })
      .run();

    const yesNoOptions = {
      mode: "static" as const,
      options: [
        { id: "1", label: "Yes" },
        { id: "0", label: "No" },
      ],
    };
    const genderOptions = {
      mode: "static" as const,
      options: [
        { id: "1", label: "Male" },
        { id: "2", label: "Female" },
        { id: "3", label: "Decline To Self Identify" },
      ],
    };
    const veteranOptions = {
      mode: "static" as const,
      options: [
        { id: "1", label: "I am not a protected veteran" },
        {
          id: "2",
          label: "I identify as one or more of the classifications of a protected veteran",
        },
        { id: "3", label: "I don't wish to answer" },
      ],
    };

    const apiFields: FormField[] = [
      {
        key: "question_35781725003",
        label: "Are you legally authorized to work in the United States?",
        kind: "single_choice",
        required: true,
        source: "api",
        options: yesNoOptions,
      },
      {
        key: "question_35781726003",
        label: "Will you now or in the future require sponsorship for employment visa status?",
        kind: "single_choice",
        required: true,
        source: "api",
        options: yesNoOptions,
      },
      {
        key: "question_35781727003",
        label: "Have you ever been employed by Axon?",
        kind: "single_choice",
        required: true,
        source: "api",
        options: yesNoOptions,
      },
      {
        key: "question_35781728003",
        label: "Are you able to commute to our Scottsdale office?",
        kind: "single_choice",
        required: true,
        source: "api",
        options: yesNoOptions,
      },
      {
        key: "gender",
        label: "Gender",
        kind: "single_choice",
        required: false,
        source: "api",
        options: genderOptions,
      },
      {
        key: "veteran_status",
        label: "Veteran Status",
        kind: "single_choice",
        required: false,
        source: "api",
        options: veteranOptions,
      },
    ];

    upsertFormFields(db, applicationId, apiFields, { replace: true, now });

    const initialAnswers = new Map<string, FieldAnswer>([
      [
        "question_35781725003",
        { status: "ready", origin: "profile", value: { kind: "choice", optionIds: ["1"] } },
      ],
      [
        "question_35781726003",
        { status: "ready", origin: "profile", value: { kind: "choice", optionIds: ["0"] } },
      ],
      [
        "question_35781727003",
        { status: "ready", origin: "ai", value: { kind: "choice", optionIds: ["0"] } },
      ],
      [
        "question_35781728003",
        { status: "ready", origin: "ai", value: { kind: "choice", optionIds: ["1"] } },
      ],
      [
        "gender",
        { status: "ready", origin: "profile", value: { kind: "choice", optionIds: ["1"] } },
      ],
      [
        "veteran_status",
        { status: "ready", origin: "profile", value: { kind: "choice", optionIds: ["1"] } },
      ],
    ]);
    writeFieldAnswers(db, applicationId, initialAnswers, now);

    const searchPlaceholders: FormField[] = apiFields.map((field) => ({
      key: field.key,
      label: field.key === "veteran_status" ? "VeteranStatus" : field.label,
      kind: "single_choice",
      required: false,
      source: "page",
      options: { mode: "search" },
    }));

    const res = await app.request(`/api/applications/${applicationId}/browser/resolve-profile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: searchPlaceholders }),
    });
    expect(res.status).toBe(200);
    const resolved = ResolveProfileResponseSchema.parse(await res.json());
    expect(resolved.pendingAiKeys).toEqual([]);

    const persistedByKey = new Map(
      listApplicationFields(db, applicationId).map((entry) => [entry.field.key, entry]),
    );
    for (const apiField of apiFields) {
      const responseEntry = resolved.fields.find((entry) => entry.field.key === apiField.key);
      const persistedEntry = persistedByKey.get(apiField.key);
      expect(responseEntry?.field).toEqual(apiField);
      expect(persistedEntry?.field).toEqual(apiField);
      expect(responseEntry?.answer).toEqual(initialAnswers.get(apiField.key));
      expect(persistedEntry?.answer).toEqual(initialAnswers.get(apiField.key));
    }

    writeFieldAnswers(
      db,
      applicationId,
      new Map([
        [
          "question_35781725003",
          { status: "ready", origin: "user", value: { kind: "choice", optionIds: ["0"] } },
        ],
      ]),
      now,
    );
    const firstApiField = apiFields[0];
    if (!firstApiField) {
      throw new Error("Expected at least one API field");
    }
    const probedStaticDomField: FormField = {
      key: "question_35781725003",
      label: firstApiField.label,
      kind: "single_choice",
      required: true,
      source: "page",
      options: {
        mode: "static",
        options: [
          { id: "Yes", label: "Yes" },
          { id: "No", label: "No" },
        ],
      },
    };
    const res2 = await app.request(`/api/applications/${applicationId}/browser/resolve-profile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: [probedStaticDomField] }),
    });
    expect(res2.status).toBe(200);
    const resolved2 = ResolveProfileResponseSchema.parse(await res2.json());
    expect(resolved2.fields[0]?.field.options).toEqual(apiFields[0]?.options);
    expect(resolved2.fields[0]?.answer).toEqual({
      status: "ready",
      origin: "user",
      value: { kind: "choice", optionIds: ["0"] },
    });
  });

  it("upgrades a page search field to static options and resolves it from profile", async () => {
    const { app, db } = createHarness();
    const applicationId = "app-ramp-senior-fe";

    db.update(candidateProfiles)
      .set({
        detailsJson: JSON.stringify({
          demographics: {
            gender: "unset",
            ethnicity: "unset",
            hispanicLatino: "no",
            veteranStatus: "unset",
            disabilityStatus: "unset",
            lgbtqStatus: "unset",
          },
        }),
      })
      .run();

    const searchField: FormField = {
      key: "hispanic_ethnicity",
      label: "Are you Hispanic/Latino?",
      kind: "single_choice",
      required: false,
      source: "page",
      options: { mode: "search" },
    };

    const firstRes = await app.request(
      `/api/applications/${applicationId}/browser/resolve-profile`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: [searchField] }),
      },
    );
    expect(firstRes.status).toBe(200);

    const staticOptions = {
      mode: "static" as const,
      options: [
        { id: "Yes", label: "Yes" },
        { id: "No", label: "No" },
        { id: "Decline To Self Identify", label: "Decline To Self Identify" },
      ],
    };
    const upgradedField: FormField = {
      ...searchField,
      options: staticOptions,
    };

    const secondRes = await app.request(
      `/api/applications/${applicationId}/browser/resolve-profile`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: [upgradedField] }),
      },
    );
    expect(secondRes.status).toBe(200);
    const resolved = ResolveProfileResponseSchema.parse(await secondRes.json());
    expect(resolved.pendingAiKeys).toEqual([]);
    expect(resolved.fields[0]?.field.options).toEqual(staticOptions);
    expect(resolved.fields[0]?.answer).toEqual({
      status: "ready",
      origin: "profile",
      value: { kind: "choice", optionIds: ["No"] },
    });

    const persisted = listApplicationFields(db, applicationId).find(
      (entry) => entry.field.key === "hispanic_ethnicity",
    );
    expect(persisted?.field.options).toEqual(staticOptions);
    expect(persisted?.answer).toEqual({
      status: "ready",
      origin: "profile",
      value: { kind: "choice", optionIds: ["No"] },
    });
  });

  it("resolves Oracle Step 3 scoped Experience and Education fields and unprefixed Education batches accurately", async () => {
    const { app, db } = createHarness();
    const applicationId = "app-acme-senior-swe";

    db.update(candidateProfiles)
      .set({
        location: "Austin, TX",
        detailsJson: JSON.stringify({
          address: {
            line1: "500 Congress Ave",
            line2: "",
            city: "Austin",
            region: "Texas",
            county: "Travis",
            postalCode: "78701",
            country: "United States",
          },
          education: [
            {
              id: "edu-1",
              school: "MIT",
              degree: "PhD",
              field: "Computer Science",
              startDate: "Sep 2016",
              endDate: "May 2020",
              gpa: "4.0",
            },
          ],
        }),
      })
      .run();

    const resumeDoc = {
      header: {
        name: "Alex Chen",
        phone: "512-555-0100",
        email: "alex@example.com",
      },
      experience: [
        {
          id: "exp-1",
          company: "Linear",
          location: "San Francisco, CA",
          roles: [
            {
              id: "role-1",
              title: "Staff Engineer",
              dates: "Jan 2023 - Present",
              bullets: [{ id: "b1", text: "Built sync engine." }],
            },
          ],
        },
        {
          id: "exp-2",
          company: "Stripe",
          location: "Seattle, WA",
          roles: [
            {
              id: "role-2",
              title: "Senior Engineer",
              dates: "Jun 2020 - Dec 2022",
              bullets: [{ id: "b2", text: "Built payments API." }],
            },
          ],
        },
      ],
      projects: [],
      education: [
        {
          id: "edu-1",
          school: "MIT",
          location: "Cambridge, MA",
          degree: "Ph.D. in Computer Science",
          dates: "Sep 2016 - May 2020",
          gpa: "4.0",
        },
        {
          id: "edu-2",
          school: "University of Waterloo",
          location: "Waterloo, ON",
          degree: "B.ASc. in Computer Engineering",
          dates: "Sep 2012 - Apr 2016",
          gpa: "3.9",
        },
      ],
      skills: [{ id: "s1", category: "Languages", items: ["TypeScript"] }],
    };
    db.update(tailoredResumes)
      .set({ resumeJson: JSON.stringify(resumeDoc) })
      .where(eq(tailoredResumes.applicationId, applicationId))
      .run();

    const scopedFields: FormField[] = [
      {
        key: "timelineExperience-1--employerName",
        label: "Employer Name",
        kind: "text",
        required: true,
        source: "page",
        options: null,
      },
      {
        key: "timelineExperience-1--startDate",
        label: "Start Date Month",
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      },
      {
        key: "timelineExperience-1--af-checkbox-currentJobFlag",
        label: "Current Job",
        kind: "boolean",
        required: false,
        source: "page",
        options: null,
      },
      {
        key: "timelineEducation-0--startDate#2",
        label: "Start Date Year",
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      },
      {
        key: "timelineEducation-0--city",
        label: "City",
        kind: "text",
        required: false,
        source: "page",
        options: null,
      },
      {
        key: "timelineEducation-1--educationalEstablishment",
        label: "School",
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      },
      {
        key: "education-3--fieldOfStudy",
        label: "Field of Study",
        kind: "single_choice",
        required: false,
        source: "page",
        options: { mode: "search" },
      },
    ];

    const res = await app.request(`/api/applications/${applicationId}/browser/resolve-profile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: scopedFields }),
    });
    expect(res.status).toBe(200);
    const resolved = ResolveProfileResponseSchema.parse(await res.json());
    const byKey = new Map(resolved.fields.map((entry) => [entry.field.key, entry.answer]));

    expect(byKey.get("timelineExperience-1--employerName")?.value).toEqual({
      kind: "text",
      text: "Stripe",
    });
    expect(byKey.get("timelineExperience-1--startDate")?.value).toEqual({
      kind: "search_choice",
      query: "June",
      accept: ["June"],
    });
    expect(byKey.get("timelineExperience-1--af-checkbox-currentJobFlag")?.value).toEqual({
      kind: "boolean",
      value: false,
    });
    expect(byKey.get("timelineEducation-0--startDate#2")?.value).toEqual({
      kind: "search_choice",
      query: "2016",
      accept: ["2016"],
    });
    expect(byKey.get("timelineEducation-0--city")?.value).toEqual({
      kind: "text",
      text: "Cambridge",
    });
    expect(byKey.get("timelineEducation-1--educationalEstablishment")?.value).toMatchObject({
      kind: "search_choice",
      query: "University of Waterloo",
    });
    expect(byKey.get("education-3--fieldOfStudy")?.value).toMatchObject({
      kind: "search_choice",
      query: "Computer Science",
    });

    const unprefixedEdu: FormField[] = [
      {
        key: "educationalEstablishment",
        label: "School",
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      },
      {
        key: "startDate#2",
        label: "Start Date Year",
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      },
      {
        key: "edu_city",
        label: "City",
        kind: "text",
        required: false,
        source: "page",
        options: null,
      },
      {
        key: "graduatedFlag",
        label: "Graduated",
        kind: "boolean",
        required: false,
        source: "page",
        options: null,
      },
    ];
    const eduRes = await app.request(`/api/applications/${applicationId}/browser/resolve-profile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: unprefixedEdu }),
    });
    expect(eduRes.status).toBe(200);
    const eduResolved = ResolveProfileResponseSchema.parse(await eduRes.json());
    const eduByKey = new Map(eduResolved.fields.map((entry) => [entry.field.key, entry.answer]));
    expect(eduByKey.get("startDate#2")?.value).toEqual({
      kind: "search_choice",
      query: "2016",
      accept: ["2016"],
    });
    expect(eduByKey.get("edu_city")?.value).toEqual({ kind: "text", text: "Cambridge" });
    expect(eduByKey.get("graduatedFlag")?.value).toEqual({ kind: "boolean", value: true });
  });
});
