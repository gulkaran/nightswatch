import { NormalizedAtsPostingSchema, SOURCE_REGISTRY } from "@nightswatch/shared";
import { avatureJobId } from "@nightswatch/shared/submission-url";
import { z } from "zod";
import { isNorthAmericaPosting } from "../../boards/north-america.js";
import {
  type AtsFetchOptions,
  AtsRequestError,
  COMPANY_POLL_INTERVAL_MS,
  type CompanyJobUrl,
  type FetchPostingParams,
  type SourceAdapter,
  fetchAtsJson,
  normalizeRemotePolicy,
  outcomeFromListing,
  withRequestTimeout,
} from "../client.js";
import { htmlToPlainText } from "../html.js";
import { hydrateListing } from "../hydrate.js";
import { type TeslaRow, teslaPathId, teslaSnapshot } from "./tesla-snapshot.js";
import { impitFetch } from "./transport.js";

const ORIGIN = "https://www.tesla.com";
const STATE = `${ORIGIN}/cua-api/apps/careers/state`;
const JobId = z.string().regex(/^[1-9]\d*$/);

export const teslaJobUrl: CompanyJobUrl = {
  hosts: new Set(["www.tesla.com", "tesla.com", "tesla.avature.net"]),
  externalIdFromUrl(url) {
    if (url.host === "tesla.avature.net") return avatureJobId(url);
    if (url.host !== "www.tesla.com" && url.host !== "tesla.com") return null;
    return teslaPathId(url.pathname);
  },
};

// Tesla returns its entire global board in one response. "l" is a key into
// lookup.locations. "sp" is a sort priority and "pu" is an expiry, not a post date.
const State = z.object({
  lookup: z.object({ locations: z.record(z.string().nullable()) }),
  listings: z.array(z.object({ id: JobId, l: z.string().nullish() })).min(1),
});

const Detail = z.object({
  id: JobId,
  title: z.string().trim().min(1),
  location: z.string().trim(),
  country: z.string().nullish(),
  url: z.string(),
  jobDescription: z.string().nullish(),
  jobResponsibilities: z.string().nullish(),
  jobRequirements: z.string().nullish(),
  jobCompensationAndBenefits: z.string().nullish(),
});

function directOptions(options?: AtsFetchOptions) {
  return withRequestTimeout(
    { signal: options?.signal, fetchImpl: options?.fetchImpl ?? impitFetch },
    30_000,
  );
}

async function fetchDirect(params: FetchPostingParams, options?: AtsFetchOptions) {
  const url = `${ORIGIN}/cua-api/careers/job/${encodeURIComponent(params.externalId)}`;
  if (!JobId.safeParse(params.externalId).success)
    throw new AtsRequestError("tesla", url, null, "Invalid Tesla job ID");
  const job = await fetchAtsJson({
    source: "tesla",
    url,
    options: directOptions(options),
    notFoundContext: params,
    schema: Detail,
  });
  if (job.id !== params.externalId || teslaPathId(job.url) !== job.id) {
    throw new AtsRequestError("tesla", url, 200, "Unexpected Tesla job ID or URL");
  }

  const sections: string[] = [];
  for (const [heading, html] of [
    ["What to Expect", job.jobDescription],
    ["What You’ll Do", job.jobResponsibilities],
    ["What You’ll Bring", job.jobRequirements],
  ] as const) {
    const text = htmlToPlainText(html ?? "");
    if (text) sections.push(`${heading}\n${text}`);
  }
  if (!sections.length) {
    throw new AtsRequestError("tesla", url, 200, "Posting detail has no description");
  }
  const benefits = htmlToPlainText(job.jobCompensationAndBenefits ?? "");
  if (benefits) sections.push(`Compensation and Benefits\n${benefits}`);
  return normalize(params, {
    title: job.title,
    location: job.location,
    country: job.country,
    url: ORIGIN + job.url,
    description: sections.join("\n\n"),
  });
}

function normalize(
  params: FetchPostingParams,
  job: {
    title: string;
    location: string;
    country?: string | null;
    url: string;
    description: string;
  },
) {
  const pay =
    /Expected Compensation\s+(\$[\d,.]+\s*[-–]\s*\$[\d,.]+(?:\/(?:annual salary|hour))?)/i.exec(
      job.description,
    )?.[1];
  const country =
    job.country === "CA" ? "Canada" : job.country === "US" ? "United States" : job.country;
  const location = [job.location, country].filter(Boolean).join(", ");
  return NormalizedAtsPostingSchema.parse({
    source: "tesla",
    company: params.company?.trim() || SOURCE_REGISTRY.tesla.label,
    companyLogoUrl: params.companyLogoUrl ?? null,
    externalId: params.externalId,
    title: job.title,
    url: job.url,
    description: job.description,
    location,
    remotePolicy: normalizeRemotePolicy(location),
    salaryRange: pay ?? null,
    publishedAt: null,
  });
}

function fromRow(board: Omit<FetchPostingParams, "externalId">, row: TeslaRow) {
  return normalize({ ...board, externalId: row.ats_id }, { ...row, country: row.country_iso });
}

function accessDenied(error: unknown) {
  return error instanceof AtsRequestError && error.statusCode === 403;
}

// During a poll, the listing can be accessible while the detail endpoint refuses
// requests. Share one snapshot across all remaining workers in that case.
function detailReader(options?: AtsFetchOptions) {
  let snapshot: ReturnType<typeof teslaSnapshot> | undefined;
  return async (params: FetchPostingParams) => {
    if (!snapshot) {
      try {
        return await fetchDirect(params, options);
      } catch (error) {
        if (!accessDenied(error)) throw error;
        snapshot ??= teslaSnapshot(options).catch(() => {
          // Preserve the direct denial so hydrateListing stops scheduling requests.
          throw error;
        });
      }
    }
    const job = (await snapshot).get(params.externalId);
    if (!job) {
      // A daily feed cannot prove that a newer job has expired.
      throw new AtsRequestError(
        "tesla",
        STATE,
        null,
        "Tesla denied access and the job is absent from the daily snapshot",
      );
    }
    return fromRow(params, job);
  };
}

export const teslaAdapter: SourceAdapter = {
  source: "tesla",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 60 * 60_000,
  pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
  fetchPosting: (params, options) => detailReader(options)(params),
  async pollBoard(board, context) {
    let state: z.infer<typeof State>;
    try {
      state = await fetchAtsJson({
        source: "tesla",
        url: STATE,
        schema: State,
        options: directOptions(context),
      });
    } catch (error) {
      if (!accessDenied(error)) throw error;
      const jobs = await teslaSnapshot(context);
      const postings = [];
      for (const job of jobs.values()) {
        if (
          isNorthAmericaPosting({
            locations: [job.location],
            countryCode: job.country_iso,
            remote: false,
          })
        )
          postings.push(fromRow(board, job));
      }
      if (!postings.length)
        throw new AtsRequestError(
          "tesla",
          STATE,
          null,
          "No US or Canadian postings in Tesla snapshot",
        );
      return outcomeFromListing(postings, context.seenExternalIds);
    }
    const { lookup, listings } = state;
    const listed: { externalId: string }[] = [];
    const ids = new Set<string>();
    // Keep usable rows from a partial response without treating any absence as a closure.
    let complete = true;
    for (const row of listings) {
      if (ids.has(row.id)) complete = false;
      ids.add(row.id);
      const location = row.l && lookup.locations[row.l]?.trim();
      if (!location) {
        complete = false;
        continue;
      }
      if (isNorthAmericaPosting({ locations: [location], countryCode: null, remote: false })) {
        listed.push({ externalId: row.id });
      }
    }
    if (!listed.length) {
      throw new AtsRequestError("tesla", STATE, 200, "No US or Canadian postings found");
    }
    const read = detailReader(context);
    const result = await hydrateListing({
      listed,
      seenExternalIds: context.seenExternalIds,
      concurrency: 3,
      signal: context.signal,
      fetchDetail: ({ externalId }) => read({ ...board, externalId }),
    });
    return { ...result, completedCleanly: complete && result.completedCleanly };
  },
};
