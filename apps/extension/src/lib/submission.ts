import type { SourceId } from "@nightswatch/shared";

export type ConfirmationState = "waiting" | "confirmed" | "unrelated";

/** Match the posting path even when the success URL no longer parses as a job. */
export function confirmationState(
  source: SourceId,
  form: URL,
  page: URL,
  marker: boolean,
): ConfirmationState {
  if (page.origin !== form.origin) {
    return "unrelated";
  }
  const start = form.pathname.replace(/\/$/, "");
  const path = page.pathname.replace(/\/$/, "");
  switch (source) {
    case "greenhouse": {
      // A gh_jid alone can match an arbitrary careers page. Only trust the board's redirect.
      if (!/^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/.test(form.hostname)) {
        return "unrelated";
      }
      if (start === "/embed/job_app") {
        for (const key of ["for", "token"]) {
          if (
            page.searchParams.has(key) &&
            page.searchParams.get(key) !== form.searchParams.get(key)
          ) {
            return "unrelated";
          }
        }
      }
      if (path === start) {
        return "waiting";
      }
      return path === `${start}/confirmation` && marker ? "confirmed" : "unrelated";
    }
    case "lever": {
      const job = start.replace(/\/apply$/, "");
      if (path !== start && path !== job && path !== `${job}/thanks`) {
        return "unrelated";
      }
      break;
    }
    case "ashby":
    case "workable":
      if (path !== start) {
        return "unrelated";
      }
      break;
    case "workday":
      return "unrelated";
    default: {
      const base = start.replace(/\/apply$/, "");
      const samePosting =
        path === start ||
        path === base ||
        /\/(?:confirmation|thanks|thank-you|submitted)\/?$/i.test(path);
      if (!samePosting) {
        return "unrelated";
      }
      break;
    }
  }
  return marker ? "confirmed" : "waiting";
}
