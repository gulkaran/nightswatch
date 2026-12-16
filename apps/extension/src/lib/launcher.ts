// Only recognized postings open the panel automatically.
const greenhouseHost = /^(?:job-)?boards(?:\.eu)?\.greenhouse\.io$/;
const routes: [RegExp, RegExp][] = [
  [greenhouseHost, /^\/[^/]+\/jobs\/(\d+)(?:\/confirmation)?\/?$/],
  [/^jobs\.ashbyhq\.com$/, /^\/[^/]+\/([\w-]+)(?:\/application)?\/?$/],
  [/^jobs(?:\.eu)?\.lever\.co$/, /^\/[^/]+\/([\w-]+)(?:\/apply|\/thanks)?\/?$/],
  [/^apply\.workable\.com$/, /^\/[^/]+\/j\/([\w-]+)(?:\/apply)?\/?$/],
  [/^ats\.rippling\.com$/, /^\/[^/]+\/jobs\/([\w-]+)(?:\/apply)?\/?$/],
  [/^jobs\.gem\.com$/, /^\/[^/]+\/([\w-]+)(?:\/apply)?\/?$/],
  [/^(?:jobs|careers)\.smartrecruiters\.com$/, /^\/[^/]+\/(\d+)(?:-[^/]+)?(?:\/apply)?\/?$/],
  [
    /^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com$/,
    /^\/(?:[a-z]{2}-[a-z]{2}\/)?[\w-]+\/job\/(.+?)(?:\/apply(?:\/.*)?)?\/?$/i,
  ],
  [
    /\.oraclecloud\.com$/,
    /^\/hcmUI\/CandidateExperience\/(?:[a-z-]+\/)?sites\/[\w-]+\/(?:requisitions\/)?job\/([\w.-]+)(?:\/|$)/i,
  ],
  [/^(?!www\.|api\.|login\.)[a-z0-9-]+\.icims\.com$/, /^\/(?:careers-home\/)?jobs\/(\d+)(?:\/|$)/],
  [/^jobs\.jobvite\.com$/, /^\/[^/]+\/job\/([a-zA-Z0-9]+)(?:\/apply)?\/?$/],
  [/^(?!www\.)[a-z0-9-]+\.applytojob\.com$/, /^\/apply\/([a-zA-Z0-9]+)(?:\/[^/]+)?\/?$/],
  [/^(?:(?:www|account)\.)?amazon\.jobs$/, /\/jobs\/(\d+)(?:\/|$)/],
  [
    /^(?:(?:www|careers)\.)?google\.com$/,
    /^(?:\/about\/careers\/applications(?:\/u\/\d+)?)?\/jobs\/results\/(\d+)(?:-[^/]*)?\/?$/,
  ],
  [/^jobs\.apple\.com$/, /\/details\/(?:(?:PIPE|REQ)-)?(\d+)(?:-[a-z0-9]+)?(?:\/|$)/i],
  [/^jobs\.uber\.com$/, /^\/(?:en\/)?jobs\/(\d+)\/?$/],
  [/^www\.uber\.com$/, /^\/[a-z-]+\/[a-z-]+\/careers\/list\/(\d+)\/?$/i],
  [
    /^(?:www\.)?(?:meta|facebook)careers\.com$/,
    /^\/(?:profile\/job_details|jobs|v2\/jobs)\/(\d+)\/?$/,
  ],
];

export function launcherJob({ hostname, pathname, searchParams }: URL): string | null {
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
