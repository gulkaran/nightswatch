// @vitest-environment jsdom
import { layoutForSource, submissionConfirmed } from "@nightswatch/form-driver";
import { SourceIdSchema } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { confirmationState, isSubmitIntent } from "../src/lib/submission.js";

describe("the submitting frame after a user click", () => {
  const form = new URL("https://job-boards.greenhouse.io/discord/jobs/123?source=site");

  it("checks the original posting identity before accepting a confirmation redirect", () => {
    const check = (url: string) => confirmationState("greenhouse", form, new URL(url, form), false);
    expect(check("/discord/jobs/123/confirmation")).toBe("confirmed");
    expect(check("?next=/discord/jobs/123/confirmation")).toBe("waiting");
    expect(check("/discord/jobs/456/confirmation")).toBe("unrelated");
    expect(check("/other/jobs/123/confirmation")).toBe("unrelated");
    expect(check("https://careers.discord.com/thank-you")).toBe("confirmed");
  });

  it("keeps the Greenhouse embed identity when a redirect omits its query", () => {
    const embed = new URL("/embed/job_app?for=discord&token=123", form);
    const done = new URL("/embed/job_app/confirmation", form);
    expect(confirmationState("greenhouse", embed, done, true)).toBe("confirmed");
    done.search = "?token=456";
    expect(confirmationState("greenhouse", embed, done, true)).toBe("unrelated");
  });

  it("follows Lever's apply to thanks redirect for the same job", () => {
    const apply = new URL("https://jobs.lever.co/company/123/apply");
    const done = new URL("thanks", apply);
    expect(confirmationState("lever", apply, done, true)).toBe("confirmed");
    expect(confirmationState("lever", apply, new URL("../456/thanks", apply), true)).toBe(
      "unrelated",
    );
  });

  it.each(["ashby", "workable"] as const)(
    "waits for a visible %s marker on the same posting",
    (source) => {
      const apply = new URL("https://example.com/company/123/application");
      expect(confirmationState(source, apply, apply, false)).toBe("waiting");
      expect(confirmationState(source, apply, apply, true)).toBe("confirmed");
      expect(confirmationState(source, apply, new URL("../456/application", apply), true)).toBe(
        "unrelated",
      );
    },
  );

  it("does not infer success from Workday step changes", () => {
    const stepOne = new URL(
      "https://acme.wd5.myworkdayjobs.com/en-US/External/job/R-123/apply/autofillWithResume",
    );
    const stepTwo = new URL(
      "https://acme.wd5.myworkdayjobs.com/en-US/External/job/R-123/apply/myInformation",
    );
    expect(confirmationState("workday", stepOne, stepTwo, false)).toBe("waiting");
    expect(confirmationState("workday", stepTwo, stepTwo, true)).toBe("confirmed");
  });

  it("follows confirmation on generic boards like Gem on the same posting or confirmation URL", () => {
    const gem = new URL("https://jobs.gem.com/vorsystems/am9icG9zdDrUZqz3dGA3td9R7KJzOS-X");
    expect(confirmationState("gem", gem, gem, false)).toBe("waiting");
    expect(confirmationState("gem", gem, gem, true)).toBe("confirmed");
    expect(confirmationState("gem", gem, new URL("/vorsystems/confirmation", gem), true)).toBe(
      "confirmed",
    );
    expect(confirmationState("gem", gem, new URL("/other-company/other-job", gem), true)).toBe(
      "unrelated",
    );
  });

  it("tracks SmartRecruiters OneClick confirmation redirects for the same publication only", () => {
    const oneClick = new URL(
      "https://jobs.smartrecruiters.com/oneclick-ui/company/Bet3651/publication/685bc2aa-84b4-489b-9bf1-273954bd45a9?dcr_ci=Bet3651",
    );
    expect(
      confirmationState(
        "smartrecruiters",
        oneClick,
        new URL(
          "/oneclick-ui/company/Bet3651/publication/685bc2aa-84b4-489b-9bf1-273954bd45a9/confirmation",
          oneClick,
        ),
        false,
      ),
    ).toBe("confirmed");
    expect(
      confirmationState(
        "smartrecruiters",
        oneClick,
        new URL(
          "/oneclick-ui/company/Bet3651/publication/1878eccd-938f-4fa9-80a9-b10d2038ae41/confirmation",
          oneClick,
        ),
        false,
      ),
    ).toBe("unrelated");
  });
});

describe("submit intent", () => {
  it.each([
    "<button><span>Submit my application</span></button>",
    '<input type="submit" value="Apply now">',
    '<div role="button" aria-label="Send application"></div>',
    "<button>Complete application</button>",
    "<button>Finish</button>",
    "<button>Continue and submit</button>",
  ])("accepts trusted activation of %s", (html) => {
    document.body.innerHTML = html;
    const target = document.querySelector("span") ?? document.body.firstElementChild;
    expect(isSubmitIntent({ type: "click", target, isTrusted: true })).toBe(true);
    expect(isSubmitIntent({ type: "click", target, isTrusted: false })).toBe(false);
  });

  it("captures implicit form submission but excludes navigation, drafts, and sign-in actions", () => {
    expect(isSubmitIntent(new SubmitEvent("submit"))).toBe(true);
    for (const label of [
      "Back",
      "Previous",
      "Cancel",
      "Save draft",
      "Next",
      "Save and Continue",
      "Sign In",
      "Log in",
      "Create Account",
      "Sign Up",
      "Verify",
    ]) {
      const button = document.createElement("button");
      button.textContent = label;
      expect(isSubmitIntent(new SubmitEvent("submit", { submitter: button }))).toBe(false);
      expect(isSubmitIntent({ type: "click", target: button, isTrusted: true }, "button")).toBe(
        false,
      );
    }
  });

  it("never confirms submission while a visible sign-in password form is rendered", () => {
    const layout = layoutForSource("workday");
    document.body.innerHTML =
      '<div data-automation-id="signInContent"><form><input type="email"><input type="password"><button type="submit">Sign In</button></form><p>Thank you for applying!</p></div>';
    expect(submissionConfirmed(document, layout, [])).toBe(false);
  });
});

it.each(SourceIdSchema.options)(
  "recognizes %s redirects and visible DOM transitions without mistaking a survey for the application",
  (source) => {
    const form = new URL("https://jobs.acme.example/job/123/apply");
    for (const path of [
      "confirm",
      "thank",
      "thanks",
      "submitted",
      "success",
      "complete",
      "received",
    ]) {
      expect(
        confirmationState(source, form, new URL(`https://careers.acme.example/${path}`), false),
      ).toBe("confirmed");
    }
    expect(
      confirmationState(source, form, new URL("https://employer.example/processing"), false),
    ).toBe("waiting");
    const layout = layoutForSource(source);
    document.body.innerHTML =
      '<form><input value="Ada"></form><p hidden>Thank you for applying!</p><input placeholder="Feedback">';
    const controls = Array.from(document.querySelectorAll("form input"));
    expect(submissionConfirmed(document, layout, controls)).toBe(false);
    document.querySelector("p")?.removeAttribute("hidden");
    expect(submissionConfirmed(document, layout, controls)).toBe(false);
    controls[0]?.setAttribute("disabled", "");
    expect(submissionConfirmed(document, layout, controls)).toBe(true);
    document.querySelector("form")?.remove();
    expect(submissionConfirmed(document, layout, controls)).toBe(true);
  },
);
