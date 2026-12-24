import { describe, expect, it } from "vitest";
import {
  type BrowserSession,
  browserHost,
  describeAutofillLabel,
  describeBrowserStatus,
} from "../components/application/browser-status";
import type { MobileAutofillOutcome } from "./browser-autofill";

const IDLE: BrowserSession = {
  progress: null,
  outcome: null,
  autofillError: null,
  loadError: null,
  submitted: false,
};

const FILLED: MobileAutofillOutcome = {
  filledCount: 5,
  totalCount: 7,
  missingRequiredCount: 1,
  blocker: null,
  confirmed: false,
  resumeSavedToFiles: null,
  reports: [],
};

describe("in-app browser status", () => {
  it("stays quiet until something happens", () => {
    expect(describeBrowserStatus(IDLE)).toBeNull();
    expect(describeAutofillLabel(IDLE)).toBe("Autofill");
  });

  it("describes a fill and its follow-up", () => {
    const session = { ...IDLE, outcome: FILLED };
    expect(describeBrowserStatus(session)?.text).toBe(
      "Filled 5/7 · Tap anything missed, or finish on Mac",
    );
    expect(describeAutofillLabel(session)).toBe("Autofill 5/7");
    expect(
      describeBrowserStatus({ ...IDLE, outcome: { ...FILLED, resumeSavedToFiles: "Alex.pdf" } })
        ?.text,
    ).toBe("Saved Alex.pdf to Files · Tap Choose File, or finish on Mac");
  });

  it("points at the form when the page has no fields", () => {
    const outcome = { ...FILLED, filledCount: 0, totalCount: 0 };
    expect(describeBrowserStatus({ ...IDLE, outcome })?.text).toContain("No form here yet");
    expect(describeAutofillLabel({ progress: null, outcome })).toBe("Autofill");
  });

  it("shows a blocker over the fill counts", () => {
    const outcome: MobileAutofillOutcome = {
      ...FILLED,
      blocker: { kind: "login_wall", detail: "The page asks to sign in" },
    };
    expect(describeBrowserStatus({ ...IDLE, outcome })).toEqual({
      text: "The page asks to sign in. Solve below, open in Safari, or finish on Mac",
      tone: "warning",
    });
  });

  it("does not claim a confirmed page is saved until it is marked", () => {
    const session = { ...IDLE, outcome: { ...FILLED, confirmed: true } };
    expect(describeBrowserStatus(session)?.text).toContain("Tap Mark submitted");
    expect(describeBrowserStatus({ ...session, submitted: true })).toEqual({
      text: "Marked submitted",
      tone: "success",
    });
  });

  it("reads the host from a URL", () => {
    expect(browserHost("https://www.acme.com/jobs/1")).toBe("acme.com");
    expect(browserHost("not a url")).toBe("");
  });
});
