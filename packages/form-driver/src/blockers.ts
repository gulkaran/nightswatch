import { closestDeep, isRendered, queryAllDeep, textWithout } from "./dom.js";
import { isLoginForm } from "./extract.js";

/** Something on the page that only a person may get past. Nightswatch never tries to. */
export interface PageBlocker {
  kind: "captcha" | "login_wall";
  detail: string;
}

const DATA_DOME_URL = /^https:\/\/[^/]*captcha-delivery\.com\//;
const DATA_DOME_COPY =
  /\b(?:access is temporarily restricted|we detected unusual activity from your device or network)\b/i;
const FORM_CONTROLS = 'input:not([type="hidden"]), select, textarea, [role="combobox"]';

const CHALLENGE_FRAMES: readonly { vendor: string; src: RegExp; invisible?: RegExp }[] = [
  { vendor: "hCaptcha", src: /^https:\/\/[^/]*hcaptcha\.com\// },
  {
    vendor: "reCAPTCHA",
    src: /^https:\/\/www\.(?:google|recaptcha)\.(?:com|net)\/recaptcha\/(?:api2|enterprise)\/(?:anchor|bframe)/,
    // The invisible widget's badge is rendered in a corner on every page it protects.
    invisible: /[?&]size=invisible(?:&|$)/,
  },
  { vendor: "Cloudflare Turnstile", src: /^https:\/\/challenges\.cloudflare\.com\// },
  { vendor: "DataDome", src: DATA_DOME_URL },
];

/** Cloudflare's full-page check that runs before the site itself loads. */
const INTERSTITIAL = "#challenge-form, #challenge-stage, #cf-challenge-running";

/**
 * A CAPTCHA a person must solve, or a sign-in or account form, on the page right now. Checks
 * only what is rendered, so call it again after anything the page might answer with a challenge,
 * such as a submit click.
 */
export function detectBlocker(doc: Document): PageBlocker | null {
  for (const frame of doc.querySelectorAll("iframe")) {
    const src = frame.getAttribute("src") ?? "";
    const match = CHALLENGE_FRAMES.find(
      (entry) => entry.src.test(src) && !entry.invisible?.test(src),
    );
    if (match && isRendered(frame) && !frame.closest(".grecaptcha-badge")) {
      return { kind: "captcha", detail: `The page shows a ${match.vendor} challenge` };
    }
  }
  if (doc.querySelector(INTERSTITIAL) || doc.title.trim() === "Just a moment...") {
    return { kind: "captcha", detail: "The page shows Cloudflare's browser check" };
  }
  if (!queryAllDeep(doc, FORM_CONTROLS).some(isRendered)) {
    const hasDataDomeScript = Array.from(doc.querySelectorAll("script[src]")).some((script) =>
      DATA_DOME_URL.test(script.getAttribute("src") ?? ""),
    );
    const visibleText =
      doc.body && isRendered(doc.body) ? textWithout(doc.body, "script, style, svg") : "";
    if (hasDataDomeScript || DATA_DOME_COPY.test(visibleText)) {
      return { kind: "captcha", detail: "The page shows a DataDome access restriction" };
    }
  }
  const password = queryAllDeep(doc, 'input[type="password"]').find(isRendered);
  if (password && isLoginForm(closestDeep(password, "form") ?? doc.body)) {
    return { kind: "login_wall", detail: "The page asks to sign in or create an account" };
  }
  return null;
}
