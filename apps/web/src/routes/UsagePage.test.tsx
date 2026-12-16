import { queryKeys } from "@/lib/api";
import type { UsagePlan, UsageTotals } from "@nightswatch/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { UsagePage } from "./UsagePage";

function renderUsage(totals: UsageTotals, windows: UsagePlan["windows"] = []) {
  const client = new QueryClient();
  client.setQueryData(queryKeys.usage("7d"), {
    totals,
    stages: [{ stage: "draft_answers", ...totals }],
    series: [{ date: "2026-12-01", ...totals }],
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

it("distinguishes missing usage from free runs and an unavailable plan from a depleted one", () => {
  const html = renderUsage({ runs: 1, tokens: 0, costUsd: 0, unmeteredRuns: 1, unpricedRuns: 1 });
  expect(html).toContain("Answer Drafting");
  expect(html).toContain("No tokens recorded");
  expect(html).toContain("Unavailable");
  expect(html).not.toContain("$0.00");
});

it("marks partial prices and keeps a reported zero balance", () => {
  const html = renderUsage(
    { runs: 2, tokens: 2400, costUsd: 0.42, unmeteredRuns: 0, unpricedRuns: 1 },
    [{ label: "Weekly", remainingPercent: 0, resetsAt: null }],
  );
  expect(html).toContain("$0.42+");
  expect(html).toContain("1 run without pricing");
  expect(html).toContain("2,400 tokens");
  expect(html).toContain("0%");
  expect(html).not.toContain("Unavailable");
});

it("shows the time left for each window and leaves unknown reset times unavailable", () => {
  const html = renderUsage({ runs: 0, tokens: 0, costUsd: 0, unmeteredRuns: 0, unpricedRuns: 0 }, [
    { label: "Weekly", remainingPercent: 40, resetsAt: "2026-12-02T14:00:00Z" },
    { label: "5h", remainingPercent: 85, resetsAt: "2026-12-01T02:15:00Z" },
    { label: "Other", remainingPercent: 100, resetsAt: null },
  ]);
  expect(html).toContain("1d 14h");
  expect(html).toContain("2h 15m");
  expect(html).toContain("Reset time unavailable");
});
