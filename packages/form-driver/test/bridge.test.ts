import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { type BridgeAction, bridgeActuator, detectBlocker } from "../src/index.js";

function page(html: string, title = "Apply") {
  return new JSDOM(`<!doctype html><title>${title}</title><body>${html}</body>`, {
    url: "https://jobs.example.com/apply",
  });
}

describe("bridgeActuator", () => {
  it("hands each action to the driver aimed at the element, and unmarks it after", async () => {
    const dom = page('<input id="school"><button id="go">Go</button>');
    const doc = dom.window.document;
    const seen: { action: BridgeAction; target: string | null }[] = [];
    const actuator = bridgeActuator(async (action) => {
      seen.push({ action, target: doc.querySelector(action.selector)?.id ?? null });
    });
    const school = doc.getElementById("school") as HTMLInputElement;
    await actuator.type(school, "McMaster");
    await actuator.press(school, "Enter");
    await actuator.click(doc.getElementById("go") as Element);
    await actuator.setFiles(school, {
      name: "Ada-Lovelace-Resume.pdf",
      type: "application/pdf",
      bytes: new Uint8Array([37]),
    });

    expect(
      seen.map(({ action: { selector: _selector, ...rest }, target }) => ({ ...rest, target })),
    ).toEqual([
      { op: "type", text: "McMaster", target: "school" },
      { op: "press", key: "Enter", target: "school" },
      { op: "click", target: "go" },
      {
        op: "setFiles",
        file: { name: "Ada-Lovelace-Resume.pdf", type: "application/pdf" },
        target: "school",
      },
    ]);
    expect(doc.querySelector("[data-nightswatch-target]")).toBeNull();
  });

  it("clicks through DOM events when the driver can't click the element", async () => {
    const dom = page('<button id="go">Go</button>');
    const button = dom.window.document.getElementById("go") as HTMLButtonElement;
    let clicks = 0;
    button.addEventListener("click", () => {
      clicks += 1;
    });
    const actuator = bridgeActuator(async () => {
      throw new Error("Element has no box to click");
    });
    await actuator.click(button);
    expect(clicks).toBe(1);
    await expect(actuator.type(button, "x")).rejects.toThrow("no box");
  });
});

describe("detectBlocker", () => {
  it("ignores an invisible CAPTCHA until it shows a challenge", () => {
    const dom = page(`
      <div class="grecaptcha-badge"><iframe src="https://www.google.com/recaptcha/enterprise/anchor?k=x&size=invisible"></iframe></div>
      <div id="challenge" style="visibility: hidden"><iframe style="visibility: hidden" src="https://www.google.com/recaptcha/enterprise/bframe?k=x"></iframe></div>
      <form id="application-form"><input name="first_name"></form>`);
    const doc = dom.window.document;
    expect(detectBlocker(doc)).toBeNull();

    (doc.querySelector("#challenge iframe") as HTMLElement).style.visibility = "visible";
    expect(detectBlocker(doc)).toEqual({
      kind: "captcha",
      detail: "The page shows a reCAPTCHA challenge",
    });
  });

  it("finds a shown hCaptcha or Turnstile challenge and Cloudflare's browser check", () => {
    expect(
      detectBlocker(
        page(
          '<iframe src="https://newassets.hcaptcha.com/captcha/v1/a/static/hcaptcha.html#frame=challenge"></iframe>',
        ).window.document,
      )?.detail,
    ).toBe("The page shows a hCaptcha challenge");
    expect(
      detectBlocker(
        page('<iframe src="https://challenges.cloudflare.com/cdn-cgi/x"></iframe>').window.document,
      )?.kind,
    ).toBe("captcha");
    expect(detectBlocker(page("<p>Checking</p>", "Just a moment...").window.document)?.detail).toBe(
      "The page shows Cloudflare's browser check",
    );
  });

  it("never reads the word CAPTCHA on a page as a challenge", () => {
    const dom = page(
      '<p>This site is protected by reCAPTCHA.</p><script src="https://www.google.com/recaptcha/api.js"></script>',
    );
    expect(detectBlocker(dom.window.document)).toBeNull();
  });

  it("reads a rendered password box as a sign-in or account wall", () => {
    const hidden = page('<input type="password" hidden>');
    expect(detectBlocker(hidden.window.document)).toBeNull();
    expect(
      detectBlocker(page('<input type="email"><input type="password">').window.document),
    ).toEqual({
      kind: "login_wall",
      detail: "The page asks to sign in or create an account",
    });
  });
});
