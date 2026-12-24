import { describe, expect, it } from "vitest";
import {
  BrowserAgentRunSchema,
  BrowserApplicationContextSchema,
  BrowserBoundsSchema,
  BrowserBridgeCommandSchema,
  BrowserViewStateSchema,
  OpenDesktopBrowserRequestSchema,
} from "./browser.js";

describe("browser schemas", () => {
  it("parses valid bounds and rejects negative dimensions", () => {
    expect(BrowserBoundsSchema.parse({ x: 10, y: 20, width: 640, height: 480 })).toEqual({
      x: 10,
      y: 20,
      width: 640,
      height: 480,
    });
    expect(BrowserBoundsSchema.safeParse({ x: 0, y: 0, width: -1, height: 100 }).success).toBe(
      false,
    );
    expect(
      BrowserBoundsSchema.safeParse({ x: Number.NaN, y: 0, width: 100, height: 100 }).success,
    ).toBe(false);
  });

  it("parses a complete BrowserViewState snapshot", () => {
    const parsed = BrowserViewStateSchema.parse({
      applicationId: "app-1",
      url: "https://job-boards.greenhouse.io/ramp/jobs/6210",
      title: "Senior Frontend Engineer",
      loading: false,
      canGoBack: true,
      canGoForward: false,
      visible: true,
      phase: "ready",
      filledCount: 5,
      totalCount: 6,
      missingRequiredCount: 1,
      pendingDraftCount: 0,
      blocker: { kind: "captcha", detail: "Cloudflare Turnstile detected" },
      error: null,
      confirmed: false,
      lastReport: null,
    });
    expect(parsed.phase).toBe("ready");
    expect(parsed.blocker?.kind).toBe("captcha");
  });

  it("rejects invalid open request URLs and unknown blocker kinds", () => {
    expect(
      OpenDesktopBrowserRequestSchema.safeParse({
        applicationId: "app-1",
        url: "not-a-url",
        bounds: { x: 0, y: 0, width: 400, height: 400 },
      }).success,
    ).toBe(false);
    expect(
      BrowserViewStateSchema.safeParse({
        applicationId: "app-1",
        url: "https://example.com",
        title: "",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        visible: true,
        phase: "idle",
        filledCount: 0,
        totalCount: 0,
        missingRequiredCount: 0,
        pendingDraftCount: 0,
        blocker: { kind: "unknown_wall", detail: "bad" },
        error: null,
        confirmed: false,
        lastReport: null,
      }).success,
    ).toBe(false);
  });

  it("parses BrowserApplicationContext with nullable profile and resume", () => {
    const context = BrowserApplicationContextSchema.parse({
      application: {
        id: "app-1",
        status: "needs_input",
        needsInputReason: "extension_required",
        submittedAt: null,
        fields: [],
        resumePath: null,
      },
      postingUrl: "https://acme.wd5.myworkdayjobs.com/en-US/External/job/123",
      source: "workday",
      company: "Acme",
      title: "Senior SWE",
      profile: null,
      resumeFileName: null,
      resumeUrl: null,
    });
    expect(context.source).toBe("workday");
    expect(context.resumeUrl).toBeNull();
  });

  it("parses BrowserBridgeCommand and BrowserAgentRun payloads", () => {
    const cmd = BrowserBridgeCommandSchema.parse({
      commandId: "cmd-1",
      applicationId: "app-1",
      action: { kind: "click", ref: "e12" },
    });
    expect(cmd.action.kind).toBe("click");

    const now = new Date().toISOString();
    const run = BrowserAgentRunSchema.parse({
      runId: "run-1",
      applicationId: "app-1",
      status: "running",
      mode: "fill_only",
      stepCount: 3,
      maxSteps: 25,
      lastAction: "Autofilled 12/14 fields",
      pauseReason: null,
      summary: null,
      error: null,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
    });
    expect(run.mode).toBe("fill_only");
    expect(run.stepCount).toBe(3);
  });
});
