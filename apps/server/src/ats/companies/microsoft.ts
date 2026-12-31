import { z } from "zod";
import { formatCurrencyRange, normalizeIsoTimestamp } from "../client.js";
import { EightfoldPage, EightfoldPosition, eightfoldSite } from "./eightfold.js";

// workLocationOption says "onsite" even for a hybrid schedule. The work site
// field gives the actual number of days per week in the office.
function workSite(schedule: string | undefined, option: string | null | undefined) {
  if (/^0 days?\s*\/\s*week/i.test(schedule ?? "")) return "Remote";
  if (/^[1-4] days?\s*\/\s*week/i.test(schedule ?? "")) return "Hybrid";
  return schedule || option;
}

function normalizeMicrosoftLocations(locations: readonly string[]): string[] {
  return locations.map((place) =>
    place
      .split(/,\s*/)
      .filter((part) => part !== "Multiple Locations")
      .reverse()
      .join(", "),
  );
}

const Position = EightfoldPosition.extend({
  jobDescription: z.string(),
  postedTs: z.number().nullish(),
  efcustomTextWorkSite: z.array(z.string()).nullish(),
  workLocationOption: z.string().nullish(),
}).transform((job) => ({
  ...job,
  // The feed orders places country first and repeats "Multiple Locations"
  // in the state and city slots of country-wide roles.
  locations: normalizeMicrosoftLocations(job.locations),
  html: job.jobDescription,
  workSite: workSite(job.efcustomTextWorkSite?.[0], job.workLocationOption),
  publishedAt: job.postedTs ? normalizeIsoTimestamp(job.postedTs * 1000) : null,
}));

// One national range and sometimes another for specific metros. Exclude monthly
// and hourly rates from the annual range, and never mix USD with CAD.
const ANNUAL_PAY = /\b(USD|CAD)\s*\$([\d,]+)\s*[-–]\s*(?:\1\s*)?\$([\d,]+)\s+per year/gi;

function salaryRange(description: string) {
  const ranges = [...description.matchAll(ANNUAL_PAY)];
  const currency = ranges[0]?.[1];
  if (!currency) return null;
  const local = ranges.filter((match) => match[1] === currency);
  return formatCurrencyRange({
    currency,
    min: Math.min(...local.map((match) => Number(match[2]?.replaceAll(",", "")))),
    max: Math.max(...local.map((match) => Number(match[3]?.replaceAll(",", "")))),
  });
}

export const { adapter: microsoftAdapter, jobUrl: microsoftJobUrl } = eightfoldSite({
  source: "microsoft",
  host: "apply.careers.microsoft.com",
  searchPath: "/api/pcsx/search",
  bootstrapPath: "/careers",
  normalizeListingLocations: normalizeMicrosoftLocations,
  pageSchema: z
    .object({ status: z.literal(200), data: EightfoldPage })
    .transform(({ data }) => data),
  detailPath: (id) => `/api/pcsx/position_details?position_id=${id}&domain=microsoft.com`,
  detailSchema: z.object({ status: z.literal(200), data: Position }).transform(({ data }) => data),
  salaryRange,
});
