// @vitest-environment jsdom
import { EMPTY_FINDINGS_FILTER, type RoleFilterState } from "@/lib/findings-filter";
import { byName, click } from "@/test/mission-control";
import type { Finding } from "@nightswatch/shared";
import { type ReactNode, act, useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { ApplicationSection, RecentFindingsSection } from "./CompanySections";
import { FindingsFilterContext } from "./FindingsFilterContext";

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({ children, className }: { children: ReactNode; className?: string }) => (
      <a href="#mock" className={className}>
        {children}
      </a>
    ),
  };
});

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
  const filterState = useState<RoleFilterState>(EMPTY_FINDINGS_FILTER);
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

describe("RecentFindingsSection filters", () => {
  it("offers a short attribute menu and filters by a relative date window", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const findings = [
      { ...makeFinding(1), title: "Fresh role", publishedAt: daysAgo(0.5) },
      { ...makeFinding(2), title: "Older role", publishedAt: daysAgo(5) },
      { ...makeFinding(3), title: "Stale role", publishedAt: daysAgo(40) },
    ];
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const titles = () =>
      findings.map(({ title }) => title).filter((title) => container.textContent?.includes(title));

    try {
      await act(async () => root.render(<Harness findings={findings} />));
      await click(byName(container, "button", "Filters"));

      const menu = document.querySelector('[role="menu"]')?.parentElement as HTMLElement;
      expect(menu.querySelector("input")).toBeNull();
      expect(menu.textContent).not.toContain("Role attributes");
      expect(
        Array.from(menu.querySelectorAll('[role="menuitem"]'), (item) => item.textContent),
      ).toEqual(["Company", "Location", "Work mode", "Salary", "Match score", "Date"]);

      await click(byName(menu, '[role="menuitem"]', "Date"));
      await click(byName(document.body, '[role="menuitemradio"]', /^Last 7 days/));
      expect(container.textContent).toContain("DateisLast 7 days");
      expect(titles()).toEqual(["Fresh role", "Older role"]);
      await click(byName(document.body, '[role="menuitemradio"]', /^Last 24 hours/));
      expect(titles()).toEqual(["Fresh role"]);

      await click(byName(container, "button", "Remove Date filter"));
      expect(titles()).toHaveLength(3);
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the search box in the Company picker", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<Harness findings={[makeFinding(1)]} />));
      await click(byName(container, "button", "Filters"));
      await click(byName(document.body, '[role="menuitem"]', "Company"));
      expect(document.querySelector('input[placeholder="Search company..."]')).not.toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe("RecentFindingsSection empty state", () => {
  it("renders the flying mascot and reassuring copy when there are no findings", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<Harness findings={[]} />));

      expect(container.textContent).not.toContain("No open postings have passed your filters yet.");
      expect(container.textContent).toContain(
        "Don't sweat! We're flying far and wide to find more postings.",
      );
      const image = container.querySelector('img[src="/nightswatch-flying.png"]');
      expect(image).not.toBeNull();
      expect(image?.getAttribute("alt")).toBe("");
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});

describe("ApplicationSection working dismiss", () => {
  it("renders a dismiss button on working applications and calls onDismiss", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const onDismiss = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const item = {
      id: "app-mfp-1",
      jobPostingId: "job-mfp-1",
      company: "MyFitnessPal",
      companyLogoUrl: null,
      title: "Software Engineer 2, Backend - AI Products",
      location: "Remote",
      remotePolicy: "Remote",
      salaryRange: null,
      source: "greenhouse" as const,
      postingUrl: "https://job-boards.greenhouse.io/myfitnesspal/jobs/8517760",
      status: "working" as const,
      needsInputReason: null,
      filterReason: null,
      updatedAt: "2026-12-30T18:00:00.000Z",
      submittedAt: null,
      dismissedAt: null,
      prepareStatus: "failed" as const,
      submitStatus: null,
      matchScore: 72,
      latestStep: null,
    };
    try {
      await act(async () =>
        root.render(<ApplicationSection kind="working" items={[item]} onDismiss={onDismiss} />),
      );
      const dismissBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Dismiss Software Engineer 2, Backend - AI Products"]',
      );
      expect(dismissBtn).not.toBeNull();
      await act(async () => {
        dismissBtn?.click();
      });
      expect(onDismiss).toHaveBeenCalledWith(item);
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
