import { z } from "zod";
import { CliProviderSchema, RoutableStageSchema } from "./domain.js";

export const UsageRangeSchema = z.enum(["7d", "month", "all"]);
export type UsageRange = z.infer<typeof UsageRangeSchema>;

const count = z.number().int().nonnegative();
const UsageTotalsSchema = z.object({
  runs: count,
  tokens: count,
  costUsd: z.number().finite().nonnegative(),
  unpricedRuns: count,
  unmeteredRuns: count,
});
export type UsageTotals = z.infer<typeof UsageTotalsSchema>;

const UsageBreakdownSchema = UsageTotalsSchema.extend({
  providers: z.array(UsageTotalsSchema.extend({ provider: CliProviderSchema })),
});
export type UsageBreakdown = z.infer<typeof UsageBreakdownSchema>;

export const UsageResponseSchema = z.object({
  totals: UsageTotalsSchema,
  series: z.array(UsageBreakdownSchema.extend({ date: z.string().date() })),
  stages: z.array(UsageBreakdownSchema.extend({ stage: RoutableStageSchema })),
});
export type UsageResponse = z.infer<typeof UsageResponseSchema>;

const UsagePlanSchema = z.object({
  provider: CliProviderSchema,
  windows: z.array(
    z.object({
      label: z.string().min(1),
      remainingPercent: z.number().min(0).max(100),
      resetsAt: z.string().datetime().nullable(),
    }),
  ),
});
export type UsagePlan = z.infer<typeof UsagePlanSchema>;
export const UsagePlansResponseSchema = z.object({ plans: z.array(UsagePlanSchema) });
export type UsagePlansResponse = z.infer<typeof UsagePlansResponseSchema>;
