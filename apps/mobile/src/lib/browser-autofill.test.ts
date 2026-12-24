import type {
  BrowserApplicationContext,
  FillReport,
  FormField,
  ResolveProfileResponse,
} from "@nightswatch/shared";
import { describe, expect, it, vi } from "vitest";
import type { MobileApiClient } from "./api";
import {
  type MobileFrameRunner,
  runBestEffortMobileAutofill,
  summarizeMobileFillReports,
} from "./browser-autofill";

vi.mock("expo-file-system", () => ({
  Directory: class {},
  File: { downloadFileAsync: vi.fn() },
  Paths: { document: "/tmp" },
}));

function makeField(
  key: string,
  kind: "text" | "textarea" | "file" = "text",
  required = true,
): FormField {
  return { key, label: key, kind, options: null, required, source: "page" };
}

describe("mobile best-effort browser autofill", () => {
  it("resolves profile fields, drafts custom questions, and saves fallback PDF when file upload is unverified", async () => {
    const emailField = makeField("email", "text", true);
    const essayField = makeField("why_us", "textarea", true);
    const resumeField = makeField("resume", "file", true);

    const context: BrowserApplicationContext = {
      application: {
        id: "app-1",
        status: "needs_input",
        needsInputReason: "extension_required",
        submittedAt: null,
        fields: [],
        resumePath: "/api/applications/app-1/resume.pdf",
      },
      postingUrl: "https://acme.wd5.myworkdayjobs.com/apply",
      source: "workday",
      company: "Acme",
      title: "Senior SWE",
      profile: null,
      resumeFileName: "Alex-Rivera-Resume.pdf",
      resumeUrl: "/api/applications/app-1/resume.pdf",
    };

    const resolveResp: ResolveProfileResponse = {
      fields: [
        {
          applicationId: "app-1",
          field: emailField,
          answer: { status: "ready", origin: "profile", value: { kind: "text", text: "a@b.com" } },
          submittedValue: null,
          updatedAt: new Date().toISOString(),
        },
        {
          applicationId: "app-1",
          field: essayField,
          answer: { status: "unresolved", origin: null, value: null },
          submittedValue: null,
          updatedAt: new Date().toISOString(),
        },
      ],
      pendingAiKeys: [essayField.key],
    };

    const client = {
      serverUrl: "http://127.0.0.1:3000",
      getBrowserContext: vi.fn().mockResolvedValue(context),
      fetchResumeBase64: vi.fn().mockResolvedValue(btoa("%PDF-1.4")),
      resolveBrowserProfile: vi.fn().mockResolvedValue(resolveResp),
      draftBrowserFields: vi.fn().mockResolvedValue({
        fields: [
          {
            field: essayField,
            answer: { status: "ready", origin: "ai", value: { kind: "text", text: "Great team." } },
            submittedValue: null,
            updatedAt: new Date().toISOString(),
          },
        ],
      }),
    } as unknown as MobileApiClient;

    let fillCalls = 0;
    const runner: MobileFrameRunner = {
      runInFrames: vi.fn(async (body) => {
        if (body.includes("d.extract")) {
          return [
            JSON.stringify({
              fields: [emailField, essayField, resumeField],
              blocker: null,
              confirmed: false,
            }),
          ];
        }
        fillCalls += 1;
        const report: FillReport = {
          frameUrl: "https://acme.wd5.myworkdayjobs.com/apply",
          passes: 1,
          stable: true,
          fields: [
            {
              field: emailField,
              status: "verified",
              expected: { kind: "text", text: "a@b.com" },
              observed: { kind: "text", text: "a@b.com" },
              detail: null,
            },
            {
              field: essayField,
              status: fillCalls >= 2 ? "verified" : "unresolved",
              expected: fillCalls >= 2 ? { kind: "text", text: "Great team." } : null,
              observed: fillCalls >= 2 ? { kind: "text", text: "Great team." } : null,
              detail: null,
            },
            {
              field: resumeField,
              status: "mismatch",
              expected: { kind: "file", asset: "tailored_resume" },
              observed: null,
              detail: "Dropzone ignored synthetic file",
            },
          ],
        };
        return [JSON.stringify(report)];
      }),
    };

    const saveFallbackPdf = vi
      .fn()
      .mockResolvedValue("file:///Documents/Nightswatch/Alex-Rivera-Resume.pdf");
    const phases: string[] = [];

    const outcome = await runBestEffortMobileAutofill({
      client,
      runner,
      applicationId: "app-1",
      onProgress: (p) => phases.push(p.phase),
      saveFallbackPdf,
    });

    expect(phases).toEqual(["autofilling", "drafting"]);
    expect(outcome.filledCount).toBe(2);
    expect(outcome.totalCount).toBe(3);
    expect(outcome.missingRequiredCount).toBe(1);
    expect(outcome.resumeSavedToFiles).toBe("Alex-Rivera-Resume.pdf");
    expect(saveFallbackPdf).toHaveBeenCalledTimes(1);
  });

  it("summarizes reports cleanly ignoring missing fields", () => {
    const summary = summarizeMobileFillReports([
      {
        frameUrl: "https://example.com",
        passes: 1,
        stable: true,
        fields: [
          {
            field: makeField("a", "text", true),
            status: "verified",
            expected: { kind: "text", text: "x" },
            observed: { kind: "text", text: "x" },
            detail: null,
          },
          {
            field: makeField("b", "text", true),
            status: "missing",
            expected: null,
            observed: null,
            detail: null,
          },
        ],
      },
    ]);
    expect(summary).toEqual({
      filledCount: 1,
      totalCount: 1,
      missingRequiredCount: 0,
      hasUnverifiedFile: false,
    });
  });
});
