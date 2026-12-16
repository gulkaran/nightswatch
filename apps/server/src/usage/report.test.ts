import { expect, it } from "vitest";
import { openDatabase } from "../db/client.js";
import { aiUsage } from "../db/schema.js";
import { usageReport } from "./report.js";

it("includes the first local day, fills gaps and groups all time by calendar month", () => {
  const handle = openDatabase(":memory:");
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
