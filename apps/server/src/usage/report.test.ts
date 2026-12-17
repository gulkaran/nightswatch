import { expect, it } from "vitest";
import { aiUsage } from "../db/schema.js";
import { openTestDatabase } from "../db/test-db.js";
import { usageReport } from "./report.js";

it("includes the first local day, fills gaps and groups all time by calendar month", () => {
  const handle = openTestDatabase();
  try {
    const now = new Date(2026, 2, 12, 14);
    for (const age of [0, 6, 7, 29, 30, 120]) {
      handle.db
        .insert(aiUsage)
        .values({
          stage: "tailor_resume",
          provider: "claude",
          recordedAt: new Date(2026, 2, 12 - age).toISOString(),
          inputTokens: 110,
          outputTokens: 20,
          costUsd: 0.05,
        })
        .run();
    }
    const week = usageReport(handle.db, "7d", now);
    expect(week.series.map((row) => row.tokens)).toEqual([130, 0, 0, 0, 0, 0, 130]);
    const month = usageReport(handle.db, "month", now);
    expect(month.series).toHaveLength(30);
    expect(month.totals.runs).toBe(4);
    const all = usageReport(handle.db, "all", now);
    expect(all.series.map((row) => row.runs)).toEqual([1, 0, 0, 2, 3]);
    expect(all.totals.tokens).toBe(780);
  } finally {
    handle.close();
  }
});

it("splits stage totals by provider across days in the selected range", () => {
  const handle = openTestDatabase();
  try {
    const now = new Date(2026, 2, 12, 14);
    const run = {
      recordedAt: now.toISOString(),
      stage: "tailor_resume",
      provider: "codex",
      inputTokens: 100,
      outputTokens: 25,
      costUsd: 0.25,
    } as const;
    handle.db
      .insert(aiUsage)
      .values([
        run,
        { ...run, recordedAt: new Date(2026, 2, 11).toISOString(), costUsd: null },
        { ...run, provider: "claude", inputTokens: null, outputTokens: null, costUsd: 0 },
        { ...run, stage: "assistant" },
        { ...run, recordedAt: new Date(2026, 2, 1).toISOString() },
      ])
      .run();

    const report = usageReport(handle.db, "7d", now);
    expect(report.stages.find((row) => row.stage === "tailor_resume")).toMatchObject({
      runs: 3,
      tokens: 250,
      costUsd: 0.25,
      providers: [
        {
          provider: "codex",
          runs: 2,
          tokens: 250,
          costUsd: 0.25,
          unpricedRuns: 1,
          unmeteredRuns: 0,
        },
        { provider: "claude", runs: 1, tokens: 0, costUsd: 0, unpricedRuns: 0, unmeteredRuns: 1 },
      ],
    });
    expect(report.series.at(-1)?.providers).toMatchObject([
      { provider: "codex", runs: 2, tokens: 250, costUsd: 0.5, unpricedRuns: 0 },
      { provider: "claude", runs: 1, tokens: 0, costUsd: 0, unmeteredRuns: 1 },
    ]);
    expect(report.series.at(-2)?.providers).toMatchObject([
      { provider: "codex", runs: 1, unpricedRuns: 1 },
    ]);
    expect(report.series[0]?.providers).toEqual([]);
    expect(usageReport(handle.db, "all", now).series.at(-1)?.providers).toMatchObject([
      { provider: "codex", runs: 4, tokens: 500, costUsd: 0.75, unpricedRuns: 1 },
      { provider: "claude", runs: 1 },
    ]);
    expect(report.totals.runs).toBe(4);
  } finally {
    handle.close();
  }
});
