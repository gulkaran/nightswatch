import { API_ENDPOINTS } from "@/lib/api";
import { type LogoTheme, deriveCompanyDomain } from "@nightswatch/shared";

export function buildCompanyLogoCandidates(options: {
  company: string;
  logoVersion: string | undefined;
  theme?: LogoTheme;
  logoUrl?: string | null;
  postingUrl?: string | null;
}): string[] {
  const candidates: string[] = [];
  const theme = options.theme ?? "light";

  const domain = deriveCompanyDomain(options.company, options.postingUrl);
  if (domain && options.logoVersion) {
    candidates.push(API_ENDPOINTS.companyLogo(domain, options.logoVersion, theme));
  }

  const logoUrl = options.logoUrl?.trim();
  if (logoUrl) {
    candidates.push(logoUrl);
  }

  return candidates;
}
