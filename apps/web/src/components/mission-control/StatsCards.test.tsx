// @vitest-environment jsdom
import { TODAY, byName, click, hover, makeMissionControl, mountApp } from "@/test/mission-control";
import { afterEach, describe, expect, it, vi } from "vitest";

type App = Awaited<ReturnType<typeof mountApp>>;
let app: App | undefined;

async function openMissionControl(overrides?: Parameters<typeof makeMissionControl>[0]) {
  app = await mountApp("/", makeMissionControl(overrides));
  return app;
}

function card(name: string): HTMLElement {
  return byName((app as App).main(), "section", name);
}

afterEach(() => {
  app?.unmount();
  app = undefined;
});

describe("ActivityHeatmapCard", () => {
  it("shows five weeks and links each past day to its submissions", async () => {
    const { location } = await openMissionControl();
    const activity = card("Application activity");
    const grid = byName(activity, '[role="group"]', /over the last 5 weeks/);
    const days = Array.from(grid.querySelectorAll<HTMLButtonElement>("button"));

    expect(grid.children).toHaveLength(7 + 35);
    expect(days).toHaveLength(33);
    expect(days[0]?.dataset.day).toBe("2026-11-22");
    expect(days.at(-1)?.dataset.day).toBe(TODAY);

    await hover(byName(grid, "button", "View 5 applications submitted on Dec 23"));
    expect(activity.textContent).toContain("5 applications · Dec 23");

    await click(byName(grid, "button", "View 5 applications submitted on Dec 23"));
    expect(location()).toEqual({ path: "/submitted", search: { date: "2026-12-23" } });
  });

  it("links days with no submissions too, and its header to every submission", async () => {
    const { location } = await openMissionControl();
    byName(card("Application activity"), "button", "View applications submitted on Dec 22");
    expect(card("Application activity").textContent).toContain("2d streak");

    await click(byName(card("Application activity"), "a", /view submitted applications/));
    expect(location()).toEqual({ path: "/submitted", search: {} });
  });
});

describe("SentCard", () => {
  it("shows the month, its change and fourteen day bars against the average", async () => {
    await openMissionControl();
    const sent = card("Applications sent");
    expect(sent.textContent).toContain("52");
    expect(sent.textContent).toContain("+12");
    expect(sent.textContent).toContain("3 today");
    expect(sent.querySelectorAll("button")).toHaveLength(14);
    expect(sent.querySelectorAll("[data-count]")).toHaveLength(3);
    expect(sent.querySelector('[data-benchmark="avg 0.6"]')).not.toBeNull();

    await hover(byName(sent, "button", "View 3 applications sent on Dec 24"));
    expect(sent.textContent).toContain("Dec 24 · 3 sent");
  });

  it("measures the bars against the daily cap when one is set", async () => {
    await openMissionControl({
      thisMonth: { submitted: 9, submittedDelta: -4, todaySubmitted: 3, dailyCap: 10 },
    });
    const sent = card("Applications sent");
    expect(sent.textContent).toContain("-4");
    expect(sent.textContent).toContain("3 / 10 today");
    expect(sent.querySelector<HTMLElement>('[data-benchmark="cap 10"]')?.style.bottom).toBe("100%");
  });

  it("opens Submitted from the card and one day from its bar", async () => {
    const { location } = await openMissionControl();
    await click(byName(card("Applications sent"), "button", /sent on Dec 20/));
    expect(location()).toEqual({ path: "/submitted", search: { date: "2026-12-20" } });
    app?.unmount();

    const next = await openMissionControl();
    await click(byName(card("Applications sent"), "a", /^Sent this month: 52 applications/));
    expect(next.location()).toEqual({ path: "/submitted", search: {} });
  });
});

describe("ResponsesCard", () => {
  it("shows the response rate, the funnel ring and the hovered stage", async () => {
    await openMissionControl();
    const responses = card("Responses");
    expect(responses.textContent).toContain("27%");
    expect(responses.textContent).toContain("14 of 52");
    expect(responses.textContent).toContain("5Active");

    const ticks = Array.from(responses.querySelectorAll<SVGGElement>("[data-stage]"));
    expect(ticks).toHaveLength(28);
    expect(new Set(ticks.map((tick) => tick.dataset.stage))).toEqual(
      new Set(["offer", "interviewing", "screening", "rejected", "awaiting"]),
    );

    const ring = responses.querySelector("svg:has([data-stage])")?.parentElement;
    expect(ring?.textContent).toBe("5Active");
    await hover(byName(responses, "li", /Rejected/));
    expect(ring?.textContent).toBe("9Rejected");
    await hover(ticks[0] as SVGGElement);
    expect(ring?.textContent).toBe("1Offer");
  });

  it("opens Gmail when it is connected", async () => {
    const { location } = await openMissionControl();
    await click(byName(card("Responses"), "a", /Open Gmail$/));
    expect(location().path).toBe("/gmail");
  });

  it("opens Submitted without Gmail and reads cleanly with nothing sent", async () => {
    const { location } = await openMissionControl({
      funnel: {
        submitted: 0,
        awaiting: 0,
        screening: 0,
        interviewing: 0,
        offer: 0,
        rejected: 0,
        gmailConnected: false,
      },
    });
    const responses = card("Responses");
    expect(responses.textContent).toContain("0%");
    expect(responses.textContent).toContain("No replies yet");
    expect(responses.textContent).not.toContain("Offer");
    await click(byName(responses, "a", /View submitted applications$/));
    expect(location()).toEqual({ path: "/submitted", search: {} });
  });
});

describe("UsageCard", () => {
  it("draws one line per provider, scrubs by day, and opens Usage from the chart", async () => {
    const { location } = await openMissionControl();
    const usage = card("Token usage");
    expect(usage.textContent).toContain("1.24M");
    expect(usage.textContent).toContain("42 runs");
    expect(usage.textContent).toContain("$12.40");
    expect(
      Array.from(usage.querySelectorAll<SVGGElement>("[data-provider]"), (g) => g.dataset.provider),
    ).toEqual(["codex", "claude"]);

    const chart = usage.querySelector('[data-testid="usage-lines"]') as HTMLElement;
    vi.spyOn(chart, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 290, 80));
    await hover(chart, { clientX: 290 });
    expect(usage.textContent).toContain("Dec 24 · 124K");
    expect(usage.querySelectorAll("[data-dot]")).toHaveLength(2);
    await hover(chart, { clientX: 281 });
    expect(usage.textContent).toContain("Dec 23 · 0");

    await click(chart);
    expect(location().path).toBe("/agents/usage");
  });

  it("says so when no day has usage", async () => {
    const { usage } = makeMissionControl();
    await openMissionControl({
      usage: {
        ...usage,
        totalTokens: 0,
        totalRuns: 0,
        totalCostUsd: 0,
        dailySeries: usage.dailySeries.map((day) => ({
          ...day,
          totalTokens: 0,
          runs: 0,
          costUsd: 0,
          providers: [],
        })),
      },
    });
    expect(card("Token usage").textContent).toContain("No usage yet");
    expect(card("Token usage").textContent).not.toContain("$");
  });
});
