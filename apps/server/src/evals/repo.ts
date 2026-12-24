import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  type CliProvider,
  type CreateEvalDatasetRequest,
  CreateEvalDatasetRequestSchema,
  type EvalArtifactOutput,
  EvalArtifactOutputSchema,
  type EvalCaseScore,
  EvalCaseScoreSchema,
  type EvalComparisonDetail,
  EvalComparisonDetailSchema,
  type EvalComparisonEntry,
  type EvalComparisonSummary,
  type EvalDashboardResponse,
  EvalDashboardResponseSchema,
  type EvalDatasetCaseDot,
  type EvalDatasetDetailResponse,
  EvalDatasetDetailResponseSchema,
  type EvalDatasetSummary,
  EvalDatasetSummarySchema,
  type EvalModelLeaderboardRow,
  type EvalRunCaseDetail,
  type EvalRunDetailResponse,
  EvalRunDetailResponseSchema,
  type EvalRunStatus,
  type EvalRunSummary,
  EvalRunSummarySchema,
  type EvalStage,
  type EvalStageReportCard,
  EvalStageSchema,
  type EvalTargetOption,
  type EvalUntestedStage,
  type ExtractedKeyword,
  KeywordSpanSchema,
  type ResumeScoreComparison,
  type RoutableStage,
  RoutableStageSchema,
  type ThinkingLevel,
  ThinkingLevelSchema,
  type VoteEvalComparisonRequest,
  scoreToLetterGrade,
} from "@nightswatch/shared";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { listApplicationFields } from "../db/fields-repo.js";
import { getBaseResumeDocument, getCandidateProfile } from "../db/knowledge-repo.js";
import { getPostingDescription } from "../db/posting-storage.js";
import {
  applicationFields,
  applications,
  evalComparisonEntries,
  evalComparisons,
  evalDatasetCases,
  evalDatasets,
  evalRunCases,
  evalRuns,
  jobPostings,
  resumeChatTurns,
  tailoredResumes,
} from "../db/schema.js";
import { getCachedCompanyBrief } from "../prepare/company-research.js";
import { isSubstantiveProseField } from "../prepare/draft-answers.js";
import { ensureCandidateEvidenceBank } from "../resume/evidence-matcher.js";
import { STAGE_PROMPT_METADATA, getStageModelRoute } from "../settings/index.js";
import {
  getCachedScoringContext,
  parseSkillTagsJson,
  scoreResumeComparison,
} from "../skills/match.js";
import {
  type EvalCaseFixture,
  EvalCaseFixtureSchema,
  STARTER_DATASET_DEFAULTS,
  getStarterFixtureById,
  getStarterFixturesForStage,
} from "./fixtures.js";

export class EvalNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalNotFoundError";
  }
}

export class EvalValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalValidationError";
  }
}

export class EvalConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvalConflictError";
  }
}

const STAGE_CODES: Readonly<Record<EvalStage, string>> = {
  tailor_resume: "STG-01",
  draft_answers: "STG-02",
  extract_keywords: "STG-03",
};

const STAGE_LABELS: Readonly<Record<RoutableStage, string>> = Object.fromEntries(
  STAGE_PROMPT_METADATA.map((item) => [item.stage, item.label]),
) as Record<RoutableStage, string>;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function makeEvalId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

export function nextSequentialCode(
  existingCodes: readonly string[],
  prefix: string,
  padDigits: number,
): string {
  const matcher = new RegExp(`^${prefix}-(\\d+)$`);
  let maxNum = 0;
  for (const code of existingCodes) {
    const match = matcher.exec(code);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return `${prefix}-${String(maxNum + 1).padStart(padDigits, "0")}`;
}

export function nextDatasetCode(db: AppDatabase): string {
  const rows = db.select({ code: evalDatasets.code }).from(evalDatasets).all();
  return nextSequentialCode(
    rows.map((row) => row.code),
    "DS",
    3,
  );
}

export function nextRunCode(db: AppDatabase): string {
  const rows = db.select({ runCode: evalRuns.runCode }).from(evalRuns).all();
  return nextSequentialCode(
    rows.map((row) => row.runCode),
    "EVR",
    4,
  );
}

export function nextComparisonCode(db: AppDatabase): string {
  const rows = db.select({ code: evalComparisons.code }).from(evalComparisons).all();
  return nextSequentialCode(
    rows.map((row) => row.code),
    "CMP",
    3,
  );
}

function safeJsonParse<T>(
  raw: string | null,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): T | null {
  if (!raw) return null;
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

function jsonValuesEqual(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  try {
    return isDeepStrictEqual(JSON.parse(a), JSON.parse(b));
  } catch {
    return false;
  }
}

export function buildApplicationFixtureSnapshot(
  db: AppDatabase,
  applicationId: string,
  stage: EvalStage,
): { fixture: EvalCaseFixture; company: string; roleTitle: string; label: string } {
  const row = db
    .select({
      application: applications,
      posting: jobPostings,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .where(eq(applications.id, applicationId))
    .get();

  if (!row) {
    throw new EvalNotFoundError(`Application not found: ${applicationId}`);
  }

  const description = getPostingDescription(db, row.posting.id);
  if (description.trim().length === 0) {
    throw new EvalValidationError(
      `Application ${applicationId} (${row.posting.company}) has no job description yet.`,
    );
  }

  const label = `${row.posting.company} · ${row.posting.title}`;
  const baseMeta = {
    id: `app-snap-${applicationId}`,
    label,
    company: row.posting.company,
    roleTitle: row.posting.title,
    location: row.posting.location,
    remotePolicy: row.posting.remotePolicy,
    url: row.posting.url,
    salaryRange: row.posting.salaryRange,
    description,
    hasTrap: false,
  };

  if (stage === "extract_keywords") {
    return {
      fixture: EvalCaseFixtureSchema.parse({
        ...baseMeta,
        stage: "extract_keywords",
      }),
      company: row.posting.company,
      roleTitle: row.posting.title,
      label,
    };
  }

  const baseResume = getBaseResumeDocument(db);
  if (!baseResume) {
    throw new EvalValidationError(
      "Cannot build evaluation snapshot: no structured base resume exists in knowledge_docs.",
    );
  }
  const profile = getCandidateProfile(db);
  if (!profile) {
    throw new EvalValidationError("Cannot build evaluation snapshot: no candidate profile exists.");
  }
  const evidenceBank = ensureCandidateEvidenceBank(db);

  if (stage === "tailor_resume") {
    let keywords: ExtractedKeyword[] = [];
    try {
      const spans = z.array(KeywordSpanSchema).parse(JSON.parse(row.posting.keywordSpansJson));
      keywords = spans
        .filter((span) => span.kind === "extracted")
        .map((span) => ({
          keyword: span.text,
          category: span.category,
          importance: span.importance,
        }));
    } catch {
      keywords = [];
    }

    return {
      fixture: EvalCaseFixtureSchema.parse({
        ...baseMeta,
        stage: "tailor_resume",
        keywords,
        baseResume,
        profile,
        evidenceBank,
      }),
      company: row.posting.company,
      roleTitle: row.posting.title,
      label,
    };
  }

  const fields = listApplicationFields(db, applicationId).map((entry) => entry.field);
  if (fields.length === 0) {
    throw new EvalValidationError(
      `Application ${applicationId} (${row.posting.company}) has no captured form fields to draft.`,
    );
  }
  const companyBrief = getCachedCompanyBrief(db, row.posting.company);
  return {
    fixture: EvalCaseFixtureSchema.parse({
      ...baseMeta,
      stage: "draft_answers",
      companyBrief,
      baseResume,
      profile,
      evidenceBank,
      fields,
    }),
    company: row.posting.company,
    roleTitle: row.posting.title,
    label,
  };
}

export function resolveFixtureForStage(
  fixture: EvalCaseFixture,
  stage: EvalStage,
): EvalCaseFixture {
  if (fixture.stage === stage) {
    return fixture;
  }
  if (stage === "extract_keywords") {
    return EvalCaseFixtureSchema.parse({
      stage: "extract_keywords",
      id: fixture.id,
      label: fixture.label,
      company: fixture.company,
      roleTitle: fixture.roleTitle,
      location: fixture.location,
      remotePolicy: fixture.remotePolicy,
      url: fixture.url,
      salaryRange: fixture.salaryRange,
      description: fixture.description,
      hasTrap: fixture.hasTrap,
    });
  }
  if (stage === "tailor_resume" && fixture.stage === "draft_answers") {
    return EvalCaseFixtureSchema.parse({
      stage: "tailor_resume",
      id: fixture.id,
      label: fixture.label,
      company: fixture.company,
      roleTitle: fixture.roleTitle,
      location: fixture.location,
      remotePolicy: fixture.remotePolicy,
      url: fixture.url,
      salaryRange: fixture.salaryRange,
      description: fixture.description,
      hasTrap: fixture.hasTrap,
      keywords: [],
      baseResume: fixture.baseResume,
      profile: fixture.profile,
      evidenceBank: fixture.evidenceBank,
    });
  }
  throw new EvalValidationError(
    `Fixture "${fixture.label}" (${fixture.stage}) cannot be used for stage "${stage}".`,
  );
}

function toRunSummary(
  row: typeof evalRuns.$inferSelect,
  datasetMeta: { code: string; name: string },
): EvalRunSummary {
  return EvalRunSummarySchema.parse({
    id: row.id,
    runCode: row.runCode,
    datasetId: row.datasetId,
    datasetCode: datasetMeta.code,
    datasetName: datasetMeta.name,
    datasetVersion: row.datasetVersion,
    stage: row.stage,
    status: row.status,
    provider: row.provider,
    model: row.model,
    thinkingLevel: row.thinkingLevel,
    promptHash: row.promptHash,
    promptLabel: row.promptLabel,
    overallScore: row.overallScore,
    grade: row.grade,
    taskSuccess: row.taskSuccess,
    compliance: row.compliance,
    efficiency: row.efficiency,
    passedCount: row.passedCount,
    totalCases: row.totalCases,
    violationsCount: row.violationsCount,
    regressionsCount: row.regressionsCount,
    durationMs: row.durationMs,
    inputTokens: row.inputTokens,
    cachedInputTokens: row.cachedInputTokens,
    outputTokens: row.outputTokens,
    costUsd: row.costUsd,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    error: row.error,
  });
}

function buildDatasetSummary(
  db: AppDatabase,
  dataset: typeof evalDatasets.$inferSelect,
): EvalDatasetSummary {
  const cases = db
    .select({
      id: evalDatasetCases.id,
      label: evalDatasetCases.label,
      position: evalDatasetCases.position,
    })
    .from(evalDatasetCases)
    .where(eq(evalDatasetCases.datasetId, dataset.id))
    .orderBy(asc(evalDatasetCases.position))
    .all();

  const latestSucceededRun = db
    .select()
    .from(evalRuns)
    .where(and(eq(evalRuns.datasetId, dataset.id), eq(evalRuns.status, "succeeded")))
    .orderBy(desc(evalRuns.startedAt), desc(evalRuns.runCode))
    .limit(1)
    .get();

  let latestCaseDots: EvalDatasetCaseDot[] = [];
  if (latestSucceededRun) {
    const runCases = db
      .select()
      .from(evalRunCases)
      .where(eq(evalRunCases.runId, latestSucceededRun.id))
      .all();
    const byCaseId = new Map(runCases.map((rc) => [rc.caseId, rc]));
    latestCaseDots = cases
      .map((c) => {
        const rc = byCaseId.get(c.id);
        if (!rc) return null;
        const parsedScore = safeJsonParse(rc.scoreJson, EvalCaseScoreSchema);
        return {
          caseId: c.id,
          label: c.label,
          passed: rc.passed,
          regressed: rc.regressed,
          score: parsedScore?.overallScore ?? 0,
        };
      })
      .filter((dot): dot is EvalDatasetCaseDot => dot !== null);
  }

  const passRate =
    latestSucceededRun && latestSucceededRun.totalCases > 0
      ? round1((latestSucceededRun.passedCount / latestSucceededRun.totalCases) * 100)
      : null;

  return EvalDatasetSummarySchema.parse({
    id: dataset.id,
    code: dataset.code,
    name: dataset.name,
    stage: dataset.stage,
    version: dataset.version,
    description: dataset.description,
    caseCount: cases.length,
    latestRunId: latestSucceededRun?.id ?? null,
    latestRunAt: latestSucceededRun?.finishedAt ?? latestSucceededRun?.startedAt ?? null,
    passRate,
    passedCount: latestSucceededRun?.passedCount ?? 0,
    latestCaseDots,
    createdAt: dataset.createdAt,
    updatedAt: dataset.updatedAt,
  });
}

export function createEvalDataset(
  db: AppDatabase,
  rawInput: CreateEvalDatasetRequest,
): EvalDatasetSummary {
  const input = CreateEvalDatasetRequestSchema.parse(rawInput);
  const now = new Date().toISOString();
  const defaults = STARTER_DATASET_DEFAULTS[input.stage];

  const casesToInsert: Array<{
    label: string;
    company: string;
    roleTitle: string;
    applicationId: string | null;
    fixture: EvalCaseFixture;
    hasTrap: boolean;
  }> = [];

  if (input.source === "starter") {
    const fixtures = getStarterFixturesForStage(input.stage);
    for (const fixture of fixtures) {
      casesToInsert.push({
        label: fixture.label,
        company: fixture.company,
        roleTitle: fixture.roleTitle,
        applicationId: null,
        fixture,
        hasTrap: fixture.hasTrap,
      });
    }
  } else {
    let targetIds = input.applicationIds ?? [];
    if (targetIds.length === 0) {
      const recentApps = db
        .select({ id: applications.id })
        .from(applications)
        .orderBy(desc(applications.updatedAt))
        .limit(20)
        .all();
      const candidates: string[] = [];
      for (const app of recentApps) {
        if (input.stage === "draft_answers") {
          const fieldCount = db
            .select({ count: sql<number>`count(*)` })
            .from(applicationFields)
            .where(eq(applicationFields.applicationId, app.id))
            .get()?.count;
          if (!fieldCount || fieldCount === 0) continue;
        }
        candidates.push(app.id);
        if (candidates.length >= 5) break;
      }
      targetIds = candidates;
    }

    if (targetIds.length === 0) {
      throw new EvalValidationError(
        `No eligible applications found to create a ${input.stage} dataset.`,
      );
    }

    for (const appId of targetIds) {
      const snap = buildApplicationFixtureSnapshot(db, appId, input.stage);
      casesToInsert.push({
        label: snap.label,
        company: snap.company,
        roleTitle: snap.roleTitle,
        applicationId: appId,
        fixture: snap.fixture,
        hasTrap: false,
      });
    }
  }

  const datasetId = makeEvalId("ds");
  const code = nextDatasetCode(db);
  const name =
    input.name ??
    (input.source === "starter"
      ? defaults.name
      : `${STAGE_LABELS[input.stage]} Applications Suite`);
  const description =
    input.description ??
    (input.source === "starter"
      ? defaults.description
      : `Frozen benchmark snapshot from ${casesToInsert.length} workspace application${casesToInsert.length === 1 ? "" : "s"}.`);

  db.transaction((tx) => {
    tx.insert(evalDatasets)
      .values({
        id: datasetId,
        code,
        name,
        stage: input.stage,
        version: 1,
        description,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    casesToInsert.forEach((entry, position) => {
      tx.insert(evalDatasetCases)
        .values({
          id: makeEvalId("dsc"),
          datasetId,
          position,
          label: entry.label,
          company: entry.company,
          roleTitle: entry.roleTitle,
          applicationId: entry.applicationId,
          fixtureJson: JSON.stringify(entry.fixture),
          hasTrap: entry.hasTrap,
          createdAt: now,
        })
        .run();
    });
  });

  const created = db.select().from(evalDatasets).where(eq(evalDatasets.id, datasetId)).get();
  if (!created) {
    throw new Error(`Failed to read back created dataset ${datasetId}`);
  }
  return buildDatasetSummary(db, created);
}

export function deleteEvalDataset(db: AppDatabase, id: string): boolean {
  const existing = db
    .select({ id: evalDatasets.id })
    .from(evalDatasets)
    .where(eq(evalDatasets.id, id))
    .get();
  if (!existing) {
    return false;
  }
  db.delete(evalDatasets).where(eq(evalDatasets.id, id)).run();
  return true;
}

export function getEvalDatasetDetail(
  db: AppDatabase,
  id: string,
): EvalDatasetDetailResponse | null {
  const dataset = db.select().from(evalDatasets).where(eq(evalDatasets.id, id)).get();
  if (!dataset) {
    return null;
  }

  const cases = db
    .select()
    .from(evalDatasetCases)
    .where(eq(evalDatasetCases.datasetId, id))
    .orderBy(asc(evalDatasetCases.position))
    .all()
    .map((row) => ({
      id: row.id,
      datasetId: row.datasetId,
      position: row.position,
      label: row.label,
      company: row.company,
      roleTitle: row.roleTitle,
      applicationId: row.applicationId,
      hasTrap: row.hasTrap,
    }));

  const runs = db
    .select()
    .from(evalRuns)
    .where(eq(evalRuns.datasetId, id))
    .orderBy(desc(evalRuns.startedAt), desc(evalRuns.runCode))
    .all()
    .map((row) => toRunSummary(row, { code: dataset.code, name: dataset.name }));

  return EvalDatasetDetailResponseSchema.parse({
    dataset: buildDatasetSummary(db, dataset),
    cases,
    runs,
  });
}

function createTailorResumeScorer(
  db: AppDatabase,
  stage: string,
  applicationIds: readonly (string | null)[],
): (
  applicationId: string | null,
  output: EvalArtifactOutput | null,
) => ResumeScoreComparison | null {
  if (stage !== "tailor_resume") return () => null;
  const uniqueIds = [...new Set(applicationIds.filter((id): id is string => id !== null))];
  if (uniqueIds.length === 0) return () => null;

  const rows = db
    .select({
      applicationId: applications.id,
      postingId: jobPostings.id,
      company: jobPostings.company,
      title: jobPostings.title,
      skillTagsJson: jobPostings.skillTagsJson,
      publishedAt: jobPostings.publishedAt,
      discoveredAt: jobPostings.discoveredAt,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .where(inArray(applications.id, uniqueIds))
    .all();
  if (rows.length === 0) return () => null;

  const targets = new Map(
    rows.map((row) => [
      row.applicationId,
      {
        postingId: row.postingId,
        company: row.company,
        title: row.title,
        skillTags: parseSkillTagsJson(row.skillTagsJson),
        publishedAt: row.publishedAt,
        discoveredAt: row.discoveredAt,
      },
    ]),
  );
  const { targetRoles } = getCachedScoringContext(db).candidate;
  const nowMs = Date.now();
  const relevanceCache = new Map<string, Map<string, number>>();

  return (applicationId, output) => {
    if (!applicationId || output?.stage !== "tailor_resume") return null;
    const target = targets.get(applicationId);
    if (!target) return null;
    return scoreResumeComparison(db, {
      postingId: target.postingId,
      company: target.company,
      title: target.title,
      skillTags: target.skillTags,
      publishedAt: target.publishedAt,
      discoveredAt: target.discoveredAt,
      targetRoles,
      baseResumeDoc: output.baseResume,
      tailoredResumeDoc: output.tailoredResume,
      tailoredLatexSource: null,
      nowMs,
      relevanceCache,
    });
  };
}

export function getEvalRunDetail(db: AppDatabase, id: string): EvalRunDetailResponse | null {
  const row = db
    .select({
      run: evalRuns,
      datasetCode: evalDatasets.code,
      datasetName: evalDatasets.name,
    })
    .from(evalRuns)
    .innerJoin(evalDatasets, eq(evalRuns.datasetId, evalDatasets.id))
    .where(eq(evalRuns.id, id))
    .get();

  if (!row) {
    return null;
  }

  const datasetCases = db
    .select({
      id: evalDatasetCases.id,
      position: evalDatasetCases.position,
      applicationId: evalDatasetCases.applicationId,
    })
    .from(evalDatasetCases)
    .where(eq(evalDatasetCases.datasetId, row.run.datasetId))
    .all();
  const casePositions = new Map(datasetCases.map((item) => [item.id, item.position]));
  const caseAppIds = new Map(datasetCases.map((item) => [item.id, item.applicationId]));
  const scoreResume = createTailorResumeScorer(
    db,
    row.run.stage,
    datasetCases.map((item) => item.applicationId),
  );

  const runCases: EvalRunCaseDetail[] = db
    .select()
    .from(evalRunCases)
    .where(eq(evalRunCases.runId, id))
    .all()
    .sort((a, b) => (casePositions.get(a.caseId) ?? 999) - (casePositions.get(b.caseId) ?? 999))
    .map((rc) => {
      const output = safeJsonParse<EvalArtifactOutput>(rc.outputJson, EvalArtifactOutputSchema);
      return {
        id: rc.id,
        runId: rc.runId,
        caseId: rc.caseId,
        caseLabel: rc.caseLabel,
        status: rc.status as EvalRunStatus,
        passed: rc.passed,
        regressed: rc.regressed,
        score: safeJsonParse<EvalCaseScore>(rc.scoreJson, EvalCaseScoreSchema),
        resumeScore: scoreResume(caseAppIds.get(rc.caseId) ?? null, output),
        output,
        inputTokens: rc.inputTokens,
        cachedInputTokens: rc.cachedInputTokens,
        outputTokens: rc.outputTokens,
        costUsd: rc.costUsd,
        durationMs: rc.durationMs,
        error: rc.error,
      };
    });

  return EvalRunDetailResponseSchema.parse({
    run: toRunSummary(row.run, { code: row.datasetCode, name: row.datasetName }),
    cases: runCases,
  });
}

function toComparisonEntry(
  row: typeof evalComparisonEntries.$inferSelect,
  masked: boolean,
  output: EvalArtifactOutput | null,
  resumeScore: ResumeScoreComparison | null,
): EvalComparisonEntry {
  return {
    id: row.id,
    comparisonId: row.comparisonId,
    blindLabel: row.blindLabel,
    status: row.status as EvalRunStatus,
    provider: masked ? null : row.provider,
    model: masked ? null : row.model,
    thinkingLevel: masked ? null : ThinkingLevelSchema.parse(row.thinkingLevel),
    promptLabel: masked ? null : row.promptLabel,
    score: safeJsonParse<EvalCaseScore>(row.scoreJson, EvalCaseScoreSchema),
    resumeScore,
    output,
    hasPdf: Boolean(row.pdfPath),
    inputTokens: row.inputTokens,
    cachedInputTokens: row.cachedInputTokens,
    outputTokens: row.outputTokens,
    costUsd: row.costUsd,
    durationMs: row.durationMs,
    error: row.error,
  };
}

function toComparisonSummary(
  comp: typeof evalComparisons.$inferSelect,
  entries: readonly (typeof evalComparisonEntries.$inferSelect)[],
): EvalComparisonSummary {
  const masked = comp.blindMode && !comp.revealed;
  const winnerEntry = comp.winnerEntryId
    ? (entries.find((entry) => entry.id === comp.winnerEntryId) ?? null)
    : null;
  return {
    id: comp.id,
    code: comp.code,
    stage: EvalStageSchema.parse(comp.stage),
    status: comp.status as EvalRunStatus,
    targetLabel: comp.targetLabel,
    applicationId: comp.applicationId,
    datasetCaseId: comp.datasetCaseId,
    blindMode: comp.blindMode,
    revealed: comp.revealed,
    winnerEntryId: comp.winnerEntryId,
    winnerLabel: winnerEntry?.blindLabel ?? null,
    winnerModel: masked ? null : (winnerEntry?.model ?? null),
    appliedAt: comp.appliedAt,
    contenderCount: entries.length,
    createdAt: comp.createdAt,
    finishedAt: comp.finishedAt,
  };
}

export function getEvalComparisonDetail(db: AppDatabase, id: string): EvalComparisonDetail | null {
  const comp = db.select().from(evalComparisons).where(eq(evalComparisons.id, id)).get();
  if (!comp) {
    return null;
  }
  const entries = db
    .select()
    .from(evalComparisonEntries)
    .where(eq(evalComparisonEntries.comparisonId, id))
    .orderBy(asc(evalComparisonEntries.position))
    .all();

  const effectiveApplicationId =
    comp.applicationId ??
    (comp.datasetCaseId
      ? (db
          .select({ applicationId: evalDatasetCases.applicationId })
          .from(evalDatasetCases)
          .where(eq(evalDatasetCases.id, comp.datasetCaseId))
          .get()?.applicationId ?? null)
      : null);
  const scoreResume = createTailorResumeScorer(db, comp.stage, [effectiveApplicationId]);

  const masked = comp.blindMode && !comp.revealed;
  return EvalComparisonDetailSchema.parse({
    ...toComparisonSummary(comp, entries),
    notes: comp.notes,
    entries: entries.map((entry) => {
      const output = safeJsonParse<EvalArtifactOutput>(entry.outputJson, EvalArtifactOutputSchema);
      return toComparisonEntry(entry, masked, output, scoreResume(effectiveApplicationId, output));
    }),
  });
}

export function voteEvalComparison(
  db: AppDatabase,
  id: string,
  input: VoteEvalComparisonRequest,
): EvalComparisonDetail | null {
  const comp = db.select().from(evalComparisons).where(eq(evalComparisons.id, id)).get();
  if (!comp) {
    return null;
  }
  const entry = db
    .select({ id: evalComparisonEntries.id })
    .from(evalComparisonEntries)
    .where(
      and(
        eq(evalComparisonEntries.comparisonId, id),
        eq(evalComparisonEntries.id, input.winnerEntryId),
      ),
    )
    .get();
  if (!entry) {
    throw new EvalValidationError(
      `Entry ${input.winnerEntryId} does not belong to comparison ${id}.`,
    );
  }

  db.update(evalComparisons)
    .set({
      winnerEntryId: input.winnerEntryId,
      notes: input.notes !== undefined ? input.notes : comp.notes,
      revealed: true,
    })
    .where(eq(evalComparisons.id, id))
    .run();

  return getEvalComparisonDetail(db, id);
}

export function revealEvalComparison(db: AppDatabase, id: string): EvalComparisonDetail | null {
  const comp = db.select().from(evalComparisons).where(eq(evalComparisons.id, id)).get();
  if (!comp) {
    return null;
  }
  db.update(evalComparisons).set({ revealed: true }).where(eq(evalComparisons.id, id)).run();
  return getEvalComparisonDetail(db, id);
}

interface LeaderboardAccumulator {
  stage: EvalStage;
  provider: CliProvider;
  model: string;
  thinkingLevel: ThinkingLevel;
  evalRuns: number;
  scoreSum: number;
  costSum: number;
  costCount: number;
  durationSum: number;
  durationCount: number;
  arenaWins: number;
  arenaMatches: number;
  productionSamples: number;
  productionAccepted: number;
  followUpEditsSum: number;
  followUpEditsCount: number;
}

export function buildEvalDashboard(db: AppDatabase): EvalDashboardResponse {
  const datasetRows = db.select().from(evalDatasets).orderBy(asc(evalDatasets.code)).all();
  const datasetMap = new Map(datasetRows.map((row) => [row.id, row]));
  const datasets = datasetRows.map((row) => buildDatasetSummary(db, row));

  const runsNewestFirst = db
    .select()
    .from(evalRuns)
    .orderBy(desc(evalRuns.startedAt), desc(evalRuns.runCode))
    .all();

  const recentRuns: EvalRunSummary[] = runsNewestFirst.slice(0, 30).map((run) => {
    const ds = datasetMap.get(run.datasetId);
    return toRunSummary(run, {
      code: ds?.code ?? "DS-???",
      name: ds?.name ?? "Deleted Dataset",
    });
  });

  const comparisonRows = db
    .select()
    .from(evalComparisons)
    .orderBy(desc(evalComparisons.createdAt), desc(evalComparisons.code))
    .all();

  const allComparisonEntries = db
    .select()
    .from(evalComparisonEntries)
    .orderBy(asc(evalComparisonEntries.position))
    .all();
  const entriesByCompId = new Map<string, (typeof evalComparisonEntries.$inferSelect)[]>();
  for (const entry of allComparisonEntries) {
    const bucket = entriesByCompId.get(entry.comparisonId) ?? [];
    bucket.push(entry);
    entriesByCompId.set(entry.comparisonId, bucket);
  }

  const recentComparisons: EvalComparisonSummary[] = comparisonRows
    .slice(0, 20)
    .map((comp) => toComparisonSummary(comp, entriesByCompId.get(comp.id) ?? []));

  const chatTurnCounts = new Map<string, number>();
  for (const row of db
    .select({
      applicationId: resumeChatTurns.applicationId,
      count: sql<number>`count(*)`,
    })
    .from(resumeChatTurns)
    .groupBy(resumeChatTurns.applicationId)
    .all()) {
    chatTurnCounts.set(row.applicationId, Number(row.count));
  }

  const tailorTelemetryRows = db
    .select({
      applicationId: tailoredResumes.applicationId,
      provider: tailoredResumes.provider,
      model: tailoredResumes.model,
      thinkingLevel: tailoredResumes.thinkingLevel,
    })
    .from(tailoredResumes)
    .where(and(isNotNull(tailoredResumes.provider), isNotNull(tailoredResumes.model)))
    .all();

  const fieldTelemetryRows = db
    .select({
      draftProvider: applicationFields.draftProvider,
      draftModel: applicationFields.draftModel,
      draftThinkingLevel: applicationFields.draftThinkingLevel,
      initialAiValueJson: applicationFields.initialAiValueJson,
      valueJson: applicationFields.valueJson,
      submittedValueJson: applicationFields.submittedValueJson,
    })
    .from(applicationFields)
    .where(
      and(
        isNotNull(applicationFields.draftProvider),
        isNotNull(applicationFields.draftModel),
        isNotNull(applicationFields.initialAiValueJson),
      ),
    )
    .all();

  const tailorAcceptRate =
    tailorTelemetryRows.length > 0
      ? round1(
          (tailorTelemetryRows.filter((row) => (chatTurnCounts.get(row.applicationId) ?? 0) === 0)
            .length /
            tailorTelemetryRows.length) *
            100,
        )
      : null;

  const draftAcceptRate =
    fieldTelemetryRows.length > 0
      ? round1(
          (fieldTelemetryRows.filter((row) =>
            jsonValuesEqual(row.submittedValueJson ?? row.valueJson, row.initialAiValueJson),
          ).length /
            fieldTelemetryRows.length) *
            100,
        )
      : null;

  const leaderboardMap = new Map<string, LeaderboardAccumulator>();
  const ensureRow = (
    stage: EvalStage,
    provider: CliProvider,
    model: string,
    thinkingLevel: ThinkingLevel,
  ): LeaderboardAccumulator => {
    const key = `${stage}::${provider}::${model}::${thinkingLevel}`;
    let acc = leaderboardMap.get(key);
    if (!acc) {
      acc = {
        stage,
        provider,
        model,
        thinkingLevel,
        evalRuns: 0,
        scoreSum: 0,
        costSum: 0,
        costCount: 0,
        durationSum: 0,
        durationCount: 0,
        arenaWins: 0,
        arenaMatches: 0,
        productionSamples: 0,
        productionAccepted: 0,
        followUpEditsSum: 0,
        followUpEditsCount: 0,
      };
      leaderboardMap.set(key, acc);
    }
    return acc;
  };

  const succeededRunsNewestFirst = runsNewestFirst.filter((run) => run.status === "succeeded");
  for (const run of succeededRunsNewestFirst) {
    const stage = EvalStageSchema.parse(run.stage);
    const thinking = ThinkingLevelSchema.catch("medium").parse(run.thinkingLevel);
    const acc = ensureRow(stage, run.provider, run.model, thinking);
    acc.evalRuns += 1;
    if (run.overallScore !== null) acc.scoreSum += run.overallScore;
    if (run.costUsd !== null) {
      acc.costSum += run.costUsd;
      acc.costCount += 1;
    }
    acc.durationSum += run.durationMs;
    acc.durationCount += 1;
  }

  for (const comp of comparisonRows) {
    if (!comp.winnerEntryId) continue;
    const stage = EvalStageSchema.parse(comp.stage);
    const entries = entriesByCompId.get(comp.id) ?? [];
    for (const entry of entries) {
      const thinking = ThinkingLevelSchema.catch("medium").parse(entry.thinkingLevel);
      const acc = ensureRow(stage, entry.provider, entry.model, thinking);
      acc.arenaMatches += 1;
      if (entry.id === comp.winnerEntryId) {
        acc.arenaWins += 1;
      }
      if (entry.costUsd !== null) {
        acc.costSum += entry.costUsd;
        acc.costCount += 1;
      }
      if (entry.durationMs > 0) {
        acc.durationSum += entry.durationMs;
        acc.durationCount += 1;
      }
    }
  }

  for (const row of tailorTelemetryRows) {
    if (!row.provider || !row.model) continue;
    const provider = row.provider as CliProvider;
    const thinking = ThinkingLevelSchema.catch("medium").parse(row.thinkingLevel ?? "medium");
    const acc = ensureRow("tailor_resume", provider, row.model, thinking);
    const turns = chatTurnCounts.get(row.applicationId) ?? 0;
    acc.productionSamples += 1;
    if (turns === 0) acc.productionAccepted += 1;
    acc.followUpEditsSum += turns;
    acc.followUpEditsCount += 1;
  }

  for (const row of fieldTelemetryRows) {
    if (!row.draftProvider || !row.draftModel) continue;
    const provider = row.draftProvider as CliProvider;
    const thinking = ThinkingLevelSchema.catch("medium").parse(row.draftThinkingLevel ?? "medium");
    const acc = ensureRow("draft_answers", provider, row.draftModel, thinking);
    acc.productionSamples += 1;
    if (jsonValuesEqual(row.submittedValueJson ?? row.valueJson, row.initialAiValueJson)) {
      acc.productionAccepted += 1;
    }
  }

  const routesByStage = new Map(
    EvalStageSchema.options.map((stage) => [stage, getStageModelRoute(db, stage)]),
  );

  const leaderboard: EvalModelLeaderboardRow[] = [...leaderboardMap.values()]
    .map((acc) => {
      const route = routesByStage.get(acc.stage);
      const avgScore = acc.evalRuns > 0 ? round1(acc.scoreSum / acc.evalRuns) : null;
      return {
        stage: acc.stage,
        provider: acc.provider,
        model: acc.model,
        thinkingLevel: acc.thinkingLevel,
        isDefaultRoute: Boolean(
          route &&
            route.provider === acc.provider &&
            route.model === acc.model &&
            route.thinkingLevel === acc.thinkingLevel,
        ),
        evalRuns: acc.evalRuns,
        avgScore,
        grade: avgScore !== null ? scoreToLetterGrade(avgScore) : null,
        arenaWins: acc.arenaWins,
        arenaMatches: acc.arenaMatches,
        arenaWinRate:
          acc.arenaMatches > 0 ? round1((acc.arenaWins / acc.arenaMatches) * 100) : null,
        productionSamples: acc.productionSamples,
        acceptAsIsRate:
          acc.productionSamples > 0
            ? round1((acc.productionAccepted / acc.productionSamples) * 100)
            : null,
        avgFollowUpEdits:
          acc.followUpEditsCount > 0 ? round1(acc.followUpEditsSum / acc.followUpEditsCount) : null,
        avgCostUsd: acc.costCount > 0 ? Number((acc.costSum / acc.costCount).toFixed(4)) : null,
        avgDurationMs:
          acc.durationCount > 0 ? Math.round(acc.durationSum / acc.durationCount) : null,
      };
    })
    .sort((a, b) => {
      if (a.stage !== b.stage) return a.stage.localeCompare(b.stage);
      const scoreDiff = (b.avgScore ?? -1) - (a.avgScore ?? -1);
      if (scoreDiff !== 0) return scoreDiff;
      const arenaDiff = (b.arenaWinRate ?? -1) - (a.arenaWinRate ?? -1);
      if (arenaDiff !== 0) return arenaDiff;
      return (b.acceptAsIsRate ?? -1) - (a.acceptAsIsRate ?? -1);
    });

  const stageCards: EvalStageReportCard[] = [];
  for (const stage of EvalStageSchema.options) {
    const stageRunsNewestFirst = succeededRunsNewestFirst.filter((run) => run.stage === stage);
    const latestRun = stageRunsNewestFirst[0];
    if (!latestRun) continue;

    const latestDataset = datasetMap.get(latestRun.datasetId) ?? null;
    const trend = stageRunsNewestFirst
      .slice(0, 8)
      .reverse()
      .map((run) => run.overallScore ?? 0);

    const route = routesByStage.get(stage) ?? getStageModelRoute(db, stage);
    let routeArenaWins = 0;
    let routeArenaMatches = 0;
    for (const comp of comparisonRows) {
      if (comp.stage !== stage || !comp.winnerEntryId) continue;
      const entries = entriesByCompId.get(comp.id) ?? [];
      for (const entry of entries) {
        if (entry.provider === route.provider && entry.model === route.model) {
          routeArenaMatches += 1;
          if (entry.id === comp.winnerEntryId) routeArenaWins += 1;
        }
      }
    }

    const overallScore = round1(latestRun.overallScore ?? 0);
    stageCards.push({
      stage,
      code: STAGE_CODES[stage],
      label: STAGE_LABELS[stage],
      activeRoute: {
        provider: route.provider,
        model: route.model,
        thinkingLevel: route.thinkingLevel,
      },
      overallScore,
      grade: scoreToLetterGrade(overallScore),
      taskSuccess: round1(latestRun.taskSuccess ?? 0),
      compliance: round1(latestRun.compliance ?? 0),
      efficiency: round1(latestRun.efficiency ?? 0),
      runCount: stageRunsNewestFirst.length,
      trend,
      regressionsCount: latestRun.regressionsCount,
      latestDatasetId: latestDataset?.id ?? latestRun.datasetId,
      latestDatasetName: latestDataset?.name ?? null,
      implicitAcceptRate:
        stage === "tailor_resume"
          ? tailorAcceptRate
          : stage === "draft_answers"
            ? draftAcceptRate
            : null,
      arenaWinRate:
        routeArenaMatches > 0 ? round1((routeArenaWins / routeArenaMatches) * 100) : null,
    });
  }

  const stagesWithDatasets = new Set(datasetRows.map((row) => row.stage));
  const untestedStages: EvalUntestedStage[] = RoutableStageSchema.options
    .filter((stage) => !stagesWithDatasets.has(stage))
    .map((stage) => ({
      stage,
      label: STAGE_LABELS[stage],
      canCreateDataset: EvalStageSchema.safeParse(stage).success,
    }));

  const workspaceHasScores = stageCards.length > 0;
  const workspaceOverall = workspaceHasScores
    ? round1(stageCards.reduce((sum, card) => sum + card.overallScore, 0) / stageCards.length)
    : null;
  const workspaceTaskSuccess = workspaceHasScores
    ? round1(stageCards.reduce((sum, card) => sum + card.taskSuccess, 0) / stageCards.length)
    : null;
  const workspaceCompliance = workspaceHasScores
    ? round1(stageCards.reduce((sum, card) => sum + card.compliance, 0) / stageCards.length)
    : null;
  const workspaceEfficiency = workspaceHasScores
    ? round1(stageCards.reduce((sum, card) => sum + card.efficiency, 0) / stageCards.length)
    : null;
  const workspaceRegressions = stageCards.reduce((sum, card) => sum + card.regressionsCount, 0);

  const fieldCountsByApp = new Map<string, number>();
  const openEndedCountsByApp = new Map<string, number>();
  for (const row of db
    .select({
      applicationId: applicationFields.applicationId,
      fieldKey: applicationFields.fieldKey,
      label: applicationFields.label,
      kind: applicationFields.kind,
      required: applicationFields.required,
    })
    .from(applicationFields)
    .all()) {
    fieldCountsByApp.set(row.applicationId, (fieldCountsByApp.get(row.applicationId) ?? 0) + 1);
    if (
      (row.kind === "textarea" || row.kind === "text") &&
      isSubstantiveProseField({
        key: row.fieldKey,
        label: row.label,
        kind: row.kind,
        required: row.required,
        source: "api",
        options: null,
      }) &&
      !/^(?:resume\/?cv|cover letter)$/i.test(row.label.trim())
    ) {
      openEndedCountsByApp.set(
        row.applicationId,
        (openEndedCountsByApp.get(row.applicationId) ?? 0) + 1,
      );
    }
  }

  const appTargets: EvalTargetOption[] = db
    .select({
      id: applications.id,
      company: jobPostings.company,
      roleTitle: jobPostings.title,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .orderBy(desc(applications.updatedAt))
    .limit(50)
    .all()
    .map((row) => ({
      kind: "application" as const,
      id: row.id,
      label: `${row.company} · ${row.roleTitle}`,
      company: row.company,
      roleTitle: row.roleTitle,
      hasFormFields: (fieldCountsByApp.get(row.id) ?? 0) > 0,
      openEndedCount: openEndedCountsByApp.get(row.id) ?? 0,
    }));

  const starterTargets: EvalTargetOption[] = [
    ...getStarterFixturesForStage("draft_answers").map((fixture) => ({
      kind: "fixture" as const,
      id: fixture.id,
      label: fixture.label,
      company: fixture.company,
      roleTitle: fixture.roleTitle,
      hasFormFields: true,
      openEndedCount: fixture.fields.filter(isSubstantiveProseField).length,
    })),
    ...getStarterFixturesForStage("tailor_resume").map((fixture) => ({
      kind: "fixture" as const,
      id: fixture.id,
      label: fixture.label,
      company: fixture.company,
      roleTitle: fixture.roleTitle,
      hasFormFields: false,
      openEndedCount: 0,
    })),
  ];

  return EvalDashboardResponseSchema.parse({
    workspace: {
      overallScore: workspaceOverall,
      grade: workspaceOverall !== null ? scoreToLetterGrade(workspaceOverall) : null,
      datasetCount: datasets.length,
      runCount: runsNewestFirst.length,
      taskSuccess: workspaceTaskSuccess,
      compliance: workspaceCompliance,
      efficiency: workspaceEfficiency,
      regressionsCount: workspaceRegressions,
    },
    stageCards,
    untestedStages,
    datasets,
    recentRuns,
    recentComparisons,
    leaderboard,
    targetOptions: [...appTargets, ...starterTargets],
  });
}

export function resolveComparisonFixture(
  db: AppDatabase,
  input: {
    stage: EvalStage;
    applicationId?: string;
    datasetCaseId?: string;
    starterFixtureId?: string;
  },
): {
  fixture: EvalCaseFixture;
  targetLabel: string;
  applicationId: string | null;
  datasetCaseId: string | null;
} {
  if (input.applicationId) {
    const snap = buildApplicationFixtureSnapshot(db, input.applicationId, input.stage);
    return {
      fixture: snap.fixture,
      targetLabel: snap.label,
      applicationId: input.applicationId,
      datasetCaseId: null,
    };
  }

  if (input.datasetCaseId) {
    const row = db
      .select()
      .from(evalDatasetCases)
      .where(eq(evalDatasetCases.id, input.datasetCaseId))
      .get();
    if (!row) {
      throw new EvalNotFoundError(`Dataset case not found: ${input.datasetCaseId}`);
    }
    const parsed = EvalCaseFixtureSchema.parse(JSON.parse(row.fixtureJson));
    const adapted = resolveFixtureForStage(parsed, input.stage);
    return {
      fixture: adapted,
      targetLabel: row.label,
      applicationId: row.applicationId,
      datasetCaseId: row.id,
    };
  }

  if (input.starterFixtureId) {
    const starter = getStarterFixtureById(input.starterFixtureId);
    if (!starter) {
      throw new EvalNotFoundError(`Starter fixture not found: ${input.starterFixtureId}`);
    }
    const adapted = resolveFixtureForStage(starter, input.stage);
    return {
      fixture: adapted,
      targetLabel: starter.label,
      applicationId: null,
      datasetCaseId: null,
    };
  }

  const fallback = getStarterFixturesForStage(input.stage)[0];
  if (!fallback) {
    throw new EvalValidationError(`No starter fixture available for stage ${input.stage}`);
  }
  return {
    fixture: fallback,
    targetLabel: fallback.label,
    applicationId: null,
    datasetCaseId: null,
  };
}

export function failInterruptedEvalWork(db: AppDatabase): void {
  const now = new Date().toISOString();
  const activeStatuses = ["queued", "running"];

  db.transaction((tx) => {
    tx.update(evalRuns)
      .set({
        status: "failed",
        error: "Server restarted while eval run was in progress.",
        finishedAt: now,
      })
      .where(inArray(evalRuns.status, activeStatuses))
      .run();

    tx.update(evalRunCases)
      .set({
        status: "failed",
        error: "Server restarted while eval run was in progress.",
      })
      .where(inArray(evalRunCases.status, activeStatuses))
      .run();

    tx.update(evalComparisons)
      .set({
        status: "failed",
        finishedAt: now,
      })
      .where(inArray(evalComparisons.status, activeStatuses))
      .run();

    tx.update(evalComparisonEntries)
      .set({
        status: "failed",
        error: "Server restarted while comparison was in progress.",
      })
      .where(inArray(evalComparisonEntries.status, activeStatuses))
      .run();
  });
}
