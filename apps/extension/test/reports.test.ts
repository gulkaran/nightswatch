import {
  type AnswerValue,
  type ApplicationField,
  type FieldFillReport,
  type FillReport,
  type FillStatus,
  type FormField,
  MarkSubmittedRequestSchema,
} from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { draftableGaps, mergeReport, missingFields, resumeAttached } from "../src/lib/reports.js";

function field(key: string, overrides: Partial<FormField> = {}): FormField {
  return {
    key,
    label: key.replace(/_/g, " "),
    required: true,
    source: "api",
    kind: "text",
    options: null,
    ...overrides,
  } as FormField;
}

const TEXT = (text: string): AnswerValue => ({ kind: "text", text });

function entry(
  form: FormField,
  status: FillStatus,
  observed: AnswerValue | null = null,
): FieldFillReport {
  return { field: form, status, expected: TEXT("planned"), observed, detail: null };
}

function report(frameUrl: string, fields: FieldFillReport[]): FillReport {
  return { frameUrl, passes: 1, stable: true, fields };
}

function stored(form: FormField, answer: ApplicationField["answer"]): ApplicationField {
  return {
    applicationId: "app-1",
    field: form,
    answer,
    submittedValue: null,
    updatedAt: "2026-12-12T00:00:00.000Z",
  };
}

const PAGE = "https://boards.example/jobs/1";
const NAME = field("first_name");
const EMAIL = field("email");
const SPONSOR = field("question_9", { source: "page", label: "Do you need sponsorship?" });

describe("mergeReport", () => {
  it("keeps one report per form step when the same step is filled again", () => {
    const first = report(PAGE, [entry(NAME, "mismatch"), entry(EMAIL, "mismatch")]);
    const refilled = report(PAGE, [entry(NAME, "verified"), entry(EMAIL, "verified")]);

    expect(mergeReport(mergeReport([], first), refilled)).toEqual([refilled]);
  });

  it("replaces the step when a conditional question appears or goes away", () => {
    const before = report(PAGE, [entry(NAME, "verified")]);
    const revealed = report(PAGE, [entry(NAME, "verified"), entry(SPONSOR, "unresolved")]);
    const hidden = report(PAGE, [entry(NAME, "verified")]);

    expect(mergeReport([before], revealed)).toEqual([revealed]);
    expect(mergeReport([revealed], hidden)).toEqual([hidden]);
  });

  it("keeps every step of a multi-step form and every frame, newest last", () => {
    const stepOne = report(PAGE, [entry(NAME, "verified")]);
    const stepTwo = report(PAGE, [entry(EMAIL, "verified")]);
    const embedded = report("https://embed.example/form", [entry(NAME, "verified")]);

    expect(mergeReport(mergeReport([stepOne], stepTwo), embedded)).toEqual([
      stepOne,
      stepTwo,
      embedded,
    ]);
  });

  it("keeps each step though every report also lists the stored fields it doesn't show", () => {
    const stepOne = report(PAGE, [entry(NAME, "verified"), entry(EMAIL, "missing")]);
    const stepTwo = report(PAGE, [entry(NAME, "missing"), entry(EMAIL, "verified")]);

    expect(mergeReport([stepOne], stepTwo)).toEqual([stepOne, stepTwo]);
  });

  it("keeps the record when a review step shows no fields", () => {
    const stepOne = report(PAGE, [entry(NAME, "verified"), entry(EMAIL, "missing")]);
    const review = report(PAGE, [entry(NAME, "missing"), entry(EMAIL, "missing")]);

    expect(mergeReport([stepOne], review)).toEqual([stepOne]);
    expect(mergeReport([], review)).toEqual([review]);
  });

  it("keeps no more reports than the engine takes", () => {
    let reports: FillReport[] = [];
    for (let step = 0; step < 51; step += 1) {
      reports = mergeReport(reports, report(PAGE, [entry(field(`step_${step}`), "verified")]));
    }

    expect(reports).toHaveLength(50);
    expect(reports[0]?.fields[0]?.field.key).toBe("step_1");
    expect(reports.at(-1)?.fields[0]?.field.key).toBe("step_50");
    expect(reports.some((r) => r.fields[0]?.field.key === "step_0")).toBe(false);
    expect(MarkSubmittedRequestSchema.parse({ reports }).reports).toHaveLength(50);
  });
});

describe("the current form", () => {
  it("counts planned blanks only after Autofill attempts them", () => {
    const fields = Array.from({ length: 22 }, (_, i) => entry(field(`planned_${i}`), "mismatch"));
    const consent = { ...entry(field("consent"), "unresolved"), expected: null };
    const reports = [report(PAGE, [...fields, consent])];
    expect(missingFields(reports)).toEqual([consent.field]);
    expect(missingFields(reports, new Set(["planned_0"]))).toEqual([
      field("planned_0"),
      consent.field,
    ]);
  });
  it("lists only blank required fields after Autofill", () => {
    const location = field("location");
    const website = field("website", { required: false });
    expect(
      missingFields(
        [
          report(PAGE, [
            entry(NAME, "verified", TEXT("planned")),
            entry(EMAIL, "mismatch"),
            entry(location, "mismatch", TEXT("Somewhere else")),
            entry(SPONSOR, "unresolved"),
            entry(field("phone"), "unresolved", TEXT("User supplied")),
            entry(field("pronouns"), "missing"),
            entry(website, "mismatch"),
          ]),
        ],
        new Set([EMAIL.key, location.key, website.key]),
      ),
    ).toEqual([EMAIL, SPONSOR]);
  });

  it("confirms the tailored file only while a visible upload verifies it", () => {
    const upload = field("resume", { kind: "file" });
    const attached = report(PAGE, [
      entry(upload, "verified", { kind: "file", asset: "tailored_resume" }),
    ]);
    const other = report("https://embed.example/form", [entry(upload, "missing")]);
    expect(resumeAttached([attached, other])).toBe(true);
    expect(resumeAttached([attached, report(PAGE, [entry(upload, "mismatch")])])).toBe(false);
    expect(resumeAttached([other])).toBe(false);
  });
});

describe("draftableGaps", () => {
  it("sends only unanswered page fields Prepare never stored, and never a file", () => {
    const upload = field("cover_letter", { source: "page", kind: "file" });
    const answeredGap = field("question_7", { source: "page" });
    const unstoredApiField = field("api_only", { source: "api" });
    const userFilledPageField = field("question_10", { source: "page" });
    const gaps = draftableGaps(
      [
        report(PAGE, [
          entry(NAME, "unresolved"),
          entry(unstoredApiField, "unresolved"),
          entry(SPONSOR, "unresolved"),
          entry(userFilledPageField, "unresolved", TEXT("Typed by user")),
          entry(upload, "unresolved"),
          entry(answeredGap, "unresolved"),
          entry(field("question_8", { source: "page" }), "verified"),
        ]),
      ],
      [
        stored(NAME, { status: "unresolved", value: null, origin: null }),
        stored(answeredGap, { status: "needs_review", value: TEXT("Drafted"), origin: "ai" }),
      ],
    );

    expect(gaps).toEqual([SPONSOR]);
  });
});
