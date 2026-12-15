import { parse } from "node-html-parser";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type FetchPostingParams,
  fetchAtsResponse,
} from "../client.js";
import { parseSitemap } from "../companies/schema-org.js";
import { hydrateListing } from "../hydrate.js";
import type { TenantAdapter } from "./contract.js";
import { htmlPosting, probeDetails } from "./html-board.js";

const HOST = /^([a-z0-9][a-z0-9-]*)\.icims\.com$/;
const JOB = /^\/(?:careers-home\/)?jobs\/(\d+)(?:\/|$)/;

function boardHost(token: string) {
  const host = (token.includes(".") ? token : `careers-${token}.icims.com`).toLowerCase();
  if (!HOST.test(host) || host === "careers-.icims.com") throw new Error("Invalid iCIMS board");
  return host;
}

function parseUrl(url: URL) {
  const label = HOST.exec(url.host)?.[1];
  if (!label || /^(?:www|api|login|careers-)$/.test(label)) return null;
  const boardToken = label.startsWith("careers-") ? label.slice("careers-".length) : url.host;
  return { boardToken, externalId: JOB.exec(url.pathname)?.[1] ?? null };
}

function onBoard(loc: string, host: string) {
  const url = new URL(loc);
  if (url.protocol !== "https:" || url.host !== host || url.username || url.password)
    throw new Error("Unexpected iCIMS sitemap URL");
  return url;
}

async function listing(boardToken: string, options: AtsFetchOptions) {
  const host = boardHost(boardToken);
  const read = async (url: string) =>
    (await fetchAtsResponse({ source: "icims", url, options })).text();
  const root = await read(`https://${host}/sitemap.xml`);
  const jobs = new Map<string, URL>();
  function addPage(xml: string) {
    if (!/<\/urlset\s*>/i.test(xml)) throw new Error("Incomplete iCIMS sitemap");
    const entries = parseSitemap(xml);
    if (entries.length !== (xml.match(/<url[\s>]/gi)?.length ?? 0))
      throw new Error("Missing iCIMS sitemap entries");
    for (const { loc } of entries) {
      const url = onBoard(loc, host);
      const id = JOB.exec(url.pathname)?.[1];
      if (id) jobs.set(id, url);
    }
  }
  if (/<sitemapindex[\s>]/i.test(root)) {
    if (!/<\/sitemapindex\s*>/i.test(root)) throw new Error("Incomplete iCIMS sitemap index");
    const pages = parse(root).querySelectorAll("sitemapindex > sitemap");
    if (!pages.length) throw new Error("Empty iCIMS sitemap index");
    for (const page of pages) {
      const loc = page.querySelector("loc")?.text.trim() ?? "";
      const sitemap = onBoard(loc, host);
      try {
        addPage(await read(sitemap.href));
      } catch (error) {
        if (
          error instanceof AtsRequestError &&
          (error.statusCode === 404 || error.statusCode === 410)
        ) {
          throw new Error("Missing child sitemap on a live iCIMS board", { cause: error });
        }
        throw error;
      }
    }
  } else {
    addPage(root);
  }
  return Array.from(jobs, ([externalId, url]) => ({ externalId, url }));
}

async function detail(params: FetchPostingParams, url: URL, options?: AtsFetchOptions) {
  const { externalId } = params;
  const path = /\/job\/?$/.test(url.pathname) ? url.pathname : `/careers-home/jobs/${externalId}`;
  const response = await fetchAtsResponse({
    source: "icims",
    url: `${url.origin}${path}?in_iframe=1`,
    options,
    notFoundContext: params,
  });
  return htmlPosting("icims", params, url.href, await response.text());
}

export const icimsAdapter: TenantAdapter = {
  source: "icims",
  crawlPatterns: [{ kind: "subdomain", domain: "icims.com" }],
  maxConcurrentBoards: 2,
  boardTimeoutMs: 30 * 60_000,
  pollIntervalMs: 30 * 60_000,
  parseUrl,
  async probeListing(boardToken, options) {
    return probeDetails(await listing(boardToken, options), ({ externalId, url }) =>
      detail({ boardToken, externalId }, url, options),
    );
  },
  async pollBoard(board, context) {
    return hydrateListing({
      listed: await listing(board.boardToken, context),
      seenExternalIds: context.seenExternalIds,
      concurrency: 3,
      signal: context.signal,
      fetchDetail: ({ externalId, url }) => detail({ ...board, externalId }, url, context),
    });
  },
  async fetchPosting(params, options) {
    const { boardToken, externalId } = params;
    const host = boardHost(boardToken);
    if (!/^\d+$/.test(externalId)) throw new Error("Invalid iCIMS job ID");
    const path = params.postingUrl?.pathname ?? `/jobs/${externalId}/job`;
    if (JOB.exec(path)?.[1] !== externalId) throw new Error("Unexpected iCIMS posting path");
    const url = new URL(`https://${host}${path}`);
    return detail(params, url, options);
  },
};
