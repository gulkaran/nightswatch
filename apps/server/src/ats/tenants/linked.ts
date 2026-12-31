import { NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { type HTMLElement, parse } from "node-html-parser";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type FetchPostingParams,
  fetchAtsResponse,
  humanizeBoardToken,
  normalizeRemotePolicy,
} from "../client.js";
import { hydrateListing } from "../hydrate.js";
import type { TenantAdapter } from "./contract.js";
import { htmlPosting, probeDetails } from "./html-board.js";
import { pathBoard } from "./path-board.js";

interface LinkedBoard {
  source: "jobvite" | "jazzhr";
  crawlPatterns: TenantAdapter["crawlPatterns"];
  parseUrl: TenantAdapter["parseUrl"];
  listingUrl(token: string): string;
  postingUrl(token: string, id: string): string;
  place(link: HTMLElement): string | undefined;
  titleSuffix: RegExp;
}

function linkedBoard(site: LinkedBoard): TenantAdapter {
  const { source, parseUrl, crawlPatterns } = site;
  async function list(token: string, options: AtsFetchOptions) {
    const url = site.listingUrl(token);
    if (parseUrl(new URL(url))?.boardToken !== token) throw new Error("Invalid board token");
    const response = await fetchAtsResponse({ source, url, options });
    const root = parse(await response.text());
    const jobs = new Map<
      string,
      { externalId: string; url: string; title: string; location: string }
    >();
    for (const link of root.querySelectorAll("a[href]")) {
      const target = URL.parse(link.getAttribute("href") ?? "", url);
      if (!target || target.protocol !== "https:" || target.username || target.password) continue;
      const job = parseUrl(target);
      if (!job?.externalId || job.boardToken !== token) continue;
      if (jobs.get(job.externalId)?.location) continue;
      jobs.set(job.externalId, {
        externalId: job.externalId,
        url: target.origin + target.pathname,
        title: link.text.replace(/\s+/g, " ").trim(),
        location: site.place(link)?.replace(/\s+/g, " ").trim() ?? "",
      });
    }
    if (
      !jobs.size &&
      !root.querySelector(".jv-job-list, .jv-careersite, .job-board-list, .jobs-list") &&
      !/no (?:current |open |available )?(?:positions|jobs|openings)/i.test(root.text)
    ) {
      throw new AtsRequestError(source, url, 200, "Unrecognized job listing");
    }
    const title = root.querySelector("title")?.text.trim();
    const company =
      title && site.titleSuffix.test(title) ? title.replace(site.titleSuffix, "").trim() : null;
    return { company, listed: [...jobs.values()] };
  }
  async function detail(
    params: FetchPostingParams,
    options?: AtsFetchOptions,
    url = site.postingUrl(params.boardToken, params.externalId),
  ) {
    const response = await fetchAtsResponse({ source, url, options, notFoundContext: params });
    return htmlPosting(source, params, url, await response.text());
  }
  return {
    source,
    crawlPatterns,
    parseUrl,
    maxConcurrentBoards: 2,
    boardTimeoutMs: 15 * 60_000,
    pollIntervalMs: 0,
    async probeListing(boardToken, options) {
      const { company, listed } = await list(boardToken, options);
      const places = listed.filter((job) => job.location);
      if (!places.length && listed.length)
        return probeDetails(listed, (ref) =>
          detail(
            { boardToken, externalId: ref.externalId, company: company ?? undefined },
            options,
            ref.url,
          ),
        );
      return {
        listedCompany: company,
        postings: places.map((job) => ({
          locations: [job.location],
          countryCode: null,
          remote: false,
        })),
      };
    },
    async pollBoard(board, context) {
      const { listed } = await list(board.boardToken, context);
      return hydrateListing({
        listed,
        seenExternalIds: context.seenExternalIds,
        concurrency: 3,
        signal: context.signal,
        shouldHydrate: context.shouldHydrate,
        skippedPosting: (ref) => {
          if (!ref.title) return null;
          return NormalizedAtsPostingSchema.parse({
            source,
            externalId: ref.externalId,
            company: board.company || humanizeBoardToken(board.boardToken),
            companyLogoUrl: board.companyLogoUrl ?? null,
            title: ref.title,
            url: ref.url,
            location: ref.location,
            remotePolicy: normalizeRemotePolicy(ref.location),
            salaryRange: null,
            description: "",
            publishedAt: null,
          });
        },
        fetchDetail: (ref) => detail({ ...board, externalId: ref.externalId }, context, ref.url),
      });
    },
    fetchPosting: detail,
  };
}

export const jobviteAdapter = linkedBoard({
  source: "jobvite",
  ...pathBoard(["jobs.jobvite.com"], /^\/(?:jobs|job\/([a-zA-Z0-9]+)(?:\/apply)?)\/?$/),
  listingUrl: (token) => `https://jobs.jobvite.com/${token}/jobs`,
  postingUrl: (token, id) => `https://jobs.jobvite.com/${token}/job/${id}`,
  place: (link) => link.closest("tr")?.querySelector(".jv-job-list-location")?.text,
  titleSuffix: /\s+Careers$/i,
});
export const jazzhrAdapter = linkedBoard({
  source: "jazzhr",
  crawlPatterns: [{ kind: "subdomain", domain: "applytojob.com" }],
  parseUrl(url) {
    const token = /^([a-z0-9-]+)\.applytojob\.com$/.exec(url.host)?.[1];
    if (!token || token === "www") return null;
    const match = /^\/(?:apply(?:\/([a-zA-Z0-9]+)(?:\/[^/]+)?)?\/?)?$/.exec(url.pathname);
    return match ? { boardToken: token, externalId: match[1] ?? null } : null;
  },
  listingUrl: (token) => `https://${token}.applytojob.com/apply`,
  postingUrl: (token, id) => `https://${token}.applytojob.com/apply/${id}`,
  place: (link) =>
    link.closest(".list-group-item")?.querySelector(".fa-map-marker")?.parentNode.text,
  titleSuffix: /\s+-\s+Career Page$/i,
});
