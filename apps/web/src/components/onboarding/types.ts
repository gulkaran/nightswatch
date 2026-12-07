import type {
  OperatingMode,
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
  website: string;
  yearsExperienceText: string;
  experienceMinYears: number;
  experienceMaxYears: number | null;
  minSalaryText: string;
  salaryCurrency: SalaryCurrency;
  targetRoles: string[];
  excludedKeywords: string[];
  requiredSeniority: string[];
  targetLocations: string[];
  allowedRemotePolicies: RemotePolicyKind[];
  workAuthorization: string;
  authorizedCountries: string[];
  sponsorshipNow: YesNoUnknown;
  sponsorshipLater: YesNoUnknown;
  willingToRelocate: YesNoUnknown;
  noticePeriod: string;
  operatingMode: OperatingMode;
}
