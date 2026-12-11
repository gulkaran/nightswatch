import { type NormalizedAtsPosting, NormalizedAtsPostingSchema } from "@nightswatch/shared";
import { parse } from "node-html-parser";
import { z } from "zod";
import { type PostingLocation, isNorthAmericaPosting } from "../../boards/north-america.js";
import {
  AtsJobNotFoundError,
  AtsRequestError,
  type FetchPostingParams,
  humanizeBoardToken,
  normalizeIsoTimestamp,
  normalizeRemotePolicy,
} from "../client.js";
import {
  SchemaOrgJobPostingSchema,
  extractJobPostingLd,
  formatSchemaOrgPlace,
} from "../companies/schema-org.js";
import { decodeHtmlEntities, htmlToPlainText } from "../html.js";

const jobSchema = SchemaOrgJobPostingSchema.extend({
  hiringOrganization: z.object({ name: z.string().nullish() }).nullish().catch(null),
});

function jazzPosting(html: string, id: string) {
  const page = parse(html);
  const body = page.querySelector("body");
  if (!body?.classList.contains(`job-${id}`)) return null;
  const header = body.querySelector(".job-header");
  return {
    title: header?.querySelector("h2")?.text.trim() ?? "",
    description: htmlToPlainText(body.querySelector("#job-description")?.innerHTML ?? ""),
    location: header?.querySelector('[title="Location"]')?.text.trim() ?? "",
  };
}

export function htmlPosting(
  source: "icims" | "jobvite" | "jazzhr",
  params: FetchPostingParams,
  url: string,
  html: string,
): NormalizedAtsPosting {
  const job = jobSchema.safeParse(extractJobPostingLd(html)).data;
  const dom = !job && source === "jazzhr" ? jazzPosting(html, params.externalId) : null;
  const title = job ? decodeHtmlEntities(job.title).trim() : dom?.title;
  const description = job ? htmlToPlainText(decodeHtmlEntities(job.description)) : dom?.description;
  if (!title || !description)
    throw new AtsRequestError(source, url, 200, "Missing job title or description");
  const places =
    job?.jobLocation
      .map((place) => {
        if (place.address) {
          const a = place.address;
          if (a.addressLocality === "UNAVAILABLE") a.addressLocality = null;
          if (a.addressRegion === "UNAVAILABLE") a.addressRegion = null;
          if (a.addressCountry === "UNAVAILABLE") a.addressCountry = null;
        }
        return formatSchemaOrgPlace(place);
      })
      .filter(Boolean) ?? [];
  const location = dom?.location ?? [...new Set(places)].join("; ");
  const name = job?.hiringOrganization?.name?.trim();
  return NormalizedAtsPostingSchema.parse({
    source,
    externalId: params.externalId,
    url,
    title,
    description,
    location,
    company:
      (name && name !== "UNAVAILABLE" ? name : params.company) ||
      humanizeBoardToken(params.boardToken),
    companyLogoUrl: params.companyLogoUrl ?? null,
    remotePolicy: normalizeRemotePolicy(
      location,
      job?.jobLocationType?.toUpperCase() === "TELECOMMUTE",
    ),
    salaryRange: null,
    publishedAt: normalizeIsoTimestamp(job?.datePosted),
  });
}

export async function probeDetails<T extends { externalId: string }>(
  refs: readonly T[],
  read: (ref: T) => Promise<NormalizedAtsPosting>,
) {
  const postings: PostingLocation[] = [];
  let listedCompany: string | null = null;
  for (const ref of refs.slice(0, 3)) {
    let job: NormalizedAtsPosting;
    try {
      job = await read(ref);
    } catch (error) {
      if (error instanceof AtsJobNotFoundError) continue;
      throw error;
    }
    listedCompany = job.company;
    const place = {
      locations: [job.location],
      countryCode: null,
      remote: job.remotePolicy === "Remote",
    };
    postings.push(place);
    if (isNorthAmericaPosting(place)) break;
  }
  return { listedCompany, postings };
}
