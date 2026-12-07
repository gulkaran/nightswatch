import { computeSmartWordDiff } from "@/lib/word-diff";
import { describe, expect, it } from "vitest";

describe("computeSmartWordDiff", () => {
  it("keeps shared phrases equal in inline mode for partial edits", () => {
    const before =
      "Built GitHub-compatible CI status APIs in Go, enabling CI integration with Shopify's internal Git hosting platform for a 1.4M-file monorepo handling 48,000+ writes and 440,000+ reads per day.";
    const after =
      "Built CI infrastructure in Go with GitHub-compatible status APIs, integrating Shopify's internal Git hosting platform for a 1.4M-file monorepo handling 48,000+ writes and 440,000+ reads per day.";

    const diff = computeSmartWordDiff(before, after);
    expect(diff.mode).toBe("inline");
    if (diff.mode !== "inline") {
      return;
    }

    const equalText = diff.segments
      .filter((segment) => segment.kind === "equal")
      .map((segment) => segment.text)
      .join(" ");

    expect(equalText).toContain("Built");
    expect(equalText).toContain("in Go");
    expect(equalText).toContain("Shopify's internal Git hosting platform");
    expect(diff.segments.some((segment) => segment.kind === "removed")).toBe(true);
    expect(diff.segments.some((segment) => segment.kind === "added")).toBe(true);

    // Reconstructing before and after from segments matches original strings exactly.
    const reconstructedBefore = diff.segments
      .filter((segment) => segment.kind !== "added")
      .map((segment) => segment.text)
      .join("");
    const reconstructedAfter = diff.segments
      .filter((segment) => segment.kind !== "removed")
      .map((segment) => segment.text)
      .join("");

    expect(reconstructedBefore).toBe(before);
    expect(reconstructedAfter).toBe(after);
  });

  it("falls back to split mode when a bullet is completely rewritten", () => {
    const before = "Managed retail inventory schedules across three regional warehouses.";
    const after = "Architected distributed GraphQL federation gateways in TypeScript and Rust.";

    const diff = computeSmartWordDiff(before, after);
    expect(diff.mode).toBe("split");
    if (diff.mode === "split") {
      expect(diff.before).toBe(before);
      expect(diff.after).toBe(after);
    }
  });

  it("falls back to split mode for pure additions or deletions", () => {
    expect(computeSmartWordDiff("", "Added new bullet point.")).toEqual({
      mode: "split",
      before: "",
      after: "Added new bullet point.",
    });

    expect(computeSmartWordDiff("Removed old bullet point.", "")).toEqual({
      mode: "split",
      before: "Removed old bullet point.",
      after: "",
    });
  });
});
