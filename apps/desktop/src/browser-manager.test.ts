import type { FillReport, FormField } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import {
  chromeUserAgent,
  clampBounds,
  isEligibleFrameUrl,
  normalizeNavigationUrl,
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
});
