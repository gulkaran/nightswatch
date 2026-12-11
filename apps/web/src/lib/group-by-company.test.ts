import { describe, expect, it } from "vitest";
import { groupByCompany } from "./group-by-company";

describe("groupByCompany", () => {
  it("groups in first-seen order and keeps each company's items in input order", () => {
    const groups = groupByCompany([
      { id: "a1", company: "Acme", companyLogoUrl: null },
      { id: "b1", company: "Beta", companyLogoUrl: "https://beta.test/logo.png" },
      { id: "a2", company: "Acme", companyLogoUrl: "https://acme.test/logo.png" },
    ]);
    expect(groups.map((group) => [group.company, group.items.map((item) => item.id)])).toEqual([
      ["Acme", ["a1", "a2"]],
      ["Beta", ["b1"]],
    ]);
    expect(groups[0]?.companyLogoUrl).toBe("https://acme.test/logo.png");
  });
});
