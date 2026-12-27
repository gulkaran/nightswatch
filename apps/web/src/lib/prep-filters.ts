import type { PrepTrackFilters } from "@/lib/prep-api";
import { PrepDifficultySchema, PrepStatusSchema } from "@nightswatch/shared";

export type PrepFilterKey = "q" | "pattern" | "company" | "difficulty" | "status";
export type PrepIndexFilters = Pick<PrepTrackFilters, PrepFilterKey>;

/** Reads filters from the URL. Every key is present so an invalid value is cleared, not kept. */
export function parsePrepFilters(search: Record<string, unknown>): PrepIndexFilters {
  const text = (value: unknown) =>
    typeof value === "string" || typeof value === "number"
      ? String(value).trim() || undefined
      : undefined;
  return {
    q: text(search.q),
    pattern: text(search.pattern),
    company: text(search.company),
    difficulty: PrepDifficultySchema.safeParse(search.difficulty).data,
    status: PrepStatusSchema.safeParse(search.status).data,
  };
}

export function hasPrepFilters(filters: PrepIndexFilters): boolean {
  return Object.values(filters).some((value) => value !== undefined);
}
