import crypto from "node:crypto";
import fs from "node:fs";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  ApplicationStatusSchema,
  type ApplyEvalComparisonResponse,
  ApplyEvalComparisonResponseSchema,
  type CliProvider,
  type CreateEvalComparisonRequest,
  CreateEvalComparisonRequestSchema,
  type EvalArtifactOutput,
  EvalArtifactOutputSchema,
  type EvalCaseScore,
  EvalCaseScoreSchema,
  type EvalComparisonDetail,
  type EvalRunSummary,
  type EvalStage,
  EvalStageSchema,
  type RunEvalDatasetRequest,
  RunEvalDatasetRequestSchema,
  type ThinkingLevel,
  ThinkingLevelSchema,
  diffResumeDocuments,
  extractResumePlainText,
  isApplicationReadOnly,
  scoreToLetterGrade,
} from "@nightswatch/shared";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import type { AppDatabase } from "../db/client.js";
import { writeFieldAnswers } from "../db/fields-repo.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import { deleteResumeChatTurns } from "../db/resume-chat-repo.js";
import {
  applications,
  evalComparisonEntries,
  evalComparisons,
  evalDatasetCases,
  evalDatasets,
  evalRunCases,
  evalRuns,
  jobPostings,
  tailoredResumes,
} from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { extractKeywordsForPosting } from "../pipeline/extract-keywords.js";
import { DEFAULT_EXTRACT_KEYWORDS_PROMPT } from "../pipeline/prompts.js";
import { needsExternalResearch, researchCompanyBrief } from "../prepare/company-research.js";
import { draftAnswersForSnapshot } from "../prepare/draft-answers.js";
import { DEFAULT_DRAFT_ANSWERS_PROMPT } from "../prepare/draft-prompt.js";
import { refreshPreparedNeedsInput } from "../prepare/run.js";
import {
  type AgenticProviderRunner,
  type StructuredProviderRunner,
  createCliAgenticRunner,
  createCliProviderRunner,
  resolveAgyModelId,
} from "../providers/index.js";
import { matchEvidenceForJob } from "../resume/evidence-matcher.js";
import { parseAgentTailorOutput } from "../resume/latex-diff.js";
import { removeReplacedResumePdf, tailoredResumePdfPath } from "../resume/pdf-file.js";
import { renderResumeTex } from "../resume/renderer.js";
import { buildTailorSystemPrompt, buildTailorUserPrompt } from "../resume/tailor-prompt.js";
import { type FinalResumeValidator, runValidatedResumeAgent } from "../resume/tailor-resume.js";
import { getCustomStagePrompt, getStageModelRoute, resolveStageTarget } from "../settings/index.js";
import { type UsageEvent, estimateCost, usageRecorder } from "../usage/record.js";
import {
  type EvalCaseFixture,
  EvalCaseFixtureSchema,
  type EvalDraftAnswersFixture,
  type EvalTailorFixture,
} from "./fixtures.js";
import {
  EvalConflictError,
  EvalNotFoundError,
  EvalValidationError,
  getEvalComparisonDetail,
  getEvalRunDetail,
  makeEvalId,
  nextComparisonCode,
  nextRunCode,
  resolveComparisonFixture,
} from "./repo.js";
import {
  hashPrompt,
  scoreDraftedAnswers,
  scoreExtractedKeywords,
  scoreTailoredResume,
} from "./scorers.js";

export function estimateEvalCostUsd(event: UsageEvent): number | null {
  if (event.costUsd !== null && event.costUsd !== undefined) {
    return event.costUsd;
  }
  return estimateCost(event);
}

export function defaultPromptForStage(stage: EvalStage): string {
  switch (stage) {
    case "tailor_resume":
      return buildTailorSystemPrompt();
    case "draft_answers":
      return DEFAULT_DRAFT_ANSWERS_PROMPT;
    case "extract_keywords":
      return DEFAULT_EXTRACT_KEYWORDS_PROMPT;
  }
}

export interface EvalRunnerDependencies {
  db: AppDatabase;
  dataDir: string;
  eventBus?: EventBus;
  agenticRunner?: AgenticProviderRunner;
  structuredRunner?: StructuredProviderRunner;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
  recordUsageToDb?: boolean;
}

export interface SingleEvalCaseExecutionInput {
  fixture: EvalCaseFixture;
  provider: CliProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
  promptText: string;
  savePdfToPath?: string;
  keywordsResolved?: boolean;
  companyBriefResolved?: boolean;
}

export interface SingleEvalCaseExecutionResult {
  output: EvalArtifactOutput;
  score: EvalCaseScore;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costUsd: number | null;
  durationMs: number;
  pdfPath: string | null;
}

const activeEvalTasks = new Set<Promise<unknown>>();

function trackEvalTask(promise: Promise<unknown>): void {
  activeEvalTasks.add(promise);
  void promise.finally(() => {
    activeEvalTasks.delete(promise);
  });
}

export async function waitForActiveEvalTasks(): Promise<void> {
  while (activeEvalTasks.size > 0) {
    await Promise.allSettled([...activeEvalTasks]);
  }
}

function publishEvalUpdated(
  eventBus: EventBus | undefined,
  entity: "dataset" | "run" | "comparison",
  id: string,
): void {
  eventBus?.publish({
    type: "eval.updated",
    entity,
    id,
    updatedAt: new Date().toISOString(),
  });
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function createUsageCollector(deps: EvalRunnerDependencies, stage: EvalStage) {
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let costSum = 0;
  let hasCost = false;
  const dbRecorder = deps.recordUsageToDb === false ? null : usageRecorder(deps.db, stage);

  const onUsage = (event: UsageEvent) => {
    inputTokens += event.inputTokens ?? 0;
    cachedInputTokens += event.cachedInputTokens ?? 0;
    outputTokens += event.outputTokens ?? 0;
    const est = estimateEvalCostUsd(event);
    if (est !== null) {
      costSum += est;
      hasCost = true;
    }
    dbRecorder?.(event);
  };

  return {
    onUsage,
    snapshot: () => ({
      inputTokens,
      cachedInputTokens,
      outputTokens,
      costUsd: hasCost ? Number(costSum.toFixed(6)) : null,
    }),
  };
}

export async function ensureTailorFixtureKeywords(
  deps: EvalRunnerDependencies,
  fixture: EvalTailorFixture,
): Promise<EvalTailorFixture> {
  if (fixture.keywords.length > 0) {
    return fixture;
  }

  const target = resolveStageTarget(deps.db, "extract_keywords");
  const promptOverride = getCustomStagePrompt(deps.db, "extract_keywords");
  const runner =
    deps.structuredRunner ??
    createCliProviderRunner({
      onUsage:
        deps.recordUsageToDb === false ? undefined : usageRecorder(deps.db, "extract_keywords"),
    });

  const extraction = await extractKeywordsForPosting({
    postingId: fixture.id,
    title: fixture.roleTitle,
    company: fixture.company,
    description: fixture.description,
    provider: target.provider,
    model: target.model,
    thinkingLevel: target.thinkingLevel,
    promptOverride,
    runner,
  });

  const keywords =
    extraction.spans.length > 0
      ? extraction.spans.map((span) => ({
          keyword: span.text,
          category: span.category,
          importance: span.importance,
        }))
      : extraction.rawKeywords;

  return { ...fixture, keywords };
}

export async function ensureDraftFixtureCompanyBrief(
  deps: EvalRunnerDependencies,
  fixture: EvalDraftAnswersFixture,
): Promise<EvalDraftAnswersFixture> {
  if (fixture.companyBrief?.trim() || !needsExternalResearch(fixture.fields)) {
    return fixture;
  }

  const target = resolveStageTarget(deps.db, "draft_answers");
  const runner =
    deps.structuredRunner ??
    createCliProviderRunner({
      onUsage: deps.recordUsageToDb === false ? undefined : usageRecorder(deps.db, "draft_answers"),
    });
  const brief = await researchCompanyBrief({
    company: fixture.company,
    roleTitle: fixture.roleTitle,
    postingOverview: fixture.description,
    candidateSkills: fixture.evidenceBank.verifiedHardSkills,
    runner,
    target,
  });
  return brief ? { ...fixture, companyBrief: brief } : fixture;
}

export async function runSingleEvalCase(
  deps: EvalRunnerDependencies,
  input: SingleEvalCaseExecutionInput,
): Promise<SingleEvalCaseExecutionResult> {
  const startedPerf = performance.now();
  const stage = input.fixture.stage;
  const usage = createUsageCollector(deps, stage);
  const cliModel =
    input.provider === "agy" ? resolveAgyModelId(input.model, input.thinkingLevel) : input.model;

  if (input.fixture.stage === "tailor_resume") {
    const fixture =
      !input.keywordsResolved && input.fixture.keywords.length === 0
        ? await ensureTailorFixtureKeywords(deps, input.fixture)
        : input.fixture;
    const runDir = await mkdtemp(path.join(os.tmpdir(), "nightswatch-eval-tailor-"));
    try {
      const evidenceMatch = matchEvidenceForJob({
        job: {
          company: fixture.company,
          title: fixture.roleTitle,
          description: fixture.description,
          extractedKeywords: fixture.keywords.map((kw) => kw.keyword),
          hardKeywords: fixture.keywords
            .filter((kw) => kw.category === "technology")
            .map((kw) => kw.keyword),
        },
        baseResume: fixture.baseResume,
        bank: fixture.evidenceBank,
        maxCards: 10,
      });

      const userPrompt = buildTailorUserPrompt({
        company: fixture.company,
        title: fixture.roleTitle,
        location: fixture.location,
        remotePolicy: fixture.remotePolicy,
        url: fixture.url,
        description: fixture.description,
        keywords: fixture.keywords,
        baseResume: fixture.baseResume,
        verifiedHardSkills: fixture.evidenceBank.verifiedHardSkills,
        missingSkills: evidenceMatch.missingSkills,
        presentSkills: evidenceMatch.presentSkills,
        matchedCards: evidenceMatch.topCards,
      });

      const runner = deps.agenticRunner ?? createCliAgenticRunner({ onUsage: usage.onUsage });
      const run = await runValidatedResumeAgent({
        runner,
        provider: input.provider,
        model: cliModel,
        thinkingLevel: input.thinkingLevel,
        systemPrompt: input.promptText,
        userPrompt,
        startDoc: fixture.baseResume,
        startDocValidated: false,
        lockedHeader: fixture.baseResume.header,
        runDir,
        dataDir: deps.dataDir,
        tectonicBin: deps.tectonicBin,
        validateFinalTex: deps.validateFinalTex,
        traceContext: {
          runId: makeEvalId("eval-tailor"),
          applicationId: fixture.id,
          startedAt: new Date().toISOString(),
          startedAtPerfMs: startedPerf,
        },
        onTraceUpdate: () => {},
      });

      if (run.winner === "unchanged") {
        throw new Error(
          "Eval tailor run started from unvalidated base resume and returned unchanged.",
        );
      }

      let savedRelativePdfPath: string | null = null;
      if (input.savePdfToPath && fs.existsSync(run.winner.pdfPath)) {
        const absoluteDest = path.resolve(deps.dataDir, input.savePdfToPath);
        await mkdir(path.dirname(absoluteDest), { recursive: true });
        await copyFile(run.winner.pdfPath, absoluteDest);
        savedRelativePdfPath = input.savePdfToPath;
      }

      const parsedOutput = parseAgentTailorOutput(run.agentResult.finalText);
      const diffHunks = diffResumeDocuments(
        fixture.baseResume,
        run.winner.doc,
        parsedOutput.changes,
      );
      const validationAttempts = Math.max(1, run.validationAttempts.length);
      const score = scoreTailoredResume({
        baseResume: fixture.baseResume,
        tailoredResume: run.winner.doc,
        metrics: run.winner.metrics,
        validationAttempts,
        targetKeywords: fixture.keywords,
        verifiedHardSkills: fixture.evidenceBank.verifiedHardSkills,
        evidenceFacts: fixture.evidenceBank.cards.flatMap((card) => card.facts),
      });

      const output = EvalArtifactOutputSchema.parse({
        stage: "tailor_resume",
        baseResume: fixture.baseResume,
        tailoredResume: run.winner.doc,
        diffHunks,
        metrics: run.winner.metrics,
        validationAttempts,
        hasPdf: savedRelativePdfPath !== null,
      });

      const totals = usage.snapshot();
      return {
        output,
        score,
        ...totals,
        durationMs: Math.max(1, Math.round(performance.now() - startedPerf)),
        pdfPath: savedRelativePdfPath,
      };
    } finally {
      await rm(runDir, { recursive: true, force: true });
    }
  }

  if (input.fixture.stage === "draft_answers") {
    const fixture = !input.companyBriefResolved
      ? await ensureDraftFixtureCompanyBrief(deps, input.fixture)
      : input.fixture;
    const runner = deps.structuredRunner ?? createCliProviderRunner({ onUsage: usage.onUsage });
    const result = await draftAnswersForSnapshot({
      applicationId: fixture.id,
      fields: fixture.fields,
      profile: fixture.profile,
      resumeDoc: fixture.baseResume,
      resumePlainText: extractResumePlainText(fixture.baseResume),
      evidenceBank: fixture.evidenceBank,
      companyBrief: fixture.companyBrief ?? null,
      posting: {
        title: fixture.roleTitle,
        company: fixture.company,
        location: fixture.location,
        salaryRange: fixture.salaryRange,
        description: fixture.description,
      },
      runner,
      target: {
        provider: input.provider,
        model: cliModel,
        thinkingLevel: input.thinkingLevel,
      },
      promptOverride: input.promptText,
    });

    const score = scoreDraftedAnswers({
      fields: result.fields,
      draftedKeys: result.draftedKeys,
      retries: result.run?.retries ?? 0,
      expectedTraps: fixture.expectedTraps,
    });
    const output = EvalArtifactOutputSchema.parse({
      stage: "draft_answers",
      fields: result.fields,
      draftedKeys: result.draftedKeys,
    });

    const totals = usage.snapshot();
    return {
      output,
      score,
      ...totals,
      durationMs: Math.max(1, Math.round(performance.now() - startedPerf)),
      pdfPath: null,
    };
  }

  const fixture = input.fixture;
  const runner = deps.structuredRunner ?? createCliProviderRunner({ onUsage: usage.onUsage });
  const result = await extractKeywordsForPosting({
    postingId: fixture.id,
    title: fixture.roleTitle,
    company: fixture.company,
    description: fixture.description,
    provider: input.provider,
    model: cliModel,
    thinkingLevel: input.thinkingLevel,
    promptOverride: input.promptText,
    runner,
  });

  const score = scoreExtractedKeywords({
    description: fixture.description,
    spans: result.spans,
    rawKeywords: result.rawKeywords,
    retries: result.retries,
  });
  const output = EvalArtifactOutputSchema.parse({
    stage: "extract_keywords",
    spans: result.spans,
    rawCount: result.rawKeywords.length,
  });

  const totals = usage.snapshot();
  return {
    output,
    score,
    ...totals,
    durationMs: Math.max(1, Math.round(performance.now() - startedPerf)),
    pdfPath: null,
  };
}

export function startDatasetEvalRun(
  deps: EvalRunnerDependencies,
  datasetId: string,
  rawRequest: RunEvalDatasetRequest = {},
): EvalRunSummary | null {
  const request = RunEvalDatasetRequestSchema.parse(rawRequest);
  const dataset = deps.db.select().from(evalDatasets).where(eq(evalDatasets.id, datasetId)).get();
  if (!dataset) {
    return null;
  }

  const stage = EvalStageSchema.parse(dataset.stage);
  const route = getStageModelRoute(deps.db, stage);
  const provider = request.provider ?? route.provider;
  const model = request.model ?? route.model;
  const thinkingLevel = request.thinkingLevel ?? route.thinkingLevel;

  const settingsPrompt = getCustomStagePrompt(deps.db, stage);
  const promptText =
    request.promptOverride?.trim() || settingsPrompt || defaultPromptForStage(stage);
  const promptHash = hashPrompt(promptText);
  const promptLabel =
    request.promptLabel?.trim() ||
    (request.promptOverride ? "Custom Prompt" : settingsPrompt ? "Settings Prompt" : "Default");

  const cases = deps.db
    .select()
    .from(evalDatasetCases)
    .where(eq(evalDatasetCases.datasetId, datasetId))
    .orderBy(asc(evalDatasetCases.position))
    .all();

  if (cases.length === 0) {
    throw new EvalValidationError(`Dataset ${dataset.code} has no benchmark cases.`);
  }

  const runId = makeEvalId("evr");
  const runCode = nextRunCode(deps.db);
  const now = new Date().toISOString();

  deps.db.transaction((tx) => {
    tx.insert(evalRuns)
      .values({
        id: runId,
        runCode,
        datasetId,
        datasetVersion: dataset.version,
        stage,
        status: "queued",
        provider,
        model,
        thinkingLevel,
        promptHash,
        promptLabel,
        promptText,
        overallScore: null,
        grade: null,
        taskSuccess: null,
        compliance: null,
        efficiency: null,
        passedCount: 0,
        totalCases: cases.length,
        violationsCount: 0,
        regressionsCount: 0,
        durationMs: 0,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        costUsd: null,
        startedAt: now,
        finishedAt: null,
        error: null,
      })
      .run();

    for (const c of cases) {
      tx.insert(evalRunCases)
        .values({
          id: makeEvalId("evrc"),
          runId,
          caseId: c.id,
          caseLabel: c.label,
          status: "queued",
          passed: false,
          regressed: false,
          scoreJson: null,
          outputJson: null,
          inputTokens: 0,
          cachedInputTokens: 0,
          outputTokens: 0,
          costUsd: null,
          durationMs: 0,
          error: null,
        })
        .run();
    }
  });

  publishEvalUpdated(deps.eventBus, "run", runId);

  const execution = executeEvalRun(deps, runId).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    deps.db
      .update(evalRuns)
      .set({
        status: "failed",
        error: message,
        finishedAt: new Date().toISOString(),
      })
      .where(eq(evalRuns.id, runId))
      .run();
    publishEvalUpdated(deps.eventBus, "run", runId);
  });
  trackEvalTask(execution);

  const detail = getEvalRunDetail(deps.db, runId);
  if (!detail) {
    throw new Error(`Failed to read back created eval run ${runId}`);
  }
  return detail.run;
}

export async function executeEvalRun(
  deps: EvalRunnerDependencies,
  runId: string,
): Promise<EvalRunSummary> {
  const run = deps.db.select().from(evalRuns).where(eq(evalRuns.id, runId)).get();
  if (!run) {
    throw new EvalNotFoundError(`Eval run not found: ${runId}`);
  }

  deps.db.update(evalRuns).set({ status: "running" }).where(eq(evalRuns.id, runId)).run();
  publishEvalUpdated(deps.eventBus, "run", runId);

  const priorRun = deps.db
    .select({ id: evalRuns.id })
    .from(evalRuns)
    .where(
      and(
        eq(evalRuns.datasetId, run.datasetId),
        eq(evalRuns.status, "succeeded"),
        ne(evalRuns.id, runId),
      ),
    )
    .orderBy(desc(evalRuns.startedAt), desc(evalRuns.runCode))
    .limit(1)
    .get();

  const priorCasesByCaseId = new Map<string, { passed: boolean; overallScore: number | null }>();
  if (priorRun) {
    for (const rc of deps.db
      .select()
      .from(evalRunCases)
      .where(eq(evalRunCases.runId, priorRun.id))
      .all()) {
      let score: number | null = null;
      if (rc.scoreJson) {
        try {
          score = EvalCaseScoreSchema.parse(JSON.parse(rc.scoreJson)).overallScore;
        } catch {
          score = null;
        }
      }
      priorCasesByCaseId.set(rc.caseId, { passed: rc.passed, overallScore: score });
    }
  }

  const runCases = deps.db.select().from(evalRunCases).where(eq(evalRunCases.runId, runId)).all();
  const datasetCaseById = new Map(
    deps.db
      .select()
      .from(evalDatasetCases)
      .where(eq(evalDatasetCases.datasetId, run.datasetId))
      .all()
      .map((item) => [item.id, item]),
  );

  const thinkingLevel = ThinkingLevelSchema.catch("medium").parse(run.thinkingLevel);
  const runStartedPerf = performance.now();

  let overallSum = 0;
  let taskSuccessSum = 0;
  let complianceSum = 0;
  let efficiencySum = 0;
  let scoredCount = 0;
  let passedCount = 0;
  let violationsCount = 0;
  let regressionsCount = 0;
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let costSum = 0;
  let hasCost = false;
  const errors: string[] = [];

  for (const rc of runCases) {
    const dsCase = datasetCaseById.get(rc.caseId);
    if (!dsCase) continue;

    deps.db.update(evalRunCases).set({ status: "running" }).where(eq(evalRunCases.id, rc.id)).run();

    try {
      let fixture = EvalCaseFixtureSchema.parse(JSON.parse(dsCase.fixtureJson));
      if (fixture.stage === "tailor_resume" && fixture.keywords.length === 0) {
        fixture = await ensureTailorFixtureKeywords(deps, fixture);
        if (fixture.keywords.length > 0) {
          deps.db
            .update(evalDatasetCases)
            .set({ fixtureJson: JSON.stringify(fixture) })
            .where(eq(evalDatasetCases.id, dsCase.id))
            .run();
        }
      } else if (fixture.stage === "draft_answers" && !fixture.companyBrief?.trim()) {
        fixture = await ensureDraftFixtureCompanyBrief(deps, fixture);
        if (fixture.companyBrief?.trim()) {
          deps.db
            .update(evalDatasetCases)
            .set({ fixtureJson: JSON.stringify(fixture) })
            .where(eq(evalDatasetCases.id, dsCase.id))
            .run();
        }
      }
      const result = await runSingleEvalCase(deps, {
        fixture,
        provider: run.provider,
        model: run.model,
        thinkingLevel,
        promptText: run.promptText,
        keywordsResolved: true,
        companyBriefResolved: true,
      });

      const prior = priorCasesByCaseId.get(rc.caseId);
      const regressed = Boolean(
        prior &&
          ((prior.passed && !result.score.passed) ||
            (prior.overallScore !== null && result.score.overallScore <= prior.overallScore - 5)),
      );

      deps.db
        .update(evalRunCases)
        .set({
          status: "succeeded",
          passed: result.score.passed,
          regressed,
          scoreJson: JSON.stringify(result.score),
          outputJson: JSON.stringify(result.output),
          inputTokens: result.inputTokens,
          cachedInputTokens: result.cachedInputTokens,
          outputTokens: result.outputTokens,
          costUsd: result.costUsd,
          durationMs: result.durationMs,
          error: null,
        })
        .where(eq(evalRunCases.id, rc.id))
        .run();

      scoredCount += 1;
      overallSum += result.score.overallScore;
      taskSuccessSum += result.score.taskSuccess;
      complianceSum += result.score.compliance;
      efficiencySum += result.score.efficiency;
      if (result.score.passed) passedCount += 1;
      violationsCount += result.score.violations;
      if (regressed) regressionsCount += 1;
      inputTokens += result.inputTokens;
      cachedInputTokens += result.cachedInputTokens;
      outputTokens += result.outputTokens;
      if (result.costUsd !== null) {
        costSum += result.costUsd;
        hasCost = true;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${rc.caseLabel}: ${message}`);
      const prior = priorCasesByCaseId.get(rc.caseId);
      const regressed = Boolean(prior?.passed);
      if (regressed) regressionsCount += 1;

      deps.db
        .update(evalRunCases)
        .set({
          status: "failed",
          passed: false,
          regressed,
          error: message,
        })
        .where(eq(evalRunCases.id, rc.id))
        .run();
    }

    publishEvalUpdated(deps.eventBus, "run", runId);
  }

  const finishedAt = new Date().toISOString();
  const totalDurationMs = Math.max(1, Math.round(performance.now() - runStartedPerf));
  const status = scoredCount > 0 ? "succeeded" : "failed";
  const overallScore = scoredCount > 0 ? round1(overallSum / scoredCount) : null;

  deps.db
    .update(evalRuns)
    .set({
      status,
      overallScore,
      grade: overallScore !== null ? scoreToLetterGrade(overallScore) : null,
      taskSuccess: scoredCount > 0 ? round1(taskSuccessSum / scoredCount) : null,
      compliance: scoredCount > 0 ? round1(complianceSum / scoredCount) : null,
      efficiency: scoredCount > 0 ? round1(efficiencySum / scoredCount) : null,
      passedCount,
      violationsCount,
      regressionsCount,
      durationMs: totalDurationMs,
      inputTokens,
      cachedInputTokens,
      outputTokens,
      costUsd: hasCost ? Number(costSum.toFixed(6)) : null,
      finishedAt,
      error: errors.length > 0 ? errors.join(" | ") : null,
    })
    .where(eq(evalRuns.id, runId))
    .run();

  publishEvalUpdated(deps.eventBus, "run", runId);
  const updated = getEvalRunDetail(deps.db, runId);
  if (!updated) {
    throw new Error(`Eval run disappeared after execution: ${runId}`);
  }
  return updated.run;
}

function shuffledBlindLabels(count: number): string[] {
  const labels = ["A", "B", "C"].slice(0, count);
  for (let i = labels.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const current = labels[i];
    const picked = labels[j];
    if (current !== undefined && picked !== undefined) {
      labels[i] = picked;
      labels[j] = current;
    }
  }
  return labels;
}

export function startEvalComparison(
  deps: EvalRunnerDependencies,
  rawRequest: CreateEvalComparisonRequest,
): EvalComparisonDetail {
  const request = CreateEvalComparisonRequestSchema.parse(rawRequest);
  const target = resolveComparisonFixture(deps.db, {
    stage: request.stage,
    applicationId: request.applicationId,
    datasetCaseId: request.datasetCaseId,
    starterFixtureId: request.starterFixtureId,
  });

  const compId = makeEvalId("cmp");
  const code = nextComparisonCode(deps.db);
  const now = new Date().toISOString();
  const labels = shuffledBlindLabels(request.contenders.length);
  const settingsPrompt = getCustomStagePrompt(deps.db, request.stage);

  const entriesToRun: Array<{
    entryId: string;
    provider: CliProvider;
    model: string;
    thinkingLevel: ThinkingLevel;
    promptText: string;
  }> = [];

  deps.db.transaction((tx) => {
    tx.insert(evalComparisons)
      .values({
        id: compId,
        code,
        stage: request.stage,
        status: "queued",
        targetLabel: target.targetLabel,
        applicationId: target.applicationId,
        datasetCaseId: target.datasetCaseId,
        blindMode: request.blindMode,
        revealed: !request.blindMode,
        winnerEntryId: null,
        notes: null,
        appliedAt: null,
        createdAt: now,
        finishedAt: null,
      })
      .run();

    request.contenders.forEach((contender, idx) => {
      const entryId = makeEvalId("cmpe");
      const promptText =
        contender.promptOverride?.trim() || settingsPrompt || defaultPromptForStage(request.stage);
      const promptHash = hashPrompt(promptText);
      const promptLabel =
        contender.promptLabel?.trim() ||
        (contender.promptOverride
          ? "Custom Prompt"
          : settingsPrompt
            ? "Settings Prompt"
            : "Default");
      const blindLabel = labels[idx] ?? String.fromCharCode(65 + idx);
      const position = blindLabel.charCodeAt(0) - 65;

      tx.insert(evalComparisonEntries)
        .values({
          id: entryId,
          comparisonId: compId,
          position,
          blindLabel,
          status: "queued",
          provider: contender.provider,
          model: contender.model,
          thinkingLevel: contender.thinkingLevel,
          promptHash,
          promptLabel,
          promptText,
          scoreJson: null,
          outputJson: null,
          pdfPath: null,
          inputTokens: 0,
          cachedInputTokens: 0,
          outputTokens: 0,
          costUsd: null,
          durationMs: 0,
          error: null,
        })
        .run();

      entriesToRun.push({
        entryId,
        provider: contender.provider,
        model: contender.model,
        thinkingLevel: contender.thinkingLevel,
        promptText,
      });
    });
  });

  publishEvalUpdated(deps.eventBus, "comparison", compId);

  const execution = executeEvalComparison(deps, compId, target.fixture, entriesToRun).catch(() => {
    deps.db
      .update(evalComparisons)
      .set({ status: "failed", finishedAt: new Date().toISOString() })
      .where(eq(evalComparisons.id, compId))
      .run();
    publishEvalUpdated(deps.eventBus, "comparison", compId);
  });
  trackEvalTask(execution);

  const detail = getEvalComparisonDetail(deps.db, compId);
  if (!detail) {
    throw new Error(`Failed to read back created comparison ${compId}`);
  }
  return detail;
}

async function executeEvalComparison(
  deps: EvalRunnerDependencies,
  comparisonId: string,
  fixture: EvalCaseFixture,
  entries: ReadonlyArray<{
    entryId: string;
    provider: CliProvider;
    model: string;
    thinkingLevel: ThinkingLevel;
    promptText: string;
  }>,
): Promise<void> {
  deps.db
    .update(evalComparisons)
    .set({ status: "running" })
    .where(eq(evalComparisons.id, comparisonId))
    .run();
  publishEvalUpdated(deps.eventBus, "comparison", comparisonId);

  let resolvedFixture = fixture;
  if (resolvedFixture.stage === "tailor_resume" && resolvedFixture.keywords.length === 0) {
    try {
      resolvedFixture = await ensureTailorFixtureKeywords(deps, resolvedFixture);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.db.transaction((tx) => {
        tx.update(evalComparisonEntries)
          .set({ status: "failed", error: message })
          .where(eq(evalComparisonEntries.comparisonId, comparisonId))
          .run();
        tx.update(evalComparisons)
          .set({ status: "failed", finishedAt: new Date().toISOString() })
          .where(eq(evalComparisons.id, comparisonId))
          .run();
      });
      publishEvalUpdated(deps.eventBus, "comparison", comparisonId);
      return;
    }
  } else if (resolvedFixture.stage === "draft_answers" && !resolvedFixture.companyBrief?.trim()) {
    resolvedFixture = await ensureDraftFixtureCompanyBrief(deps, resolvedFixture);
  }

  let succeededCount = 0;
  await Promise.allSettled(
    entries.map(async (entry) => {
      deps.db
        .update(evalComparisonEntries)
        .set({ status: "running" })
        .where(eq(evalComparisonEntries.id, entry.entryId))
        .run();
      try {
        const relativePdfPath =
          resolvedFixture.stage === "tailor_resume"
            ? path.join("evals", comparisonId, `${entry.entryId}.pdf`)
            : undefined;
        const result = await runSingleEvalCase(deps, {
          fixture: resolvedFixture,
          provider: entry.provider,
          model: entry.model,
          thinkingLevel: entry.thinkingLevel,
          promptText: entry.promptText,
          savePdfToPath: relativePdfPath,
          keywordsResolved: true,
          companyBriefResolved: true,
        });

        deps.db
          .update(evalComparisonEntries)
          .set({
            status: "succeeded",
            scoreJson: JSON.stringify(result.score),
            outputJson: JSON.stringify(result.output),
            pdfPath: result.pdfPath,
            inputTokens: result.inputTokens,
            cachedInputTokens: result.cachedInputTokens,
            outputTokens: result.outputTokens,
            costUsd: result.costUsd,
            durationMs: result.durationMs,
            error: null,
          })
          .where(eq(evalComparisonEntries.id, entry.entryId))
          .run();
        succeededCount += 1;
      } catch (error) {
        deps.db
          .update(evalComparisonEntries)
          .set({
            status: "failed",
            error: error instanceof Error ? error.message : String(error),
          })
          .where(eq(evalComparisonEntries.id, entry.entryId))
          .run();
      }
      publishEvalUpdated(deps.eventBus, "comparison", comparisonId);
    }),
  );

  deps.db
    .update(evalComparisons)
    .set({
      status: succeededCount > 0 ? "succeeded" : "failed",
      finishedAt: new Date().toISOString(),
    })
    .where(eq(evalComparisons.id, comparisonId))
    .run();
  publishEvalUpdated(deps.eventBus, "comparison", comparisonId);
}

export async function applyEvalComparisonWinner(
  deps: EvalRunnerDependencies,
  comparisonId: string,
): Promise<ApplyEvalComparisonResponse> {
  const comp = deps.db
    .select()
    .from(evalComparisons)
    .where(eq(evalComparisons.id, comparisonId))
    .get();
  if (!comp) {
    throw new EvalNotFoundError(`Comparison not found: ${comparisonId}`);
  }
  if (!comp.applicationId) {
    throw new EvalConflictError(
      "Only comparisons targeting a workspace application can be applied.",
    );
  }
  if (!comp.winnerEntryId) {
    throw new EvalConflictError(
      "Vote for a winning contender before applying it to the application.",
    );
  }

  const appRow = deps.db
    .select({
      id: applications.id,
      status: applications.status,
      jobPostingId: applications.jobPostingId,
    })
    .from(applications)
    .where(eq(applications.id, comp.applicationId))
    .get();
  if (!appRow) {
    throw new EvalNotFoundError(`Target application not found: ${comp.applicationId}`);
  }
  const appStatus = ApplicationStatusSchema.parse(appRow.status);
  if (isApplicationReadOnly(appStatus)) {
    throw new EvalConflictError(
      `Cannot apply comparison winner because application ${appRow.id} is read-only (${appStatus}).`,
    );
  }

  const winner = deps.db
    .select()
    .from(evalComparisonEntries)
    .where(
      and(
        eq(evalComparisonEntries.comparisonId, comparisonId),
        eq(evalComparisonEntries.id, comp.winnerEntryId),
      ),
    )
    .get();
  if (!winner || winner.status !== "succeeded" || !winner.outputJson) {
    throw new EvalConflictError("Winning contender has no completed output to apply.");
  }

  const output = EvalArtifactOutputSchema.parse(JSON.parse(winner.outputJson));
  const stage = EvalStageSchema.parse(comp.stage);
  const now = new Date().toISOString();

  const applicationId = comp.applicationId;
  if (output.stage === "tailor_resume") {
    const resolvedDataDir = path.resolve(deps.dataDir);
    let persistedPdfPath: string | null = null;
    if (winner.pdfPath) {
      const sourcePdf = path.resolve(resolvedDataDir, winner.pdfPath);
      if (fs.existsSync(sourcePdf)) {
        persistedPdfPath = tailoredResumePdfPath(
          resolvedDataDir,
          applicationId,
          getCandidateProfile(deps.db)?.fullName,
        );
        await mkdir(path.dirname(persistedPdfPath), { recursive: true });
        await copyFile(sourcePdf, persistedPdfPath);
      }
    }

    const latexSource = renderResumeTex(output.tailoredResume);
    const previousPdfPath = deps.db.transaction(() => {
      const existing = deps.db
        .select({ id: tailoredResumes.id, pdfPath: tailoredResumes.pdfPath })
        .from(tailoredResumes)
        .where(eq(tailoredResumes.applicationId, applicationId))
        .get();

      const nextPdfPath = persistedPdfPath ?? existing?.pdfPath ?? null;
      const values = {
        latexSource,
        pdfPath: nextPdfPath,
        resumeJson: JSON.stringify(output.tailoredResume),
        baseResumeJson: JSON.stringify(output.baseResume),
        diffHunksJson: JSON.stringify(output.diffHunks),
        provider: winner.provider,
        model: winner.model,
        thinkingLevel: winner.thinkingLevel,
        promptHash: winner.promptHash,
        updatedAt: now,
      };

      if (existing) {
        deps.db
          .update(tailoredResumes)
          .set(values)
          .where(eq(tailoredResumes.id, existing.id))
          .run();
      } else {
        deps.db
          .insert(tailoredResumes)
          .values({
            id: makeEvalId("res"),
            applicationId,
            ...values,
          })
          .run();
      }

      deleteResumeChatTurns(deps.db, applicationId);
      deps.db
        .update(applications)
        .set({ updatedAt: now })
        .where(eq(applications.id, applicationId))
        .run();
      deps.db
        .update(evalComparisons)
        .set({ appliedAt: now, revealed: true })
        .where(eq(evalComparisons.id, comparisonId))
        .run();

      return existing?.pdfPath ?? null;
    });

    if (persistedPdfPath) {
      await removeReplacedResumePdf(resolvedDataDir, previousPdfPath, persistedPdfPath);
    }
  } else if (output.stage === "draft_answers") {
    const answerMap = new Map(output.fields.map((entry) => [entry.field.key, entry.answer]));
    writeFieldAnswers(deps.db, applicationId, answerMap, now, {
      draftProvider: winner.provider,
      draftModel: winner.model,
      draftThinkingLevel: winner.thinkingLevel,
      draftPromptHash: winner.promptHash,
    });
    refreshPreparedNeedsInput(deps.db, applicationId);
    deps.db
      .update(applications)
      .set({ updatedAt: now })
      .where(eq(applications.id, applicationId))
      .run();
    deps.db
      .update(evalComparisons)
      .set({ appliedAt: now, revealed: true })
      .where(eq(evalComparisons.id, comparisonId))
      .run();
  } else {
    deps.db.transaction((tx) => {
      tx.update(jobPostings)
        .set({ keywordSpansJson: JSON.stringify(output.spans) })
        .where(eq(jobPostings.id, appRow.jobPostingId))
        .run();
      tx.update(applications)
        .set({ updatedAt: now })
        .where(eq(applications.id, applicationId))
        .run();
      tx.update(evalComparisons)
        .set({ appliedAt: now, revealed: true })
        .where(eq(evalComparisons.id, comparisonId))
        .run();
    });
  }

  const latestApp = deps.db
    .select({ status: applications.status, updatedAt: applications.updatedAt })
    .from(applications)
    .where(eq(applications.id, comp.applicationId))
    .get();
  if (latestApp) {
    deps.eventBus?.publish({
      type: "application.updated",
      applicationId: comp.applicationId,
      status: ApplicationStatusSchema.parse(latestApp.status),
      updatedAt: latestApp.updatedAt,
    });
  }
  publishEvalUpdated(deps.eventBus, "comparison", comparisonId);

  const comparison = getEvalComparisonDetail(deps.db, comparisonId);
  if (!comparison) {
    throw new Error(`Comparison disappeared after apply: ${comparisonId}`);
  }
  return ApplyEvalComparisonResponseSchema.parse({
    comparison,
    applicationId: comp.applicationId,
    appliedStage: stage,
  });
}
