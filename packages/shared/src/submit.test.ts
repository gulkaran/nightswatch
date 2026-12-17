import { describe, expect, it } from "vitest";
import { ConnectionSecretsStatusSchema } from "./domain.js";
import { SubmitRunSchema, nextApplicationAction } from "./submit.js";

describe("nextApplicationAction", () => {
  it("submits an automatic board's application and opens an assisted board's posting", () => {
    expect(
      nextApplicationAction({
        source: "greenhouse",
        status: "needs_input",
        needsInputReason: "review_before_submit",
      }),
    ).toBe("submit");
    expect(
      nextApplicationAction({
        source: "workday",
        status: "needs_input",
        needsInputReason: "review_before_submit",
      }),
    ).toBe("open_posting");
  });

  it("sends an automatic board to the extension when the runner can't get past the page", () => {
    for (const needsInputReason of ["blocker_captcha", "blocker_auth", "submit_unconfirmed"]) {
      expect(
        nextApplicationAction({
          source: "lever",
          status: "needs_input",
          needsInputReason: needsInputReason as "blocker_captcha",
        }),
      ).toBe("open_posting");
    }
  });

  it("lets a failed submission or verification code blocker try again, and asks for answers before any submit", () => {
    expect(
      nextApplicationAction({
        source: "ashby",
        status: "needs_input",
        needsInputReason: "blocker_submission_error",
      }),
    ).toBe("submit");
    expect(
      nextApplicationAction({
        source: "greenhouse",
        status: "needs_input",
        needsInputReason: "blocker_verification_code",
      }),
    ).toBe("submit");
    expect(
      nextApplicationAction({
        source: "ashby",
        status: "needs_input",
        needsInputReason: "unresolved_fields",
      }),
    ).toBeNull();
  });

  it("offers nothing outside Needs Your Input", () => {
    expect(
      nextApplicationAction({ source: "greenhouse", status: "working", needsInputReason: null }),
    ).toBeNull();
    expect(
      nextApplicationAction({ source: "greenhouse", status: "submitted", needsInputReason: null }),
    ).toBeNull();
  });
});

describe("SubmitRunSchema", () => {
  it("requires a finished run to carry its outcome", () => {
    const finished = {
      id: "run-1",
      applicationId: "app-1",
      trigger: "user",
      queuedAt: "2026-12-12T10:00:00.000Z",
      startedAt: "2026-12-12T10:00:01.000Z",
      finishedAt: "2026-12-12T10:00:09.000Z",
      status: "finished",
      outcome: "captcha",
      detail: "A CAPTCHA challenge appeared after the submit click",
      finalUrl: "https://job-boards.greenhouse.io/discord/jobs/1",
      fillReport: null,
      hasScreenshot: true,
    };
    expect(SubmitRunSchema.safeParse(finished).success).toBe(true);
    const { outcome: _omitted, ...withoutOutcome } = finished;
    expect(SubmitRunSchema.safeParse(withoutOutcome).success).toBe(false);
  });
});

describe("ConnectionSecretsStatusSchema", () => {
  it("includes gmail_app_password in connection secrets status", () => {
    expect(
      ConnectionSecretsStatusSchema.parse({
        logo_dev: false,
        linq_api_key: false,
        gmail_app_password: true,
      }),
    ).toEqual({
      logo_dev: false,
      linq_api_key: false,
      gmail_app_password: true,
    });
    expect(
      ConnectionSecretsStatusSchema.safeParse({
        logo_dev: true,
      }).success,
    ).toBe(false);
  });
});
