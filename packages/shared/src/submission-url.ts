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
    (url.host !== "jobs.smartrecruiters.com" && url.host !== "careers.smartrecruiters.com") ||
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password
  )
    return null;
  const match = /^\/oneclick-ui\/company\/([\w-][\w.-]*)\/publication\/([\w-]+)$/.exec(
    postingPath(url.pathname),
  );
  return match?.[1] && match[2] ? { boardToken: match[1], externalId: match[2] } : null;
}

/** Stable storage key. Don't persist tracking parameters, redirect secrets or fragments. */
export function submissionUrl(raw: string): string | null {
  const url = URL.parse(raw);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  url.hash = "";
  url.pathname = url.pathname.replace(/\/+$/, "");
  const position =
    (url.host === "apply.careers.microsoft.com" || url.host === "explore.jobs.netflix.net") &&
    url.pathname === "/careers";
  const bamboo = url.host.endsWith(".bamboohr.com") && url.pathname === "/jobs/view.php";
  for (const key of [...url.searchParams.keys()]) {
    if (
      ((position && key === "pid") || (bamboo && key === "id")) &&
      /^\d+$/.test(url.searchParams.get(key) ?? "")
    )
      continue;
    if (
      !/^(?:gh_jid|jobId|job_id|requisitionId|for)$/i.test(key) &&
      !(key === "token" && url.pathname.startsWith("/embed/job_app"))
    )
      url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

/** Branded career pages backed by the catalog's existing Greenhouse boards. */
export function greenhousePortal(url: URL) {
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
  const host = url.host.replace(/^www\./, "");
  const path = postingPath(url.pathname);
  if (host === "stripe.com") {
    const job = /^\/(?:jobs|careers)\/(?:listing|apply)\/[^/]+\/(\d+)$/.exec(path);
    if (job || /^\/(?:jobs|careers)(?:\/search)?$/.test(path)) {
      const id = job?.[1] ?? url.searchParams.get("gh_jid");
      return { boardToken: "stripe", externalId: id && /^\d+$/.test(id) ? id : null };
    }
  }
  if (host === "anthropic.com") {
    const match = /^\/careers(?:\/jobs(?:\/(\d+))?)?$/.exec(path);
    if (match) {
      const id = match[1] ?? url.searchParams.get("gh_jid");
      return { boardToken: "anthropic", externalId: id && /^\d+$/.test(id) ? id : null };
    }
  }
  return null;
}

/** Bloomberg, EA and Tesla use the same numeric ID on the detail page and the application entry page. */
export function avatureJobId(url: URL): string | null {
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    (url.host !== "bloomberg.avature.net" &&
      url.host !== "jobs.ea.com" &&
      url.host !== "tesla.avature.net")
  )
    return null;
  const path = postingPath(url.pathname);
  const route =
    /^\/(?:[a-z]{2}_[a-z]{2}\/)?careers\/(JobDetail|Login|ApplicationMethods|JobApplication)(?:\/(.*))?$/i.exec(
      path,
    );
  if (!route) return null;
  if (route[2]) {
    if (route[1]?.toLowerCase() !== "jobdetail") return null;
    return /^(?:[^/]+\/)?([1-9]\d*)$/.exec(route[2])?.[1] ?? null;
  }
  const id = url.searchParams.get("jobId");
  return id && /^[1-9]\d*$/.test(id) ? id : null;
}
