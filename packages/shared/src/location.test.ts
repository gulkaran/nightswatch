import { describe, expect, it } from "vitest";
import { bestMatchingOption, placeScore } from "./location.js";

describe("placeScore and bestMatchingOption for geo-hierarchy and phone country options", () => {
  it("matches Oracle Canadian city, postal code, and province options without false positives", () => {
    const cityOptions = ["TORONTO AMF, ON", "TORONTO, M4Y A03", "TORONTO, ON"];
    expect(bestMatchingOption(cityOptions, (o) => o, "Toronto, ON, Canada")).toBe("TORONTO, ON");
    expect(bestMatchingOption(cityOptions, (o) => o, "Toronto, ON")).toBe("TORONTO, ON");
    expect(bestMatchingOption(cityOptions, (o) => o, "Toronto")).toBe("TORONTO, ON");
    expect(placeScore("Toronto", "TORONTO AMF, ON")).toBe(0);
    expect(placeScore("Toronto", "TORONTO, M4Y A03")).toBe(0);
    expect(placeScore("Toronto, ON", "Toronto, OH")).toBe(0);

    const postalOptions = ["M5V 2T6, TORONTO, ON"];
    expect(bestMatchingOption(postalOptions, (o) => o, "M5V 2T6, Toronto, ON")).toBe(
      "M5V 2T6, TORONTO, ON",
    );
    expect(bestMatchingOption(postalOptions, (o) => o, "M5V 2T6")).toBe("M5V 2T6, TORONTO, ON");
    expect(bestMatchingOption(postalOptions, (o) => o, "M5V2T6")).toBe("M5V 2T6, TORONTO, ON");
    expect(placeScore("M5V 2T6", "M5V 2T7, TORONTO, ON")).toBe(0);
    expect(placeScore("M5V 2T6, Ottawa, ON", "M5V 2T6, TORONTO, ON")).toBe(0);

    const provinceOptions = ["AB", "BC", "ON", "QC"];
    expect(bestMatchingOption(provinceOptions, (o) => o, "Ontario")).toBe("ON");
    expect(bestMatchingOption(provinceOptions, (o) => o, "ON")).toBe("ON");
  });

  it("matches US geo-hierarchy options with county disambiguation and refuses ambiguous ties", () => {
    const usPostalOptions = [
      "78701, Austin, Hays, TX",
      "78701, Austin, Travis, TX",
      "78701, Austin, Williamson, TX",
    ];
    expect(bestMatchingOption(usPostalOptions, (o) => o, "78701, Austin, Travis, TX")).toBe(
      "78701, Austin, Travis, TX",
    );
    expect(bestMatchingOption(usPostalOptions, (o) => o, "78701")).toBeNull();
    expect(bestMatchingOption(["78701, Austin, Travis, TX"], (o) => o, "78701")).toBe(
      "78701, Austin, Travis, TX",
    );

    const usCityOptions = ["Austin, Barren, KY", "Austin, Hays, TX", "Austin, Travis, TX"];
    expect(bestMatchingOption(usCityOptions, (o) => o, "Austin, Travis, TX")).toBe(
      "Austin, Travis, TX",
    );
    expect(bestMatchingOption(usCityOptions, (o) => o, "Austin, TX")).toBeNull();
    expect(
      bestMatchingOption(["Austin, Travis, TX", "Austin, Barren, KY"], (o) => o, "Austin, TX"),
    ).toBe("Austin, Travis, TX");

    expect(bestMatchingOption(["Travis, TX", "Travis, CA"], (o) => o, "Travis, TX")).toBe(
      "Travis, TX",
    );
    expect(bestMatchingOption(["Travis, TX"], (o) => o, "Travis")).toBe("Travis, TX");
    expect(bestMatchingOption(["London, ON", "London, KY"], (o) => o, "London")).toBeNull();
  });

  it("matches phone country code options regardless of code/country order and rejects conflicts", () => {
    const phoneOptions = ["+1 (United States)", "+1 (Canada)", "+44 (United Kingdom)"];
    expect(bestMatchingOption(phoneOptions, (o) => o, "Canada (+1)")).toBe("+1 (Canada)");
    expect(bestMatchingOption(phoneOptions, (o) => o, "United States (+1)")).toBe(
      "+1 (United States)",
    );
    expect(placeScore("Canada (+1)", "+1 (United States)")).toBe(0);
    expect(placeScore("Canada (+1)", "+44 (Canada)")).toBe(0);
  });

  it("preserves non-place strict guards", () => {
    expect(placeScore("McMaster", "McMaster University")).toBe(0);
    expect(placeScore("Yes", "Yes, ON")).toBe(0);
    expect(placeScore("No", "No, CA")).toBe(0);
  });
});
