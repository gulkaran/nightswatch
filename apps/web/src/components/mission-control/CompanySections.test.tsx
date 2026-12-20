// @vitest-environment jsdom
import { EMPTY_FINDINGS_FILTER, type FindingsFilterState } from "@/lib/findings-filter";
import type { Finding } from "@nightswatch/shared";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { RecentFindingsSection } from "./CompanySections";
import { FindingsFilterContext } from "./FindingsFilterContext";

function makeFinding(index: number): Finding {
  return {
    postingId: `job-${index}`,
    applicationId: null,
    applicationStatus: null,
    prepareStatus: null,
    company: index === 74 ? "Zeta Labs" : `Company ${index % 5}`,
    companyLogoUrl: null,
    title: index === 74 ? "Principal Rust Engineer" : `Software Engineer ${index}`,
    location: "Remote",
    remotePolicy: "Remote",
    salaryRange: "$180,000 - $220,000",
    source: "greenhouse",
    discoveredAt: new Date(Date.parse("2026-12-01T00:00:00Z") + index * 60_000).toISOString(),
    publishedAt: null,
    match: {
      score: 70 + (index % 25),
      breakdown: { skills: 30, relevance: 20, title: 15, freshness: 5 + (index % 10) },
      matchedSkills: [],
      missingSkills: [],
    },
  };
}

function Harness({ findings }: { findings: Finding[] }) {
  const filterState = useState<FindingsFilterState>(EMPTY_FINDINGS_FILTER);
  return (
    <FindingsFilterContext.Provider value={filterState}>
      <RecentFindingsSection
        findings={findings}
        onOpen={() => {}}
        openingPostingId={null}
        onDismiss={() => {}}
      />
    </FindingsFilterContext.Provider>
  );
}

describe("RecentFindingsSection windowing", () => {
  it("windows findings to 50 rows initially, expands on demand, and searches all rows", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const findings = Array.from({ length: 75 }, (_, i) => makeFinding(i));
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(<Harness findings={findings} />);
      });

      expect(container.querySelectorAll("ul > li")).toHaveLength(50);
      const showMore = Array.from(container.querySelectorAll("button")).find((btn) =>
        btn.textContent?.includes("Show 25 more"),
      );
      expect(showMore).toBeDefined();

      await act(async () => {
        showMore?.click();
      });
      expect(container.querySelectorAll("ul > li")).toHaveLength(75);

      const searchInput = container.querySelector(
        'input[aria-label="Search recent findings"]',
      ) as HTMLInputElement;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(searchInput, "Principal Rust");
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(container.querySelectorAll("ul > li")).toHaveLength(1);
      expect(container.textContent).toContain("Principal Rust Engineer");
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
