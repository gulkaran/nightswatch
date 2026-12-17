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
