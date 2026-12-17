import { queryKeys } from "@/lib/api";
import type { UsagePlan, UsageResponse, UsageTotals } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { UsagePage } from "./UsagePage";

function renderUsage(
  totals: UsageTotals,
  windows: UsagePlan["windows"] = [],
  stages: UsageResponse["stages"] = [
    { stage: "draft_answers", providers: [{ provider: "codex", ...totals }], ...totals },
  ],
) {
  const client = new QueryClient();
  client.setQueryData(queryKeys.usage("7d"), {
    totals,
    stages,
    series: [
      { date: "2026-12-01", ...totals, providers: stages.flatMap((stage) => stage.providers) },
    ],
  });
  client.setQueryData(
    queryKeys.usagePlans,
    { plans: [{ provider: "agy", windows }] },
    { updatedAt: Date.parse("2026-12-01T00:00:00Z") },
  );
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <UsagePage />
    </QueryClientProvider>,
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getMetricCardValue(html: string, label: string): string {
  const match = new RegExp(
    `<button[^>]*>\\s*<span[^>]*>${escapeRegExp(label)}</span>\\s*<span[^>]*>([^<]+)</span>\\s*</button>`,
  ).exec(html);
  expect(match, `expected metric card for ${label}`).not.toBeNull();
  return match?.[1] ?? "";
}

function getStageRow(html: string, stageLabel: string): { title: string; cells: string[] } {
  const match = new RegExp(
    `<tr[^>]*title="([^"]*)"[^>]*>\\s*<th[^>]*>${escapeRegExp(stageLabel)}</th>([\\s\\S]*?)</tr>`,
  ).exec(html);
  expect(match, `expected stage row for ${stageLabel}`).not.toBeNull();
  const cells = Array.from(
    (match?.[2] ?? "").matchAll(/<td[^>]*>([^<]*)<\/td>/g),
    (m) => m[1] ?? "",
  );
  return { title: match?.[1] ?? "", cells };
}

function getWindowRow(html: string, label: string): string {
  const match = new RegExp(
    `<div[^>]*>\\s*<span[^>]*>${escapeRegExp(label)}</span>[\\s\\S]*?</div>`,
  ).exec(html);
  expect(match, `expected plan window row for ${label}`).not.toBeNull();
  return match?.[0] ?? "";
}

it("distinguishes missing usage from free runs and an unavailable plan from a depleted one", () => {
  const unmeteredOnly = renderUsage({
    runs: 1,
    tokens: 0,
    costUsd: 0,
    unmeteredRuns: 1,
    unpricedRuns: 1,
  });
  expect(getMetricCardValue(unmeteredOnly, "Tokens")).toBe("—");
  expect(getMetricCardValue(unmeteredOnly, "Est. cost")).toBe("—");
  expect(getMetricCardValue(unmeteredOnly, "Runs")).toBe("1");
  expect(getStageRow(unmeteredOnly, "Answer Drafting").cells).toEqual(["—", "—", "1"]);
  expect(unmeteredOnly).toContain("No tokens recorded");
  expect(unmeteredOnly).toContain("Unavailable");
  expect(unmeteredOnly).not.toContain("$0.00");

  const mixed = renderUsage(
    { runs: 2, tokens: 1200, costUsd: 0, unmeteredRuns: 1, unpricedRuns: 1 },
    [],
    [
      {
        stage: "draft_answers",
        providers: [],
        runs: 1,
        tokens: 0,
        costUsd: 0,
        unmeteredRuns: 1,
        unpricedRuns: 1,
      },
      {
        stage: "tailor_resume",
        providers: [],
        runs: 1,
        tokens: 1200,
        costUsd: 0,
        unmeteredRuns: 0,
        unpricedRuns: 0,
      },
    ],
  );
  expect(getStageRow(mixed, "Answer Drafting").cells).toEqual(["—", "—", "1"]);
  expect(getStageRow(mixed, "Resume Tailoring").cells).toEqual(["1.20K", "$0.00", "1"]);
});

it("marks partial prices and keeps a reported zero balance", () => {
  const html = renderUsage(
    { runs: 2, tokens: 2400, costUsd: 0.42, unmeteredRuns: 0, unpricedRuns: 1 },
    [{ label: "Weekly", remainingPercent: 0, resetsAt: null }],
  );
  expect(getMetricCardValue(html, "Tokens")).toBe("2.40K");
  expect(getMetricCardValue(html, "Est. cost")).toBe("$0.42+");
  expect(getMetricCardValue(html, "Runs")).toBe("2");

  const stageRow = getStageRow(html, "Answer Drafting");
  expect(stageRow.cells).toEqual(["2.40K", "$0.42+", "2"]);
  expect(stageRow.title).toContain("1 run without pricing");
  expect(stageRow.title).toContain("2,400 tokens");

  const weeklyRow = getWindowRow(html, "Weekly");
  expect(weeklyRow).toContain(">0%<");
  expect(weeklyRow).toContain("width:0%");
  expect(html).not.toContain("Unavailable");
});

it("shows the time left for each window and leaves unknown reset times unavailable", () => {
  const html = renderUsage({ runs: 0, tokens: 0, costUsd: 0, unmeteredRuns: 0, unpricedRuns: 0 }, [
    { label: "Weekly", remainingPercent: 40, resetsAt: "2026-12-02T14:00:00Z" },
    { label: "5h", remainingPercent: 85, resetsAt: "2026-12-01T02:15:00Z" },
    { label: "Other", remainingPercent: 100, resetsAt: null },
  ]);

  const weeklyRow = getWindowRow(html, "Weekly");
  expect(weeklyRow).toContain(">40%<");
  expect(weeklyRow).toContain("1d 14h");
  expect(weeklyRow).not.toContain("2h 15m");

  const fiveHourRow = getWindowRow(html, "5h");
  expect(fiveHourRow).toContain(">85%<");
  expect(fiveHourRow).toContain("2h 15m");
  expect(fiveHourRow).not.toContain("1d 14h");

  const otherRow = getWindowRow(html, "Other");
  expect(otherRow).toContain(">100%<");
  expect(otherRow).toContain('title="Reset time unavailable"');
  expect(otherRow).toContain(">—<");
});

it("shows provider costs and tokens even when one provider has no pricing", () => {
  const totals = { runs: 2, tokens: 250, costUsd: 0.15, unmeteredRuns: 0, unpricedRuns: 1 };
  const html = renderUsage(
    totals,
    [],
    [
      {
        stage: "assistant",
        ...totals,
        providers: [
          { ...totals, provider: "codex", runs: 1, tokens: 200, unpricedRuns: 0 },
          { ...totals, provider: "claude", runs: 1, tokens: 50, costUsd: 0 },
        ],
      },
    ],
  );
  expect(html).toMatch(/Codex<\/th><td[^>]*>200<\/td><td[^>]*>\$0.15</);
  expect(html).toMatch(/Claude<\/th><td[^>]*>50<\/td><td[^>]*>—</);
});
