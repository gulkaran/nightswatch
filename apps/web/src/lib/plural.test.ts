import { describe, expect, it } from "vitest";
import { countOf } from "./plural";

describe("countOf", () => {
  it("names one of a thing in the singular and any other count in the plural", () => {
    expect(countOf(1, "role")).toBe("1 role");
    expect(countOf(0, "role")).toBe("0 roles");
    expect(countOf(41, "role")).toBe("41 roles");
  });

  it("takes an irregular plural and formats large counts", () => {
    expect(countOf(2, "match", "matches")).toBe("2 matches");
    expect(countOf(1200, "board")).toBe("1,200 boards");
  });
});
