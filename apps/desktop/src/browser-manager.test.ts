import type { ApplicationField, FillReport, FormField } from "@nightswatch/shared";
import type { BrowserWindow } from "electron";
import { describe, expect, it, vi } from "vitest";

const electronState = vi.hoisted(() => ({
  executeJavaScript: vi.fn(),
  currentUrl:
    "https://hcyc.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/104129/apply/section/1",
}));

vi.mock("electron", () => {
  class FakeWebContentsView {
    webContents = {
      isDestroyed: () => false,
      getURL: () => electronState.currentUrl,
      getTitle: () => "Oracle Careers",
      isLoading: () => false,
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      loadURL: vi.fn().mockResolvedValue(undefined),
      close: vi.fn(),
      mainFrame: {
        isDestroyed: () => false,
        url: electronState.currentUrl,
        framesInSubtree: [] as unknown[],
        executeJavaScript: (...args: unknown[]) => electronState.executeJavaScript(...args),
      },
    };
    constructor() {
      this.webContents.mainFrame.framesInSubtree = [this.webContents.mainFrame];
    }
    setBounds = vi.fn();
  }
  return {
    WebContentsView: FakeWebContentsView,
    app: { getPath: () => "/tmp" },
    session: {
      fromPartition: () => ({
        getUserAgent: () => "Chrome/140.0.0.0",
        setUserAgent: vi.fn(),
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
      }),
    },
  };
});

import {
  DesktopBrowserManager,
  chromeUserAgent,
  clampBounds,
  isEligibleFrameUrl,
  normalizeNavigationUrl,
  selectFieldsToDraft,
  summarizeReports,
} from "./browser-manager";

function field(key: string, required: boolean): FormField {
  return { key, label: key, kind: "text", options: null, required, source: "page" };
}

describe("browser-manager pure helpers", () => {
  it("strips Electron and nightswatch tokens from User-Agent", () => {
    const expected =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
    for (const token of ["Nightswatch/0.1.0", "nightswatch/0.1.0"]) {
      const raw = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ${token} Chrome/140.0.0.0 Electron/45.7.0 Safari/537.36`;
      expect(chromeUserAgent(raw)).toBe(expected);
    }
  });

  it("clamps and rounds viewport bounds", () => {
    expect(clampBounds({ x: -12.4, y: 42.6, width: 512.7, height: -5 })).toEqual({
      x: 0,
      y: 43,
      width: 513,
      height: 0,
    });
  });

  it("normalizes navigation URLs and rejects unsafe schemes", () => {
    expect(normalizeNavigationUrl("jobs.ashbyhq.com/ramp")).toBe("https://jobs.ashbyhq.com/ramp");
    expect(normalizeNavigationUrl("http://127.0.0.1:8080/apply")).toBe(
      "http://127.0.0.1:8080/apply",
    );
    expect(normalizeNavigationUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeNavigationUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeNavigationUrl("   ")).toBeNull();
  });

  it("restricts generic boards to same-origin frames while allowing recorded ATS embeds", () => {
    expect(
      isEligibleFrameUrl(
        "greenhouse",
        "https://ramp.com/careers",
        "https://boards.greenhouse.io/embed/job_app",
      ),
    ).toBe(true);
    expect(
      isEligibleFrameUrl(
        "rippling",
        "https://ats.rippling.com/acme/jobs/1",
        "https://ads.example.com/pixel",
      ),
    ).toBe(false);
    expect(
      isEligibleFrameUrl(
        "rippling",
        "https://ats.rippling.com/acme/jobs/1",
        "https://ats.rippling.com/acme/form",
      ),
    ).toBe(true);
  });

  it("summarizes fill reports across frames ignoring missing fields", () => {
    const report: FillReport = {
      frameUrl: "https://job-boards.greenhouse.io/ramp/jobs/1",
      passes: 1,
      stable: true,
      fields: [
        {
          field: field("first_name", true),
          status: "verified",
          expected: { kind: "text", text: "Alex" },
          observed: { kind: "text", text: "Alex" },
          detail: null,
        },
        {
          field: field("salary", true),
          status: "unresolved",
          expected: null,
          observed: null,
          detail: "No answer",
        },
        {
          field: field("optional_note", false),
          status: "unresolved",
          expected: null,
          observed: null,
          detail: null,
        },
        {
          field: field("not_rendered", true),
          status: "missing",
          expected: null,
          observed: null,
          detail: null,
        },
      ],
    };
    expect(summarizeReports([report])).toEqual({
      filledCount: 1,
      totalCount: 3,
      missingRequiredCount: 1,
    });
  });

  it("selects fields to draft using upgraded static schemas from storedByKey as page fields", () => {
    const rawSearchField: FormField = {
      key: "question_35781728003",
      label: "Preferred office?",
      kind: "single_choice",
      required: true,
      source: "page",
      options: { mode: "search" },
    };
    const staticApiField: FormField = {
      ...rawSearchField,
      source: "api",
      options: {
        mode: "static",
        options: [
          { id: "1", label: "Scottsdale" },
          { id: "2", label: "Seattle" },
        ],
      },
    };
    const alreadyAnswered: FormField = {
      key: "question_35781725003",
      label: "Authorized to work?",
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
    const storedByKey = new Map<string, ApplicationField>([
      [
        staticApiField.key,
        {
          applicationId: "app-1",
          field: staticApiField,
          answer: { status: "unresolved", origin: null, value: null },
          submittedValue: null,
          updatedAt: "2026-04-15T18:00:00.000Z",
        },
      ],
      [
        alreadyAnswered.key,
        {
          applicationId: "app-1",
          field: alreadyAnswered,
          answer: {
            status: "ready",
            origin: "profile",
            value: { kind: "choice", optionIds: ["1"] },
          },
          submittedValue: null,
          updatedAt: "2026-04-15T18:00:00.000Z",
        },
      ],
    ]);
    const fallbackByKey = new Map<string, FormField>([[rawSearchField.key, rawSearchField]]);

    expect(
      selectFieldsToDraft([staticApiField.key, alreadyAnswered.key], storedByKey, fallbackByKey),
    ).toEqual([{ ...staticApiField, source: "page" }]);
  });

  it("re-probes and resolves newly mounted or kind-changed fields after Country remount even when pendingAiKeys is empty", async () => {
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

    const now = new Date().toISOString();
    const resolveBodies: FormField[][] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/browser/context")) {
        return new Response(
          JSON.stringify({
            application: {
              id: "app-oracle",
              status: "needs_input",
              needsInputReason: "extension_required",
              submittedAt: null,
              fields: [],
              resumePath: null,
            },
            postingUrl: electronState.currentUrl,
            source: "oracle",
            company: "Oracle Demo",
            title: "SWE",
            profile: null,
            resumeFileName: null,
            resumeUrl: null,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/browser/resolve-profile")) {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { fields: FormField[] };
        resolveBodies.push(parsed.fields);
        return new Response(
          JSON.stringify({
            fields: parsed.fields.map((f) => ({
              applicationId: "app-oracle",
              field: f,
              answer:
                f.key === "country"
                  ? {
                      status: "ready",
                      origin: "profile",
                      value: { kind: "search_choice", query: "Canada", accept: ["Canada"] },
                    }
                  : f.key === "region3"
                    ? {
                        status: "ready",
                        origin: "profile",
                        value: {
                          kind: "search_choice",
                          query: "Ontario",
                          accept: ["Ontario", "ON"],
                        },
                      }
                    : f.kind === "text"
                      ? {
                          status: "ready",
                          origin: "profile",
                          value: { kind: "text", text: "100 King St W" },
                        }
                      : {
                          status: "ready",
                          origin: "profile",
                          value: {
                            kind: "search_choice",
                            query: "100 King St W",
                            accept: ["100 King St W"],
                          },
                        },
              submittedValue: null,
              updatedAt: now,
            })),
            pendingAiKeys: [],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    let remounted = false;
    let fillCalls = 0;
    electronState.executeJavaScript.mockImplementation(async (script: string) => {
      if (script.includes("typeof globalThis.NightswatchFormDriver")) {
        return true;
      }
      if (script.includes("d.isConfirmed")) {
        return { blocker: null, verificationCode: null, confirmed: false };
      }
      if (script.includes("d.probePageFields")) {
        return remounted
          ? [countryField, caAddressLine1, provinceField]
          : [countryField, usAddressLine1];
      }
      if (script.includes("d.fill(")) {
        fillCalls += 1;
        if (!remounted) {
          remounted = true;
          const report: FillReport = {
            frameUrl: electronState.currentUrl,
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
          return report;
        }
        const hasProvince = script.includes('"key":"region3"');
        const hasTextAddress =
          script.includes('"key":"addressLine1"') && script.includes('"kind":"text"');
        const report: FillReport = {
          frameUrl: electronState.currentUrl,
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
        return report;
      }
      return null;
    });

    const fakeWin = {
      webContents: { session: { fetch: fetchMock } },
      contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    } as unknown as BrowserWindow;

    const manager = new DesktopBrowserManager(fakeWin, "http://127.0.0.1:3000", vi.fn());
    await manager.open({
      applicationId: "app-oracle",
      url: electronState.currentUrl,
      bounds: { x: 0, y: 0, width: 800, height: 600 },
    });

    const finalState = await manager.autofill("app-oracle");

    expect(fillCalls).toBe(2);
    expect(resolveBodies).toHaveLength(2);
    expect(resolveBodies[1]).toEqual([caAddressLine1, provinceField]);
    expect(finalState.filledCount).toBe(3);
    expect(finalState.missingRequiredCount).toBe(0);
  });
});
