import { closestDeep, isRendered, queryAllDeep } from "./dom.js";
import { isLoginForm } from "./extract.js";

/** Something on the page that only a person may get past. Nightswatch never tries to. */
export interface PageBlocker {
  kind: "captcha" | "login_wall";
  detail: string;
}

/**
 * Challenge frames by vendor. A frame counts only while it is rendered: an invisible CAPTCHA
 * loads its frames on every page and shows one only when it wants a person, so the mere script
 * or word on a page says nothing.
 */
const CHALLENGE_FRAMES: readonly { vendor: string; src: RegExp; invisible?: RegExp }[] = [
  { vendor: "hCaptcha", src: /^https:\/\/[^/]*hcaptcha\.com\// },
  {
    vendor: "reCAPTCHA",
    src: /^https:\/\/www\.(?:google|recaptcha)\.(?:com|net)\/recaptcha\/(?:api2|enterprise)\/(?:anchor|bframe)/,
    // The invisible widget's badge is rendered in a corner on every page it protects.
    invisible: /[?&]size=invisible(?:&|$)/,
  },
  { vendor: "Cloudflare Turnstile", src: /^https:\/\/challenges\.cloudflare\.com\// },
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
  const password = queryAllDeep(doc, 'input[type="password"]').find(isRendered);
  if (password && isLoginForm(closestDeep(password, "form") ?? doc.body)) {
    return { kind: "login_wall", detail: "The page asks to sign in or create an account" };
  }
  return null;
}
