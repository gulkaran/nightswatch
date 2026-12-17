export const CONFIRMATION_PATH =
  /\/(?:confirm(?:ation)?|thanks?|thank-?you|submitted|success|complete|received)\/?$/i;

/** Strip the flow steps, keeping the posting identity (including query-based IDs). */
export function postingPath(path: string): string {
  return (
    path
      .replace(CONFIRMATION_PATH, "")
      .replace(/\/(?:apply|application)\/?$/i, "")
      .replace(/\/+$/, "") || "/"
  );
}

/** OneClick identifies the application page by company and publication, often a UUID. */
export function smartRecruitersOneClick(url: URL) {
  if (
    url.host !== "jobs.smartrecruiters.com" ||
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password
  )
    return null;
  const match = /^\/oneclick-ui\/company\/([\w-][\w.-]*)\/publication\/([\w-]+)\/?$/.exec(
    url.pathname,
  );
  return match?.[1] && match[2] ? { boardToken: match[1], externalId: match[2] } : null;
}

/** Stable storage key. Don't persist tracking parameters, redirect secrets or fragments. */
export function submissionUrl(raw: string): string | null {
  const url = URL.parse(raw);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  url.hash = "";
  url.pathname = url.pathname.replace(/\/+$/, "");
  for (const key of [...url.searchParams.keys()]) {
    if (
      !/^(?:gh_jid|jobId|job_id|requisitionId|for)$/i.test(key) &&
      !(key === "token" && url.pathname.startsWith("/embed/job_app"))
    )
      url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}
