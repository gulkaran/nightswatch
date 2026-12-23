import { describe, expect, it } from "vitest";
import { type PostingLocation, isNorthAmericaPosting, locationCountries } from "./north-america.js";

function at(location: string, overrides: Partial<PostingLocation> = {}): PostingLocation {
  return { locations: [location], countryCode: null, remote: false, ...overrides };
}

describe("isNorthAmericaPosting", () => {
  it.each([
    "San Francisco, CA",
    "New York, NY, United States",
    "Austin, TX (Hybrid)",
    "Toronto, Ontario, Canada",
    "Vancouver, BC",
    "Remote - US",
    "US-Remote",
    "Remote (USA or Canada)",
    "Remote",
    "Anywhere",
    "North America",
    "Cambridge, MA",
    "NYC",
    "Seattle; London",
    "Washington, DC",
  ])("accepts %s", (location) => {
    expect(isNorthAmericaPosting(at(location))).toBe(true);
  });

  it.each([
    "London, UK",
    "Berlin, DE",
    "Bengaluru, India",
    "Remote - EMEA",
    "Remote (Europe)",
    "Remote, non-US",
    "Remote - International Only",
    "Singapore",
    "São Paulo, Brazil",
    "Mexico City, Mexico",
    "Sydney, New South Wales",
    "Tel Aviv",
    "Multiple locations",
    "",
  ])("rejects %s", (location) => {
    expect(isNorthAmericaPosting(at(location))).toBe(false);
  });

  it("trusts an ATS country code over the free text", () => {
    expect(isNorthAmericaPosting(at("Remote", { countryCode: "SG" }))).toBe(false);
    expect(isNorthAmericaPosting(at("Head office", { countryCode: "ca" }))).toBe(true);
  });

  it("treats a remote flag with no foreign location as unrestricted remote", () => {
    expect(isNorthAmericaPosting(at("", { remote: true }))).toBe(true);
    expect(isNorthAmericaPosting(at("Amsterdam", { remote: true }))).toBe(false);
  });

  it("reads every location the posting lists", () => {
    expect(
      isNorthAmericaPosting({
        locations: ["Dublin, Ireland", "Chicago, IL"],
        countryCode: null,
        remote: false,
      }),
    ).toBe(true);
  });
});

describe("locationCountries", () => {
  it.each<[string, ("US" | "CA")[]]>([
    ["Greater Seattle Area", ["US"]],
    ["Office - Boise", ["US"]],
    ["PA - Philadelphia, 1800 Arch St", ["US"]],
    ["VA - Reston, 11951 Freedom Dr Ste 900", ["US"]],
    ["IL - Chicago, 350 N. Orleans St 1300N", ["US"]],
    ["GA-Atlanta", ["US"]],
    ["PA - Pittsburgh (15222); OH - Cleveland", ["US", "US"]],
    ["Washington, D.C.", ["US"]],
    ["Washington D.C.", ["US"]],
    ["Boise, ID - Main Site", ["US"]],
    ["Seattle Office", ["US"]],
    ["Boston Area", ["US"]],
    ["Bay Area - Hybrid", ["US"]],
    ["Washington - Seattle Campus", ["US"]],
    ["Burlington Massachusetts", ["US"]],
    ["100 New Millennium Way, Bldg 2, Durham NC", ["US"]],
    ["Waterloo, ON - Hybrid", ["CA"]],
    ["Ottawa Office", ["CA"]],
    ["CA-AB-Edmonton-South", ["CA"]],
    ["CA - Ontario - Waterloo Office", ["CA"]],
    ["Hybrid (ON, CA)", ["CA"]],
    ["AB-Calgary", ["CA"]],
  ])("infers %s as %j", (location, expected) => {
    expect(locationCountries(location)).toEqual(expected);
  });

  it.each([
    "POL - Gdansk",
    "POL - Gdansk, Poland",
    "CHN Suzhou",
    "India - Pune",
    "DLF CYBERCITY 12B",
    "Munich",
    "IN - TDC 1 (IN110)",
    "IN - Hyderabad",
    "IN - Trivandrum",
    "IN-HYD-SAR1",
    "DE - Glinde",
    "DE-Berlin-Trion Building",
    "NL - Boxmeer",
    "NL - Amsterdam",
    "PE - Peru",
    "ID - Jakarta",
    "CO - Bogota",
    "CO - Medellin",
    "AR - Buenos Aires",
    "IL - Tel Aviv",
    "PA - Panama City",
    "MA - Rabat",
    "Office - Noida",
    "Office - Bengaluru",
    "Local Office Pune (Global Function)",
    "London Office",
    "Cambridge Office",
    "Greater Manchester, United Kingdom",
    "Bangalore Area",
    "Getafe Area",
    "Hybrid (B, AR)",
    "Hybrid",
  ])("does not infer US or Canada for %s", (location) => {
    expect(locationCountries(location)).toEqual([]);
  });
});
