import { z } from "zod";
import { formatCurrencyRange, normalizeIsoTimestamp } from "../client.js";
import { EightfoldPage, EightfoldPosition, eightfoldSite } from "./eightfold.js";

const Position = EightfoldPosition.extend({
  job_description: z.string(),
  work_location_option: z.string().nullish(),
  custom_JD: z
    .object({
      data_fields: z
        .object({
          work_type: z.array(z.string()).nullish(),
          posting_date: z.array(z.string()).nullish(),
        })
        .nullish(),
    })
    .nullish(),
}).transform((job) => {
  const fields = job.custom_JD?.data_fields;
  // t_create can predate the displayed posting by years for a reposted role.
  const date = /^(\d{2})-(\d{2})-(\d{4})$/.exec(fields?.posting_date?.[0] ?? "");
  return {
    ...job,
    html: job.job_description,
    workSite: fields?.work_type?.[0] ?? job.work_location_option,
    publishedAt: date ? normalizeIsoTimestamp(`${date[3]}-${date[1]}-${date[2]}`) : null,
  };
});

// US ranges use "$210,000.00 - $300,000.00", Canadian ones also use "$188k - 228k CAD".
const PAY = /\$([\d,]+(?:\.\d+)?k?)\s*(?:[-–]|to)\s*\$?([\d,]+(?:\.\d+)?k?)(?:\s+(CAD|USD))?/i;

function salaryRange(description: string) {
  const match = PAY.exec(description);
  if (!match?.[1] || !match[2]) return null;
  const amount = (text: string) =>
    Number.parseFloat(text.replaceAll(",", "")) * (/k$/i.test(text) ? 1000 : 1);
  const min = amount(match[1]);
  const max = amount(match[2]);
  return min >= 1000 && max >= min ? formatCurrencyRange({ min, max, currency: match[3] }) : null;
}

export const { adapter: netflixAdapter, jobUrl: netflixJobUrl } = eightfoldSite({
  source: "netflix",
  host: "explore.jobs.netflix.net",
  searchPath: "/api/apply/v2/jobs",
  pageSchema: EightfoldPage,
  detailPath: (id) => `/api/apply/v2/jobs/${id}?domain=netflix.com`,
  detailSchema: Position,
  salaryRange,
});
