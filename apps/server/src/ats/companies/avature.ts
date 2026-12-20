import { NormalizedAtsPostingSchema, SOURCE_REGISTRY } from "@nightswatch/shared";
import { avatureJobId } from "@nightswatch/shared/submission-url";
import { type HTMLElement, parse } from "node-html-parser";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import {
  type AtsFetchOptions,
  AtsRequestError,
  COMPANY_POLL_INTERVAL_MS,
  type CompanyJobUrl,
  type FetchPostingParams,
  type SourceAdapter,
  fetchAtsResponse,
  normalizeRemotePolicy,
  withRequestTimeout,
} from "../client.js";
import { decodeHtmlEntities, htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";

type Source = "bloomberg" | "ea";
const PORTALS = {
  bloomberg: "https://bloomberg.avature.net/careers",
  ea: "https://jobs.ea.com/en_US/careers",
};

function jobUrl(source: Source): CompanyJobUrl {
  const host = new URL(PORTALS[source]).host;
  return {
    hosts: new Set([host]),
    externalIdFromUrl: (url) => (url.host === host ? avatureJobId(url) : null),
  };
}

export const bloombergJobUrl = jobUrl("bloomberg");
export const eaJobUrl = jobUrl("ea");

async function readPage(
  source: Source,
  url: string,
  options?: AtsFetchOptions,
  notFoundContext?: FetchPostingParams,
) {
  const response = await fetchAtsResponse({
    source,
    url,
    notFoundContext,
    options: withRequestTimeout(options, 20_000),
  });
  return parse(await response.text());
}

function detailLink(source: Source, node: HTMLElement | null) {
  const href = node?.getAttribute("href");
  const link = href && URL.parse(href, PORTALS[source]);
  if (
    !link ||
    link.origin !== new URL(PORTALS[source]).origin ||
    !/\/JobDetail\//i.test(link.pathname)
  )
    return null;
  const externalId = avatureJobId(link);
  return externalId && { externalId, url: link.origin + link.pathname };
}

// Avature caps page size per portal. Follow the reported range, and account for
// every row worldwide before using absence from a US/Canada poll to close jobs.
async function listJobs(source: Source, options: AtsFetchOptions) {
  const ids = new Set<string>();
  const listed: { externalId: string; listingLocation: string }[] = [];
  let total: number | undefined;
  do {
    const url = `${PORTALS[source]}/SearchJobs/?jobOffset=${ids.size}`;
    const page = await readPage(source, url, options);
    const legend = page.querySelector(".list-controls__text__legend")?.text ?? "";
    const range = /(\d+)\s*-\s*(\d+)\s+of\s+(\d+)\s+results?/i.exec(legend.replaceAll(",", ""));
    const rows = page.querySelectorAll("article.article--result");
    const end = Number(range?.[2]);
    total ??= Number(range?.[3]);
    if (
      Number(range?.[1]) !== ids.size + 1 ||
      Number(range?.[3]) !== total ||
      !rows.length ||
      end !== ids.size + rows.length ||
      end > total
    ) {
      throw new AtsRequestError(source, url, 200, "Incomplete or inconsistent Avature results");
    }
    for (const row of rows) {
      const ref = detailLink(source, row.querySelector(".article__header__text__title a"));
      const locations = row
        .querySelectorAll(".list-item-location, .list-item-jobPostingLocation")
        .map((node) => node.text.trim())
        .filter(Boolean);
      if (!ref || ids.has(ref.externalId) || !locations.length) {
        throw new AtsRequestError(source, url, 200, "Invalid or repeated Avature result");
      }
      ids.add(ref.externalId);
      if (isNorthAmericaPosting({ locations, countryCode: null, remote: false })) {
        listed.push({ externalId: ref.externalId, listingLocation: locations.join("; ") });
      }
    }
  } while (ids.size < total);
  if (!listed.length) {
    throw new AtsRequestError(source, PORTALS[source], 200, "No US or Canadian Avature results");
  }
  return listed;
}

const VALUE = ".article__content__view__field__value";
function field(page: HTMLElement, label: string) {
  const node = page
    .querySelectorAll(".article__content__view__field__label")
    .find((el) => el.text.trim() === label);
  return node?.parentNode.querySelector(VALUE)?.text.trim();
}

// EA puts the primary address in prose, then city/state/country triples in lists.
function eaLocation(page: HTMLElement) {
  const node = page.querySelector(`.field--locations ${VALUE}`);
  if (!node) return "";
  const others = node.querySelectorAll(".MultipleDataSetFields").map((list) => {
    const location = list
      .querySelectorAll(".MultipleDataSetFieldValue")
      .map((part) => part.text.trim())
      .filter(Boolean)
      .join(", ");
    list.remove();
    return location;
  });
  const primary = node.text.replace(/^\s*Locations\s*:\s*/i, "").trim();
  return [...new Set([primary, ...others].filter(Boolean))].join("; ");
}

function salaryRange(description: string) {
  // EA uses both CAN and CAD, and sometimes joins the currency to the benefits paragraph.
  const matches = description
    .replace(/\bCAN (?=Annually|Hourly)/g, "CAD ")
    .replace(/(\d)(USD|CAD)(?=\b|Pay is)/g, "$1 $2 ")
    .matchAll(
      /\$?[\d,]+(?:\.\d+)?\s*[-–]\s*\$?[\d,]+(?:\.\d+)?\s+(?:USD|CAD)\b(?:\s+(?:Annual(?:ly)?|Hourly))?/gi,
    );
  const ranges = [...new Set(Array.from(matches, (m) => m[0].replace(/\s+/g, " ")))];
  return ranges.join("; ") || null;
}

async function fetchJob(
  source: Source,
  params: FetchPostingParams,
  options?: AtsFetchOptions,
  listingLocation = "",
) {
  const { externalId } = params;
  const url = `${PORTALS[source]}/JobDetail/${encodeURIComponent(externalId)}`;
  if (!/^[1-9]\d*$/.test(externalId))
    throw new AtsRequestError(source, url, null, "Invalid Avature job ID");
  const page = await readPage(source, url, options, params);
  const canonical = detailLink(source, page.querySelector('link[rel="canonical"]'));
  // Bloomberg escapes HTML entities twice in the Open Graph title.
  const title = decodeHtmlEntities(
    page.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() ?? "",
  );
  // Some Bloomberg jobs name the office only on the search card.
  const location =
    (source === "ea" ? eaLocation(page) : field(page, "Location")) || listingLocation;
  const article = page
    .querySelectorAll("article.article--details")
    .find(
      (node) =>
        node.querySelector(".article__header__text__title")?.text.trim() ===
        "Description & Requirements",
    );
  const description = htmlToPlainText(article?.querySelector(".article__content")?.innerHTML ?? "");
  if (!canonical || canonical.externalId !== externalId || !title || !description) {
    throw new AtsRequestError(source, url, 200, "Missing or mismatched Avature job detail");
  }
  return NormalizedAtsPostingSchema.parse({
    source,
    externalId,
    company: params.company?.trim() || SOURCE_REGISTRY[source].label,
    companyLogoUrl: params.companyLogoUrl ?? null,
    title,
    location,
    remotePolicy: normalizeRemotePolicy(field(page, "Work Model"), location, title),
    salaryRange: salaryRange(description),
    url: canonical.url,
    description,
    publishedAt: null,
  });
}

function avatureAdapter(source: Source): SourceAdapter {
  return {
    source,
    maxConcurrentBoards: 1,
    boardTimeoutMs: 10 * 60_000,
    pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
    fetchPosting: (params, options) => fetchJob(source, params, options),
    async pollBoard(board, context) {
      return hydrateListing({
        listed: await listJobs(source, context),
        seenExternalIds: context.seenExternalIds,
        signal: context.signal,
        concurrency: 3,
        fetchDetail: ({ externalId, listingLocation }) =>
          fetchJob(source, { ...board, externalId }, context, listingLocation),
      });
    },
  };
}

export const bloombergAdapter = avatureAdapter("bloomberg");
export const eaAdapter = avatureAdapter("ea");
