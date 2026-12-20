import {
  avatureJobId,
  greenhousePortal,
  postingPath,
  smartRecruitersOneClick,
} from "@nightswatch/shared/submission-url";
const greenhouseHost = /^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/;
const routes: [RegExp, RegExp][] = [
  [greenhouseHost, /^\/[^/]+\/jobs\/(\d+)\/?$/],
  [/^jobs\.ashbyhq\.com$/, /^\/[^/]+\/([\w-]+)\/?$/],
  [/^jobs(?:\.eu)?\.lever\.co$/, /^\/[^/]+\/([\w-]+)\/?$/],
  [/^apply\.workable\.com$/, /^\/[^/]+\/j\/([\w-]+)\/?$/],
  [/^ats\.rippling\.com$/, /^\/[^/]+\/jobs\/([\w-]+)\/?$/],
  [/^jobs\.gem\.com$/, /^\/[^/]+\/([\w-]+)\/?$/],
  [/^(?:jobs|careers)\.smartrecruiters\.com$/, /^\/[^/]+\/(\d+)(?:-[^/]+)?\/?$/],
  [
    /^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com$/,
    /^\/(?:[a-z]{2}-[a-z]{2}\/)?[\w-]+\/job\/(.+?)(?:\/apply(?:\/.*)?)?\/?$/i,
  ],
  [
    /\.oraclecloud\.com$/,
    /^\/hcmUI\/CandidateExperience\/(?:[a-z-]+\/)?sites\/[\w-]+\/(?:requisitions\/)?job\/([\w.-]+)(?:\/|$)/i,
  ],
  [/^(?!www\.|api\.|login\.)[a-z0-9-]+\.icims\.com$/, /^\/(?:careers-home\/)?jobs\/(\d+)(?:\/|$)/],
  [/^jobs\.jobvite\.com$/, /^\/[^/]+\/job\/([a-zA-Z0-9]+)\/?$/],
  [/^(?!www\.)[a-z0-9-]+\.applytojob\.com$/, /^\/apply\/([a-zA-Z0-9]+)(?:\/[^/]+)?\/?$/],
  [/^(?!www\.)[a-z0-9-]+\.bamboohr\.com$/, /^\/careers\/([1-9]\d*)$/],
  [/^(?!www\.)[a-z0-9-]+\.breezy\.hr$/, /^\/p\/([a-f0-9]{12}(?:[a-f0-9]{2})?)(?:-[^/]+)?$/],
  [
    /^(?!www\.)[a-z0-9-]+\.pinpointhq\.com$/,
    /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?postings\/([\da-f-]{36})(?:\/applications\/new)?$/i,
  ],
  [/^jobs\.dover\.com$/, /^\/[\w-]+\/([\da-f-]{36})$/i],
  [/^app\.dover\.com$/, /^\/apply\/[\w-]+\/([\da-f-]{36})$/i],
  [
    /^(?:www\.)?ycombinator\.com$/,
    /^\/companies\/[a-z0-9-]+\/jobs\/([A-Za-z0-9]{7}|[A-Za-z0-9]{9})(?:-[\w-]+)?$/,
  ],
  [/^(?:(?:(?:www|account)\.)?amazon\.jobs|atoz\.amazon)$/, /\/jobs\/(?:job\/)?(\d+)(?:\/|$)/],
  [
    /^(?:(?:www|careers)\.)?google\.com$/,
    /^(?:\/about\/careers\/applications(?:\/u\/\d+)?)?\/jobs\/results\/(\d+)(?:-[^/]*)?\/?$/,
  ],
  [
    /^(?:www\.)?tesla\.com$/,
    /^\/(?:[a-z]{2}_[a-z]{2}\/)?careers\/search\/job\/(?:[^/]+-)?([1-9]\d*)$/i,
  ],
  [/^jobs\.intuit\.com$/, /^\/job\/[a-z0-9-]+\/[a-z0-9-]+\/27595\/(\d+)$/i],
  [/^jobs\.apple\.com$/, /\/details\/(?:(?:PIPE|REQ)-)?(\d+)(?:-[a-z0-9]+)?(?:\/|$)/i],
  [/^jobs\.uber\.com$/, /^\/(?:en\/)?jobs\/(\d+)\/?$/],
  [/^www\.uber\.com$/, /^\/[a-z-]+\/[a-z-]+\/careers\/list\/(\d+)\/?$/i],
  [
    /^(?:www\.)?(?:meta|facebook)careers\.com$/,
    /^\/(?:profile\/(?:job_details|create_application)|jobs|v2\/jobs)\/(\d+)\/?$/,
  ],
];

export function launcherJob(url: URL): string | null {
  const avature = avatureJobId(url);
  if (avature) return avature;
  const portal = greenhousePortal(url);
  if (portal?.externalId) return portal.externalId;
  const oneClick = smartRecruitersOneClick(url);
  if (oneClick) return oneClick.externalId;
  const { hostname, searchParams } = url;
  const pathname = postingPath(url.pathname);
  if (hostname === "apply.careers.microsoft.com" || hostname === "explore.jobs.netflix.net") {
    const id =
      pathname === "/careers"
        ? searchParams.get("pid")
        : /^\/careers\/job\/(\d+)(?:-[^/]+)?$/.exec(pathname)?.[1];
    return id && /^\d+$/.test(id) ? id : null;
  }
  if (/^(?!www\.)[a-z0-9-]+\.bamboohr\.com$/.test(hostname) && pathname === "/jobs/view.php") {
    const id = searchParams.get("id");
    return id && /^[1-9]\d*$/.test(id) ? id : null;
  }
  const greenhouse =
    greenhouseHost.test(hostname) && pathname === "/embed/job_app" && searchParams.get("for")
      ? searchParams.get("token")
      : searchParams.get("gh_jid");
  if (greenhouse && /^\d+$/.test(greenhouse)) return greenhouse;
  if (hostname === "careers.ibm.com" && /\/careers\/jobdetail(?:\/|$)/i.test(pathname)) {
    const id = searchParams.get("jobId") ?? pathname.split("/").filter(Boolean).at(-1);
    return id && /^\d+$/.test(id) ? id : null;
  }
  const route = routes.find(([host]) => host.test(hostname));
  const id = route?.[1].exec(pathname)?.[1];
  return id && !/^(?:jobs|search|apply|application|embed|subscribe)$/i.test(id) ? id : null;
}
