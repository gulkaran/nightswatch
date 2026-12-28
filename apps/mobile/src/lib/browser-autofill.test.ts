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
        if (body.includes("d.probePageFields")) {
          return [JSON.stringify([emailField, essayField, resumeField])];
        }
        if (body.includes("d.isConfirmed")) {
          return [JSON.stringify({ blocker: null, confirmed: false })];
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

  it("uses probePageFields instead of raw extract and sends upgraded static options to draft", async () => {
    const apiAuthField: FormField = {
      key: "question_35781725003",
      label: "Are you legally authorized to work in the United States?",
      kind: "single_choice",
      required: true,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "1", label: "Yes" },
          { id: "0", label: "No" },
        ],
      },
    };
    const downgradedApiSearchField: FormField = {
      ...apiAuthField,
      source: "page",
      options: { mode: "search" },
    };
    const rawDropdownField: FormField = {
      key: "question_custom_dropdown",
      label: "Preferred work location?",
      kind: "single_choice",
      required: true,
      source: "page",
      options: { mode: "search" },
    };
    const upgradedDropdownField: FormField = {
      ...rawDropdownField,
      options: {
        mode: "static",
        options: [
          { id: "Scottsdale", label: "Scottsdale" },
          { id: "Seattle", label: "Seattle" },
        ],
      },
    };

    const context: BrowserApplicationContext = {
      application: {
        id: "app-gh",
        status: "needs_input",
        needsInputReason: "review_before_submit",
        submittedAt: null,
        fields: [
          {
            applicationId: "app-gh",
            field: apiAuthField,
            answer: {
              status: "ready",
              origin: "profile",
              value: { kind: "choice", optionIds: ["1"] },
            },
            submittedValue: null,
            updatedAt: new Date().toISOString(),
          },
        ],
        resumePath: null,
      },
      postingUrl: "https://job-boards.greenhouse.io/axon/jobs/8242783003",
      source: "greenhouse",
      company: "Axon",
      title: "Software Engineer",
      profile: null,
      resumeFileName: null,
      resumeUrl: null,
    };

    const client = {
      serverUrl: "http://127.0.0.1:3000",
      getBrowserContext: vi.fn().mockResolvedValue(context),
      fetchResumeBase64: vi.fn().mockResolvedValue(null),
      resolveBrowserProfile: vi.fn().mockResolvedValue({
        fields: [
          {
            applicationId: "app-gh",
            field: upgradedDropdownField,
            answer: { status: "unresolved", origin: null, value: null },
            submittedValue: null,
            updatedAt: new Date().toISOString(),
          },
        ],
        pendingAiKeys: [upgradedDropdownField.key],
      }),
      draftBrowserFields: vi.fn().mockResolvedValue({
        fields: [
          {
            applicationId: "app-gh",
            field: upgradedDropdownField,
            answer: {
              status: "ready",
              origin: "ai",
              value: { kind: "choice", optionIds: ["Seattle"] },
            },
            submittedValue: null,
            updatedAt: new Date().toISOString(),
          },
        ],
      }),
    } as unknown as MobileApiClient;

    let probePageFieldsCalls = 0;
    const runner: MobileFrameRunner = {
      runInFrames: vi.fn(async (body, argsJson) => {
        if (body.includes("d.probePageFields")) {
          probePageFieldsCalls += 1;
          const args = JSON.parse(argsJson) as {
            planned: Array<{ field: FormField }>;
          };
          expect(args.planned.some((entry) => entry.field.key === apiAuthField.key)).toBe(true);
          return [JSON.stringify([rawDropdownField])];
        }
        if (body.includes("d.extract")) {
          return [
            JSON.stringify({
              fields: [downgradedApiSearchField, rawDropdownField],
              blocker: null,
              confirmed: false,
            }),
          ];
        }
        if (body.includes("d.isConfirmed")) {
          return [JSON.stringify({ blocker: null, confirmed: false })];
        }
        const report: FillReport = {
          frameUrl: context.postingUrl,
          passes: 1,
          stable: true,
          fields: [
            {
              field: apiAuthField,
              status: "verified",
              expected: { kind: "choice", optionIds: ["1"] },
              observed: { kind: "choice", optionIds: ["1"] },
              detail: null,
            },
          ],
        };
        return [JSON.stringify(report)];
      }),
    };

    await runBestEffortMobileAutofill({
      client,
      runner,
      applicationId: "app-gh",
    });

    expect(probePageFieldsCalls).toBeGreaterThanOrEqual(1);
    expect(client.resolveBrowserProfile).toHaveBeenCalledTimes(1);
    expect(client.resolveBrowserProfile).toHaveBeenCalledWith("app-gh", [rawDropdownField]);
    expect(client.draftBrowserFields).toHaveBeenCalledWith("app-gh", [upgradedDropdownField]);
  });

  it("re-probes and fills newly mounted or kind-changed fields after Country remount even when pendingAiKeys is empty", async () => {
    const countryField: FormField = {
      key: "country",
      label: "Country",
      kind: "single_choice",
      required: true,
      source: "page",
      options: { mode: "search" },
    };
    const usAddressLine1: FormField = {
      key: "addressLine1",
      label: "Address Line 1",
      kind: "single_choice",
      required: true,
      source: "page",
      options: { mode: "search" },
    };
    const caAddressLine1: FormField = {
      key: "addressLine1",
      label: "Address Line 1",
      kind: "text",
      required: true,
      source: "page",
      options: null,
    };
    const provinceField: FormField = {
      key: "region3",
      label: "Province",
      kind: "single_choice",
      required: true,
      source: "page",
      options: { mode: "search" },
    };

    const context: BrowserApplicationContext = {
      application: {
        id: "app-oracle",
        status: "needs_input",
        needsInputReason: "extension_required",
        submittedAt: null,
        fields: [],
        resumePath: null,
      },
      postingUrl:
        "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/1",
      source: "oracle",
      company: "Oracle Demo",
      title: "SWE",
      profile: null,
      resumeFileName: null,
      resumeUrl: null,
    };

    const now = new Date().toISOString();
    const client = {
      serverUrl: "http://127.0.0.1:3000",
      getBrowserContext: vi.fn().mockResolvedValue(context),
      fetchResumeBase64: vi.fn().mockResolvedValue(null),
      resolveBrowserProfile: vi.fn(async (_appId: string, fields: FormField[]) => ({
        fields: fields.map((field) => ({
          applicationId: "app-oracle",
          field,
          answer:
            field.key === "country"
              ? {
                  status: "ready" as const,
                  origin: "profile" as const,
                  value: { kind: "search_choice" as const, query: "Canada", accept: ["Canada"] },
                }
              : field.key === "region3"
                ? {
                    status: "ready" as const,
                    origin: "profile" as const,
                    value: {
                      kind: "search_choice" as const,
                      query: "Ontario",
                      accept: ["Ontario", "ON"],
                    },
                  }
                : field.kind === "text"
                  ? {
                      status: "ready" as const,
                      origin: "profile" as const,
                      value: { kind: "text" as const, text: "100 King St W" },
                    }
                  : {
                      status: "ready" as const,
                      origin: "profile" as const,
                      value: {
                        kind: "search_choice" as const,
                        query: "100 King St W",
                        accept: ["100 King St W"],
                      },
                    },
          submittedValue: null,
          updatedAt: now,
        })),
        pendingAiKeys: [],
      })),
      draftBrowserFields: vi.fn(),
    } as unknown as MobileApiClient;

    let remounted = false;
    let fillPassCount = 0;
    const runner: MobileFrameRunner = {
      runInFrames: vi.fn(async (body, argsJson) => {
        if (body.includes("d.isConfirmed")) {
          return [JSON.stringify({ blocker: null, confirmed: false })];
        }
        if (body.includes("d.probePageFields")) {
          return [
            JSON.stringify(
              remounted
                ? [countryField, caAddressLine1, provinceField]
                : [countryField, usAddressLine1],
            ),
          ];
        }
        fillPassCount += 1;
        const args = JSON.parse(argsJson) as {
          planned: Array<{ field: FormField; answer: { value: unknown } }>;
        };
        if (!remounted) {
          remounted = true;
          const report: FillReport = {
            frameUrl: context.postingUrl,
            passes: 1,
            stable: false,
            fields: [
              {
                field: countryField,
                status: "verified",
                expected: { kind: "search_choice", query: "Canada", accept: ["Canada"] },
                observed: { kind: "search_choice", query: "Canada", accept: ["Canada"] },
                detail: null,
              },
              {
                field: caAddressLine1,
                status: "unresolved",
                expected: null,
                observed: null,
                detail: "Prepare never saw this field",
              },
              {
                field: provinceField,
                status: "unresolved",
                expected: null,
                observed: null,
                detail: "Prepare never saw this field",
              },
            ],
          };
          return [JSON.stringify(report)];
        }
        const hasProvince = args.planned.some((entry) => entry.field.key === "region3");
        const hasTextAddress = args.planned.some(
          (entry) => entry.field.key === "addressLine1" && entry.field.kind === "text",
        );
        const report: FillReport = {
          frameUrl: context.postingUrl,
          passes: 1,
          stable: true,
          fields: [
            {
              field: countryField,
              status: "verified",
              expected: { kind: "search_choice", query: "Canada", accept: ["Canada"] },
              observed: { kind: "search_choice", query: "Canada", accept: ["Canada"] },
              detail: null,
            },
            {
              field: caAddressLine1,
              status: hasTextAddress ? "verified" : "unresolved",
              expected: hasTextAddress ? { kind: "text", text: "100 King St W" } : null,
              observed: hasTextAddress ? { kind: "text", text: "100 King St W" } : null,
              detail: null,
            },
            {
              field: provinceField,
              status: hasProvince ? "verified" : "unresolved",
              expected: hasProvince
                ? { kind: "search_choice", query: "Ontario", accept: ["Ontario", "ON"] }
                : null,
              observed: hasProvince
                ? { kind: "search_choice", query: "Ontario", accept: ["Ontario", "ON"] }
                : null,
              detail: null,
            },
          ],
        };
        return [JSON.stringify(report)];
      }),
    };

    const outcome = await runBestEffortMobileAutofill({
      client,
      runner,
      applicationId: "app-oracle",
    });

    expect(fillPassCount).toBe(2);
    expect(client.resolveBrowserProfile).toHaveBeenCalledTimes(2);
    expect(client.resolveBrowserProfile).toHaveBeenNthCalledWith(2, "app-oracle", [
      caAddressLine1,
      provinceField,
    ]);
    expect(client.draftBrowserFields).not.toHaveBeenCalled();
    expect(outcome.filledCount).toBe(3);
    expect(outcome.missingRequiredCount).toBe(0);
  });
});
