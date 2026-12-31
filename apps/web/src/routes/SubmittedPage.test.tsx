// @vitest-environment jsdom
import {
  byName,
  click,
  makeApplication,
  makeMissionControl,
  mountApp,
} from "@/test/mission-control";
import { act } from "react";
import { afterEach, expect, it } from "vitest";

const missionControl = makeMissionControl({
  submitted: [
    makeApplication({
      id: "a",
      title: "Role A",
      company: "Apple",
      submittedAt: "2026-12-24T15:00:00.000Z",
      updatedAt: "2026-12-24T15:00:00.000Z",
      matchScore: 60,
    }),
    makeApplication({
      id: "b",
      title: "Role B",
      company: "Notion",
      submittedAt: "2026-12-24T03:30:00.000Z",
      updatedAt: "2026-12-24T18:00:00.000Z",
      status: "interviewing",
      matchScore: 95,
    }),
    makeApplication({
      id: "c",
      title: "Role C",
      company: "Linear",
      submittedAt: "2025-12-24T15:00:00.000Z",
      updatedAt: "2026-12-20T15:00:00.000Z",
      status: "rejected",
      matchScore: 75,
    }),
  ],
});

type App = Awaited<ReturnType<typeof mountApp>>;
let app: App;

const rows = () =>
  Array.from(
    app.main().querySelectorAll("ul > li"),
    (row) => /Role \w/.exec(row.textContent ?? "")?.[0],
  );
const button = (name: string | RegExp) => byName(document.body, "button", name);
const header = () => app.main().querySelector("header")?.textContent;

afterEach(() => app.unmount());

it("opens one day from the Activity card with its chip and only its applications", async () => {
  app = await mountApp("/", missionControl);
  await click(byName(app.main(), "button", "View 5 applications submitted on Dec 23"));
  await app.settle();
  expect(app.location()).toEqual({ path: "/submitted", search: { date: "2026-12-23" } });
  expect(app.main().textContent).toContain("DateisDec 23");
  expect(rows()).toEqual(["Role B"]);
  expect(header()).toContain("1 / 3");
});

it("keeps the Date filter and the URL in step both ways", async () => {
  app = await mountApp("/submitted?date=2026-12-24", missionControl);
  expect(rows()).toEqual(["Role A"]);

  await click(button("Dec 24"));
  expect(button(/^Yesterday/).textContent).toBe("Yesterday1");
  await click(button(/^Yesterday/));
  expect(app.location().search).toEqual({ date: "2026-12-23" });
  expect(rows()).toEqual(["Role B"]);

  await click(button("Previous month"));
  await click(button("Nov 30, 0 applications"));
  expect(app.location().search).toEqual({ date: "2026-11-30" });
  expect(rows()).toEqual([]);
  expect(app.main().textContent).toContain("No applications match your current filters.");

  await click(button("Clear filters"));
  expect(app.location().search).toEqual({});
  expect(rows()).toHaveLength(3);
  expect(header()).toBe("Submitted3FiltersSort by");
});

it("names the year on a chip from another year and removes it with the chip", async () => {
  app = await mountApp("/submitted?date=2025-12-24", missionControl);
  expect(app.main().textContent).toContain("DateisDec 24, 2025");
  expect(rows()).toEqual(["Role C"]);
  await click(button("Remove Date filter"));
  expect(app.location().search).toEqual({});
  expect(rows()).toHaveLength(3);
});

it.each(["2026-02-30", "2026-13-45", "yesterday"])("ignores ?date=%s", async (date) => {
  app = await mountApp(`/submitted?date=${date}`, missionControl);
  expect(rows()).toHaveLength(3);
  expect(header()).toBe("Submitted3FiltersSort by");
});

it("orders rows by the chosen sort, not by last update", async () => {
  app = await mountApp("/submitted", missionControl);
  expect(rows()).toEqual(["Role A", "Role B", "Role C"]);
  await click(button("Sort ascending"));
  expect(rows()).toEqual(["Role C", "Role B", "Role A"]);
  expect(app.main().textContent).toContain("Date submittedAscending");
});

it("filters by status and search from the shared toolbar", async () => {
  app = await mountApp("/submitted", missionControl);
  await click(button("Filters"));
  const items = Array.from(
    document.querySelectorAll('[role="menuitem"]'),
    (item) => item.textContent,
  );
  expect(items).toEqual([
    "Company",
    "Location",
    "Work mode",
    "Salary",
    "Match score",
    "Date",
    "Status",
  ]);
  await click(byName(document.body, '[role="menuitem"]', "Status"));
  await click(byName(document.body, '[role="menuitemcheckbox"]', /^Interviewing/));
  expect(rows()).toEqual(["Role B"]);
  expect(app.location().search).toEqual({ status: "interviewing" });

  const search = app
    .main()
    .querySelector<HTMLInputElement>('input[placeholder="Search submitted..."]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      search,
      "apple",
    );
    search?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(rows()).toEqual([]);
  expect(header()).toContain("0 / 3");
});

it("renders active and rejected status pills beside match scores and syncs ?status= from the URL", async () => {
  app = await mountApp("/submitted", missionControl);
  const items = Array.from(app.main().querySelectorAll("ul > li"));
  expect(items[0]?.textContent).not.toContain("Submitted");
  expect(items[1]?.textContent).toContain("Interviewing");
  expect(items[2]?.textContent).toContain("Rejected");
  await app.unmount();

  app = await mountApp("/submitted?status=active", missionControl);
  expect(rows()).toEqual(["Role B"]);
  expect(header()).toContain("1 / 3");

  await click(button("Remove Status filter"));
  expect(app.location().search).toEqual({});
  expect(rows()).toHaveLength(3);
  await app.unmount();

  app = await mountApp("/submitted?status=bogus", missionControl);
  expect(rows()).toHaveLength(3);
});
