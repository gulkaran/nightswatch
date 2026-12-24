import { Temporal } from "@js-temporal/polyfill";
import { expect, it } from "vitest";
import { aiUsage } from "../db/schema.js";
import { openTestDatabase } from "../db/test-db.js";
import { getDailyProviderUsageSeries, getProviderUsageMetrics, usageReport } from "./report.js";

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

it("aggregates provider usage metrics including costUsd and null-safe counts", () => {
  const handle = openTestDatabase();
  try {
    handle.db
      .insert(aiUsage)
      .values([
        {
          recordedAt: "2026-12-01T10:00:00.000Z",
          stage: "tailor_resume",
          provider: "claude",
          inputTokens: 1000,
          outputTokens: 250,
          costUsd: 0.12,
        },
        {
          recordedAt: "2026-12-05T10:00:00.000Z",
          stage: "draft_answers",
          provider: "claude",
          inputTokens: null,
          outputTokens: null,
          costUsd: null,
        },
        {
          recordedAt: "2026-11-30T23:59:59.000Z",
          stage: "tailor_resume",
          provider: "codex",
          inputTokens: 500,
          outputTokens: 100,
          costUsd: 0.05,
        },
      ])
      .run();

    const metrics = getProviderUsageMetrics(handle.db, "2026-12-01T00:00:00.000Z");
    expect(metrics).toEqual([
      { provider: "codex", runs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
      {
        provider: "claude",
        runs: 2,
        inputTokens: 1000,
        outputTokens: 250,
        totalTokens: 1250,
        costUsd: 0.12,
      },
      { provider: "agy", runs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 },
    ]);
  } finally {
    handle.close();
  }
});

it("builds a contiguous timezone-bucketed daily provider series filtered to enabled providers", () => {
  const handle = openTestDatabase();
  try {
    handle.db
      .insert(aiUsage)
      .values([
        {
          recordedAt: "2026-11-17T04:59:59.999Z",
          stage: "tailor_resume",
          provider: "codex",
          inputTokens: 999,
          outputTokens: 1,
          costUsd: 0.99,
        },
        {
          recordedAt: "2026-11-17T05:00:00.000Z",
          stage: "tailor_resume",
          provider: "codex",
          inputTokens: 400,
          outputTokens: 100,
          costUsd: 0.04,
        },
        {
          recordedAt: "2026-12-17T02:00:00.000Z",
          stage: "draft_answers",
          provider: "codex",
          inputTokens: 800,
          outputTokens: 200,
          costUsd: 0.1,
        },
        {
          recordedAt: "2026-12-17T02:05:00.000Z",
          stage: "extract_keywords",
          provider: "agy",
          inputTokens: null,
          outputTokens: null,
          costUsd: null,
        },
        {
          recordedAt: "2026-12-17T02:10:00.000Z",
          stage: "tailor_resume",
          provider: "claude",
          inputTokens: 5000,
          outputTokens: 1000,
          costUsd: 0.5,
        },
        {
          recordedAt: "2026-12-17T05:00:00.000Z",
          stage: "tailor_resume",
          provider: "codex",
          inputTokens: 700,
          outputTokens: 300,
          costUsd: 0.2,
        },
      ])
      .run();

    const series = getDailyProviderUsageSeries(handle.db, {
      today: Temporal.PlainDate.from("2026-12-16"),
      timezone: "America/Toronto",
      days: 30,
      enabledProviders: new Set(["codex", "agy"]),
    });

    expect(series).toHaveLength(30);
    expect(series[0]).toEqual({
      date: "2026-11-17",
      totalTokens: 500,
      runs: 1,
      costUsd: 0.04,
      providers: [{ provider: "codex", tokens: 500, runs: 1, costUsd: 0.04 }],
    });
    expect(series[1]).toEqual({
      date: "2026-11-18",
      totalTokens: 0,
      runs: 0,
      costUsd: 0,
      providers: [],
    });
    expect(series.at(-1)).toEqual({
      date: "2026-12-16",
      totalTokens: 1000,
      runs: 2,
      costUsd: 0.1,
      providers: [
        { provider: "codex", tokens: 1000, runs: 1, costUsd: 0.1 },
        { provider: "agy", tokens: 0, runs: 1, costUsd: 0 },
      ],
    });
  } finally {
    handle.close();
  }
});
