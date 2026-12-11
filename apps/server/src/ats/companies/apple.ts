import {
  type BoardTarget,
  type NormalizedAtsPosting,
  NormalizedAtsPostingSchema,
  SOURCE_REGISTRY,
} from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsRequestError,
  type BoardPollOutcome,
  COMPANY_POLL_INTERVAL_MS,
  type CompanyJobUrl,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  fetchAtsJson,
  formatCurrencyRange,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import { hydrateListing } from "../hydrate.js";

const API_BASE = "https://jobs.apple.com/api/v1";
const LOCALE = "en-us";

/**
 * Cuts the listing to the US and Canada. Canada's country-level ID is `postLocation-CANC`;
 * `postLocation-CAN` matches only a handful of its postings.
 */
const NORTH_AMERICA_LOCATIONS = ["postLocation-USA", "postLocation-CANC"];

/** Each detail takes Apple 2 to 9 seconds to answer, so the first poll is long. */
const DETAIL_CONCURRENCY = 12;

/** Bounds one request, so a hung connection fails fast instead of holding the long board poll. */
const REQUEST_TIMEOUT_MS = 60_000;

const SearchResponseSchema = z.object({
  res: z.object({
    // One row per (position, location), so a multi-location position repeats its ID.
    searchResults: z.array(z.object({ positionId: z.string().min(1) })),
    totalRecords: z.number().int().nonnegative(),
  }),
});

const DetailSchema = z.object({
  res: z.object({
    postingTitle: z.string().min(1),
    transformedPostingTitle: z.string().nullish(),
    jobSummary: z.string().nullish(),
    description: z.string().nullish(),
    responsibilities: z.string().nullish(),
    minimumQualifications: z.string().nullish(),
    preferredQualifications: z.string().nullish(),
    educationAndExperience: z.string().nullish(),
    homeOffice: z.boolean().nullish(),
    postDateInGMT: z.string().nullish(),
    locations: z.array(
      z.object({
        id: z.string(),
        name: z.string().nullish(),
        city: z.string().nullish(),
        stateProvince: z.string().nullish(),
        countryName: z.string().nullish(),
      }),
    ),
    // Per-location notes such as Pay & Benefits, keyed by language.
    postingFooters: z
      .array(
        z.object({
          postLocationId: z.string(),
          localizations: z.record(z.array(z.object({ content: z.string() }))),
        }),
      )
      .nullish()
      .catch(null),
  }),
});

type AppleDetail = z.infer<typeof DetailSchema>["res"];

/** The detail fields that make up the posting body, in page order. */
const DESCRIPTION_SECTIONS: ReadonlyArray<{
  readonly field:
    | "jobSummary"
    | "description"
    | "responsibilities"
    | "minimumQualifications"
    | "preferredQualifications"
    | "educationAndExperience";
  readonly heading: string;
  /** Apple writes these as one item per line. */
  readonly bulleted: boolean;
}> = [
  { field: "jobSummary", heading: "Summary", bulleted: false },
  { field: "description", heading: "Description", bulleted: false },
  { field: "responsibilities", heading: "Responsibilities", bulleted: true },
  { field: "minimumQualifications", heading: "Minimum Qualifications", bulleted: true },
  { field: "preferredQualifications", heading: "Preferred Qualifications", bulleted: true },
  { field: "educationAndExperience", heading: "Education & Experience", bulleted: false },
];

/** "between $175,000 and $308,500" or "between $24.92 and $33.36/hr". */
const PAY_RANGE_PATTERN = /between \$([\d,.]+) and \$([\d,.]+)(\/hr)?/;

/** Apple writes local pay with a bare "$", so only countries with a known currency are read. */
const PAY_CURRENCIES: Readonly<Record<string, string>> = {
  "United States": "USD",
  Canada: "CAD",
};

/** `fetchAtsJson` sends a GET; this fetch sends its request as a JSON POST of `body` instead. */
function requestOptions(options: AtsFetchOptions | undefined): AtsFetchOptions {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return {
    signal: options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    fetchImpl: options?.fetchImpl,
  };
}

function searchBody(page: number) {
  return {
    query: "",
    // Without `filters` the API answers HTTP 436, and without `format` it lists nothing.
    filters: { locations: NORTH_AMERICA_LOCATIONS },
    page,
    locale: LOCALE,
    sort: "newest",
    format: { longDate: "MMMM D, YYYY", mediumDate: "MMM D, YYYY" },
  };
}

/** Pages the search, 20 rows a page as the server fixes it, until it has every row. */
async function listApplePositions(context: PollBoardContext): Promise<{ externalId: string }[]> {
  const listed: { externalId: string }[] = [];
  for (let page = 1; ; page += 1) {
    const { res } = await fetchAtsJson({
      source: "apple",
      url: `${API_BASE}/search`,
      schema: SearchResponseSchema,
      body: searchBody(page),
      options: requestOptions(context),
    });
    listed.push(...res.searchResults.map((row) => ({ externalId: row.positionId })));
    if (res.searchResults.length === 0 || listed.length >= res.totalRecords) {
      return listed;
    }
  }
}

function distinctText(values: ReadonlyArray<string | null | undefined>): string[] {
  return [...new Set(values.map((value) => value?.trim() ?? "").filter((value) => value !== ""))];
}

function appleLocation(detail: AppleDetail): string {
  return distinctText(
    detail.locations.map((location) =>
      distinctText([
        location.name,
        location.city,
        location.stateProvince,
        location.countryName,
      ]).join(", "),
    ),
  ).join("; ");
}

function textLines(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.replace(/\s+/g, " ").trim());
}

function appleDescription(detail: AppleDetail): string {
  const blocks: string[] = [];
  for (const section of DESCRIPTION_SECTIONS) {
    const lines = textLines(detail[section.field] ?? "");
    const body = section.bulleted
      ? lines
          .filter((line) => line !== "")
          .map((line) => `- ${line}`)
          .join("\n")
      : lines
          .join("\n")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
    if (body !== "") {
      blocks.push(`${section.heading}\n${body}`);
    }
  }
  return blocks.join("\n\n");
}

function parseAmount(text: string): number {
  return Number(text.replaceAll(",", ""));
}

/** The widest pay range across the posting's US or Canadian locations. */
function appleSalaryRange(detail: AppleDetail): string | null {
  const countryOf = new Map(
    detail.locations.map((location) => [location.id, location.countryName]),
  );
  let range: { min: number; max: number; currency: string; hourly: boolean } | null = null;
  for (const footer of detail.postingFooters ?? []) {
    const currency = PAY_CURRENCIES[countryOf.get(footer.postLocationId) ?? ""];
    if (currency === undefined) {
      continue;
    }
    for (const section of Object.values(footer.localizations).flat()) {
      const match = PAY_RANGE_PATTERN.exec(section.content);
      if (!match?.[1] || !match[2]) {
        continue;
      }
      const found = {
        min: parseAmount(match[1]),
        max: parseAmount(match[2]),
        currency,
        hourly: match[3] !== undefined,
      };
      if (range === null) {
        range = found;
      } else if (range.currency === found.currency && range.hourly === found.hourly) {
        range.min = Math.min(range.min, found.min);
        range.max = Math.max(range.max, found.max);
      }
    }
  }
  if (range === null) {
    return null;
  }
  const formatted = formatCurrencyRange(range);
  return formatted !== null && range.hourly ? `${formatted}/hr` : formatted;
}

export async function fetchApplePosting(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
): Promise<NormalizedAtsPosting> {
  const url = `${API_BASE}/jobDetails/${encodeURIComponent(params.externalId)}?locale=${LOCALE}`;
  const { res: detail } = await fetchAtsJson({
    source: "apple",
    url,
    schema: DetailSchema,
    options: requestOptions(options),
    notFoundContext: { boardToken: params.boardToken, externalId: params.externalId },
  });

  const description = appleDescription(detail);
  if (description === "") {
    throw new AtsRequestError("apple", url, 200, "Posting detail has no description");
  }
  const location = appleLocation(detail);
  const path = distinctText([params.externalId, detail.transformedPostingTitle])
    .map(encodeURIComponent)
    .join("/");

  return NormalizedAtsPostingSchema.parse({
    source: "apple",
    externalId: params.externalId,
    company: params.company?.trim() || SOURCE_REGISTRY.apple.label,
    companyLogoUrl: params.companyLogoUrl ?? null,
    title: detail.postingTitle.trim(),
    location,
    remotePolicy: normalizeRemotePolicy(detail.homeOffice, location),
    salaryRange: appleSalaryRange(detail),
    url: `https://jobs.apple.com/${LOCALE}/details/${path}`,
    description,
    publishedAt: normalizeIsoTimestamp(detail.postDateInGMT),
  });
}

export async function pollAppleBoard(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  return hydrateListing({
    listed: await listApplePositions(context),
    seenExternalIds: context.seenExternalIds,
    concurrency: DETAIL_CONCURRENCY,
    signal: context.signal,
    fetchDetail: (ref) =>
      fetchApplePosting(
        {
          boardToken: board.boardToken,
          externalId: ref.externalId,
          company: board.company,
          companyLogoUrl: board.companyLogoUrl,
        },
        context,
      ),
  });
}

export const appleAdapter: SourceAdapter = {
  source: "apple",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 60 * 60_000,
  pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
  pollBoard: pollAppleBoard,
  fetchPosting: fetchApplePosting,
};

/** `/<locale>/details/<id>`, where the ID may carry a `PIPE-` or `REQ-` prefix or a location code. */
const DETAILS_ID_PATTERN = /^(?:(?:PIPE|REQ)-)?(\d+)(?:-[a-z0-9]+)?$/i;

export const appleJobUrl: CompanyJobUrl = {
  hosts: new Set(["jobs.apple.com"]),
  externalIdFromUrl: (url) => {
    const segments = url.pathname.split("/").filter((segment) => segment.length > 0);
    const at = segments.indexOf("details");
    return at === -1 ? null : (DETAILS_ID_PATTERN.exec(segments[at + 1] ?? "")?.[1] ?? null);
  },
};
