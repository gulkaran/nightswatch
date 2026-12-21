import crypto from "node:crypto";
import fs from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import {
  type ApplicationStatus,
  type CliProvider,
  KeywordSpanSchema,
  type ResumeDocument,
  ResumeDocumentSchema,
  type ResumeValidationMetrics,
  ResumeValidationMetricsSchema,
  type TailorResumeResult,
  TailorResumeResultSchema,
  type TailorTraceSnapshot,
  TailorTraceSnapshotSchema,
  type ThinkingLevel,
  type ValidationAttempt,
  ValidationAttemptSchema,
  diffResumeDocuments,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { getBaseResumeDocument, getCandidateProfile } from "../db/knowledge-repo.js";
import { getPostingDescription } from "../db/posting-storage.js";
import { upsertTailorTrace } from "../db/queries.js";
import { deleteResumeChatTurns } from "../db/resume-chat-repo.js";
import { applications, jobPostings, tailoredResumes, traceSteps } from "../db/schema.js";
import { hashPrompt } from "../evals/scorers.js";
import type { EventBus } from "../events/bus.js";
import {
  type AgenticProviderRunner,
  type AgenticRunRequest,
  type AgenticRunResult,
  DEFAULT_AGENTIC_TIMEOUT_MS,
  createCliAgenticRunner,
} from "../providers/agentic-runner.js";
import { parseSkillTagsJson } from "../skills/match.js";
import { usageRecorder } from "../usage/record.js";
import {
  BASE_RESUME_JSON_FILENAME,
  LAST_PASSING_JSON_FILENAME,
  LAST_PASSING_METRICS_FILENAME,
  LAST_PASSING_PDF_FILENAME,
  LAST_PASSING_TEX_FILENAME,
  VALIDATE_TRACE_FILENAME,
  WORKING_RESUME_JSON_FILENAME,
  executeResumeDocumentCompile,
  resolveEditMcpLaunchSpec,
} from "./edit-mcp.js";
import { ensureCandidateEvidenceBank, matchEvidenceForJob } from "./evidence-matcher.js";
import { parseAgentTailorOutput } from "./latex-diff.js";
import { removeReplacedResumePdf, tailoredResumePdfPath } from "./pdf-file.js";
import { renderResumeTex } from "./renderer.js";
import { buildTailorSystemPrompt, buildTailorUserPrompt } from "./tailor-prompt.js";
import { resolveTectonicBinary } from "./tectonic.js";

export class ApplicationNotFoundError extends Error {
  readonly applicationId: string;

  constructor(applicationId: string) {
    super(`Application not found: ${applicationId}`);
    this.name = "ApplicationNotFoundError";
    this.applicationId = applicationId;
  }
}

export class MissingBaseResumeError extends Error {
  constructor() {
    super(
      "Cannot tailor resume: no structured base_resume ResumeDocument exists in knowledge_docs. Convert or seed a base resume first.",
    );
    this.name = "MissingBaseResumeError";
  }
}

export class TailorValidationFailedError extends Error {
  readonly metrics: ResumeValidationMetrics | null;
  readonly validationAttempts: ValidationAttempt[];

  constructor(
    message: string,
    options: { metrics: ResumeValidationMetrics | null; validationAttempts: ValidationAttempt[] },
  ) {
    super(message);
    this.name = "TailorValidationFailedError";
    this.metrics = options.metrics;
    this.validationAttempts = options.validationAttempts;
  }
}

export type FinalResumeValidator = (options: {
  runDir: string;
  dataDir: string;
  cacheDir: string;
  tectonicBin?: string;
}) => Promise<{ metrics: ResumeValidationMetrics; attempt: ValidationAttempt }>;

export interface TailorResumeForApplicationInput {
  db: AppDatabase;
  dataDir: string;
  eventBus?: EventBus;
  applicationId: string;
  provider?: CliProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  baseResumeOverride?: string | ResumeDocument;
  promptOverride?: string;
  timeoutMs?: number;
  keepTmp?: boolean;
  agenticRunner?: AgenticProviderRunner;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

async function readValidationTrace(runDir: string): Promise<ValidationAttempt[]> {
  const tracePath = path.join(runDir, VALIDATE_TRACE_FILENAME);
  let raw: string;
  try {
    raw = await readFile(tracePath, "utf8");
  } catch {
    return [];
  }

  const attempts: ValidationAttempt[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      continue;
    }
    try {
      attempts.push(ValidationAttemptSchema.parse(JSON.parse(trimmed)));
    } catch {
      // Skip malformed trace lines defensively.
    }
  }
  return attempts;
}

async function readLastPassingSnapshot(runDir: string): Promise<{
  doc: ResumeDocument;
  tex: string;
  pdfPath: string;
  metrics: ResumeValidationMetrics;
} | null> {
  const jsonPath = path.join(runDir, LAST_PASSING_JSON_FILENAME);
  const pdfPath = path.join(runDir, LAST_PASSING_PDF_FILENAME);
  const texPath = path.join(runDir, LAST_PASSING_TEX_FILENAME);
  const metricsPath = path.join(runDir, LAST_PASSING_METRICS_FILENAME);

  if (
    !fs.existsSync(jsonPath) ||
    !fs.existsSync(pdfPath) ||
    !fs.existsSync(texPath) ||
    !fs.existsSync(metricsPath)
  ) {
    return null;
  }

  try {
    const [jsonRaw, tex, metricsRaw] = await Promise.all([
      readFile(jsonPath, "utf8"),
      readFile(texPath, "utf8"),
      readFile(metricsPath, "utf8"),
    ]);
    const doc = ResumeDocumentSchema.parse(JSON.parse(jsonRaw));
    const metrics = ResumeValidationMetricsSchema.parse(JSON.parse(metricsRaw));
    if (!metrics.ok) {
      return null;
    }
    return { doc, tex, pdfPath, metrics };
  } catch {
    return null;
  }
}

export interface ValidatedResume {
  doc: ResumeDocument;
  tex: string;
  /** The compiled PDF inside the run dir. Copy it out before the run dir is removed. */
  pdfPath: string;
  metrics: ResumeValidationMetrics;
}

export interface ValidatedResumeAgentInput {
  runner: AgenticProviderRunner;
  provider: CliProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  systemPrompt: string;
  userPrompt: string;
  /** Written to both base-resume.json and resume.json, so `apply_resume_edits` edits from it. */
  startDoc: ResumeDocument;
  /**
   * True when `startDoc` is a committed resume that already passed validation. A run that
   * leaves it unchanged then returns "unchanged" without compiling.
   */
  startDocValidated: boolean;
  /** The header every winner must keep exactly. */
  lockedHeader: ResumeDocument["header"];
  /** An empty directory the caller owns and removes. */
  runDir: string;
  dataDir: string;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
  timeoutMs?: number;
  traceContext: NonNullable<AgenticRunRequest["traceContext"]>;
  onTraceUpdate: (snapshot: TailorTraceSnapshot) => void;
}

export interface ValidatedResumeAgentRun {
  agentResult: AgenticRunResult;
  validationAttempts: ValidationAttempt[];
  winner: ValidatedResume | "unchanged";
}

/**
 * Runs the resume edit agent in `runDir` and picks the validated winner: the last passing
 * snapshot when it matches the final resume, else a final compile, else the last passing
 * snapshot. Throws `TailorValidationFailedError` when no build passes or the header changed.
 */
export async function runValidatedResumeAgent(
  input: ValidatedResumeAgentInput,
): Promise<ValidatedResumeAgentRun> {
  const { runDir } = input;
  const resolvedDataDir = path.resolve(input.dataDir);
  const cacheDir = path.join(resolvedDataDir, "cache");
  const tectonicBin =
    input.tectonicBin ??
    (await resolveTectonicBinary({
      dataDir: resolvedDataDir,
      autoInstall: true,
    }));

  const emptyKnowledgeDir = path.join(runDir, "empty-knowledge");
  await mkdir(emptyKnowledgeDir, { recursive: true });

  const workingJsonPath = path.join(runDir, WORKING_RESUME_JSON_FILENAME);
  const serializedStart = `${JSON.stringify(input.startDoc, null, 2)}\n`;
  await Promise.all([
    writeFile(path.join(runDir, BASE_RESUME_JSON_FILENAME), serializedStart, "utf8"),
    writeFile(workingJsonPath, serializedStart, "utf8"),
  ]);

  const mcpLaunch = resolveEditMcpLaunchSpec();
  const agentResult = await input.runner.runAgentic({
    provider: input.provider,
    model: input.model,
    thinkingLevel: input.thinkingLevel,
    systemPrompt: input.systemPrompt,
    userPrompt: input.userPrompt,
    runDir,
    knowledgeDir: emptyKnowledgeDir,
    strippedHarness: true,
    timeoutMs: input.timeoutMs ?? DEFAULT_AGENTIC_TIMEOUT_MS,
    traceContext: input.traceContext,
    onTraceUpdate: input.onTraceUpdate,
    mcpServer: {
      name: "resume",
      command: mcpLaunch.command,
      args: mcpLaunch.args,
      approvedTools: ["apply_resume_edits"],
      env: {
        NIGHTSWATCH_RUN_DIR: runDir,
        NIGHTSWATCH_DATA_DIR: resolvedDataDir,
        NIGHTSWATCH_TECTONIC_CACHE_DIR: cacheDir,
        NIGHTSWATCH_TECTONIC_BIN: tectonicBin,
      },
    },
  });

  const currentDoc = ResumeDocumentSchema.parse(
    JSON.parse(await readFile(workingJsonPath, "utf8")),
  );
  if (input.startDocValidated && isDeepStrictEqual(currentDoc, input.startDoc)) {
    return {
      agentResult,
      validationAttempts: await readValidationTrace(runDir),
      winner: "unchanged",
    };
  }

  const lastPassing = await readLastPassingSnapshot(runDir);
  let validationAttempts = await readValidationTrace(runDir);
  let winner: ValidatedResume;

  if (lastPassing && isDeepStrictEqual(currentDoc, lastPassing.doc)) {
    winner = lastPassing;
  } else {
    const finalCheck = input.validateFinalTex
      ? await input.validateFinalTex({
          runDir,
          dataDir: resolvedDataDir,
          cacheDir,
          tectonicBin,
        })
      : await executeResumeDocumentCompile({
          runDir,
          doc: currentDoc,
          conversion: false,
          dataDir: resolvedDataDir,
          cacheDir,
          tectonicBin,
        });
    validationAttempts = await readValidationTrace(runDir);
    if (validationAttempts.length === 0) {
      validationAttempts = [finalCheck.attempt];
    }

    const finalPdfPath = path.join(runDir, "resume.pdf");
    if (finalCheck.metrics.ok && fs.existsSync(finalPdfPath)) {
      winner = {
        doc: currentDoc,
        tex: renderResumeTex(currentDoc),
        pdfPath: finalPdfPath,
        metrics: finalCheck.metrics,
      };
    } else if (lastPassing) {
      winner = lastPassing;
    } else {
      throw new TailorValidationFailedError(
        `Tailored resume failed validation and no prior passing build exists: ${finalCheck.metrics.hint}`,
        {
          metrics: finalCheck.metrics,
          validationAttempts,
        },
      );
    }
  }

  if (!isDeepStrictEqual(input.lockedHeader, winner.doc.header)) {
    throw new TailorValidationFailedError("Tailored resume violated locked header invariant.", {
      metrics: winner.metrics,
      validationAttempts,
    });
  }

  return { agentResult, validationAttempts, winner };
}

function resolveBaseResumeDocument(
  db: AppDatabase,
  override?: string | ResumeDocument,
): ResumeDocument | null {
  if (override !== undefined) {
    if (typeof override === "string") {
      return tryParseResumeDocumentJson(override);
    }
    return ResumeDocumentSchema.parse(override);
  }
  return getBaseResumeDocument(db);
}

export async function tailorResumeForApplication(
  input: TailorResumeForApplicationInput,
): Promise<TailorResumeResult> {
  const row = input.db
    .select({
      application: applications,
      posting: jobPostings,
    })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .where(eq(applications.id, input.applicationId))
    .get();

  if (!row) {
    throw new ApplicationNotFoundError(input.applicationId);
  }

  const baseResumeDoc = resolveBaseResumeDocument(input.db, input.baseResumeOverride);
  if (!baseResumeDoc) {
    throw new MissingBaseResumeError();
  }

  const provider: CliProvider = input.provider ?? "claude";
  const resolvedDataDir = path.resolve(input.dataDir);
  const startedAt = new Date().toISOString();
  const startedMs = performance.now();
  const runId = makeId("tailor");

  let runDir: string | null = null;
  let resolvedModel: string | null = input.model ?? null;
  let latestTrace: TailorTraceSnapshot = TailorTraceSnapshotSchema.parse({
    runId,
    applicationId: input.applicationId,
    provider,
    model: resolvedModel,
    status: "running",
    startedAt,
    updatedAt: startedAt,
    finishedAt: null,
    durationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    llmCalls: 0,
    toolCalls: 0,
    errors: 0,
    spans: [],
    error: null,
  });

  const publishTrace = (snapshot: TailorTraceSnapshot): void => {
    latestTrace = snapshot;
    upsertTailorTrace(input.db, snapshot);
    input.eventBus?.publish({
      type: "tailor.trace_updated",
      applicationId: input.applicationId,
      trace: snapshot,
    });
  };

  publishTrace(latestTrace);

  try {
    runDir = await mkdtemp(path.join(os.tmpdir(), "nightswatch-tailor-"));

    const keywordSpans = z.array(KeywordSpanSchema).parse(JSON.parse(row.posting.keywordSpansJson));
    const keywords = keywordSpans.map((span) => ({
      keyword: span.text,
      category: span.category,
      importance: span.importance,
    }));

    const postingDescription = getPostingDescription(input.db, row.posting.id);
    const evidenceBank = ensureCandidateEvidenceBank(input.db);
    const evidenceMatch = matchEvidenceForJob({
      job: {
        company: row.posting.company,
        title: row.posting.title,
        description: postingDescription,
        extractedKeywords: keywords.map((k) => k.keyword),
        hardKeywords: keywords.filter((k) => k.category === "technology").map((k) => k.keyword),
        dictionarySkills: parseSkillTagsJson(row.posting.skillTagsJson),
      },
      baseResume: baseResumeDoc,
      bank: evidenceBank,
      maxCards: 10,
    });

    const systemPrompt = buildTailorSystemPrompt({
      promptOverride: input.promptOverride,
    });
    const userPrompt = buildTailorUserPrompt({
      company: row.posting.company,
      title: row.posting.title,
      location: row.posting.location,
      remotePolicy: row.posting.remotePolicy,
      url: row.posting.url,
      description: postingDescription,
      keywords,
      baseResume: baseResumeDoc,
      verifiedHardSkills: evidenceBank.verifiedHardSkills,
      missingSkills: evidenceMatch.missingSkills,
      presentSkills: evidenceMatch.presentSkills,
      matchedCards: evidenceMatch.topCards,
    });

    const run = await runValidatedResumeAgent({
      runner:
        input.agenticRunner ??
        createCliAgenticRunner({ onUsage: usageRecorder(input.db, "tailor_resume") }),
      provider,
      model: input.model,
      thinkingLevel: input.thinkingLevel,
      systemPrompt,
      userPrompt,
      startDoc: baseResumeDoc,
      startDocValidated: false,
      lockedHeader: baseResumeDoc.header,
      runDir,
      dataDir: resolvedDataDir,
      tectonicBin: input.tectonicBin,
      validateFinalTex: input.validateFinalTex,
      timeoutMs: input.timeoutMs,
      traceContext: {
        runId,
        applicationId: input.applicationId,
        startedAt,
        startedAtPerfMs: startedMs,
      },
      onTraceUpdate: (snapshot) => {
        if (snapshot.model) {
          resolvedModel = snapshot.model;
        }
        publishTrace(snapshot);
      },
    });
    const { agentResult, validationAttempts } = run;
    resolvedModel = agentResult.model;
    if (run.winner === "unchanged") {
      throw new Error(
        "A tailor run starts from the unvalidated base resume and cannot be unchanged.",
      );
    }
    const winningDoc = run.winner.doc;
    const winningTex = run.winner.tex;
    const winningPdfPath = run.winner.pdfPath;
    const winningMetrics = run.winner.metrics;

    const persistedPdfPath = tailoredResumePdfPath(
      resolvedDataDir,
      input.applicationId,
      getCandidateProfile(input.db)?.fullName,
    );
    await mkdir(path.dirname(persistedPdfPath), { recursive: true });
    await copyFile(winningPdfPath, persistedPdfPath);

    const parsedOutput = parseAgentTailorOutput(agentResult.finalText);
    const diffHunks = diffResumeDocuments(baseResumeDoc, winningDoc, parsedOutput.changes);

    const finishedAt = new Date().toISOString();
    const totalDurationMs = Math.max(0, Math.round(performance.now() - startedMs));

    // The Resume Composer thread belongs to one tailored resume, so a re-tailor resets it.
    const previousPdfPath = input.db.transaction(() => {
      const existingResume = input.db
        .select({ id: tailoredResumes.id, pdfPath: tailoredResumes.pdfPath })
        .from(tailoredResumes)
        .where(eq(tailoredResumes.applicationId, input.applicationId))
        .get();

      const resumeJsonStr = JSON.stringify(winningDoc);
      const baseResumeJsonStr = JSON.stringify(baseResumeDoc);
      const promptHash = hashPrompt(systemPrompt);
      const telemetryColumns = {
        provider: agentResult.provider,
        model: agentResult.model,
        thinkingLevel: input.thinkingLevel ?? "medium",
        promptHash,
      };

      if (existingResume) {
        input.db
          .update(tailoredResumes)
          .set({
            latexSource: winningTex,
            pdfPath: persistedPdfPath,
            resumeJson: resumeJsonStr,
            baseResumeJson: baseResumeJsonStr,
            diffHunksJson: JSON.stringify(diffHunks),
            ...telemetryColumns,
            updatedAt: finishedAt,
          })
          .where(eq(tailoredResumes.id, existingResume.id))
          .run();
      } else {
        input.db
          .insert(tailoredResumes)
          .values({
            id: makeId("res"),
            applicationId: input.applicationId,
            latexSource: winningTex,
            pdfPath: persistedPdfPath,
            resumeJson: resumeJsonStr,
            baseResumeJson: baseResumeJsonStr,
            diffHunksJson: JSON.stringify(diffHunks),
            ...telemetryColumns,
            updatedAt: finishedAt,
          })
          .run();
      }
      deleteResumeChatTurns(input.db, input.applicationId);
      return existingResume?.pdfPath ?? null;
    });
    await removeReplacedResumePdf(resolvedDataDir, previousPdfPath, persistedPdfPath);

    input.db
      .update(applications)
      .set({ updatedAt: finishedAt })
      .where(eq(applications.id, input.applicationId))
      .run();

    input.db
      .insert(traceSteps)
      .values({
        id: makeId("step"),
        applicationId: input.applicationId,
        stage: "tailor_resume",
        status: "succeeded",
        provider: agentResult.provider,
        model: agentResult.model,
        durationMs: totalDurationMs,
        retries: 0,
        error: null,
        startedAt,
        finishedAt,
      })
      .run();

    publishTrace(
      TailorTraceSnapshotSchema.parse({
        ...latestTrace,
        model: agentResult.model,
        status: "succeeded",
        updatedAt: finishedAt,
        finishedAt,
        durationMs: totalDurationMs,
        spans: latestTrace.spans.map((span) =>
          span.status === "running"
            ? {
                ...span,
                status: "succeeded" as const,
                durationMs: Math.max(1, totalDurationMs - span.startedAtMs),
              }
            : span,
        ),
        error: null,
      }),
    );

    input.eventBus?.publish({
      type: "application.updated",
      applicationId: input.applicationId,
      status: row.application.status as ApplicationStatus,
      updatedAt: finishedAt,
    });

    return TailorResumeResultSchema.parse({
      applicationId: input.applicationId,
      pdfPath: persistedPdfPath,
      latexSource: winningTex,
      resumeJson: winningDoc,
      baseResumeJson: baseResumeDoc,
      metrics: winningMetrics,
      diffHunks,
      skippedHardSkills: parsedOutput.skippedHardSkills,
      validationAttempts,
      toolTrace: agentResult.toolTrace,
      provider: agentResult.provider,
      model: agentResult.model,
      durationMs: totalDurationMs,
    });
  } catch (error) {
    const finishedAt = new Date().toISOString();
    const message = error instanceof Error ? error.message : String(error);
    const totalDurationMs = Math.max(0, Math.round(performance.now() - startedMs));
    publishTrace(
      TailorTraceSnapshotSchema.parse({
        ...latestTrace,
        model: resolvedModel,
        status: "failed",
        updatedAt: finishedAt,
        finishedAt,
        durationMs: totalDurationMs,
        errors: Math.max(1, latestTrace.errors),
        spans: latestTrace.spans.map((span) =>
          span.status === "running"
            ? {
                ...span,
                status: "failed" as const,
                durationMs: Math.max(1, totalDurationMs - span.startedAtMs),
                error: span.error ?? message,
              }
            : span,
        ),
        error: message,
      }),
    );
    input.db
      .insert(traceSteps)
      .values({
        id: makeId("step"),
        applicationId: input.applicationId,
        stage: "tailor_resume",
        status: "failed",
        provider,
        model: resolvedModel,
        durationMs: totalDurationMs,
        retries: 0,
        error: message,
        startedAt,
        finishedAt,
      })
      .run();
    throw error;
  } finally {
    if (runDir && !input.keepTmp) {
      await rm(runDir, { recursive: true, force: true });
    }
  }
}
