import { NormalizedAtsPostingSchema, SOURCE_REGISTRY } from "@nightswatch/shared";
import { avatureJobId } from "@nightswatch/shared/submission-url";
import { type HTMLElement, parse } from "node-html-parser";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type CompanyJobUrl,
  type FetchPostingParams,
  type PollBoardContext,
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

const MAX_DELTA_PAGES = 3;

async function readPage(
  source: Source,
  url: string,
  options?: AtsFetchOptions,
  notFoundContext?: FetchPostingParams,
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetchAtsResponse({
        source,
        url,
        notFoundContext,
        options: withRequestTimeout(options, 20_000),
      });
      return parse(await response.text());
    } catch (error) {
      if (
        attempt < 1 &&
        error instanceof AtsRequestError &&
        error.statusCode === null &&
        options?.signal?.aborted !== true
      ) {
        continue;
      }
      throw error;
    }
  }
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
async function listJobs(source: Source, context: PollBoardContext) {
  const isDelta = context.mode === "delta";
  const ids = new Set<string>();
  const listed: { externalId: string; url: string; title: string; listingLocation: string }[] = [];
  let total: number | undefined;
  let pagesFetched = 0;
  let stoppedEarly = false;

  do {
    pagesFetched += 1;
    const url = `${PORTALS[source]}/SearchJobs/?jobOffset=${ids.size}`;
    const page = await readPage(source, url, context);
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
    let pageUnseenNa = 0;
    for (const row of rows) {
      const titleNode = row.querySelector(".article__header__text__title a");
      const ref = detailLink(source, titleNode);
      const locations = row
        .querySelectorAll(".list-item-location, .list-item-jobPostingLocation")
        .map((node) => node.text.trim())
        .filter(Boolean);
      if (!ref || ids.has(ref.externalId) || !locations.length) {
        throw new AtsRequestError(source, url, 200, "Invalid or repeated Avature result");
      }
      ids.add(ref.externalId);
      if (isNorthAmericaPosting({ locations, countryCode: null, remote: false })) {
        if (!context.seenExternalIds.has(ref.externalId)) {
          pageUnseenNa += 1;
        }
        listed.push({
          externalId: ref.externalId,
          url: ref.url,
          title: decodeHtmlEntities(titleNode?.text ?? "")
            .replace(/\s+/g, " ")
            .trim(),
          listingLocation: locations.join("; "),
        });
      }
    }
    if (isDelta && ids.size < total && (pageUnseenNa === 0 || pagesFetched >= MAX_DELTA_PAGES)) {
      stoppedEarly = true;
      break;
    }
  } while (ids.size < total);
  if (!stoppedEarly && !listed.length) {
    throw new AtsRequestError(source, PORTALS[source], 200, "No US or Canadian Avature results");
  }
  return { listed, provesCoverage: !stoppedEarly };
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
    pollIntervalMs: 0,
    supportsDeltaPoll: true,
    fetchPosting: (params, options) => fetchJob(source, params, options),
    async pollBoard(board, context) {
      const { listed, provesCoverage } = await listJobs(source, context);
      return hydrateListing({
        listed,
        seenExternalIds: context.seenExternalIds,
        signal: context.signal,
        concurrency: 3,
        provesCoverage,
        shouldHydrate: context.shouldHydrate,
        skippedPosting: (ref) => {
          if (!ref.title) return null;
          return NormalizedAtsPostingSchema.parse({
            source,
            externalId: ref.externalId,
            company: board.company?.trim() || SOURCE_REGISTRY[source].label,
            companyLogoUrl: board.companyLogoUrl ?? null,
            title: ref.title,
            location: ref.listingLocation,
            remotePolicy: normalizeRemotePolicy(ref.listingLocation, ref.title),
            salaryRange: null,
            url: ref.url,
            description: "",
            publishedAt: null,
          });
        },
        fetchDetail: ({ externalId, listingLocation }) =>
          fetchJob(source, { ...board, externalId }, context, listingLocation),
      });
    },
  };
}

export const bloombergAdapter = avatureAdapter("bloomberg");
export const eaAdapter = avatureAdapter("ea");
