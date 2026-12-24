import { Temporal } from "@js-temporal/polyfill";
import {
  type CliProvider,
  CliProviderSchema,
  type MissionControlProviderUsage,
  type MissionControlUsageDay,
  type MissionControlUsageDayProvider,
  RoutableStageSchema,
  type UsageBreakdown,
  type UsageRange,
  type UsageResponse,
  type UsageTotals,
} from "@nightswatch/shared";
import { and, count, gte, inArray, lt, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { aiUsage } from "../db/schema.js";

export function getProviderUsageMetrics(
  db: AppDatabase,
  since?: string,
): MissionControlProviderUsage[] {
  const rows = db
    .select({
      provider: aiUsage.provider,
      runs: count(),
      inputTokens: sql<number>`total(${aiUsage.inputTokens})`,
      outputTokens: sql<number>`total(${aiUsage.outputTokens})`,
      costUsd: sql<number>`total(${aiUsage.costUsd})`,
    })
    .from(aiUsage)
    .where(since ? gte(aiUsage.recordedAt, since) : undefined)
    .groupBy(aiUsage.provider)
    .all();

  return CliProviderSchema.options.map((provider) => {
    const { runs, inputTokens, outputTokens, costUsd } = rows.find(
      (row) => row.provider === provider,
    ) ?? {
      runs: 0,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    };
    return {
      provider,
      runs,
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      costUsd,
    };
  });
}

export function getDailyProviderUsageSeries(
  db: AppDatabase,
  options: {
    today: Temporal.PlainDate;
    timezone: string;
    days: number;
    enabledProviders: ReadonlySet<CliProvider>;
  },
): MissionControlUsageDay[] {
  const { today, timezone, days, enabledProviders } = options;
  if (days <= 0) {
    return [];
  }

  const firstDay = today.subtract({ days: days - 1 });
  const dayBuckets = new Map<
    string,
    {
      date: string;
      totalTokens: number;
      runs: number;
      costUsd: number;
      providers: Map<CliProvider, MissionControlUsageDayProvider>;
    }
  >();

  for (let offset = 0; offset < days; offset += 1) {
    const date = firstDay.add({ days: offset }).toString();
    dayBuckets.set(date, {
      date,
      totalTokens: 0,
      runs: 0,
      costUsd: 0,
      providers: new Map(),
    });
  }

  if (enabledProviders.size > 0) {
    const startIso = firstDay
      .toZonedDateTime(timezone)
      .toInstant()
      .toString({ fractionalSecondDigits: 3 });
    const endExclusiveIso = today
      .add({ days: 1 })
      .toZonedDateTime(timezone)
      .toInstant()
      .toString({ fractionalSecondDigits: 3 });

    const rows = db
      .select({
        recordedAt: aiUsage.recordedAt,
        provider: aiUsage.provider,
        inputTokens: aiUsage.inputTokens,
        outputTokens: aiUsage.outputTokens,
        costUsd: aiUsage.costUsd,
      })
      .from(aiUsage)
      .where(
        and(
          gte(aiUsage.recordedAt, startIso),
          lt(aiUsage.recordedAt, endExclusiveIso),
          inArray(aiUsage.provider, [...enabledProviders]),
        ),
      )
      .all();

    for (const row of rows) {
      if (!enabledProviders.has(row.provider)) continue;
      const dateKey = Temporal.Instant.from(row.recordedAt)
        .toZonedDateTimeISO(timezone)
        .toPlainDate()
        .toString();
      const bucket = dayBuckets.get(dateKey);
      if (!bucket) continue;

      const tokens = (row.inputTokens ?? 0) + (row.outputTokens ?? 0);
      const costUsd = row.costUsd ?? 0;
      bucket.totalTokens += tokens;
      bucket.runs += 1;
      bucket.costUsd += costUsd;

      const existing = bucket.providers.get(row.provider);
      if (existing) {
        existing.tokens += tokens;
        existing.runs += 1;
        existing.costUsd += costUsd;
      } else {
        bucket.providers.set(row.provider, {
          provider: row.provider,
          tokens,
          runs: 1,
          costUsd,
        });
      }
    }
  }

  return Array.from(dayBuckets.values(), (bucket) => ({
    date: bucket.date,
    totalTokens: bucket.totalTokens,
    runs: bucket.runs,
    costUsd: bucket.costUsd,
    providers: CliProviderSchema.options
      .map((provider) => bucket.providers.get(provider))
      .filter((entry): entry is MissionControlUsageDayProvider => entry !== undefined),
  }));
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
