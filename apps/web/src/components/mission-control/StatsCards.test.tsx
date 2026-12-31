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

afterEach(async () => {
  await app?.settle();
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

    await click(byName(card("Application activity"), "a", /View submitted applications$/));
    expect(location()).toEqual({ path: "/submitted", search: {} });
  });

  it("pairs the calendar with the month's sent count behind one link", async () => {
    await openMissionControl();
    const activity = card("Application activity");
    expect(byName(activity, "span", "52").nextElementSibling?.textContent).toBe(
      "applications sent",
    );
    expect(activity.textContent).not.toContain("+12");
    expect(activity.textContent).not.toContain("today");

    const links = activity.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe("/submitted");
    expect(links[0]?.getAttribute("aria-label")).toBe(
      "Activity: 52 applications sent this month. View submitted applications",
    );
    expect((app as App).main().querySelector('section[aria-label="Applications sent"]')).toBeNull();
  });

  it("formats large counts and uses the singular for one", async () => {
    const thisMonth = { submitted: 1234, submittedDelta: 0 };
    await openMissionControl({ thisMonth });
    expect(card("Application activity").textContent).toContain(
      `${new Intl.NumberFormat().format(1234)}applications sent`,
    );
    await app?.settle();
    app?.unmount();

    await openMissionControl({ thisMonth: { ...thisMonth, submitted: 1 } });
    expect(card("Application activity").textContent).toMatch(/1application sent$/);
  });
});

describe("ResponsesCard", () => {
  it("centers the funnel ring, names the hovered stage, and keeps the rate in the link name", async () => {
    await openMissionControl({
      funnel: {
        submitted: 52,
        awaiting: 48,
        screening: 1,
        interviewing: 1,
        offer: 1,
        rejected: 1,
        gmailConnected: true,
      },
    });
    const responses = card("Responses");
    expect(responses.textContent).toMatch(/3Active$/);
    expect(responses.textContent).not.toContain("%");
    expect(responses.querySelector("a")?.getAttribute("aria-label")).toBe(
      "Responses: 8% response rate, 4 of 52 applications heard back. 1 offer, 1 interview, 1 screening, 1 rejected, 48 awaiting. Open Gmail",
    );

    const ticks = Array.from(responses.querySelectorAll<SVGGElement>("[data-stage]"));
    expect(ticks).toHaveLength(28);
    expect(new Set(ticks.map((tick) => tick.dataset.stage))).toEqual(
      new Set(["offer", "interviewing", "screening", "rejected", "awaiting"]),
    );

    const ring = responses.querySelector("svg:has([data-stage])")?.parentElement;
    expect(ring?.textContent).toBe("3Active");
    await hover(responses.querySelector('[data-stage="rejected"]') as SVGGElement);
    expect(ring?.textContent).toBe("1Rejected");
    await hover(ticks[0] as SVGGElement);
    expect(ring?.textContent).toBe("1Offer");

    await click(byName(responses, "button", "View 3 active applications"));
    expect((app as App).location()).toEqual({ path: "/submitted", search: { status: "active" } });
  });

  it("opens Submitted filtered to the clicked funnel stage", async () => {
    const { location } = await openMissionControl({
      funnel: {
        submitted: 52,
        awaiting: 48,
        screening: 1,
        interviewing: 1,
        offer: 1,
        rejected: 1,
        gmailConnected: true,
      },
    });
    const responses = card("Responses");
    await click(responses.querySelector('[data-stage="interviewing"]') as SVGGElement);
    expect(location()).toEqual({
      path: "/submitted",
      search: { status: "interviewing,post_interview" },
    });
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
    expect(responses.textContent).toMatch(/0Active$/);
    byName(responses, "a", /^Responses: 0% response rate, 0 of 0 applications heard back\./);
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

  it("lists providers by logo and token count without visible names", async () => {
    await openMissionControl();
    const items = Array.from(card("Token usage").querySelectorAll("li"));
    expect(items.map((item) => item.title)).toEqual(["Claude", "Codex"]);
    expect(
      items.map((item) => item.querySelector('[role="img"]')?.getAttribute("aria-label")),
    ).toEqual(["Claude", "Codex"]);
    expect(
      items.map((item) => Array.from(item.querySelectorAll("span"), (span) => span.textContent)),
    ).toEqual([["1.00M"], ["240K"]]);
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
