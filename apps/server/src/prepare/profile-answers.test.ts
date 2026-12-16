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
});
