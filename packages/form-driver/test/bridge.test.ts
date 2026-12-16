import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import {
  BOARD_LAYOUTS,
  type BridgeAction,
  bridgeActuator,
  detectBlocker,
  detectVerificationCode,
} from "../src/index.js";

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
      ),
    ).toEqual({
      kind: "captcha",
      detail: "The page shows a hCaptcha challenge",
    });
    expect(
      detectBlocker(
        page('<iframe src="https://challenges.cloudflare.com/cdn-cgi/x"></iframe>').window.document,
      )?.kind,
    ).toBe("captcha");
    expect(detectBlocker(page("<p>Checking</p>", "Just a moment...").window.document)).toEqual({
      kind: "captcha",
      detail: "The page shows Cloudflare's browser check",
    });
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

describe("detectVerificationCode", () => {
  const greenhouse = BOARD_LAYOUTS.greenhouse;
  const lever = BOARD_LAYOUTS.lever;
  if (!greenhouse || !lever) {
    throw new Error("Expected greenhouse and lever board layouts");
  }

  it("detects Greenhouse split-box security code inputs in DOM order", () => {
    const boxes = Array.from(
      { length: 8 },
      (_, i) => `<input id="security-input-${i}" type="text" maxlength="1">`,
    ).join("");
    const dom = page(`
      <form id="application-form">
        <div class="security-code">${boxes}</div>
        <button id="submit_app" type="submit">Submit Application</button>
      </form>
    `);
    const doc = dom.window.document;
    const found = detectVerificationCode(doc, greenhouse);
    expect(found).toMatchObject({
      detail: "The page asks for an emailed security code",
      inputCount: 8,
    });
    expect(found?.inputSelectors).toHaveLength(8);
    for (let i = 0; i < 8; i += 1) {
      const matches = doc.querySelectorAll(found?.inputSelectors[i] ?? "");
      expect(matches).toHaveLength(1);
      expect(matches[0]).toBe(doc.getElementById(`security-input-${i}`));
    }
    const submitMatches = doc.querySelectorAll(found?.submitSelector ?? "");
    expect(submitMatches).toHaveLength(1);
    expect(submitMatches[0]).toBe(doc.getElementById("submit_app"));
  });

  it("detects a single Greenhouse security code input", () => {
    const dom = page(`
      <form id="application-form">
        <input id="security_code" name="security_code" type="text">
        <button type="submit">Verify</button>
      </form>
    `);
    const doc = dom.window.document;
    const found = detectVerificationCode(doc, greenhouse);
    expect(found?.inputCount).toBe(1);
    expect(found?.inputSelectors).toHaveLength(1);
    const inputMatches = doc.querySelectorAll(found?.inputSelectors[0] ?? "");
    expect(inputMatches).toHaveLength(1);
    expect(inputMatches[0]).toBe(doc.getElementById("security_code"));
    const submitMatches = doc.querySelectorAll(found?.submitSelector ?? "");
    expect(submitMatches).toHaveLength(1);
    expect(submitMatches[0]).toBe(doc.querySelector('button[type="submit"]'));
  });

  it("ignores hidden or disabled verification code inputs", () => {
    const dom = page(`
      <form id="application-form">
        <input id="security_code" type="hidden">
        <input id="security-input-0" type="text" disabled>
        <input id="security-input-1" type="text" hidden>
        <div style="display: none"><input id="security-input-2" type="text"></div>
      </form>
    `);
    expect(detectVerificationCode(dom.window.document, greenhouse)).toBeNull();
  });

  it("falls back to generic verification selectors when a board has no explicit config", () => {
    const dom = page(`
      <form id="application-form">
        <input autocomplete="one-time-code" type="text">
        <button id="btn-submit" type="submit">Submit</button>
      </form>
    `);
    const doc = dom.window.document;
    const found = detectVerificationCode(doc, lever);
    expect(found?.inputCount).toBe(1);
    expect(found?.inputSelectors).toHaveLength(1);
    const inputMatches = doc.querySelectorAll(found?.inputSelectors[0] ?? "");
    expect(inputMatches).toHaveLength(1);
    expect(inputMatches[0]).toBe(doc.querySelector('input[autocomplete="one-time-code"]'));
    const submitMatches = doc.querySelectorAll(found?.submitSelector ?? "");
    expect(submitMatches).toHaveLength(1);
    expect(submitMatches[0]).toBe(doc.getElementById("btn-submit"));
  });
});
