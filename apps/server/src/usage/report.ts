import {
  CliProviderSchema,
  type ProviderUsageMetric,
  RoutableStageSchema,
  type UsageBreakdown,
  type UsageRange,
  type UsageResponse,
  type UsageTotals,
} from "@nightswatch/shared";
import { count, gte, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { aiUsage } from "../db/schema.js";

export function getProviderUsageMetrics(db: AppDatabase, since?: string): ProviderUsageMetric[] {
  const rows = db
    .select({
      provider: aiUsage.provider,
      runs: count(),
      inputTokens: sql<number>`total(${aiUsage.inputTokens})`,
      outputTokens: sql<number>`total(${aiUsage.outputTokens})`,
    })
    .from(aiUsage)
    .where(since ? gte(aiUsage.recordedAt, since) : undefined)
    .groupBy(aiUsage.provider)
    .all();

  return CliProviderSchema.options.map((provider) => {
    const { runs, inputTokens, outputTokens } = rows.find((row) => row.provider === provider) ?? {
      runs: 0,
      inputTokens: 0,
      outputTokens: 0,
    };
    return { provider, runs, inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
  });
}

function emptyTotals(): UsageTotals {
  return { runs: 0, tokens: 0, costUsd: 0, unpricedRuns: 0, unmeteredRuns: 0 };
}

function add(target: UsageTotals, row: UsageTotals) {
  target.runs += row.runs;
  target.tokens += row.tokens;
  target.costUsd += row.costUsd;
  target.unpricedRuns += row.unpricedRuns;
  target.unmeteredRuns += row.unmeteredRuns;
}

function emptyBreakdown(): UsageBreakdown {
  return {
    ...emptyTotals(),
    providers: CliProviderSchema.options.map((provider) => ({ provider, ...emptyTotals() })),
  };
}

function activeProviders<T extends UsageBreakdown>(bucket: T) {
  return { ...bucket, providers: bucket.providers.filter((item) => item.runs > 0) };
}

function dateKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function usageReport(db: AppDatabase, range: UsageRange, now = new Date()): UsageResponse {
  const monthly = range === "all";
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - (range === "7d" ? 6 : 29),
  );
  const bucket = monthly
    ? sql<string>`date(${aiUsage.recordedAt}, 'localtime', 'start of month')`
    : sql<string>`date(${aiUsage.recordedAt}, 'localtime')`;
  const rows = db
    .select({
      date: bucket,
      stage: aiUsage.stage,
      provider: aiUsage.provider,
      runs: count(),
      tokens: sql<number>`total(${aiUsage.inputTokens}) + total(${aiUsage.outputTokens})`,
      costUsd: sql<number>`total(${aiUsage.costUsd})`,
      unpricedRuns: sql<number>`count(*) - count(${aiUsage.costUsd})`,
      unmeteredRuns: sql<number>`count(*) - count(${aiUsage.inputTokens} + ${aiUsage.outputTokens})`,
    })
    .from(aiUsage)
    .where(monthly ? undefined : gte(aiUsage.recordedAt, start.toISOString()))
    .groupBy(bucket, aiUsage.stage, aiUsage.provider)
    .orderBy(bucket)
    .all();

  const totals = emptyTotals();
  const stages = new Map(
    RoutableStageSchema.options.map((stage) => [stage, { stage, ...emptyBreakdown() }]),
  );
  const series = new Map<string, UsageBreakdown & { date: string }>();
  const cursor = monthly ? new Date(`${rows[0]?.date ?? dateKey(now)}T00:00:00`) : start;
  if (monthly) cursor.setDate(1);
  while (cursor <= now) {
    const date = dateKey(cursor);
    series.set(date, { date, ...emptyBreakdown() });
    if (monthly) cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setDate(cursor.getDate() + 1);
  }
  for (const row of rows) {
    add(totals, row);
    for (const bucket of [stages.get(row.stage), series.get(row.date)]) {
      if (!bucket) continue;
      add(bucket, row);
      const provider = bucket.providers.find((item) => item.provider === row.provider);
      if (provider) add(provider, row);
    }
  }
  return {
    totals,
    stages: [...stages.values()].map(activeProviders),
    series: [...series.values()].map(activeProviders),
  };
}
