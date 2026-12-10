import { describe, expect, it } from "vitest";
import { type PostingLocation, isNorthAmericaPosting } from "./north-america.js";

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
