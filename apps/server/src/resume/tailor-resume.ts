import crypto from "node:crypto";
import fs from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  type ApplicationStatus,
  type CliProvider,
  KeywordSpanSchema,
  type ResumeValidationMetrics,
  ResumeValidationMetricsSchema,
  type TailorResumeResult,
  TailorResumeResultSchema,
  type TailorTraceSnapshot,
  TailorTraceSnapshotSchema,
  type ValidationAttempt,
  ValidationAttemptSchema,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { getBaseResumeDoc } from "../db/knowledge-repo.js";
import { upsertTailorTrace } from "../db/queries.js";
import { applications, jobPostings, tailoredResumes, traceSteps } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import {
  type AgenticProviderRunner,
  DEFAULT_AGENTIC_TIMEOUT_MS,
  createCliAgenticRunner,
} from "../providers/agentic-runner.js";
import { syncKnowledgeToDisk } from "./knowledge-sync.js";
import { computeLatexDiffHunks, parseAgentTailorOutput } from "./latex-diff.js";
import { buildTailorSystemPrompt, buildTailorUserPrompt } from "./tailor-prompt.js";
import { resolveTectonicBinary } from "./tectonic.js";
import {
  LAST_PASSING_METRICS_FILENAME,
  LAST_PASSING_PDF_FILENAME,
  LAST_PASSING_TEX_FILENAME,
  VALIDATE_TRACE_FILENAME,
  executeResumeValidate,
  resolveValidateMcpLaunchSpec,
} from "./validate-mcp.js";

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
      "Cannot tailor resume: no base_resume document exists in knowledge_docs. Seed or add a base resume first.",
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
  baseResumeOverride?: string;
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
  tex: string;
  pdfPath: string;
  metrics: ResumeValidationMetrics;
} | null> {
  const pdfPath = path.join(runDir, LAST_PASSING_PDF_FILENAME);
  const texPath = path.join(runDir, LAST_PASSING_TEX_FILENAME);
  const metricsPath = path.join(runDir, LAST_PASSING_METRICS_FILENAME);

  if (!fs.existsSync(pdfPath) || !fs.existsSync(texPath) || !fs.existsSync(metricsPath)) {
    return null;
  }

  try {
    const [tex, metricsRaw] = await Promise.all([
      readFile(texPath, "utf8"),
      readFile(metricsPath, "utf8"),
    ]);
    const metrics = ResumeValidationMetricsSchema.parse(JSON.parse(metricsRaw));
    if (!metrics.ok) {
      return null;
    }
    return { tex, pdfPath, metrics };
  } catch {
    return null;
  }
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

  const baseResumeContent =
    input.baseResumeOverride && input.baseResumeOverride.trim().length > 0
      ? input.baseResumeOverride
      : getBaseResumeDoc(input.db)?.content;
  if (!baseResumeContent || baseResumeContent.trim().length === 0) {
    throw new MissingBaseResumeError();
  }

  const provider: CliProvider = input.provider ?? "claude";
  const resolvedDataDir = path.resolve(input.dataDir);
  const cacheDir = path.join(resolvedDataDir, "cache");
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
    const knowledge = await syncKnowledgeToDisk({
      db: input.db,
      dataDir: resolvedDataDir,
    });

    const tectonicBin =
      input.tectonicBin ??
      (await resolveTectonicBinary({
        dataDir: resolvedDataDir,
        autoInstall: true,
      }));

    runDir = await mkdtemp(path.join(os.tmpdir(), "nightswatch-tailor-"));
    const resumeTexPath = path.join(runDir, "resume.tex");
    await writeFile(resumeTexPath, baseResumeContent, "utf8");

    const keywordSpans = z.array(KeywordSpanSchema).parse(JSON.parse(row.posting.keywordSpansJson));
    const keywords = keywordSpans.map((span) => ({
      keyword: span.text,
      category: span.category,
      importance: span.importance,
    }));

    const systemPrompt = buildTailorSystemPrompt({
      knowledgeDir: knowledge.knowledgeDir,
      promptOverride: input.promptOverride,
    });
    const userPrompt = buildTailorUserPrompt({
      company: row.posting.company,
      title: row.posting.title,
      location: row.posting.location,
      remotePolicy: row.posting.remotePolicy,
      url: row.posting.url,
      description: row.posting.description,
      keywords,
      knowledgeDir: knowledge.knowledgeDir,
      knowledgeFiles: knowledge.files,
    });

    const mcpLaunch = resolveValidateMcpLaunchSpec();
    const runner = input.agenticRunner ?? createCliAgenticRunner();

    const agentResult = await runner.runAgentic({
      provider,
      model: input.model,
      systemPrompt,
      userPrompt,
      runDir,
      knowledgeDir: knowledge.knowledgeDir,
      timeoutMs: input.timeoutMs ?? DEFAULT_AGENTIC_TIMEOUT_MS,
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
      mcpServer: {
        name: "nightswatch",
        command: mcpLaunch.command,
        args: mcpLaunch.args,
        env: {
          NIGHTSWATCH_RUN_DIR: runDir,
          NIGHTSWATCH_DATA_DIR: resolvedDataDir,
          NIGHTSWATCH_TECTONIC_CACHE_DIR: cacheDir,
          NIGHTSWATCH_TECTONIC_BIN: tectonicBin,
        },
      },
    });
    resolvedModel = agentResult.model;

    const currentTex = await readFile(resumeTexPath, "utf8");
    const lastPassing = await readLastPassingSnapshot(runDir);
    let validationAttempts = await readValidationTrace(runDir);

    let winningTex: string | null = null;
    let winningPdfPath: string | null = null;
    let winningMetrics: ResumeValidationMetrics | null = null;

    if (lastPassing && currentTex === lastPassing.tex) {
      winningTex = lastPassing.tex;
      winningPdfPath = lastPassing.pdfPath;
      winningMetrics = lastPassing.metrics;
    } else {
      const validateFinal =
        input.validateFinalTex ??
        ((opts) =>
          executeResumeValidate({
            runDir: opts.runDir,
            texFile: "resume.tex",
            dataDir: opts.dataDir,
            cacheDir: opts.cacheDir,
            tectonicBin: opts.tectonicBin,
          }));

      const finalCheck = await validateFinal({
        runDir,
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
        winningTex = currentTex;
        winningPdfPath = finalPdfPath;
        winningMetrics = finalCheck.metrics;
      } else if (lastPassing) {
        winningTex = lastPassing.tex;
        winningPdfPath = lastPassing.pdfPath;
        winningMetrics = lastPassing.metrics;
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

    if (!winningTex || !winningPdfPath || !winningMetrics) {
      throw new TailorValidationFailedError(
        "Tailored resume did not produce a valid PDF artifact.",
        { metrics: null, validationAttempts },
      );
    }

    const resumesDir = path.join(resolvedDataDir, "resumes");
    await mkdir(resumesDir, { recursive: true });
    const persistedPdfPath = path.join(resumesDir, `${input.applicationId}.pdf`);
    await copyFile(winningPdfPath, persistedPdfPath);

    const parsedOutput = parseAgentTailorOutput(agentResult.finalText);
    const diffHunks = computeLatexDiffHunks({
      baseLatex: baseResumeContent,
      tailoredLatex: winningTex,
      agentChanges: parsedOutput.changes,
    });

    const finishedAt = new Date().toISOString();
    const totalDurationMs = Math.max(0, Math.round(performance.now() - startedMs));

    const existingResume = input.db
      .select({ id: tailoredResumes.id })
      .from(tailoredResumes)
      .where(eq(tailoredResumes.applicationId, input.applicationId))
      .get();

    if (existingResume) {
      input.db
        .update(tailoredResumes)
        .set({
          latexSource: winningTex,
          pdfPath: persistedPdfPath,
          diffHunksJson: JSON.stringify(diffHunks),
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
          diffHunksJson: JSON.stringify(diffHunks),
          updatedAt: finishedAt,
        })
        .run();
    }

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
