import type {
  CandidateDemographics,
  EeoEthnicity,
  EeoGender,
  EeoStatus,
} from "@nightswatch/shared";

export const DEFAULT_DEMOGRAPHICS: CandidateDemographics = {
  gender: "unset",
  ethnicity: "unset",
  hispanicLatino: "unset",
  veteranStatus: "unset",
  disabilityStatus: "unset",
  lgbtqStatus: "unset",
};

export const EEO_GENDER_OPTIONS: readonly { value: EeoGender; label: string }[] = [
  { value: "unset", label: "Not set (decline on forms)" },
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
  { value: "non_binary", label: "Non-binary" },
  { value: "decline", label: "Decline to self-identify" },
];

export const EEO_ETHNICITY_OPTIONS: readonly { value: EeoEthnicity; label: string }[] = [
  { value: "unset", label: "Not set (decline on forms)" },
  { value: "american_indian_alaska_native", label: "American Indian or Alaska Native" },
  { value: "east_asian", label: "East Asian" },
  { value: "south_asian", label: "South Asian" },
  { value: "southeast_asian", label: "Southeast Asian" },
  { value: "asian", label: "Asian" },
  { value: "black_african_american", label: "Black or African American" },
  { value: "hispanic_latino", label: "Hispanic or Latino" },
  { value: "middle_eastern_north_african", label: "Middle Eastern or North African" },
  { value: "native_hawaiian_pacific_islander", label: "Native Hawaiian or Pacific Islander" },
  { value: "white", label: "White" },
  { value: "two_or_more", label: "Two or more races" },
  { value: "decline", label: "Decline to self-identify" },
];

export const EEO_STATUS_OPTIONS: readonly { value: EeoStatus; label: string }[] = [
  { value: "unset", label: "Not set (decline on forms)" },
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "decline", label: "Decline to self-identify" },
];
