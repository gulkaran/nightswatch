import {
  type EvalStage,
  EvalStageSchema,
  type RoutableStage,
  formatRelativeTime,
} from "@nightswatch/shared";

export const EVAL_STAGE_META: Readonly<
  Record<EvalStage, { label: string; suiteName: string; noun: string }>
> = {
  tailor_resume: {
    label: "Tailor Resume",
    suiteName: "Resume tailoring suite",
    noun: "resume",
  },
  draft_answers: { label: "Draft Answers", suiteName: "Answer drafting suite", noun: "answers" },
  extract_keywords: {
    label: "Extract Keywords",
    suiteName: "Keyword extraction suite",
    noun: "keywords",
  },
};

export const EVAL_STAGES = EvalStageSchema.options;

export function isEvalStage(stage: RoutableStage): stage is EvalStage {
  return (EVAL_STAGES as readonly string[]).includes(stage);
}

export const STAGE_ORB_CLASS: Readonly<Record<RoutableStage, string>> = {
  tailor_resume: "from-indigo-300 to-indigo-600 dark:from-indigo-300 dark:to-indigo-700",
  draft_answers: "from-sky-200 to-sky-500 dark:from-sky-300 dark:to-sky-700",
  extract_keywords: "from-violet-300 to-violet-600 dark:from-violet-300 dark:to-violet-700",
  assistant: "from-amber-200 to-amber-500 dark:from-amber-300 dark:to-amber-700",
  onboarding_conversion:
    "from-emerald-200 to-emerald-500 dark:from-emerald-300 dark:to-emerald-700",
  onboarding_research: "from-orange-200 to-orange-500 dark:from-orange-300 dark:to-orange-700",
};

export type ScoreTone = "good" | "fair" | "poor";

export function scoreTone(score: number): ScoreTone {
  if (score >= 80) return "good";
  if (score >= 65) return "fair";
  return "poor";
}

const USD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const STARTED = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatScore(score: number | null): string {
  return score === null ? "—" : score.toFixed(1);
}

export function formatPercent(value: number | null): string {
  return value === null ? "—" : `${Math.round(value)}%`;
}

export function formatUsd(value: number | null): string {
  if (value === null) return "—";
  return value > 0 && value < 0.01 ? "<$0.01" : USD.format(value);
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  const seconds = ms / 1_000;
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
  return `${Math.round(seconds / 60)} min`;
}

export function formatStarted(iso: string): string {
  return STARTED.format(new Date(iso));
}

export function formatAgo(iso: string, now = new Date()): string {
  const relative = formatRelativeTime(iso, now);
  if (relative === "now") return "just now";
  return /^\d+[smhd]$/.test(relative) ? `${relative} ago` : relative;
}

export interface EvaluationsSearch {
  compareAppId?: string;
  stage?: EvalStage;
  comparisonId?: string;
}

export function parseEvaluationsSearch(search: Record<string, unknown>): EvaluationsSearch {
  const stage = EvalStageSchema.safeParse(search.stage);
  return {
    ...(typeof search.compareAppId === "string" ? { compareAppId: search.compareAppId } : {}),
    ...(stage.success ? { stage: stage.data } : {}),
    ...(typeof search.comparisonId === "string" ? { comparisonId: search.comparisonId } : {}),
  };
}
