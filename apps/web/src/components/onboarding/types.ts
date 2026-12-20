import type {
  CandidateDemographics,
  RemotePolicyKind,
  SalaryCurrency,
  YesNoUnknown,
} from "@nightswatch/shared";

export interface ProfileFormState {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  github: string;
  twitter: string;
  website: string;
  yearsExperienceText: string;
  /** The most years of experience a posting may ask for, or null for any. */
  maxRequiredExperienceYears: number | null;
  minSalaryText: string;
  salaryCurrency: SalaryCurrency;
  targetRoles: string[];
  excludedKeywords: string[];
  requiredSeniority: string[];
  targetLocations: string[];
  allowedRemotePolicies: RemotePolicyKind[];
  citizenship: string;
  workAuthorization: YesNoUnknown;
  authorizedCountries: string[];
  unauthorizedCountries: string[];
  sponsorshipNow: YesNoUnknown;
  sponsorshipLater: YesNoUnknown;
  willingToRelocate: YesNoUnknown;
  noticePeriod: string;
  demographics: CandidateDemographics;
}
