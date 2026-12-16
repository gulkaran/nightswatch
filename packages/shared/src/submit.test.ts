import { describe, expect, it } from "vitest";
import { ConnectionSecretsStatusSchema, TestGmailConnectionResponseSchema } from "./domain.js";
import {
  SubmitRunSchema,
  SubmitVerificationCodeRequestSchema,
  SubmitVerificationCodeResponseSchema,
  nextApplicationAction,
} from "./submit.js";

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
        needsInputReason: "extension_required",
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
    const base = {
      id: "run-1",
      applicationId: "app-1",
      trigger: "user",
      queuedAt: "2026-12-12T10:00:00.000Z",
      startedAt: "2026-12-12T10:00:01.000Z",
      status: "finished",
    };
    expect(SubmitRunSchema.safeParse(base).success).toBe(false);
    expect(
      SubmitRunSchema.safeParse({
        ...base,
        finishedAt: "2026-12-12T10:00:09.000Z",
        outcome: "captcha",
        detail: "A CAPTCHA challenge appeared after the submit click",
        finalUrl: "https://job-boards.greenhouse.io/discord/jobs/1",
        fillReport: null,
        hasScreenshot: true,
      }).success,
    ).toBe(true);
  });

  it("accepts awaiting_verification_code and verification_code_timeout runs", () => {
    expect(
      SubmitRunSchema.safeParse({
        id: "run-2",
        applicationId: "app-1",
        trigger: "user",
        queuedAt: "2026-12-12T10:00:00.000Z",
        startedAt: "2026-12-12T10:00:01.000Z",
        status: "awaiting_verification_code",
        detail: "The page asks for an emailed security code",
      }).success,
    ).toBe(true);
    expect(
      SubmitRunSchema.safeParse({
        id: "run-2",
        applicationId: "app-1",
        trigger: "user",
        queuedAt: "2026-12-12T10:00:00.000Z",
        startedAt: "2026-12-12T10:00:01.000Z",
        finishedAt: "2026-12-12T10:05:01.000Z",
        status: "finished",
        outcome: "verification_code_timeout",
        detail: "Timed out waiting for emailed security code",
        finalUrl: "https://job-boards.greenhouse.io/discord/jobs/1",
        fillReport: null,
        hasScreenshot: true,
      }).success,
    ).toBe(true);
  });
});

describe("verification code and Gmail connection schemas", () => {
  it("validates verification code submission payloads", () => {
    expect(SubmitVerificationCodeRequestSchema.parse({ code: "  A1B2C3D4  " })).toEqual({
      code: "A1B2C3D4",
    });
    expect(SubmitVerificationCodeRequestSchema.safeParse({ code: "   " }).success).toBe(false);
    expect(SubmitVerificationCodeResponseSchema.parse({ accepted: true })).toEqual({
      accepted: true,
    });
  });

  it("includes gmail_app_password in connection secrets status and validates Gmail test response", () => {
    expect(
      ConnectionSecretsStatusSchema.parse({
        logo_dev: false,
        gmail_app_password: true,
      }),
    ).toEqual({
      logo_dev: false,
      gmail_app_password: true,
    });
    expect(
      ConnectionSecretsStatusSchema.safeParse({
        logo_dev: true,
      }).success,
    ).toBe(false);
    expect(
      TestGmailConnectionResponseSchema.parse({
        ok: true,
        message: "Connected to imap.gmail.com",
        checkedAt: "2026-12-12T10:00:00.000Z",
      }).ok,
    ).toBe(true);
  });
});
