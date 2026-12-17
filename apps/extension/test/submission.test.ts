import { describe, expect, it } from "vitest";
import { confirmationState } from "../src/lib/submission.js";

describe("the submitting frame after a user click", () => {
  const form = new URL("https://job-boards.greenhouse.io/discord/jobs/123?source=site");

  it("accepts only the original board and job's confirmation redirect", () => {
    const check = (url: string) => confirmationState("greenhouse", form, new URL(url, form), true);
    expect(check("/discord/jobs/123/confirmation")).toBe("confirmed");
    expect(check("?next=/discord/jobs/123/confirmation")).toBe("waiting");
    expect(check("/discord/jobs/456/confirmation")).toBe("unrelated");
    expect(check("/other/jobs/123/confirmation")).toBe("unrelated");
    expect(check("https://example.com/discord/jobs/123/confirmation")).toBe("unrelated");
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
    expect(confirmationState("workday", stepOne, stepTwo, true)).toBe("unrelated");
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
});
