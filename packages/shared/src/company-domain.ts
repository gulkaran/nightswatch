const KNOWN_COMPANY_DOMAINS: Readonly<Record<string, string>> = {
  linear: "linear.app",
  notion: "notion.so",
  perplexity: "perplexity.ai",
  mistral: "mistral.ai",
  xai: "x.ai",
  "x.ai": "x.ai",
  "fly.io": "fly.io",
  flyio: "fly.io",
  "cal.com": "cal.com",
  calcom: "cal.com",
  datadog: "datadoghq.com",
  huggingface: "huggingface.co",
};

const CAREER_HOST_OVERRIDES: Readonly<Record<string, string>> = {
  "amazon.jobs": "amazon.com",
  "metacareers.com": "meta.com",
  "netflix.net": "netflix.com",
};

const ATS_HOST_SUFFIXES = [
  "greenhouse.io",
  "ashbyhq.com",
  "lever.co",
  "workable.com",
  "myworkdayjobs.com",
  "icims.com",
  "smartrecruiters.com",
  "jobvite.com",
  "bamboohr.com",
  "oraclecloud.com",
  "rippling.com",
  "gem.com",
  "dover.com",
  "breezy.hr",
  "pinpointhq.com",
  "applytojob.com",
  "ycombinator.com",
  "workatastartup.com",
  "avature.net",
  "eightfold.ai",
  "ultipro.com",
  "paylocity.com",
  "paycomonline.net",
  "taleo.net",
  "successfactors.com",
  "recruitee.com",
  "personio.de",
  "personio.com",
  "teamtailor.com",
  "wellfound.com",
  "angel.co",
];

const CORPORATE_SUFFIX_PATTERN =
  /\b(?:inc\.?|llc\.?|ltd\.?|corp\.?|corporation|co\.?|company|limited|gmbh|plc)\b/gi;

export function isAtsHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return ATS_HOST_SUFFIXES.some((suffix) => lower === suffix || lower.endsWith(`.${suffix}`));
}

export function deriveCompanyDomain(company: string, postingUrl?: string | null): string | null {
  if (postingUrl) {
    try {
      const parsed = new URL(postingUrl);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      if (host.length > 0 && !isAtsHostname(host)) {
        const cleaned = host.replace(
          /^(?:(?:jobs|careers|boards|apply|explore|hire|recruiting|talent)\.)+/,
          "",
        );
        const overridden = CAREER_HOST_OVERRIDES[cleaned] ?? cleaned;
        if (overridden.includes(".")) {
          return overridden;
        }
      }
    } catch {
      // Ignore malformed URLs and fall back to company name.
    }
  }

  const trimmed = company.trim().toLowerCase();
  if (trimmed.length === 0) {
    return null;
  }

  // If the company name is already a domain (e.g. "cal.com", "fly.io").
  if (/^[a-z0-9-]+(?:\.[a-z]{2,})+$/.test(trimmed)) {
    return trimmed;
  }

  const withoutSuffix = trimmed.replace(CORPORATE_SUFFIX_PATTERN, " ").trim();
  const slug = withoutSuffix.replace(/[^a-z0-9]/g, "");
  if (slug.length === 0) {
    return null;
  }

  const known = KNOWN_COMPANY_DOMAINS[slug];
  if (known) {
    return known;
  }

  return `${slug}.com`;
}
