import { z } from "zod";
import { ResumeScoreComparisonSchema } from "./api.js";
import {
  CliProviderSchema,
  KeywordSpanSchema,
  ResumeValidationMetricsSchema,
  RoutableStageSchema,
  ThinkingLevelSchema,
} from "./domain.js";
import { ApplicationFieldSchema } from "./form.js";
import { ResumeDiffHunkSchema, ResumeDocumentSchema } from "./resume-document.js";

export const EvalStageSchema = z.enum(["tailor_resume", "draft_answers", "extract_keywords"]);
export type EvalStage = z.infer<typeof EvalStageSchema>;

export const EvalRunStatusSchema = z.enum(["queued", "running", "succeeded", "failed"]);
export type EvalRunStatus = z.infer<typeof EvalRunStatusSchema>;

export const EvalCheckCategorySchema = z.enum(["task_success", "compliance", "efficiency"]);
export type EvalCheckCategory = z.infer<typeof EvalCheckCategorySchema>;

export const EvalLetterGradeSchema = z.enum([
  "A+",
  "A",
  "A-",
  "B+",
  "B",
  "B-",
  "C+",
  "C",
  "C-",
  "D",
  "F",
]);
export type EvalLetterGrade = z.infer<typeof EvalLetterGradeSchema>;

export function scoreToLetterGrade(score: number): EvalLetterGrade {
  if (score >= 97) return "A+";
  if (score >= 93) return "A";
  if (score >= 90) return "A-";
  if (score >= 87) return "B+";
  if (score >= 83) return "B";
  if (score >= 80) return "B-";
  if (score >= 77) return "C+";
  if (score >= 73) return "C";
  if (score >= 70) return "C-";
  if (score >= 60) return "D";
  return "F";
}

export const EvalMetricCheckSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  category: EvalCheckCategorySchema,
  passed: z.boolean(),
  score: z.number().min(0).max(100),
  detail: z.string(),
});
export type EvalMetricCheck = z.infer<typeof EvalMetricCheckSchema>;

export const EvalCaseScoreSchema = z.object({
  overallScore: z.number().min(0).max(100),
  passed: z.boolean(),
  taskSuccess: z.number().min(0).max(100),
  compliance: z.number().min(0).max(100),
  efficiency: z.number().min(0).max(100),
  violations: z.number().int().nonnegative(),
  checks: z.array(EvalMetricCheckSchema),
  summaryMetrics: z.record(z.union([z.number(), z.string(), z.boolean(), z.null()])),
});
export type EvalCaseScore = z.infer<typeof EvalCaseScoreSchema>;

export const EvalDatasetCaseDotSchema = z.object({
  caseId: z.string().min(1),
  label: z.string().min(1),
  passed: z.boolean(),
  regressed: z.boolean(),
  score: z.number().min(0).max(100),
});
export type EvalDatasetCaseDot = z.infer<typeof EvalDatasetCaseDotSchema>;

export const EvalDatasetSummarySchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  stage: EvalStageSchema,
  version: z.number().int().positive(),
  description: z.string(),
  caseCount: z.number().int().nonnegative(),
  latestRunId: z.string().nullable(),
  latestRunAt: z.string().datetime({ offset: true }).nullable(),
  passRate: z.number().min(0).max(100).nullable(),
  passedCount: z.number().int().nonnegative(),
  latestCaseDots: z.array(EvalDatasetCaseDotSchema),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
});
export type EvalDatasetSummary = z.infer<typeof EvalDatasetSummarySchema>;

export const EvalDatasetCaseSummarySchema = z.object({
  id: z.string().min(1),
  datasetId: z.string().min(1),
  position: z.number().int().nonnegative(),
  label: z.string().min(1),
  company: z.string(),
  roleTitle: z.string(),
  applicationId: z.string().nullable(),
  hasTrap: z.boolean(),
});
export type EvalDatasetCaseSummary = z.infer<typeof EvalDatasetCaseSummarySchema>;

export const EvalRunSummarySchema = z.object({
  id: z.string().min(1),
  runCode: z.string().min(1),
  datasetId: z.string().min(1),
  datasetCode: z.string().min(1),
  datasetName: z.string().min(1),
  datasetVersion: z.number().int().positive(),
  stage: EvalStageSchema,
  status: EvalRunStatusSchema,
  provider: CliProviderSchema,
  model: z.string().min(1),
  thinkingLevel: ThinkingLevelSchema,
  promptHash: z.string().min(1),
  promptLabel: z.string().min(1),
  overallScore: z.number().min(0).max(100).nullable(),
  grade: EvalLetterGradeSchema.nullable(),
  taskSuccess: z.number().min(0).max(100).nullable(),
  compliance: z.number().min(0).max(100).nullable(),
  efficiency: z.number().min(0).max(100).nullable(),
  passedCount: z.number().int().nonnegative(),
  totalCases: z.number().int().nonnegative(),
  violationsCount: z.number().int().nonnegative(),
  regressionsCount: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  inputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative().nullable(),
  startedAt: z.string().datetime({ offset: true }),
  finishedAt: z.string().datetime({ offset: true }).nullable(),
  error: z.string().nullable(),
});
export type EvalRunSummary = z.infer<typeof EvalRunSummarySchema>;

export const EvalTailorOutputSchema = z.object({
  stage: z.literal("tailor_resume"),
  baseResume: ResumeDocumentSchema,
  tailoredResume: ResumeDocumentSchema,
  diffHunks: z.array(ResumeDiffHunkSchema),
  metrics: ResumeValidationMetricsSchema,
  validationAttempts: z.number().int().nonnegative(),
  hasPdf: z.boolean(),
});
export type EvalTailorOutput = z.infer<typeof EvalTailorOutputSchema>;

export const EvalDraftAnswersOutputSchema = z.object({
  stage: z.literal("draft_answers"),
  fields: z.array(ApplicationFieldSchema),
  draftedKeys: z.array(z.string()),
});
export type EvalDraftAnswersOutput = z.infer<typeof EvalDraftAnswersOutputSchema>;

export const EvalKeywordsOutputSchema = z.object({
  stage: z.literal("extract_keywords"),
  spans: z.array(KeywordSpanSchema),
  rawCount: z.number().int().nonnegative(),
});
export type EvalKeywordsOutput = z.infer<typeof EvalKeywordsOutputSchema>;

export const EvalArtifactOutputSchema = z.discriminatedUnion("stage", [
  EvalTailorOutputSchema,
  EvalDraftAnswersOutputSchema,
  EvalKeywordsOutputSchema,
]);
export type EvalArtifactOutput = z.infer<typeof EvalArtifactOutputSchema>;

export const EvalRunCaseDetailSchema = z.object({
  id: z.string().min(1),
  runId: z.string().min(1),
  caseId: z.string().min(1),
  caseLabel: z.string().min(1),
  status: EvalRunStatusSchema,
  passed: z.boolean(),
  regressed: z.boolean(),
  score: EvalCaseScoreSchema.nullable(),
  resumeScore: ResumeScoreComparisonSchema.nullable().default(null),
  output: EvalArtifactOutputSchema.nullable(),
  inputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative().nullable(),
  durationMs: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export type EvalRunCaseDetail = z.infer<typeof EvalRunCaseDetailSchema>;

export const EvalRunDetailResponseSchema = z.object({
  run: EvalRunSummarySchema,
  cases: z.array(EvalRunCaseDetailSchema),
});
export type EvalRunDetailResponse = z.infer<typeof EvalRunDetailResponseSchema>;

export const EvalDatasetDetailResponseSchema = z.object({
  dataset: EvalDatasetSummarySchema,
  cases: z.array(EvalDatasetCaseSummarySchema),
  runs: z.array(EvalRunSummarySchema),
});
export type EvalDatasetDetailResponse = z.infer<typeof EvalDatasetDetailResponseSchema>;

export const EvalStageReportCardSchema = z.object({
  stage: EvalStageSchema,
  code: z.string().min(1),
  label: z.string().min(1),
  activeRoute: z.object({
    provider: CliProviderSchema,
    model: z.string().min(1),
    thinkingLevel: ThinkingLevelSchema,
  }),
  overallScore: z.number().min(0).max(100),
  grade: EvalLetterGradeSchema,
  taskSuccess: z.number().min(0).max(100),
  compliance: z.number().min(0).max(100),
  efficiency: z.number().min(0).max(100),
  runCount: z.number().int().nonnegative(),
  trend: z.array(z.number().min(0).max(100)),
  regressionsCount: z.number().int().nonnegative(),
  latestDatasetId: z.string().nullable(),
  latestDatasetName: z.string().nullable(),
  implicitAcceptRate: z.number().min(0).max(100).nullable(),
  arenaWinRate: z.number().min(0).max(100).nullable(),
});
export type EvalStageReportCard = z.infer<typeof EvalStageReportCardSchema>;

export const EvalUntestedStageSchema = z.object({
  stage: RoutableStageSchema,
  label: z.string().min(1),
  canCreateDataset: z.boolean(),
});
export type EvalUntestedStage = z.infer<typeof EvalUntestedStageSchema>;

export const EvalModelLeaderboardRowSchema = z.object({
  stage: EvalStageSchema,
  provider: CliProviderSchema,
  model: z.string().min(1),
  thinkingLevel: ThinkingLevelSchema,
  isDefaultRoute: z.boolean(),
  evalRuns: z.number().int().nonnegative(),
  avgScore: z.number().min(0).max(100).nullable(),
  grade: EvalLetterGradeSchema.nullable(),
  arenaWins: z.number().int().nonnegative(),
  arenaMatches: z.number().int().nonnegative(),
  arenaWinRate: z.number().min(0).max(100).nullable(),
  productionSamples: z.number().int().nonnegative(),
  acceptAsIsRate: z.number().min(0).max(100).nullable(),
  avgFollowUpEdits: z.number().nonnegative().nullable(),
  avgCostUsd: z.number().nonnegative().nullable(),
  avgDurationMs: z.number().nonnegative().nullable(),
});
export type EvalModelLeaderboardRow = z.infer<typeof EvalModelLeaderboardRowSchema>;

export const EvalComparisonEntrySchema = z.object({
  id: z.string().min(1),
  comparisonId: z.string().min(1),
  blindLabel: z.string().min(1),
  status: EvalRunStatusSchema,
  provider: CliProviderSchema.nullable(),
  model: z.string().nullable(),
  thinkingLevel: ThinkingLevelSchema.nullable(),
  promptLabel: z.string().nullable(),
  score: EvalCaseScoreSchema.nullable(),
  resumeScore: ResumeScoreComparisonSchema.nullable().default(null),
  output: EvalArtifactOutputSchema.nullable(),
  hasPdf: z.boolean(),
  inputTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative().nullable(),
  durationMs: z.number().int().nonnegative(),
  error: z.string().nullable(),
});
export type EvalComparisonEntry = z.infer<typeof EvalComparisonEntrySchema>;

export const EvalComparisonSummarySchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  stage: EvalStageSchema,
  status: EvalRunStatusSchema,
  targetLabel: z.string().min(1),
  applicationId: z.string().nullable(),
  datasetCaseId: z.string().nullable(),
  blindMode: z.boolean(),
  revealed: z.boolean(),
  winnerEntryId: z.string().nullable(),
  winnerLabel: z.string().nullable(),
  winnerModel: z.string().nullable(),
  appliedAt: z.string().datetime({ offset: true }).nullable(),
  contenderCount: z.number().int().nonnegative(),
  createdAt: z.string().datetime({ offset: true }),
  finishedAt: z.string().datetime({ offset: true }).nullable(),
});
export type EvalComparisonSummary = z.infer<typeof EvalComparisonSummarySchema>;

export const EvalComparisonDetailSchema = EvalComparisonSummarySchema.extend({
  notes: z.string().nullable(),
  entries: z.array(EvalComparisonEntrySchema),
});
export type EvalComparisonDetail = z.infer<typeof EvalComparisonDetailSchema>;

export const EvalTargetOptionSchema = z.object({
  kind: z.enum(["application", "fixture"]),
  id: z.string().min(1),
  label: z.string().min(1),
  company: z.string(),
  roleTitle: z.string(),
  hasFormFields: z.boolean(),
  openEndedCount: z.number().int().nonnegative().default(0),
});
export type EvalTargetOption = z.infer<typeof EvalTargetOptionSchema>;

export const EvalDashboardResponseSchema = z.object({
  workspace: z.object({
    overallScore: z.number().min(0).max(100).nullable(),
    grade: EvalLetterGradeSchema.nullable(),
    datasetCount: z.number().int().nonnegative(),
    runCount: z.number().int().nonnegative(),
    taskSuccess: z.number().min(0).max(100).nullable(),
    compliance: z.number().min(0).max(100).nullable(),
    efficiency: z.number().min(0).max(100).nullable(),
    regressionsCount: z.number().int().nonnegative(),
  }),
  stageCards: z.array(EvalStageReportCardSchema),
  untestedStages: z.array(EvalUntestedStageSchema),
  datasets: z.array(EvalDatasetSummarySchema),
  recentRuns: z.array(EvalRunSummarySchema),
  recentComparisons: z.array(EvalComparisonSummarySchema),
  leaderboard: z.array(EvalModelLeaderboardRowSchema),
  targetOptions: z.array(EvalTargetOptionSchema),
});
export type EvalDashboardResponse = z.infer<typeof EvalDashboardResponseSchema>;

export const CreateEvalDatasetRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  stage: EvalStageSchema,
  description: z.string().trim().max(500).optional(),
  source: z.enum(["starter", "applications"]).default("starter"),
  applicationIds: z.array(z.string().min(1)).max(20).optional(),
});
export type CreateEvalDatasetRequest = z.infer<typeof CreateEvalDatasetRequestSchema>;

export const RunEvalDatasetRequestSchema = z.object({
  provider: CliProviderSchema.optional(),
  model: z.string().trim().min(1).optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
  promptOverride: z.string().trim().min(1).optional(),
  promptLabel: z.string().trim().min(1).max(80).optional(),
});
export type RunEvalDatasetRequest = z.infer<typeof RunEvalDatasetRequestSchema>;

export const EvalContenderInputSchema = z.object({
  provider: CliProviderSchema,
  model: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema.default("medium"),
  promptOverride: z.string().trim().min(1).optional(),
  promptLabel: z.string().trim().min(1).max(80).optional(),
});
export type EvalContenderInput = z.infer<typeof EvalContenderInputSchema>;

export const CreateEvalComparisonRequestSchema = z.object({
  stage: EvalStageSchema,
  applicationId: z.string().min(1).optional(),
  datasetCaseId: z.string().min(1).optional(),
  starterFixtureId: z.string().min(1).optional(),
  blindMode: z.boolean().default(true),
  contenders: z.array(EvalContenderInputSchema).min(2).max(3),
});
export type CreateEvalComparisonRequest = z.infer<typeof CreateEvalComparisonRequestSchema>;

export const VoteEvalComparisonRequestSchema = z.object({
  winnerEntryId: z.string().min(1),
  notes: z.string().trim().max(1000).optional(),
});
export type VoteEvalComparisonRequest = z.infer<typeof VoteEvalComparisonRequestSchema>;

export const ApplyEvalComparisonResponseSchema = z.object({
  comparison: EvalComparisonDetailSchema,
  applicationId: z.string().min(1),
  appliedStage: EvalStageSchema,
});
export type ApplyEvalComparisonResponse = z.infer<typeof ApplyEvalComparisonResponseSchema>;
