import type { CandidateProfile, FormField } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { isSensitiveField, planProfileAnswer } from "./profile-answers.js";

const SEARCH_LOCATION: FormField = {
  key: "candidate-location",
  label: "Location (City)",
  kind: "single_choice",
  required: true,
  source: "page",
  options: { mode: "search" },
};

function planFor(field: FormField, location: string) {
  return planProfileAnswer(field, { location } as CandidateProfile);
}

describe("planProfileAnswer for a location typeahead", () => {
  it.each([
    ["Toronto, ON", "Toronto, Ontario, Canada"],
    ["New York, NY", "New York, New York, United States"],
    ["Austin, Texas", "Austin, Texas, United States"],
    ["Montreal, QC, Canada", "Montreal, Quebec, Canada"],
  ])("searches %s as the geocoder spells it", (location, place) => {
    expect(planFor(SEARCH_LOCATION, location)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "search_choice", query: place, accept: [place, location] },
        origin: "profile",
      },
    });
  });

  it("searches a spelled-out or unknown place as written", () => {
    expect(planFor(SEARCH_LOCATION, "Toronto, Ontario, Canada")).toMatchObject({
      answer: {
        value: {
          kind: "search_choice",
          query: "Toronto, Ontario, Canada",
          accept: ["Toronto, Ontario, Canada"],
        },
      },
    });
    expect(planFor(SEARCH_LOCATION, "London, UK")).toMatchObject({
      answer: { value: { kind: "search_choice", query: "London, UK", accept: ["London, UK"] } },
    });
  });

  it("types the profile's location into a text box unchanged", () => {
    const text: FormField = { ...SEARCH_LOCATION, kind: "text", options: null };
    expect(planFor(text, "Toronto, ON")).toMatchObject({
      answer: { value: { kind: "text", text: "Toronto, ON" } },
    });
  });
});

describe("planProfileAnswer for a residence question", () => {
  const residesInUs: FormField = {
    key: "question_1",
    label: "Do you currently reside in the US?",
    kind: "single_choice",
    required: true,
    source: "api",
    options: {
      mode: "static",
      options: [
        { id: "1", label: "Yes" },
        { id: "0", label: "No" },
      ],
    },
  };

  it("answers from a state code", () => {
    expect(planFor(residesInUs, "Austin, TX")).toMatchObject({
      answer: { value: { kind: "choice", optionIds: ["1"] } },
    });
  });

  it("answers multi-country residence questions like Canada or the US", () => {
    const canadaOrUs = staticChoiceField(
      "question_39611712002",
      "This role is open to candidates located in Canada or the US. Are you currently living in, and planning to work from, one of these countries?",
      [
        ["1", "Yes"],
        ["0", "No"],
      ],
    );
    expect(planProfileAnswer(canadaOrUs, profileWith({ location: "Toronto, ON" }))).toMatchObject({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["1"] },
        origin: "profile",
      },
    });
    expect(
      planProfileAnswer(canadaOrUs, profileWith({ location: "San Francisco, California" })),
    ).toMatchObject({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["1"] },
        origin: "profile",
      },
    });
    expect(planProfileAnswer(canadaOrUs, profileWith({ location: "London, UK" }))).toMatchObject({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["0"] },
        origin: "profile",
      },
    });
  });

  it("never reads a country that shares a state's name as the US", () => {
    expect(planFor(residesInUs, "Tbilisi, Georgia")).toMatchObject({
      answer: { status: "unresolved" },
    });
  });

  it("resolves country-of-residence text fields to the full country name", () => {
    const countryOfResidence: FormField = {
      key: "country_of_residence",
      label: "Country of Residence",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    };
    const whichCountry: FormField = {
      key: "which_country",
      label: "Which country do you currently reside in?",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    };
    const currentLocation: FormField = {
      key: "current_location",
      label: "Current Location",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    };

    expect(planFor(countryOfResidence, "Toronto, ON")).toMatchObject({
      kind: "decided",
      answer: { status: "ready", value: { kind: "text", text: "Canada" }, origin: "profile" },
    });
    expect(planFor(whichCountry, "San Francisco, CA")).toMatchObject({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "text", text: "United States" },
        origin: "profile",
      },
    });
    expect(planFor(currentLocation, "Toronto, ON")).toMatchObject({
      kind: "decided",
      answer: { status: "ready", value: { kind: "text", text: "Toronto, ON" }, origin: "profile" },
    });
  });

  it("resolves _systemfield_location 'Where are you located?' search choices", () => {
    const ashbyLocation: FormField = {
      key: "_systemfield_location",
      label: "Where are you located?",
      kind: "single_choice",
      required: true,
      source: "api",
      options: { mode: "search" },
    };

    expect(planFor(ashbyLocation, "Toronto, ON")).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        value: {
          kind: "search_choice",
          query: "Toronto, Ontario, Canada",
          accept: ["Toronto, Ontario, Canada", "Toronto, ON"],
        },
        origin: "profile",
      },
    });
    expect(planFor(ashbyLocation, "Toronto, Ontario, Canada")).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        value: {
          kind: "search_choice",
          query: "Toronto, Ontario, Canada",
          accept: ["Toronto, Ontario, Canada"],
        },
        origin: "profile",
      },
    });
  });

  it.each([
    "Where do you currently live?",
    "Where are you currently based?",
    "Which city do you currently reside in?",
  ])("resolves open residence location search phrasing %s", (label) => {
    const field: FormField = {
      key: "residence_location",
      label,
      kind: "single_choice",
      required: true,
      source: "api",
      options: { mode: "search" },
    };

    expect(planFor(field, "Toronto, ON")).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        value: {
          kind: "search_choice",
          query: "Toronto, Ontario, Canada",
          accept: ["Toronto, Ontario, Canada", "Toronto, ON"],
        },
        origin: "profile",
      },
    });
  });

  it("selects matching static city or country options for open location questions", () => {
    const cityChoice = staticChoiceField("where_city", "Where are you located?", [
      ["ott", "Ottawa, Ontario, Canada"],
      ["tor", "Toronto, Canada"],
    ]);
    const countryChoice = staticChoiceField("where_country", "Where are you located?", [
      ["us", "United States"],
      ["ca", "Canada"],
    ]);

    expect(planFor(cityChoice, "Toronto, ON")).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["tor"] },
        origin: "profile",
      },
    });
    expect(planFor(countryChoice, "Toronto, ON")).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["ca"] },
        origin: "profile",
      },
    });
  });

  it("keeps non-open residence, state, status, address, and blank-location fields unresolved", () => {
    const unresolved = {
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    };
    const bayAreaBool: FormField = {
      key: "sf_bay_area_bool",
      label: "Are you located in the SF Bay Area?",
      kind: "boolean",
      required: true,
      source: "api",
      options: null,
    };
    const searchField = (key: string, label: string): FormField => ({
      key,
      label,
      kind: "single_choice",
      required: true,
      source: "api",
      options: { mode: "search" },
    });

    expect(planFor(bayAreaBool, "Toronto, ON")).toEqual(unresolved);
    expect(
      planFor(
        searchField("sf_bay_area_search", "Are you located in the SF Bay Area?"),
        "Toronto, ON",
      ),
    ).toEqual(unresolved);
    expect(
      planFor(
        searchField("state_reside", "Which state do you currently reside in?"),
        "Toronto, ON",
      ),
    ).toEqual(unresolved);
    expect(
      planFor(searchField("perm_resident", "Permanent resident status"), "Toronto, ON"),
    ).toEqual(unresolved);
    expect(planFor(searchField("home_address", "Home address"), "Toronto, ON")).toEqual(unresolved);
    expect(planFor(searchField("where_empty", "Where are you located?"), "")).toEqual(unresolved);
  });

  describe("posting-country residence and relocation questions", () => {
    const label =
      "Are you located in or willing to relocate to the country for which you are applying?";
    const unresolved = {
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    };
    const tailscaleStatic = staticChoiceField("question_9375958005", label, [
      ["25501183005", "Yes, I live in the country for which I am applying."],
      ["25501184005", "No, but I am willing to relocate."],
      ["25501185005", "No, and I am not willing to relocate."],
    ]);
    const canadaPosting = { location: "Remote (Canada)" };
    const canadian = profileWith({ location: "Toronto, ON", willingToRelocate: "unknown" });
    const usWilling = profileWith({ location: "San Francisco, CA", willingToRelocate: "yes" });
    const usUnwilling = profileWith({ location: "San Francisco, CA", willingToRelocate: "no" });
    const usUnknown = profileWith({ location: "San Francisco, CA", willingToRelocate: "unknown" });

    it("never emits a country name in search mode", () => {
      const tailscaleSearch: FormField = {
        key: "question_9375958005",
        label,
        kind: "single_choice",
        required: true,
        source: "page",
        options: { mode: "search" },
      };

      expect(
        planProfileAnswer(
          tailscaleSearch,
          profileWith({ location: "Toronto, ON", willingToRelocate: "no" }),
          canadaPosting,
        ),
      ).toEqual(unresolved);
      expect(planProfileAnswer(tailscaleSearch, usWilling, canadaPosting)).toEqual(unresolved);
    });

    it("selects the matching Tailscale 3-way residence or relocation option", () => {
      expect(planProfileAnswer(tailscaleStatic, canadian, canadaPosting)).toEqual({
        kind: "decided",
        answer: {
          status: "ready",
          value: { kind: "choice", optionIds: ["25501183005"] },
          origin: "profile",
        },
      });
      expect(planProfileAnswer(tailscaleStatic, usWilling, canadaPosting)).toEqual({
        kind: "decided",
        answer: {
          status: "ready",
          value: { kind: "choice", optionIds: ["25501184005"] },
          origin: "profile",
        },
      });
      expect(planProfileAnswer(tailscaleStatic, usUnwilling, canadaPosting)).toEqual({
        kind: "decided",
        answer: {
          status: "ready",
          value: { kind: "choice", optionIds: ["25501185005"] },
          origin: "profile",
        },
      });
      expect(planProfileAnswer(tailscaleStatic, usUnknown, canadaPosting)).toEqual(unresolved);
    });

    it("uses posting location unless the question refers to a prior selected country", () => {
      expect(
        planProfileAnswer(tailscaleStatic, usUnwilling, {
          location: "Remote (Canada)",
          priorCountries: [
            {
              region: "US",
              displayName: "United States",
              names: ["us", "united states"],
              demonyms: ["american"],
            },
          ],
        }),
      ).toEqual({
        kind: "decided",
        answer: {
          status: "ready",
          value: { kind: "choice", optionIds: ["25501185005"] },
          origin: "profile",
        },
      });

      const selectedAbove = staticChoiceField(
        "selected_above_relocate",
        "Are you located in or willing to relocate to the country you selected above?",
        [
          ["25501183005", "Yes, I live in the country for which I am applying."],
          ["25501184005", "No, but I am willing to relocate."],
          ["25501185005", "No, and I am not willing to relocate."],
        ],
      );
      expect(
        planProfileAnswer(selectedAbove, usWilling, {
          location: "Remote",
          priorCountries: [
            {
              region: "CA",
              displayName: "Canada",
              names: ["canada", "ca"],
              demonyms: ["canadian"],
            },
          ],
        }),
      ).toEqual({
        kind: "decided",
        answer: {
          status: "ready",
          value: { kind: "choice", optionIds: ["25501184005"] },
          origin: "profile",
        },
      });
    });

    it("stays unresolved when the posting lists no single country", () => {
      expect(planProfileAnswer(tailscaleStatic, canadian, { location: "Remote" })).toEqual(
        unresolved,
      );
      expect(
        planProfileAnswer(tailscaleStatic, canadian, {
          location: "San Francisco, CA; Toronto, ON",
        }),
      ).toEqual(unresolved);
    });

    it("resolves alternative 3-way, 2-way, and boolean relocation controls", () => {
      const altThreeWay = staticChoiceField("alt_relocate", label, [
        ["live", "Yes, I live there"],
        ["relocate", "Yes, I am willing to relocate"],
        ["no", "No"],
      ]);
      const twoWay = staticChoiceField("two_way_relocate", label, [
        ["y", "Yes"],
        ["n", "No"],
      ]);
      const boolField: FormField = {
        key: "bool_relocate",
        label,
        kind: "boolean",
        required: true,
        source: "api",
        options: null,
      };

      expect(planProfileAnswer(altThreeWay, canadian, canadaPosting)).toMatchObject({
        answer: { status: "ready", value: { kind: "choice", optionIds: ["live"] } },
      });
      expect(planProfileAnswer(altThreeWay, usWilling, canadaPosting)).toMatchObject({
        answer: { status: "ready", value: { kind: "choice", optionIds: ["relocate"] } },
      });
      expect(planProfileAnswer(altThreeWay, usUnwilling, canadaPosting)).toMatchObject({
        answer: { status: "ready", value: { kind: "choice", optionIds: ["no"] } },
      });
      expect(planProfileAnswer(altThreeWay, usUnknown, canadaPosting)).toEqual(unresolved);

      expect(planProfileAnswer(twoWay, canadian, canadaPosting)).toMatchObject({
        answer: { status: "ready", value: { kind: "choice", optionIds: ["y"] } },
      });
      expect(planProfileAnswer(twoWay, usWilling, canadaPosting)).toMatchObject({
        answer: { status: "ready", value: { kind: "choice", optionIds: ["y"] } },
      });
      expect(planProfileAnswer(twoWay, usUnwilling, canadaPosting)).toMatchObject({
        answer: { status: "ready", value: { kind: "choice", optionIds: ["n"] } },
      });
      expect(planProfileAnswer(twoWay, usUnknown, canadaPosting)).toEqual(unresolved);

      expect(planProfileAnswer(boolField, canadian, canadaPosting)).toMatchObject({
        answer: { status: "ready", value: { kind: "boolean", value: true } },
      });
      expect(planProfileAnswer(boolField, usWilling, canadaPosting)).toMatchObject({
        answer: { status: "ready", value: { kind: "boolean", value: true } },
      });
      expect(planProfileAnswer(boolField, usUnwilling, canadaPosting)).toMatchObject({
        answer: { status: "ready", value: { kind: "boolean", value: false } },
      });
      expect(planProfileAnswer(boolField, usUnknown, canadaPosting)).toEqual(unresolved);
    });
  });

  it("keeps polar non-country text questions unresolved and answers non-relocation posting-country residence questions safely", () => {
    const unresolved = {
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    };
    const nycText: FormField = {
      key: "nyc_reloc",
      label: "Are you based in NYC or open to relocation?",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    };
    expect(planFor(nycText, "Toronto, ON")).toEqual(unresolved);

    const postingCountryLabel =
      "Do you currently reside in the country where this position is located?";
    const postingCountryStatic = staticChoiceField("reside_posting_country", postingCountryLabel, [
      ["y", "Yes"],
      ["n", "No"],
    ]);
    const postingCountrySearch: FormField = {
      key: "reside_posting_country_search",
      label: postingCountryLabel,
      kind: "single_choice",
      required: true,
      source: "page",
      options: { mode: "search" },
    };
    const postingCountryText: FormField = {
      key: "reside_posting_country_text",
      label: postingCountryLabel,
      kind: "text",
      required: true,
      source: "page",
      options: null,
    };

    expect(
      planProfileAnswer(postingCountryStatic, profileWith({ location: "Toronto, ON" }), {
        location: "Remote (Canada)",
      }),
    ).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["y"] }, origin: "profile" },
    });
    expect(
      planProfileAnswer(postingCountryStatic, profileWith({ location: "San Francisco, CA" }), {
        location: "Remote (Canada)",
      }),
    ).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["n"] }, origin: "profile" },
    });
    expect(
      planProfileAnswer(postingCountrySearch, profileWith({ location: "Toronto, ON" }), {
        location: "Remote (Canada)",
      }),
    ).toEqual(unresolved);
    expect(
      planProfileAnswer(postingCountryText, profileWith({ location: "Toronto, ON" }), {
        location: "Remote (Canada)",
      }),
    ).toEqual(unresolved);
  });
});

describe("planProfileAnswer for passport and government ID fields", () => {
  it("routes passport country fields to AI draft while blocking passport numbers and SSNs", () => {
    const passportCountry: FormField = {
      key: "passport_country",
      label: "Passport Country",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    };
    const countryOfPassport: FormField = {
      key: "country_of_passport",
      label: "Country of Passport",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    };
    const passportNumber: FormField = {
      key: "passport_number",
      label: "Passport Number",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    };
    const barePassport: FormField = {
      key: "passport",
      label: "Passport",
      kind: "text",
      required: true,
      source: "api",
      options: null,
    };
    const ssn: FormField = {
      key: "ssn",
      label: "Social Security Number",
      kind: "text",
      required: false,
      source: "api",
      options: null,
    };

    expect(planFor(passportCountry, "Toronto, ON")).toEqual({ kind: "draft" });
    expect(planFor(countryOfPassport, "Toronto, ON")).toEqual({ kind: "draft" });
    expect(planFor(passportNumber, "Toronto, ON")).toMatchObject({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });
    expect(planFor(barePassport, "Toronto, ON")).toMatchObject({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });
    expect(planFor(ssn, "Toronto, ON")).toMatchObject({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });
  });
});

function profileWith(overrides: Partial<CandidateProfile>): CandidateProfile {
  return {
    location: "Toronto, ON",
    citizenship: "",
    workAuthorization: "unknown",
    authorizedCountries: [],
    unauthorizedCountries: [],
    sponsorshipNow: "unknown",
    sponsorshipLater: "unknown",
    demographics: {
      gender: "unset",
      ethnicity: "unset",
      hispanicLatino: "unset",
      veteranStatus: "unset",
      disabilityStatus: "unset",
      lgbtqStatus: "unset",
    },
    ...overrides,
  } as CandidateProfile;
}

function staticChoiceField(
  key: string,
  label: string,
  options: readonly [string, string][],
  required = true,
) {
  return {
    key,
    label,
    kind: "single_choice",
    required,
    source: "api",
    options: {
      mode: "static",
      options: options.map(([id, optionLabel]) => ({ id, label: optionLabel })),
    },
  } satisfies FormField;
}

describe("planProfileAnswer for citizenship and passport country", () => {
  const passportText: FormField = {
    key: "passport_country",
    label: "Passport Country",
    kind: "text",
    required: true,
    source: "api",
    options: null,
  };

  const passportChoice = staticChoiceField("passport_country_select", "Passport Issuing Country", [
    ["us", "United States"],
    ["ca", "Canada"],
    ["gb", "United Kingdom"],
  ]);

  const passportSearch: FormField = {
    key: "passport_country_search",
    label: "Country of Passport",
    kind: "single_choice",
    required: true,
    source: "api",
    options: { mode: "search" },
  };

  const citizenshipField: FormField = {
    key: "citizenship",
    label: "Country of Citizenship",
    kind: "text",
    required: true,
    source: "api",
    options: null,
  };

  const usCitizen = staticChoiceField("us_citizen", "Are you a US citizen?", [
    ["yes", "Yes"],
    ["no", "No"],
  ]);

  const canadianCitizen = staticChoiceField("ca_citizen", "Are you a Canadian citizen?", [
    ["yes", "Yes"],
    ["no", "No"],
  ]);

  it("answers passport country text, static choice, and search choice from citizenship", () => {
    const canadian = profileWith({ citizenship: "Canada" });

    expect(planProfileAnswer(passportText, canadian)).toEqual({
      kind: "decided",
      answer: { status: "ready", value: { kind: "text", text: "Canada" }, origin: "profile" },
    });
    expect(planProfileAnswer(passportChoice, canadian)).toEqual({
      kind: "decided",
      answer: { status: "ready", value: { kind: "choice", optionIds: ["ca"] }, origin: "profile" },
    });
    expect(planProfileAnswer(passportSearch, canadian)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "search_choice", query: "Canada", accept: ["Canada"] },
        origin: "profile",
      },
    });
    expect(planProfileAnswer(citizenshipField, canadian)).toEqual({
      kind: "decided",
      answer: { status: "ready", value: { kind: "text", text: "Canada" }, origin: "profile" },
    });
  });

  it("answers country-specific citizen Yes/No questions using citizenship", () => {
    const canadian = profileWith({ citizenship: "Canada" });

    expect(planProfileAnswer(usCitizen, canadian)).toMatchObject({
      kind: "decided",
      answer: { status: "ready", value: { kind: "choice", optionIds: ["no"] }, origin: "profile" },
    });
    expect(planProfileAnswer(canadianCitizen, canadian)).toMatchObject({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["yes"] },
        origin: "profile",
      },
    });
  });

  it("preserves PR 1 behavior when citizenship is empty", () => {
    const empty = profileWith({ citizenship: "" });

    expect(planProfileAnswer(passportText, empty)).toEqual({ kind: "draft" });
    expect(planProfileAnswer(usCitizen, empty)).toMatchObject({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });
    expect(planProfileAnswer(citizenshipField, empty)).toMatchObject({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });
  });
});

describe("planProfileAnswer for authorized and unauthorized countries", () => {
  const ukAuth = staticChoiceField("uk_auth", "Are you authorized to work in the United Kingdom?", [
    ["yes", "Yes"],
    ["no", "No"],
  ]);
  const caAuth = staticChoiceField("ca_auth", "Are you authorized to work in Canada?", [
    ["yes", "Yes"],
    ["no", "No"],
  ]);
  const deAuth = staticChoiceField("de_auth", "Are you authorized to work in Germany?", [
    ["yes", "Yes"],
    ["no", "No"],
  ]);

  it("answers No for explicitly unauthorized countries and leaves unlisted countries unresolved", () => {
    const profile = profileWith({
      authorizedCountries: ["Canada"],
      unauthorizedCountries: ["United Kingdom"],
    });

    expect(planProfileAnswer(caAuth, profile)).toMatchObject({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["yes"] },
        origin: "profile",
      },
    });
    expect(planProfileAnswer(ukAuth, profile)).toMatchObject({
      kind: "decided",
      answer: { status: "ready", value: { kind: "choice", optionIds: ["no"] }, origin: "profile" },
    });
    expect(planProfileAnswer(deAuth, profile)).toMatchObject({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });
  });

  it("answers country-relative work authorization from posting location, prior country, or yes/no default", () => {
    const thatCountryBool: FormField = {
      key: "work_auth_bool",
      label: "Do you have work authorization to work in that country?",
      kind: "boolean",
      required: true,
      source: "api",
      options: null,
    };
    const profile = profileWith({
      workAuthorization: "yes",
      authorizedCountries: ["United States", "Canada"],
      unauthorizedCountries: ["United Kingdom"],
    });

    expect(
      planProfileAnswer(thatCountryBool, profile, { location: "San Francisco" }),
    ).toMatchObject({
      kind: "decided",
      answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "profile" },
    });
    expect(planProfileAnswer(thatCountryBool, profile, { location: "London, UK" })).toMatchObject({
      kind: "decided",
      answer: { status: "ready", value: { kind: "boolean", value: false }, origin: "profile" },
    });
    expect(planProfileAnswer(thatCountryBool, profile, { location: "Berlin" })).toMatchObject({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });
    expect(planProfileAnswer(thatCountryBool, profile, { location: "Remote" })).toMatchObject({
      kind: "decided",
      answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "profile" },
    });

    const previousResp = staticChoiceField(
      "prev_auth",
      "Are you authorized to work in the location(s) you selected in your previous response?",
      [
        ["yes", "Yes"],
        ["no", "No"],
      ],
    );
    expect(
      planProfileAnswer(previousResp, profile, { location: "San Francisco", priorCountries: [] }),
    ).toMatchObject({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });
    expect(
      planProfileAnswer(previousResp, profile, {
        location: "Berlin",
        priorCountries: [
          { region: "CA", displayName: "Canada", names: ["canada", "ca"], demonyms: ["canadian"] },
        ],
      }),
    ).toMatchObject({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["yes"] },
        origin: "profile",
      },
    });
  });

  it("prefers authorizedCountries if a country appears in both lists", () => {
    const profile = profileWith({
      authorizedCountries: ["United Kingdom"],
      unauthorizedCountries: ["United Kingdom"],
    });

    expect(planProfileAnswer(ukAuth, profile)).toMatchObject({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["yes"] },
        origin: "profile",
      },
    });
  });

  it("treats identity and authorization to work verification questions as sensitive work authorization", () => {
    const verificationAuth = staticChoiceField(
      "question_35781725003",
      "Can you provide verification of both your identity and authorization to work in the United States, to the extent required by law?",
      [
        ["1", "Yes"],
        ["0", "No"],
      ],
    );

    expect(isSensitiveField(verificationAuth)).toBe(true);
    expect(
      planProfileAnswer(verificationAuth, profileWith({ authorizedCountries: ["United States"] })),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["1"] },
        origin: "profile",
      },
    });
    expect(
      planProfileAnswer(
        verificationAuth,
        profileWith({ unauthorizedCountries: ["United States"] }),
      ),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["0"] },
        origin: "profile",
      },
    });
    expect(
      planProfileAnswer(
        verificationAuth,
        profileWith({ authorizedCountries: ["Canada"], unauthorizedCountries: [] }),
      ),
    ).toEqual({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });
  });
});

describe("planProfileAnswer for EEO / demographics", () => {
  const genderField = staticChoiceField("gender", "Gender", [
    ["m", "Male"],
    ["f", "Female"],
    ["nb", "Non-binary"],
    ["d", "Decline to self-identify"],
  ]);

  const granularEthnicity = staticChoiceField("ethnicity_granular", "Race / Ethnicity", [
    ["ea", "East Asian"],
    ["sa", "South Asian"],
    ["sea", "Southeast Asian"],
    ["w", "White"],
    ["d", "I don't wish to answer"],
  ]);

  const broadUsEthnicity = staticChoiceField("ethnicity_broad", "Race / Ethnicity", [
    ["a", "Asian (Not Hispanic or Latino)"],
    ["b", "Black or African American (Not Hispanic or Latino)"],
    ["h", "Hispanic or Latino"],
    ["w", "White (Not Hispanic or Latino)"],
    ["two", "Two or More Races (Not Hispanic or Latino)"],
    ["d", "Decline to Self-Identify"],
  ]);

  const hispanicYesNo = staticChoiceField("hispanic_yn", "Are you Hispanic/Latino?", [
    ["y", "Yes"],
    ["n", "No"],
    ["d", "Decline to self-identify"],
  ]);

  const veteranGreenhouse = staticChoiceField("veteran_status", "Veteran Status", [
    ["yes", "I identify as one or more of the classifications of a protected veteran"],
    ["no", "I am not a protected veteran"],
    ["d", "I don't wish to answer"],
  ]);

  const disabilityAshby = staticChoiceField("disability_status", "Disability Status", [
    ["yes", "Yes, I have a disability (or previously had a disability)"],
    ["no", "No, I don't have a disability"],
    ["d", "I do not want to answer"],
  ]);

  const lgbtqChoice = staticChoiceField("lgbtq", "Do you identify as LGBTQ+?", [
    ["yes", "Yes"],
    ["no", "No"],
    ["d", "Prefer not to say"],
  ]);

  const sexualOrientationChoice = staticChoiceField("sexual_orientation", "Sexual Orientation", [
    ["straight", "Heterosexual / Straight"],
    ["gay", "Gay or Lesbian"],
    ["bi", "Bisexual"],
    ["d", "Prefer not to say"],
  ]);

  it("matches gender options and respects unset/decline fallback", () => {
    expect(
      planProfileAnswer(
        genderField,
        profileWith({
          demographics: {
            gender: "male",
            ethnicity: "unset",
            hispanicLatino: "unset",
            veteranStatus: "unset",
            disabilityStatus: "unset",
            lgbtqStatus: "unset",
          },
        }),
      ),
    ).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["m"] }, origin: "profile" },
    });

    expect(
      planProfileAnswer(
        genderField,
        profileWith({
          demographics: {
            gender: "non_binary",
            ethnicity: "unset",
            hispanicLatino: "unset",
            veteranStatus: "unset",
            disabilityStatus: "unset",
            lgbtqStatus: "unset",
          },
        }),
      ),
    ).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["nb"] }, origin: "profile" },
    });

    expect(planProfileAnswer(genderField, profileWith({}))).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["d"] }, origin: "profile" },
    });

    expect(
      planProfileAnswer(
        genderField,
        profileWith({
          demographics: {
            gender: "decline",
            ethnicity: "unset",
            hispanicLatino: "unset",
            veteranStatus: "unset",
            disabilityStatus: "unset",
            lgbtqStatus: "unset",
          },
        }),
      ),
    ).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["d"] }, origin: "profile" },
    });
  });

  it("matches granular South Asian and falls back to broad US EEO Asian", () => {
    const southAsian = profileWith({
      demographics: {
        gender: "unset",
        ethnicity: "south_asian",
        hispanicLatino: "no",
        veteranStatus: "unset",
        disabilityStatus: "unset",
        lgbtqStatus: "unset",
      },
    });

    expect(planProfileAnswer(granularEthnicity, southAsian)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["sa"] }, origin: "profile" },
    });
    expect(planProfileAnswer(broadUsEthnicity, southAsian)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["a"] }, origin: "profile" },
    });
  });

  it("answers dedicated Hispanic/Latino fields from demographics.hispanicLatino across static, search, and combined controls", () => {
    const hispanic = profileWith({
      demographics: {
        gender: "unset",
        ethnicity: "unset",
        hispanicLatino: "yes",
        veteranStatus: "unset",
        disabilityStatus: "unset",
        lgbtqStatus: "unset",
      },
    });
    const nonHispanicSouthAsian = profileWith({
      demographics: {
        gender: "unset",
        ethnicity: "south_asian",
        hispanicLatino: "no",
        veteranStatus: "unset",
        disabilityStatus: "unset",
        lgbtqStatus: "unset",
      },
    });
    const hispanicSearch: FormField = {
      key: "hispanic_ethnicity",
      label: "Are you Hispanic/Latino?",
      kind: "single_choice",
      required: false,
      source: "api",
      options: { mode: "search" },
    };
    const hispanicDescriptive = staticChoiceField("hispanic_desc", "Hispanic or Latino", [
      ["h", "Hispanic or Latino"],
      ["nh", "Not Hispanic or Latino"],
      ["d", "Decline to self-identify"],
    ]);

    expect(planProfileAnswer(broadUsEthnicity, hispanic)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["h"] }, origin: "profile" },
    });
    expect(planProfileAnswer(hispanicYesNo, hispanic)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["y"] }, origin: "profile" },
    });
    expect(planProfileAnswer(hispanicYesNo, nonHispanicSouthAsian)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["n"] }, origin: "profile" },
    });
    expect(planProfileAnswer(hispanicDescriptive, nonHispanicSouthAsian)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["nh"] }, origin: "profile" },
    });
    expect(planProfileAnswer(hispanicSearch, nonHispanicSouthAsian)).toMatchObject({
      answer: {
        status: "ready",
        value: {
          kind: "search_choice",
          query: "No",
          accept: ["No", "Not Hispanic or Latino"],
        },
        origin: "profile",
      },
    });
    expect(planProfileAnswer(hispanicYesNo, profileWith({}))).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["d"] }, origin: "profile" },
    });
  });

  it("matches veteran, disability, and LGBTQ+ options including Greenhouse/Ashby phrasings and boolean controls", () => {
    const allNo = profileWith({
      demographics: {
        gender: "female",
        ethnicity: "white",
        hispanicLatino: "no",
        veteranStatus: "no",
        disabilityStatus: "no",
        lgbtqStatus: "no",
      },
    });
    const allYes = profileWith({
      demographics: {
        gender: "male",
        ethnicity: "hispanic_latino",
        hispanicLatino: "yes",
        veteranStatus: "yes",
        disabilityStatus: "yes",
        lgbtqStatus: "yes",
      },
    });

    expect(planProfileAnswer(veteranGreenhouse, allNo)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["no"] }, origin: "profile" },
    });
    expect(planProfileAnswer(veteranGreenhouse, allYes)).toMatchObject({
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["yes"] },
        origin: "profile",
      },
    });
    expect(planProfileAnswer(disabilityAshby, allNo)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["no"] }, origin: "profile" },
    });
    expect(planProfileAnswer(disabilityAshby, allYes)).toMatchObject({
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["yes"] },
        origin: "profile",
      },
    });
    expect(planProfileAnswer(lgbtqChoice, allYes)).toMatchObject({
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["yes"] },
        origin: "profile",
      },
    });
    expect(planProfileAnswer(lgbtqChoice, allNo)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["no"] }, origin: "profile" },
    });
    expect(planProfileAnswer(sexualOrientationChoice, allNo)).toMatchObject({
      answer: {
        status: "ready",
        value: { kind: "choice", optionIds: ["straight"] },
        origin: "profile",
      },
    });

    const boolVeteran: FormField = {
      key: "veteran_bool",
      label: "Are you a protected veteran?",
      kind: "boolean",
      required: false,
      source: "api",
      options: null,
    };
    const boolHispanic: FormField = {
      key: "hispanic_bool",
      label: "Are you Hispanic or Latino?",
      kind: "boolean",
      required: false,
      source: "api",
      options: null,
    };

    expect(planProfileAnswer(boolVeteran, allYes)).toMatchObject({
      answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "profile" },
    });
    expect(planProfileAnswer(boolVeteran, allNo)).toMatchObject({
      answer: { status: "ready", value: { kind: "boolean", value: false }, origin: "profile" },
    });
    expect(planProfileAnswer(boolHispanic, allYes)).toMatchObject({
      answer: { status: "ready", value: { kind: "boolean", value: true }, origin: "profile" },
    });
    expect(planProfileAnswer(boolHispanic, allNo)).toMatchObject({
      answer: { status: "ready", value: { kind: "boolean", value: false }, origin: "profile" },
    });
  });

  it("falls back to Decline when a concrete preference has no matching option", () => {
    const noNonBinary = staticChoiceField("gender_binary", "Gender", [
      ["m", "Male"],
      ["f", "Female"],
      ["d", "Decline to self-identify"],
    ]);
    const nb = profileWith({
      demographics: {
        gender: "non_binary",
        ethnicity: "unset",
        hispanicLatino: "unset",
        veteranStatus: "unset",
        disabilityStatus: "unset",
        lgbtqStatus: "unset",
      },
    });

    expect(planProfileAnswer(noNonBinary, nb)).toMatchObject({
      answer: { status: "ready", value: { kind: "choice", optionIds: ["d"] }, origin: "profile" },
    });
  });
});

describe("consent and contact preferences", () => {
  const profile = profileWith({});
  const checkbox: FormField = {
    key: "consent",
    label: "Consent",
    kind: "boolean",
    source: "page",
    options: null,
    required: false,
  };
  const choice = (label: string) =>
    staticChoiceField("question", label, [
      ["y", "Yes"],
      ["n", "No"],
    ]);
  it.each([
    "I have read the privacy policy",
    "I acknowledge the candidate privacy notice",
    "I consent to GDPR data processing",
    "Do you agree to the processing of your personal data?",
    "I agree to the terms of service",
    "I certify that the information provided is true and accurate",
    "I acknowledge the use of AI in hiring",
    "I understand the automated screening notice",
    "I agree to receive SMS recruiting updates",
    "I consent to recruitment communications",
    "I authorize a background check",
    "By checking this box, I consent to Block collecting, storing, and processing my responses to the demographic data surveys above.",
  ])("accepts %s", (label) => {
    expect(planProfileAnswer({ ...checkbox, label }, profile)).toMatchObject({
      answer: { origin: "profile", status: "ready", value: { kind: "boolean", value: true } },
    });
    expect(planProfileAnswer(choice(label), profile)).toMatchObject({
      answer: { value: { kind: "choice", optionIds: ["y"] } },
    });
  });
  it.each([
    "marketing SMS",
    "promotional emails",
    "newsletters",
    "talent community",
    "talent network",
    "future job alerts",
    "sharing with third parties",
  ])("rejects %s even alongside privacy consent", (optIn) => {
    const label = `I agree to the privacy policy and ${optIn}`;
    expect(planProfileAnswer({ ...checkbox, label }, profile)).toMatchObject({
      answer: { value: { kind: "boolean", value: false } },
    });
    expect(planProfileAnswer(choice(label), profile)).toMatchObject({
      answer: { value: { kind: "choice", optionIds: ["n"] } },
    });
  });
  it("leaves work experience and background history questions to drafting", () => {
    expect(planProfileAnswer(choice("Have you worked in marketing?"), profile)).toEqual({
      kind: "draft",
    });
    expect(planProfileAnswer(choice("Have you failed a background check?"), profile)).toEqual({
      kind: "draft",
    });
  });
});

describe("salary and private identifiers", () => {
  const salary: FormField = {
    key: "q",
    label: "Desired salary",
    kind: "text",
    source: "page",
    options: null,
    required: true,
  };
  it.each([
    ["$150,000 - $190,000", "Salary $100k–$120k", "170000"],
    ["$160k–$200k", "", "180000"],
    ["150,000 to 180,000", "", "165000"],
    [null, "Serving 80,000 to 120,000 users. Annual base pay $150k to $180k.", "165000"],
    [null, "3-5 years. Annual compensation USD 150000 to 190000 plus stock.", "170000"],
    ["Competitive", "Range: $150,000.00 – $190,001.00 per year", "170001"],
    [null, "2025-2026, $50–$65/hour", "Negotiable"],
  ])("uses %s then %s", (salaryRange, description, text) => {
    expect(planProfileAnswer(salary, profileWith({}), { salaryRange, description })).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "text", text } },
    });
  });
  it("uses a profile minimum and leaves numeric or unmatched choices to the model without a number", () => {
    const minimum = profileWith({
      discoveryRules: { minSalaryUsd: 145000 } as CandidateProfile["discoveryRules"],
    });
    expect(planProfileAnswer(salary, minimum)).toMatchObject({
      answer: { value: { text: "145000" } },
    });
    expect(
      planProfileAnswer({ ...salary, label: "Salary (numbers only)" }, profileWith({})),
    ).toEqual({ kind: "draft" });
    expect(
      planProfileAnswer(
        staticChoiceField("salary", "Expected salary", [["a", "100k-200k"]]),
        profileWith({}),
      ),
    ).toEqual({ kind: "draft" });
  });
  it.each([
    "SSN",
    "SIN",
    "Tax ID",
    "Driver’s license number",
    "Passport number",
    "DOB",
    "Date of birth",
  ])("keeps %s private", (label) => {
    expect(planProfileAnswer({ ...salary, label }, profileWith({}))).toEqual({
      kind: "decided",
      answer: { status: "unresolved", origin: null, value: null },
    });
  });
});

describe("profile location choices", () => {
  it("matches a unique location variant and refuses conflicting cities", () => {
    const field = staticChoiceField("place", "City of residence", [
      ["ott", "Ottawa, Ontario, Canada"],
      ["tor", "Toronto, Canada"],
    ]);
    expect(planFor(field, "Toronto, ON")).toMatchObject({
      answer: { value: { kind: "choice", optionIds: ["tor"] } },
    });
    expect(planFor(field, "Vancouver, BC")).toMatchObject({
      answer: { status: "unresolved", value: null },
    });
  });
  it("searches a country picker using the country alone", () => {
    expect(planFor({ ...SEARCH_LOCATION, label: "Country" }, "Toronto, ON")).toMatchObject({
      answer: { value: { kind: "search_choice", query: "Canada", accept: ["Canada"] } },
    });
  });
});

describe("profile facts on generic forms", () => {
  const profile = profileWith({
    address: {
      line1: "12 Oak St",
      line2: "",
      city: "Ottawa",
      region: "Ontario",
      country: "Canada",
      postalCode: "K1A 0B1",
      county: "",
    },
    conflictOfInterest: "no",
    website: "https://alex.example",
    linkedin: "https://linkedin.com/in/alex",
    github: "https://github.com/alex",
    demographics: {
      ...profileWith({}).demographics,
      ethnicity: "south_asian",
      veteranStatus: "no",
    },
  });
  const text = (label: string): FormField => ({
    key: "q",
    label,
    kind: "text",
    required: true,
    source: "page",
    options: null,
  });

  it.each([
    ["Address Line 1", "12 Oak St", ["12 Oak St"]],
    ["ZIP Code", "K1A 0B1", ["K1A 0B1, Ottawa, ON", "K1A 0B1"]],
    ["City", "Ottawa", ["Ottawa, ON, Canada", "Ottawa, ON", "Ottawa"]],
    ["Province", "Ontario", ["Ontario", "ON"]],
  ])("uses the recorded %s for text and search controls", (label, value, accept) => {
    expect(planProfileAnswer(text(label), profile)).toMatchObject({
      answer: { origin: "profile", value: { text: value } },
    });
    expect(planProfileAnswer({ ...SEARCH_LOCATION, label }, profile)).toMatchObject({
      answer: { value: { kind: "search_choice", query: value, accept } },
    });
  });

  it.each(["ZIP Code", "Address Line 1", "County", "State / Province", "Postal Code"])(
    "never guesses a missing %s",
    (label) => {
      expect(planProfileAnswer({ ...SEARCH_LOCATION, label }, profileWith({}))).toMatchObject({
        answer: { status: "unresolved" },
      });
    },
  );

  it.each([
    "Postal/Zip Code",
    "Postal or Zip Code",
    "ZIP or Postal Code",
    "Postal/Zip Code (Optional)",
  ])("resolves %s from profile and keeps missing values out of drafting", (label) => {
    const requiredField = text(label);
    const optionalField: FormField = { ...requiredField, required: false };

    expect(planProfileAnswer(requiredField, profile)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "text", text: "K1A 0B1" } },
    });
    expect(planProfileAnswer(optionalField, profile)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "text", text: "K1A 0B1" } },
    });
    expect(planProfileAnswer(requiredField, profileWith({}))).toEqual({
      kind: "decided",
      answer: { status: "unresolved", origin: null, value: null },
    });
    expect(planProfileAnswer(optionalField, profileWith({}))).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });
  });

  it("resolves Address Line 2 (Optional) from profile or leaves it blank without drafting", () => {
    const field: FormField = { ...text("Address Line 2 (Optional)"), required: false };
    if (!profile.address) throw new Error("Expected a profile address");
    const withLine2 = { ...profile, address: { ...profile.address, line2: "Apt 4B" } };

    expect(planProfileAnswer(field, withLine2)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "text", text: "Apt 4B" } },
    });
    expect(planProfileAnswer(field, profile)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });
  });

  it("marks Postal/Zip Code and Address Line 2 (Optional) as sensitive but not non-address labels", () => {
    expect(isSensitiveField(text("Postal/Zip Code"))).toBe(true);
    expect(isSensitiveField({ ...text("Address Line 2 (Optional)"), required: false })).toBe(true);
    for (const label of ["Post", "Postal", "Zip file"]) {
      expect(isSensitiveField(text(label))).toBe(false);
    }
  });

  it.each([
    ["Canada", "M"],
    ["US", "1234"],
  ])("leaves an incomplete %s postal code for review", (country, postalCode) => {
    if (!profile.address) throw new Error("Expected a profile address");
    const address = { ...profile.address, country, postalCode };
    expect(planProfileAnswer(text("ZIP Code"), { ...profile, address })).toMatchObject({
      answer: { status: "unresolved" },
    });
  });

  it("uses an equivalent region abbreviation from a static dropdown", () => {
    expect(
      planProfileAnswer(
        staticChoiceField("state", "State", [
          ["1", "ON"],
          ["2", "BC"],
        ]),
        profile,
      ),
    ).toMatchObject({ answer: { value: { optionIds: ["1"] } } });
  });

  it("assigns generic links in order and skips duplicate sites", () => {
    for (const [i, url] of [
      profile.website,
      "https://www.linkedin.com/in/alex",
      profile.github,
    ].entries()) {
      expect(planProfileAnswer(text(`Link ${i + 1}`), profile)).toMatchObject({
        answer: { origin: "profile", value: { text: url } },
      });
    }
    expect(
      planProfileAnswer(text("Link 2"), { ...profile, website: profile.linkedin }),
    ).toMatchObject({ answer: { value: { text: profile.github } } });
  });

  it("requires an explicit answer before denying conflicts and leaves descriptions for review", () => {
    const field: FormField = {
      ...text("Please share any potential conflicts of interest or outside activities"),
      kind: "textarea",
      options: null,
    };
    expect(planProfileAnswer(field, profile)).toMatchObject({
      answer: { origin: "profile", value: { text: "No" } },
    });
    for (const conflictOfInterest of ["yes", "unknown"] as const) {
      expect(planProfileAnswer(field, { ...profile, conflictOfInterest })).toMatchObject({
        answer: { status: "unresolved" },
      });
    }
    expect(
      planProfileAnswer(
        {
          ...text("I confirm that I have no conflicts of interest"),
          kind: "boolean",
          options: null,
        },
        profile,
      ),
    ).toMatchObject({ answer: { status: "unresolved" } });
    expect(
      planProfileAnswer(text("Tell us how you resolved a conflict with a teammate"), profile),
    ).toEqual({ kind: "draft" });
  });

  it("keeps standalone race controls out of drafting and uses grouped options for self-identification", () => {
    for (const label of [
      "American Indian or Alaska Native",
      "Asian",
      "Black or African American",
      "Native Hawaiian or Pacific Islander",
      "White",
    ]) {
      expect(
        planProfileAnswer(
          { ...text(label), kind: "boolean", options: null, required: false },
          profileWith({}),
        ),
      ).toMatchObject({ answer: { origin: "profile", value: null } });
    }
    const field = staticChoiceField("group", "Ethnicity", [
      ["1", "White"],
      ["2", "Asian"],
    ]);
    expect(planProfileAnswer({ ...field, kind: "multi_choice" }, profile)).toMatchObject({
      answer: { value: { optionIds: ["2"] } },
    });
    expect(
      planProfileAnswer(
        staticChoiceField("v", "Veteran Status", [
          ["1", "Protected Veteran"],
          ["2", "Not a Protected Veteran"],
        ]),
        profile,
      ),
    ).toMatchObject({ answer: { value: { optionIds: ["2"] } } });
  });
});

describe("deterministic contact, link, resume, experience, and survey rules", () => {
  const resumeDoc = {
    header: {
      name: "Alex Rivera",
      email: "alex@example.com",
      phone: "416-555-0199",
      linkedin: "linkedin.com/in/alex-resume",
      github: "github.com/alex-resume",
      website: "alex.dev",
    },
    experience: [
      {
        id: "exp-1",
        company: "Acme Robotics Inc.",
        location: "Toronto, ON",
        roles: [
          {
            id: "role-1",
            title: "Senior Software Engineer",
            dates: "Mar 2022 - Present",
            bullets: [{ id: "b1", text: "Built distributed fleet systems." }],
          },
        ],
      },
    ],
    projects: [],
    education: [
      {
        id: "edu-1",
        school: "University of Waterloo",
        degree: "B.ASc. Computer Engineering",
        location: "Waterloo, ON",
        dates: "2016 - 2021",
        gpa: "3.9/4.0",
      },
    ],
    skills: [{ id: "sk-1", category: "Languages", items: ["TypeScript", "Go"] }],
  };

  const richProfile = profileWith({
    fullName: "Alex Rivera",
    email: "alex@example.com",
    phone: "+1 (416) 555-0199 ext 42",
    location: "Toronto, ON",
    linkedin: "https://linkedin.com/in/alex",
    github: "https://github.com/alex",
    twitter: "https://x.com/alex",
    website: "https://alex.dev",
    yearsExperience: 6,
    noticePeriod: "2 weeks",
  });

  const text = (label: string, required = false, key = "q"): FormField => ({
    key,
    label,
    kind: "text",
    required,
    source: "page",
    options: null,
  });

  it("resolves phone numbers, formats, device type, country code, and extension deterministically", () => {
    const phoneField: FormField = {
      key: "phone",
      label: "Mobile Phone Number",
      kind: "phone",
      required: true,
      source: "page",
      options: null,
    };
    expect(planProfileAnswer(phoneField, richProfile)).toMatchObject({
      kind: "decided",
      answer: {
        origin: "profile",
        value: { kind: "phone", e164: "+14165550199", region: "CA" },
      },
    });
    expect(planProfileAnswer(text("Primary Telephone", true), richProfile)).toMatchObject({
      kind: "decided",
      answer: { origin: "profile", value: { kind: "text", text: "+14165550199" } },
    });
    expect(
      planProfileAnswer(text("Contact Number", true), profileWith({ phone: "" }), { resumeDoc }),
    ).toMatchObject({
      kind: "decided",
      answer: { origin: "profile", value: { kind: "text", text: "+14165550199" } },
    });
    expect(
      planProfileAnswer(
        staticChoiceField("dev", "Phone Device Type", [
          ["home", "Home"],
          ["mob", "Mobile"],
        ]),
        richProfile,
      ),
    ).toMatchObject({
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["mob"] } },
    });
    expect(
      planProfileAnswer(
        staticChoiceField("code", "Country Phone Code", [
          ["us", "United States (+1)"],
          ["ca", "Canada (+1)"],
        ]),
        richProfile,
      ),
    ).toMatchObject({
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["ca"] } },
    });
    expect(
      planProfileAnswer(
        {
          key: "spl-form-element_12",
          label: "Country code",
          kind: "single_choice",
          required: false,
          source: "page",
          options: { mode: "search" },
        },
        richProfile,
      ),
    ).toMatchObject({
      answer: {
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "Canada (+1)",
          accept: ["Canada (+1)", "Canada", "+1"],
        },
      },
    });
    expect(planProfileAnswer(text("Confirm your email", true), richProfile)).toMatchObject({
      kind: "decided",
      answer: { origin: "profile", value: { kind: "text", text: "alex@example.com" } },
    });
    expect(planProfileAnswer(text("Phone Extension", false), richProfile)).toMatchObject({
      answer: { status: "ready", origin: "profile", value: null },
    });
  });

  it("resolves social, portfolio, other links, and optional unknown social sites without AI", () => {
    expect(planProfileAnswer(text("LinkedIn URL"), richProfile)).toMatchObject({
      answer: { origin: "profile", value: { text: "https://www.linkedin.com/in/alex" } },
    });
    expect(
      planProfileAnswer(text("Where can we find samples of your code?"), richProfile),
    ).toMatchObject({
      answer: { origin: "profile", value: { text: "https://github.com/alex" } },
    });
    expect(planProfileAnswer(text("X / Twitter Profile"), richProfile)).toMatchObject({
      answer: { origin: "profile", value: { text: "https://x.com/alex" } },
    });
    expect(planProfileAnswer(text("Portfolio / Personal Website"), richProfile)).toMatchObject({
      answer: { origin: "profile", value: { text: "https://alex.dev" } },
    });

    const usedLinks = new Set(["https://linkedin.com/in/alex", "https://alex.dev"]);
    expect(planProfileAnswer(text("Other Links"), richProfile, { usedLinks })).toMatchObject({
      answer: { origin: "profile", value: { text: "https://github.com/alex" } },
    });
    const allUsed = new Set([
      "https://linkedin.com/in/alex",
      "https://alex.dev",
      "https://github.com/alex",
      "https://x.com/alex",
    ]);
    expect(
      planProfileAnswer(text("Other Website", false), richProfile, { usedLinks: allUsed }),
    ).toMatchObject({
      answer: { status: "ready", origin: "profile", value: null },
    });
    expect(planProfileAnswer(text("Dribbble Profile", false), richProfile)).toMatchObject({
      answer: { status: "ready", origin: "profile", value: null },
    });
    expect(planProfileAnswer(text("GitHub Profile"), profileWith({}), { resumeDoc })).toMatchObject(
      {
        answer: { origin: "profile", value: { text: "https://github.com/alex-resume" } },
      },
    );
  });

  it("answers employer history, dates, and prior-worker checks from the resume", () => {
    expect(planProfileAnswer(text("Current Company"), richProfile, { resumeDoc })).toMatchObject({
      answer: { origin: "profile", value: { text: "Acme Robotics Inc." } },
    });
    expect(
      planProfileAnswer(text("Most Recent Job Title"), richProfile, { resumeDoc }),
    ).toMatchObject({
      answer: { origin: "profile", value: { text: "Senior Software Engineer" } },
    });
    expect(planProfileAnswer(text("Start Date Month"), richProfile, { resumeDoc })).toMatchObject({
      answer: { origin: "profile", value: { text: "March" } },
    });
    expect(planProfileAnswer(text("Start Date Year"), richProfile, { resumeDoc })).toMatchObject({
      answer: { origin: "profile", value: { text: "2022" } },
    });
    expect(
      planProfileAnswer(text("End Date Year", false), richProfile, { resumeDoc }),
    ).toMatchObject({
      answer: { status: "ready", origin: "profile", value: null },
    });
    expect(
      planProfileAnswer(
        {
          key: "cur",
          label: "I currently work here",
          kind: "boolean",
          required: false,
          source: "page",
          options: null,
        },
        richProfile,
        { resumeDoc },
      ),
    ).toMatchObject({
      answer: { origin: "profile", value: { kind: "boolean", value: true } },
    });

    const priorWorker = staticChoiceField(
      "candidateIsPreviousWorker",
      "Have you previously worked for Acme Robotics?",
      [
        ["y", "Yes"],
        ["n", "No"],
      ],
    );
    expect(
      planProfileAnswer(priorWorker, richProfile, { company: "Acme Robotics", resumeDoc }),
    ).toMatchObject({
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["y"] } },
    });
    expect(
      planProfileAnswer(
        staticChoiceField("worked", "Have you previously worked for Linear?", [
          ["y", "Yes"],
          ["n", "No"],
        ]),
        richProfile,
        { company: "Linear", resumeDoc },
      ),
    ).toMatchObject({
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["n"] } },
    });
  });

  it("answers general years of experience, agreements, diversity age brackets, and source fields", () => {
    expect(planProfileAnswer(text("Total Years of Experience", true), richProfile)).toMatchObject({
      answer: { origin: "profile", value: { text: "6" } },
    });
    expect(
      planProfileAnswer(
        staticChoiceField("yoe", "How many years of relevant experience do you have?", [
          ["a", "0-2 years"],
          ["b", "3-5 years"],
          ["c", "5-7 years"],
          ["d", "8+ years"],
        ]),
        richProfile,
      ),
    ).toMatchObject({
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["c"] } },
    });
    expect(
      planProfileAnswer(text("Years of experience with Kubernetes", true), richProfile),
    ).toEqual({
      kind: "draft",
    });

    expect(
      planProfileAnswer(
        staticChoiceField("arb", "Applicant Arbitration Agreement Acknowledgement", [
          ["agree", "I agree to the Arbitration Agreement"],
          ["disagree", "I disagree"],
        ]),
        richProfile,
      ),
    ).toMatchObject({
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["agree"] } },
    });

    const ageSurvey = staticChoiceField(
      "age",
      "What is your current age?",
      [
        ["1", "18-24"],
        ["2", "25-34"],
        ["3", "35-44"],
        ["d", "I prefer not to answer"],
      ],
      false,
    );
    expect(planProfileAnswer(ageSurvey, richProfile)).toMatchObject({
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["d"] } },
    });

    expect(
      planProfileAnswer(
        staticChoiceField("hear", "How did you hear about us?", [
          ["li", "LinkedIn"],
          ["other", "Other"],
        ]),
        richProfile,
      ),
    ).toMatchObject({
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["li"] } },
    });
    expect(
      planProfileAnswer(
        {
          key: "heard",
          label: "Please let us know where you heard about this job opening?",
          kind: "single_choice",
          required: true,
          source: "page",
          options: { mode: "search" },
        },
        richProfile,
      ),
    ).toMatchObject({
      answer: { origin: "profile", value: { kind: "search_choice", query: "LinkedIn" } },
    });
    expect(planProfileAnswer(text("If referred, employee name", false), richProfile)).toMatchObject(
      {
        answer: { status: "ready", origin: "profile", value: null },
      },
    );
    expect(
      planProfileAnswer(text("When can you start a new role?", true), richProfile),
    ).toMatchObject({
      answer: { origin: "profile", value: { text: "2 weeks" } },
    });
  });
});

describe("Workday deterministic profile rules", () => {
  const resumeDoc = {
    header: {
      name: "Ada Lovelace",
      email: "ada@example.com",
      phone: "647-512-8096",
      linkedin: "https://linkedin.com/in/adalovelace",
      github: "https://github.com/adalovelace",
      website: "https://ada.dev",
    },
    experience: [
      {
        id: "exp-1",
        company: "Shopify",
        location: "Toronto, ON",
        roles: [
          {
            id: "role-1",
            title: "Software Engineer II",
            dates: "Sep 2025 - Nov 2026",
            bullets: [{ id: "b1", text: "Built APIs." }],
          },
          {
            id: "role-2",
            title: "Software Engineering Intern",
            dates: "May 2025 - Sep 2025",
            bullets: [{ id: "b2", text: "Built release workflows." }],
          },
        ],
      },
    ],
    projects: [],
    education: [
      {
        id: "edu-1",
        school: "McMaster University",
        degree: "Bachelor of Applied Science",
        location: "Hamilton, ON",
        dates: "Sep 2022 - Apr 2026",
      },
    ],
    skills: [{ id: "sk-1", category: "Languages", items: ["Python", "TypeScript", "Go", "Rust"] }],
  };

  const workdayProfile = profileWith({
    linkedin: "https://linkedin.com/in/adalovelace",
    address: {
      line1: "12 Oak St",
      line2: "",
      city: "Kleinburg",
      region: "Ontario",
      postalCode: "L4H 4W1",
      country: "Canada",
      county: "Ontario",
    },
    education: [
      {
        id: "edu-1",
        school: "McMaster University",
        degree: "Bachelor of Applied Science",
        field: "Computer Science, Minor in Business",
        startDate: "Sept 2022",
        endDate: "Apr 2026",
        gpa: "3.95/4.0",
      },
    ],
    skills: ["Python", "TypeScript", "Go", "PostgreSQL", "Docker"],
  });

  it("canonicalizes bare linkedin.com URLs with www. for Workday validation", () => {
    const field: FormField = {
      key: "socialNetworkAccounts--linkedInAccount",
      label: "LinkedIn",
      kind: "text",
      required: false,
      source: "page",
      options: null,
    };
    expect(planProfileAnswer(field, workdayProfile, { resumeDoc })).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "text", text: "https://www.linkedin.com/in/adalovelace" },
      },
    });
  });

  it("strips minor suffixes on Field of Study search prompts and includes Workday CS catalog aliases", () => {
    const field: FormField = {
      key: "education-52--fieldOfStudy",
      label: "Field of Study",
      kind: "single_choice",
      required: false,
      source: "page",
      options: { mode: "search" },
    };
    expect(planProfileAnswer(field, workdayProfile, { resumeDoc })).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "Computer Science",
          accept: [
            "Computer Science",
            "Computer and Information Science",
            "Computer Science, Minor in Business",
          ],
        },
      },
    });
  });

  it("answers multi-choice Type to Add Skills prompts deterministically from resume and profile skills", () => {
    const field: FormField = {
      key: "skills--skills",
      label: "Type to Add Skills",
      kind: "multi_choice",
      required: false,
      source: "page",
      options: { mode: "search" },
    };
    expect(planProfileAnswer(field, workdayProfile, { resumeDoc })).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "Python",
          accept: ["Python", "TypeScript", "Go", "Rust", "PostgreSQL", "Docker"],
        },
      },
    });
  });

  it("answers Province or Territory and Not Applicable previous-employer questions with spaceless company names", () => {
    const province = staticChoiceField("address--countryRegion", "Province or Territory", [
      ["Alberta", "Alberta"],
      ["Ontario", "Ontario"],
    ]);
    expect(planProfileAnswer(province, workdayProfile, { resumeDoc })).toMatchObject({
      kind: "decided",
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["Ontario"] } },
    });

    const prior = staticChoiceField(
      "primaryQuestionnaire--1a9bef852e7a1030bd495bd25fdb0000",
      "Are you currently, or have you previously been employed by The Home Depot?",
      [
        ["Current Associate with The Home Depot", "Current Associate with The Home Depot"],
        ["Former Associate of The Home Depot", "Former Associate of The Home Depot"],
        ["Not Applicable", "Not Applicable"],
      ],
    );
    expect(
      planProfileAnswer(prior, workdayProfile, { company: "Homedepot", resumeDoc }),
    ).toMatchObject({
      kind: "decided",
      answer: { origin: "profile", value: { kind: "choice", optionIds: ["Not Applicable"] } },
    });
  });

  it("answers Workday workExperience From and To date fields deterministically by role index", () => {
    const start1: FormField = {
      key: "workExperience-11--startDate",
      label: "From",
      kind: "date",
      required: true,
      source: "page",
      options: null,
    };
    const end2: FormField = {
      key: "workExperience-12--endDate",
      label: "To",
      kind: "date",
      required: true,
      source: "page",
      options: null,
    };
    expect(
      planProfileAnswer(start1, workdayProfile, { resumeDoc, experienceIndex: 0 }),
    ).toMatchObject({
      kind: "decided",
      answer: { origin: "profile", value: { kind: "date", iso: "2025-09-01" } },
    });
    expect(
      planProfileAnswer(end2, workdayProfile, { resumeDoc, experienceIndex: 1 }),
    ).toMatchObject({
      kind: "decided",
      answer: { origin: "profile", value: { kind: "date", iso: "2025-09-01" } },
    });
  });

  it("formats Workday workExperience roleDescription bullets per role index and falls through on out-of-range or empty bullets", () => {
    const richResume = {
      ...resumeDoc,
      experience: [
        {
          id: "exp-1",
          company: "Shopify",
          location: "Toronto, ON",
          roles: [
            {
              id: "role-1",
              title: "Software Engineer II",
              dates: "Sep 2025 - Nov 2026",
              bullets: [
                { id: "b1", text: "Built **distributed** checkout APIs in **Go**." },
                { id: "b2", text: "- Cut p99 latency by **42%** across 50M requests/day." },
                { id: "b3", text: "   " },
              ],
            },
            {
              id: "role-2",
              title: "Software Engineering Intern",
              dates: "May 2025 - Sep 2025",
              bullets: [
                { id: "b4", text: "• Engineered payment form validation in **TypeScript**." },
                { id: "b5", text: "Shipped automated release pipelines." },
              ],
            },
            {
              id: "role-3",
              title: "Teaching Assistant",
              dates: "Jan 2024 - Apr 2024",
              bullets: [],
            },
          ],
        },
      ],
    };
    const roleDesc1: FormField = {
      key: "workExperience-11--roleDescription",
      label: "Role Description",
      kind: "textarea",
      required: false,
      source: "page",
      options: null,
    };
    const roleDesc2: FormField = {
      key: "workExperience-12--roleDescription",
      label: "Role Description",
      kind: "textarea",
      required: false,
      source: "page",
      options: null,
    };
    const roleDesc3: FormField = {
      key: "workExperience-13--roleDescription",
      label: "Role Description",
      kind: "textarea",
      required: false,
      source: "page",
      options: null,
    };
    const roleDesc4: FormField = {
      key: "workExperience-14--roleDescription",
      label: "Role Description",
      kind: "textarea",
      required: false,
      source: "page",
      options: null,
    };

    expect(
      planProfileAnswer(roleDesc1, workdayProfile, { resumeDoc: richResume, experienceIndex: 0 }),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "text",
          text: "- Built distributed checkout APIs in Go.\n- Cut p99 latency by 42% across 50M requests/day.",
        },
      },
    });
    expect(
      planProfileAnswer(roleDesc2, workdayProfile, { resumeDoc: richResume, experienceIndex: 1 }),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "text",
          text: "• Engineered payment form validation in TypeScript.\n- Shipped automated release pipelines.",
        },
      },
    });
    expect(
      planProfileAnswer(roleDesc3, workdayProfile, { resumeDoc: richResume, experienceIndex: 2 }),
    ).toEqual({ kind: "draft" });
    expect(
      planProfileAnswer(roleDesc4, workdayProfile, { resumeDoc: richResume, experienceIndex: 3 }),
    ).toEqual({ kind: "draft" });
  });

  it("fills Position Description textareas from the first resume role", () => {
    const positionDesc: FormField = {
      key: "position_description",
      label: "Position Description",
      kind: "textarea",
      required: false,
      source: "page",
      options: null,
    };
    expect(planProfileAnswer(positionDesc, workdayProfile, { resumeDoc })).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "text",
          text: "- Built APIs.",
        },
      },
    });
  });
});

describe("Oracle Recruiting Cloud deterministic profile rules", () => {
  const canadianProfile = profileWith({
    location: "Toronto, ON",
    address: {
      line1: "100 King St W",
      line2: "Suite 500",
      city: "Toronto",
      region: "Ontario",
      county: "",
      postalCode: "M5V2T6",
      country: "Canada",
    },
  });
  const usProfile = profileWith({
    location: "Austin, TX",
    address: {
      line1: "500 Congress Ave",
      line2: "",
      city: "Austin",
      region: "Texas",
      county: "Travis",
      postalCode: "78701",
      country: "United States",
    },
  });
  const searchField = (key: string, label: string, required = true): FormField => ({
    key,
    label,
    kind: "single_choice",
    required,
    source: "page",
    options: { mode: "search" },
  });

  it("emits geo-hierarchy search_choice answers for City, Postal Code, Province/State, and County", () => {
    expect(planProfileAnswer(searchField("city", "City"), canadianProfile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "Toronto",
          accept: ["Toronto, ON, Canada", "Toronto, ON", "Toronto"],
        },
      },
    });
    expect(planProfileAnswer(searchField("postalCode", "Postal Code"), canadianProfile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "M5V 2T6",
          accept: ["M5V 2T6, Toronto, ON", "M5V 2T6", "M5V2T6"],
        },
      },
    });
    expect(planProfileAnswer(searchField("region3", "Province"), canadianProfile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "Ontario",
          accept: ["Ontario", "ON"],
        },
      },
    });
    expect(planProfileAnswer(searchField("city", "City"), usProfile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "Austin",
          accept: ["Austin, Travis, TX", "Austin, TX, United States", "Austin, TX", "Austin"],
        },
      },
    });
    expect(planProfileAnswer(searchField("postalCode", "Postal Code"), usProfile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "78701",
          accept: ["78701, Austin, Travis, TX", "78701, Austin, TX", "78701"],
        },
      },
    });
    expect(planProfileAnswer(searchField("region1", "County"), usProfile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "Travis",
          accept: ["Travis, TX", "Travis"],
        },
      },
    });
  });

  const textField = (label: string, required = true): FormField => ({
    key: label.toLowerCase().replace(/\s+/g, "_"),
    label,
    kind: "text",
    required,
    source: "page",
    options: null,
  });

  it("leaves honorific Title comboboxes, Address3/Address4, optional SMS preference, and marketing emails off AI draft", () => {
    const resumeDoc = {
      header: { name: "Ada Lovelace", email: "ada@example.com", phone: "416-555-0199" },
      experience: [
        {
          id: "exp-1",
          company: "Acme",
          location: "Toronto, ON",
          roles: [
            { id: "r1", title: "Senior Software Engineer", dates: "2022 - Present", bullets: [] },
          ],
        },
      ],
      projects: [],
      education: [],
      skills: [],
    };
    expect(
      planProfileAnswer(searchField("title", "Title", false), canadianProfile, { resumeDoc }),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });
    expect(planProfileAnswer(textField("Address3", false), canadianProfile)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });
    expect(planProfileAnswer(textField("Address4", false), canadianProfile)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });
    const marketingCheckbox: FormField = {
      key: "opt_in",
      label: "I agree to receive careers emails with news and events",
      kind: "boolean",
      required: false,
      source: "page",
      options: null,
    };
    expect(planProfileAnswer(marketingCheckbox, canadianProfile)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "boolean", value: false } },
    });
    const smsPref: FormField = {
      key: "sms_pref",
      label: "Use SMS for communication",
      kind: "boolean",
      required: false,
      source: "page",
      options: null,
    };
    expect(planProfileAnswer(smsPref, canadianProfile)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });
    const pluralRacesField: FormField = {
      key: "generic:select_the_races_you_identify_with",
      label: "Select the races you identify with.",
      kind: "multi_choice",
      required: false,
      source: "page",
      options: {
        mode: "static",
        options: [
          { id: "5", label: "Asian" },
          { id: "1", label: "White" },
        ],
      },
    };
    expect(
      planProfileAnswer(
        pluralRacesField,
        profileWith({
          demographics: { ...canadianProfile.demographics, ethnicity: "south_asian" },
        }),
      ),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "choice", optionIds: ["5"] } },
    });
    expect(
      planProfileAnswer(
        searchField("US-STANDARD-ORA_VETERAN_STATUS-STANDARD", "Veteran Status", false),
        profileWith({
          demographics: { ...canadianProfile.demographics, veteranStatus: "no" },
        }),
      ),
    ).toEqual({
      kind: "decided",
      answer: { status: "unresolved", origin: null, value: null },
    });
  });

  it("strips trailing County suffix when emitting US county search_choice queries and accepts", () => {
    const maProfile = profileWith({
      location: "Cambridge, MA",
      address: {
        line1: "150 Second St",
        line2: "",
        city: "Cambridge",
        region: "Massachusetts",
        county: "Middlesex County",
        postalCode: "02141",
        country: "United States",
      },
    });
    expect(planProfileAnswer(searchField("region1", "County"), maProfile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "Middlesex",
          accept: ["Middlesex, MA", "Middlesex", "Middlesex County, MA", "Middlesex County"],
        },
      },
    });
  });

  it("resolves Oracle Step 3 Experience and Education subform fields without home-address or cross-section leakage", () => {
    const resumeDoc = {
      header: { name: "Ada Lovelace", email: "ada@example.com", phone: "617-555-0100" },
      experience: [
        {
          id: "exp-1",
          company: "Linear",
          location: "San Francisco, CA",
          roles: [
            {
              id: "role-1",
              title: "Staff Engineer",
              dates: "Jan 2023 - Present",
              bullets: [{ id: "b1", text: "Led sync engine." }],
            },
          ],
        },
        {
          id: "exp-2",
          company: "Stripe",
          location: "",
          roles: [
            {
              id: "role-2",
              title: "Software Engineer",
              dates: "Jun 2020 - Dec 2022",
              bullets: [{ id: "b2", text: "Built billing pipelines." }],
            },
          ],
        },
      ],
      projects: [],
      education: [
        {
          id: "edu-1",
          school: "Massachusetts Institute of Technology",
          degree: "Ph.D. in Computer Science",
          location: "Cambridge, MA",
          dates: "Sep 2016 - May 2020",
          gpa: "4.0",
        },
        {
          id: "edu-2",
          school: "University of Waterloo",
          degree: "Bachelor of Applied Science in Software Engineering",
          location: "Waterloo, ON",
          dates: "Sep 2012 - Apr 2016",
          gpa: "3.9",
        },
      ],
      skills: [],
    };
    const profile = profileWith({
      location: "Austin, TX",
      address: {
        line1: "500 Congress Ave",
        line2: "",
        city: "Austin",
        region: "Texas",
        county: "Travis",
        postalCode: "78701",
        country: "United States",
      },
      education: [
        {
          id: "edu-1",
          school: "Massachusetts Institute of Technology",
          degree: "PhD",
          field: "Computer Science",
          startDate: "Sep 2016",
          endDate: "May 2020",
          gpa: "4.0",
        },
      ],
    });

    const boolField = (key: string, label: string, required = false): FormField => ({
      key,
      label,
      kind: "boolean",
      required,
      source: "page",
      options: null,
    });
    const scopedText = (key: string, label: string, required = false): FormField => ({
      key,
      label,
      kind: "text",
      required,
      source: "page",
      options: null,
    });

    expect(
      planProfileAnswer(
        boolField("timelineExperience-0--af-checkbox-currentJobFlag", "Current Job"),
        profile,
        {
          resumeDoc,
          experienceIndex: 0,
          sectionKind: "experience",
        },
      ),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "boolean", value: true } },
    });
    expect(
      planProfileAnswer(scopedText("timelineExperience-0--city", "City"), profile, {
        resumeDoc,
        experienceIndex: 0,
        sectionKind: "experience",
      }),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "text", text: "San Francisco" },
      },
    });
    expect(
      planProfileAnswer(scopedText("timelineExperience-1--city", "City"), profile, {
        resumeDoc,
        experienceIndex: 1,
        sectionKind: "experience",
      }),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });

    const eduCtx0 = { resumeDoc, educationIndex: 0, sectionKind: "education" as const };
    expect(
      planProfileAnswer(
        searchField("timelineEducation-0--startDate", "Start Date Month"),
        profile,
        eduCtx0,
      ),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "search_choice", query: "September", accept: ["September"] },
      },
    });
    expect(
      planProfileAnswer(
        searchField("timelineEducation-0--startDate#2", "Start Date Year"),
        profile,
        eduCtx0,
      ),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "search_choice", query: "2016", accept: ["2016"] },
      },
    });
    expect(
      planProfileAnswer(
        searchField("timelineEducation-0--endDate", "End Date Month"),
        profile,
        eduCtx0,
      ),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "search_choice", query: "May", accept: ["May"] },
      },
    });
    expect(
      planProfileAnswer(
        searchField("timelineEducation-0--endDate#2", "End Date Year"),
        profile,
        eduCtx0,
      ),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "search_choice", query: "2020", accept: ["2020"] },
      },
    });
    expect(
      planProfileAnswer(scopedText("timelineEducation-0--city", "City"), profile, eduCtx0),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "text", text: "Cambridge" } },
    });
    expect(
      planProfileAnswer(
        boolField("timelineEducation-0--af-checkbox-graduatedFlag", "Graduated"),
        profile,
        eduCtx0,
      ),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "boolean", value: true } },
    });

    const oracleDegreePills = staticChoiceField("timelineEducation-0--generic:degree", "Degree", [
      ["High School Diploma", "High School Diploma"],
      ["Associate Degree", "Associate Degree"],
      ["Bachelor's Degree", "Bachelor's Degree"],
      ["Master's Degree", "Master's Degree"],
      ["MBA", "MBA"],
      ["Doctorate Degree", "Doctorate Degree"],
      ["PhD", "PhD"],
      ["Other", "Other"],
    ]);
    expect(planProfileAnswer(oracleDegreePills, profile, eduCtx0)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "choice", optionIds: ["PhD"] },
      },
    });
    expect(
      planProfileAnswer(
        oracleDegreePills,
        profileWith({
          education: [
            {
              id: "doc-1",
              school: "Harvard University",
              degree: "Doctorate",
              field: "Law",
              startDate: "2018",
              endDate: "2021",
              gpa: "",
            },
          ],
        }),
        { educationIndex: 0, sectionKind: "education" },
      ),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "choice", optionIds: ["Doctorate Degree"] },
      },
    });
    expect(
      planProfileAnswer(searchField("timelineEducation-0--degree", "Degree"), profile, eduCtx0),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: {
          kind: "search_choice",
          query: "PhD",
          accept: ["PhD", "Doctorate Degree", "Doctorate"],
        },
      },
    });

    const eduCtx1 = { resumeDoc, educationIndex: 1, sectionKind: "education" as const };
    expect(
      planProfileAnswer(
        searchField("timelineEducation-1--educationalEstablishment", "School"),
        profile,
        eduCtx1,
      ),
    ).toMatchObject({
      kind: "decided",
      answer: {
        value: { kind: "search_choice", query: "University of Waterloo" },
      },
    });
    expect(
      planProfileAnswer(
        scopedText("timelineEducation-1--fieldOfStudy", "Field of Study"),
        profile,
        eduCtx1,
      ),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "text", text: "Software Engineering" },
      },
    });
    expect(
      planProfileAnswer(scopedText("timelineEducation-1--city", "City"), profile, eduCtx1),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "text", text: "Waterloo" } },
    });

    const eduCtx2 = { resumeDoc, educationIndex: 2, sectionKind: "education" as const };
    expect(
      planProfileAnswer(
        searchField("timelineEducation-2--educationalEstablishment", "School", false),
        profile,
        eduCtx2,
      ),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });
    expect(
      planProfileAnswer(scopedText("timelineEducation-2--city", "City", false), profile, eduCtx2),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });

    const ongoingResume = {
      ...resumeDoc,
      education: [
        {
          id: "edu-now",
          school: "Stanford University",
          degree: "M.S. Computer Science",
          location: "",
          dates: "Sep 2025 - Present",
        },
      ],
    };
    const ongoingProfile = profileWith({
      location: "Austin, TX",
      address: profile.address,
      education: [],
    });
    expect(
      planProfileAnswer(
        boolField("timelineEducation-0--af-checkbox-graduatedFlag", "Graduated"),
        ongoingProfile,
        { resumeDoc: ongoingResume, educationIndex: 0, sectionKind: "education" },
      ),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "boolean", value: false } },
    });
    expect(
      planProfileAnswer(scopedText("timelineEducation-0--city", "City"), ongoingProfile, {
        resumeDoc: ongoingResume,
        educationIndex: 0,
        sectionKind: "education",
      }),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: null },
    });
  });

  it("resolves required single-option dropdowns without AI, descriptive work authorization, and Bland sponsorship/relocation", () => {
    const profile = profileWith({
      location: "Toronto, ON",
      workAuthorization: "yes",
      authorizedCountries: ["United States", "Canada"],
      unauthorizedCountries: [],
      sponsorshipNow: "no",
      sponsorshipLater: "no",
      willingToRelocate: "yes",
    });

    const singleOptionAck = staticChoiceField(
      "question_39695496002",
      "Please enter your relevant employment and military service above using the + Add Another Employment link.",
      [["262147788002", "Thank you"]],
    );
    expect(planProfileAnswer(singleOptionAck, profile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "choice", optionIds: ["262147788002"] },
      },
    });

    const singleOptionPrivacy = staticChoiceField(
      "question_39695501002",
      "Please review the linked document:",
      [
        [
          "262147792002",
          "I acknowledge that I have read and understood the terms of the Lyft Candidate Privacy Notice.",
        ],
      ],
    );
    expect(planProfileAnswer(singleOptionPrivacy, profile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "choice", optionIds: ["262147792002"] },
      },
    });

    const optionalSingleOption = staticChoiceField(
      "optional_single",
      "Optional note",
      [["1", "Yes"]],
      false,
    );
    expect(planProfileAnswer(optionalSingleOption, profile)).toEqual({ kind: "draft" });

    const lyftWorkAuth = staticChoiceField("question_39695500002", "Work Authorization", [
      [
        "262147789002",
        "I am authorized to work for any employer in the country in which this position is based.",
      ],
      [
        "262182541002",
        "I require/will require Lyft's sponsorship to obtain work authorization in the country in which this position is based (e.g. H-1B, TN, EU blue card, etc.)",
      ],
      [
        "262147791002",
        "My status to work in the country in which this position is based is unknown.",
      ],
    ]);
    expect(planProfileAnswer(lyftWorkAuth, profile, { location: "New York, NY" })).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "choice", optionIds: ["262147789002"] },
      },
    });
    expect(
      planProfileAnswer(lyftWorkAuth, profileWith({ ...profile, sponsorshipLater: "yes" }), {
        location: "New York, NY",
      }),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "choice", optionIds: ["262182541002"] },
      },
    });

    const blandSponsorshipText: FormField = {
      key: "cb23c526-2d56-430e-aba1-4bf2e7ce7542",
      label: "Will you need sponsorship to work in the US, now or in the future?",
      kind: "text",
      required: true,
      source: "page",
      options: null,
    };
    expect(planProfileAnswer(blandSponsorshipText, profile)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "text", text: "No" } },
    });

    const explainVisaText: FormField = {
      key: "explain_visa",
      label: "If yes, please explain what type of visa sponsorship you will need.",
      kind: "text",
      required: false,
      source: "page",
      options: null,
    };
    expect(planProfileAnswer(explainVisaText, profile)).toEqual({
      kind: "decided",
      answer: { status: "unresolved", value: null, origin: null },
    });

    const blandRelocationBool: FormField = {
      key: "38f03518-f347-4c3d-a7c9-aefa7d1e5053",
      label:
        "Are you located in San Francisco or able to relocate? We require 5 days a week in person.",
      kind: "boolean",
      required: true,
      source: "page",
      options: null,
    };
    expect(planProfileAnswer(blandRelocationBool, profile)).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "boolean", value: true } },
    });
    expect(
      planProfileAnswer(blandRelocationBool, profileWith({ ...profile, willingToRelocate: "no" })),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "boolean", value: false } },
    });
    expect(
      planProfileAnswer(
        blandRelocationBool,
        profileWith({ ...profile, location: "San Francisco, CA", willingToRelocate: "no" }),
      ),
    ).toEqual({
      kind: "decided",
      answer: { status: "ready", origin: "profile", value: { kind: "boolean", value: true } },
    });

    const lyftRelocationChoice = staticChoiceField(
      "question_39695506002",
      "This position is based in the United States. Do you currently reside in commutable proximity to a Lyft Office located in New York City, or are you open to relocating?",
      [
        ["262147808002", "I am willing to relocate before starting employment."],
        ["262147809002", "I am not willing to relocate before starting employment."],
        [
          "262147810002",
          "I already reside near a Lyft office and I am able to work at a Lyft On-site Office.",
        ],
      ],
    );
    expect(planProfileAnswer(lyftRelocationChoice, profile)).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "choice", optionIds: ["262147808002"] },
      },
    });
    expect(
      planProfileAnswer(
        lyftRelocationChoice,
        profileWith({ ...profile, location: "San Francisco, CA" }),
      ),
    ).toEqual({
      kind: "decided",
      answer: {
        status: "ready",
        origin: "profile",
        value: { kind: "choice", optionIds: ["262147808002"] },
      },
    });
  });
});
