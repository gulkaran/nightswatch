import {
  type BoardTarget,
  type NormalizedAtsPosting,
  NormalizedAtsPostingSchema,
  SOURCE_REGISTRY,
} from "@nightswatch/shared";
import { z } from "zod";
import {
  type AtsFetchOptions,
  AtsJobNotFoundError,
  AtsRequestError,
  type BoardPollOutcome,
  type CompanyJobUrl,
  type FetchPostingParams,
  type PollBoardContext,
  type SourceAdapter,
  fetchAtsResponse,
  formatCurrencyRange,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
  outcomeFromListing,
} from "../client.js";
import { htmlToPlainText } from "../html.js";

const GOOGLE_JOBS_URL = "https://www.google.com/about/careers/applications/jobs/results";
/** Postings with at least one location in the US or Canada. */
const GOOGLE_LOCATIONS = ["United States", "Canada"];
/**
 * Deep pages of one sort order skip a posting or two and repeat a neighbor instead, so the
 * poll walks two orders and keeps their union.
 */
const GOOGLE_SORTS = ["relevance", "date"];
const MAX_DELTA_PAGES = 5;

/** A `[null, "<html>"]` pair. */
const GoogleHtmlSchema = z
  .array(z.unknown())
  .nullish()
  .transform((pair) => (typeof pair?.[1] === "string" ? pair[1] : ""));

/** One posting as the page embeds it: a positional array. */
const GoogleJobSchema = z
  .array(z.unknown())
  .transform((record) => ({
    id: record[0],
    title: record[1],
    responsibilities: record[3],
    qualifications: record[4],
    locations: record[9],
    about: record[10],
    createdAt: record[12],
    additional: record[15],
    locationNote: record[18],
  }))
  .pipe(
    z.object({
      id: z.string().regex(/^\d+$/),
      title: z.string().min(1),
      responsibilities: GoogleHtmlSchema,
      qualifications: GoogleHtmlSchema,
      /** `["Mountain View, CA, USA", [address], city, zip, region, "US"]` each. */
      locations: z
        .array(
          z
            .tuple([z.string()])
            .rest(z.unknown())
            .transform(([name]) => name),
        )
        .nullish(),
      about: GoogleHtmlSchema,
      /** `[seconds, nanos]`. */
      createdAt: z.array(z.number()).nullish(),
      additional: GoogleHtmlSchema,
      locationNote: GoogleHtmlSchema,
    }),
  );

/** `ds:1` on a results page: `[jobs, null, total, pageSize]`, with null jobs past the last page. */
const GoogleResultsSchema = z
  .tuple([z.array(GoogleJobSchema).nullable(), z.unknown(), z.number(), z.number()])
  .rest(z.unknown());

/** `ds:0` on a posting page: `[job]`, or `[]` when the ID names no posting. */
const GooglePostingSchema = z.array(GoogleJobSchema).max(1);

type GoogleJob = z.infer<typeof GoogleJobSchema>;

/** "US: $159000 - $230000 (USD) + 15% bonus target + equity + benefits". */
const GOOGLE_PAY_PATTERN = /\$([\d,]+)\s*-\s*\$([\d,]+)\s*\(([A-Z]{3})\)/;

async function fetchGoogleHtml(url: string, options: AtsFetchOptions | undefined): Promise<string> {
  const response = await fetchAtsResponse({ source: "google", url, options });
  return await response.text();
}

/**
 * Parses the payload a page passes to `AF_initDataCallback({key: '<key>', data: ...})`.
 * JSON strings escape `<`, so the payload never contains the closing script tag.
 */
function parseCallbackData<TSchema extends z.ZodTypeAny>(
  html: string,
  key: string,
  schema: TSchema,
  url: string,
): z.infer<TSchema> {
  const start = html.indexOf(`AF_initDataCallback({key: '${key}'`);
  const end = html.indexOf("</script>", start);
  const payload =
    start === -1 ? undefined : html.slice(start, end).match(/data:([\s\S]*), sideChannel:/)?.[1];
  if (payload === undefined) {
    throw new AtsRequestError("google", url, 200, `${key} payload not found`);
  }
  let parsed: z.SafeParseReturnType<unknown, z.infer<TSchema>>;
  try {
    parsed = schema.safeParse(JSON.parse(payload));
  } catch {
    throw new AtsRequestError("google", url, 200, `${key} payload is not JSON`);
  }
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AtsRequestError(
      "google",
      url,
      200,
      `${key} payload failed validation (${issue?.path.join(".") || "root"}: ${issue?.message})`,
    );
  }
  return parsed.data;
}

function extractGoogleSalaryRange(job: GoogleJob): string | null {
  const match = job.about.match(GOOGLE_PAY_PATTERN);
  if (!match) {
    return null;
  }
  return formatCurrencyRange({
    min: Number((match[1] ?? "").replaceAll(",", "")),
    max: Number((match[2] ?? "").replaceAll(",", "")),
    currency: match[3],
  });
}

function normalizeGoogleJob(
  job: GoogleJob,
  context: { company?: string; companyLogoUrl?: string | null },
): NormalizedAtsPosting {
  const locationNote = htmlToPlainText(job.locationNote);
  const description = [
    locationNote,
    htmlToPlainText(job.qualifications),
    htmlToPlainText(job.about),
    job.responsibilities ? `Responsibilities:\n${htmlToPlainText(job.responsibilities)}` : "",
    htmlToPlainText(job.additional),
  ]
    .filter((section) => section.length > 0)
    .join("\n\n");
  const seconds = job.createdAt?.[0];

  return NormalizedAtsPostingSchema.parse({
    source: "google",
    externalId: job.id,
    company: context.company?.trim() || SOURCE_REGISTRY.google.label,
    companyLogoUrl: context.companyLogoUrl ?? null,
    title: job.title.trim(),
    location: (job.locations ?? []).join("; "),
    // "Remote location: Virginia, USA." or "In-office locations: Chicago, IL, USA; ...".
    remotePolicy: normalizeRemotePolicy(locationNote),
    salaryRange: extractGoogleSalaryRange(job),
    url: `${GOOGLE_JOBS_URL}/${job.id}`,
    description,
    publishedAt: normalizeIsoTimestamp(seconds === undefined ? null : seconds * 1000),
  });
}

function resultsPageUrl(sort: string, page: number): string {
  const params = new URLSearchParams(GOOGLE_LOCATIONS.map((location) => ["location", location]));
  params.set("sort_by", sort);
  params.set("page", String(page));
  return `${GOOGLE_JOBS_URL}?${params}`;
}

export async function pollGoogleBoard(
  board: BoardTarget,
  context: PollBoardContext,
): Promise<BoardPollOutcome> {
  const listed = new Map<string, NormalizedAtsPosting>();
  if (context.mode === "delta") {
    for (let page = 1; page <= MAX_DELTA_PAGES; page += 1) {
      const url = resultsPageUrl("date", page);
      const [jobs, , total, pageSize] = parseCallbackData(
        await fetchGoogleHtml(url, context),
        "ds:1",
        GoogleResultsSchema,
        url,
      );
      let pageUnseen = 0;
      for (const job of jobs ?? []) {
        if (!context.seenExternalIds.has(job.id)) {
          pageUnseen += 1;
        }
        if (!listed.has(job.id)) {
          listed.set(job.id, normalizeGoogleJob(job, board));
        }
      }
      if (!jobs || jobs.length === 0 || pageUnseen === 0 || page * pageSize >= total) {
        break;
      }
    }
    return {
      ...outcomeFromListing([...listed.values()], context.seenExternalIds),
      provesCoverage: false,
    };
  }

  for (const sort of GOOGLE_SORTS) {
    for (let page = 1; ; page += 1) {
      const url = resultsPageUrl(sort, page);
      const [jobs, , total, pageSize] = parseCallbackData(
        await fetchGoogleHtml(url, context),
        "ds:1",
        GoogleResultsSchema,
        url,
      );
      for (const job of jobs ?? []) {
        if (!listed.has(job.id)) {
          listed.set(job.id, normalizeGoogleJob(job, board));
        }
      }
      if (!jobs || jobs.length === 0 || page * pageSize >= total) {
        break;
      }
    }
  }
  return outcomeFromListing([...listed.values()], context.seenExternalIds);
}

export async function fetchGooglePosting(
  params: FetchPostingParams,
  options?: AtsFetchOptions,
): Promise<NormalizedAtsPosting> {
  const url = `${GOOGLE_JOBS_URL}/${encodeURIComponent(params.externalId)}`;
  let html: string;
  try {
    html = await fetchGoogleHtml(url, options);
  } catch (error) {
    if (error instanceof AtsRequestError && error.statusCode === 404) {
      throw new AtsJobNotFoundError("google", params.boardToken, params.externalId);
    }
    throw error;
  }
  const [job] = parseCallbackData(html, "ds:0", GooglePostingSchema, url);
  if (!job || job.id !== params.externalId) {
    throw new AtsJobNotFoundError("google", params.boardToken, params.externalId);
  }
  return normalizeGoogleJob(job, params);
}

export const googleAdapter: SourceAdapter = {
  source: "google",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: 0,
  supportsDeltaPoll: true,
  pollBoard: pollGoogleBoard,
  fetchPosting: fetchGooglePosting,
};

export const googleJobUrl: CompanyJobUrl = {
  hosts: new Set(["www.google.com", "google.com", "careers.google.com"]),
  /**
   * `/about/careers/applications/jobs/results/<id>-<slug>`, with an optional `/u/<n>`
   * account segment, and the legacy `careers.google.com/jobs/results/<id>-<slug>/`.
   */
  externalIdFromUrl: (url) =>
    url.pathname.match(
      /^(?:\/about\/careers\/applications(?:\/u\/\d+)?)?\/jobs\/results\/(\d+)(?:-[^/]*)?\/?$/,
    )?.[1] ?? null,
};
