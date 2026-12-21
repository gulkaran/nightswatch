import type { RoutableStage } from "@nightswatch/shared";
import type { AppDatabase } from "../db/client.js";
import { aiUsage } from "../db/schema.js";
import { AGY_THINKING_ID_SUFFIX_RE } from "../providers/inspect.js";

export type UsageEvent = Omit<typeof aiUsage.$inferSelect, "id" | "recordedAt" | "stage">;

// LiteLLM model_prices_and_context_window.json, standard USD per million tokens, 2026-12-15.
const prices = new Map<string, [input: number, cached: number, output: number]>([
  ["gpt-6.3-astra", [8, 0.4, 40]],
  ["gpt-6.2-astra", [8, 0.4, 40]],
  ["gpt-6.2-sol", [2, 0.1, 10]],
  ["gpt-6.1-sol", [2, 0.1, 10]],
  ["gpt-6.1-terra", [1, 0.05, 5]],
  ["gpt-6-astra", [10, 1, 50]],
  ["gpt-6-sol", [2, 0.2, 10]],
  ["gemini-4-hydrogen", [1.5, 0.075, 7.5]],
  ["gemini-4-neon", [3, 0.15, 15]],
  ["gemini-4-carbon", [4, 0.2, 20]],
  ["claude-opus-5-5", [4, 0.2, 20]],
  ["claude-sonnet-5-5", [2, 0.1, 10]],
  ["claude-haiku-5-5", [0.1, 0.01, 0.5]],
  ["claude-fable-5-2", [8, 0.2, 40]],
]);

export function estimateCost({ model, inputTokens, cachedInputTokens, outputTokens }: UsageEvent) {
  const rates = model && prices.get(model.replace(AGY_THINKING_ID_SUFFIX_RE, ""));
  if (!rates || inputTokens === null || outputTokens === null) return null;
  const [input, cached, output] = rates;
  const hits = Math.min(inputTokens, cachedInputTokens ?? 0);
  return ((inputTokens - hits) * input + hits * cached + outputTokens * output) / 1_000_000;
}

export function usageRecorder(db: AppDatabase, stage: RoutableStage) {
  return (event: UsageEvent) => {
    db.insert(aiUsage)
      .values({
        ...event,
        stage,
        recordedAt: new Date().toISOString(),
        costUsd: event.costUsd ?? estimateCost(event),
      })
      .run();
  };
}
