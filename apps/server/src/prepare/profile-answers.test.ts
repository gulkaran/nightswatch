import type { CandidateProfile, FormField } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { planProfileAnswer } from "./profile-answers.js";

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
