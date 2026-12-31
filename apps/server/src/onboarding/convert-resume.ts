import crypto from "node:crypto";
import fs from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  type CliProvider,
  type OnboardingAgentRun,
  OnboardingAgentRunSchema,
  type OnboardingAgentSource,
  type OnboardingAgentStep,
  type ResumeDocument,
  ResumeDocumentSchema,
  type ResumeValidationMetrics,
  ResumeValidationMetricsSchema,
  type TailorTraceSnapshot,
  type ThinkingLevel,
} from "@nightswatch/shared";
import type { AppDatabase } from "../db/client.js";
import {
  type OnboardingResumeSourceRecord,
  getOnboardingResumeSource,
  saveBaseResumeDoc,
  setOnboardingConvertedPdfPath,
  upsertOnboardingAgentRun,
} from "../db/queries.js";
import type { EventBus } from "../events/bus.js";
import {
  type AgenticProviderRunner,
  type CliExecutor,
  DEFAULT_AGENTIC_TIMEOUT_MS,
  type WhichResolver,
  createCliAgenticRunner,
} from "../providers/index.js";
import {
  LAST_PASSING_JSON_FILENAME,
  LAST_PASSING_METRICS_FILENAME,
  LAST_PASSING_PDF_FILENAME,
  LAST_PASSING_TEX_FILENAME,
  WORKING_RESUME_JSON_FILENAME,
  executeResumeDocumentCompile,
  resolveEditMcpLaunchSpec,
} from "../resume/edit-mcp.js";
import { ensureCandidateEvidenceBank } from "../resume/evidence-matcher.js";
import type { FinalResumeValidator } from "../resume/index.js";
import { resolveTectonicBinary } from "../resume/tectonic.js";
import { getCustomStagePrompt } from "../settings/index.js";
import { usageRecorder } from "../usage/record.js";
import { buildConvertResumeSystemPrompt, buildConvertResumeUserPrompt } from "./convert-prompt.js";
import { onboardingCliModel, selectOnboardingProvider } from "./provider-select.js";

const TOTAL_CONVERSION_STEPS = 5;

export interface RunOnboardingConversionInput {
  db: AppDatabase;
  dataDir: string;
  eventBus?: EventBus;
  provider?: CliProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  timeoutMs?: number;
  agenticRunner?: AgenticProviderRunner;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
  providerWhichImpl?: WhichResolver;
  providerExecutor?: CliExecutor;
  resumeSourceOverride?: OnboardingResumeSourceRecord;
}

function makeRunId(): string {
  return `conv-${crypto.randomUUID().slice(0, 12)}`;
}

export function toPdfResumeTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length === 0) {
    return "base-resume.pdf";
  }
  const stem = trimmed.replace(/\.[^./\\]+$/, "");
  return `${stem.length > 0 ? stem : trimmed}.pdf`;
}

async function readLastPassingConversionSnapshot(runDir: string): Promise<{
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

function mapTraceSpansToConversionSteps(
  trace: TailorTraceSnapshot,
  baseSteps: OnboardingAgentStep[],
  nowIso: string,
): { steps: OnboardingAgentStep[]; stepNumber: number; currentLabel: string } {
  const steps: OnboardingAgentStep[] = baseSteps.map((s) => ({ ...s, status: "done" }));
  let validateCount = 0;
  let hasValidate = false;

  for (const span of trace.spans) {
    const status: OnboardingAgentStep["status"] =
      span.status === "failed" ? "failed" : span.status === "running" ? "running" : "done";

    if (span.kind === "validate" || span.name.includes("apply_resume_document")) {
      validateCount += 1;
      hasValidate = true;
      const label =
        status === "running"
          ? `Rendering & validating PDF (pass ${validateCount})`
          : span.detail
            ? `Validated PDF · ${span.detail}`
            : status === "failed"
              ? `Validation pass ${validateCount} needs layout adjustment`
              : `Validated PDF (pass ${validateCount})`;
      steps.push({
        id: `conv-span-${span.id}`,
        label,
        status,
        detail: span.error ?? null,
        timestamp: nowIso,
      });
      continue;
    }

    if (span.kind === "llm" && span.status === "running") {
      steps.push({
        id: `conv-span-${span.id}`,
        label: hasValidate
          ? "Reviewing Tectonic layout feedback"
          : "Structuring resume sections into canonical JSON",
        status: "running",
        detail: null,
        timestamp: nowIso,
      });
    }
  }

  const deduped: OnboardingAgentStep[] = [];
  for (const step of steps) {
    const prev = deduped.at(-1);
    if (prev && prev.label === step.label && prev.status === step.status) {
      continue;
    }
    deduped.push(step);
  }

  const stepNumber = hasValidate ? 4 : 3;
  const currentStep = [...deduped].reverse().find((s) => s.status === "running") ?? deduped.at(-1);
  return {
    steps: deduped.slice(-8),
    stepNumber,
    currentLabel: currentStep?.label ?? "Converting resume to structured JSON",
  };
}

export async function runOnboardingResumeConversion(
  input: RunOnboardingConversionInput,
): Promise<OnboardingAgentRun> {
  const resumeSource = input.resumeSourceOverride ?? getOnboardingResumeSource(input.db);
  if (!resumeSource) {
    throw new Error("Upload a resume before starting LaTeX conversion.");
  }

  const runId = makeRunId();
  const startedAt = new Date().toISOString();
  const startedMs = performance.now();

  const selected = await selectOnboardingProvider({
    db: input.db,
    preferredProvider: input.provider,
    preferredModel: input.model,
    whichImpl: input.providerWhichImpl,
    executor: input.providerExecutor,
    allowUnauthenticatedFallback: Boolean(input.agenticRunner),
  });

  const sources: OnboardingAgentSource[] = [
    {
      id: "src-uploaded-resume",
      kind: "resume",
      label: resumeSource.title,
      url: null,
      status: "done",
    },
    {
      id: "src-latex-template",
      kind: "doc",
      label: "Canonical Jake template",
      url: null,
      status: "done",
    },
  ];

  const baseStep: OnboardingAgentStep = {
    id: "conv-read-upload",
    label: "Reading uploaded resume",
    status: "running",
    detail: null,
    timestamp: startedAt,
  };

  let currentRun: OnboardingAgentRun = OnboardingAgentRunSchema.parse({
    id: runId,
    kind: "resume_conversion",
    title: "Convert resume to LaTeX",
    status: "running",
    provider: selected?.provider ?? null,
    model: selected?.model ?? null,
    modelLabel: selected?.modelLabel ?? null,
    stepNumber: 1,
    totalSteps: TOTAL_CONVERSION_STEPS,
    currentStepLabel: baseStep.label,
    sources,
    steps: [baseStep],
    doneLabel: null,
    warning: null,
    error: null,
    pdfAvailable: false,
    contactSuggestions: null,
    factsCount: 0,
    resumeHash: resumeSource.resumeHash,
    startedAt,
    updatedAt: startedAt,
    finishedAt: null,
    durationMs: 0,
  });

  const publish = (patch: Partial<OnboardingAgentRun>): OnboardingAgentRun => {
    const nowIso = new Date().toISOString();
    const durationMs = Math.max(0, Math.round(performance.now() - startedMs));
    currentRun = OnboardingAgentRunSchema.parse({
      ...currentRun,
      ...patch,
      updatedAt: nowIso,
      durationMs,
    });
    upsertOnboardingAgentRun(input.db, currentRun);
    input.eventBus?.publish({
      type: "onboarding.agent_updated",
      kind: "resume_conversion",
      run: currentRun,
    });
    return currentRun;
  };

  publish({});

  if (!selected) {
    const errMsg = "Connect and sign in to Claude, Codex, or Antigravity to run resume conversion.";
    return publish({
      status: "failed",
      error: errMsg,
      finishedAt: new Date().toISOString(),
      steps: [
        {
          id: "conv-no-provider",
          label: "No connected CLI provider available",
          status: "failed",
          detail: errMsg,
          timestamp: new Date().toISOString(),
        },
      ],
    });
  }

  let runDir: string | null = null;
  const resolvedDataDir = path.resolve(input.dataDir);
  const cacheDir = path.join(resolvedDataDir, "cache");

  try {
    const tectonicBin =
      input.tectonicBin ??
      (await resolveTectonicBinary({
        dataDir: resolvedDataDir,
        autoInstall: true,
      }));

    runDir = await mkdtemp(path.join(os.tmpdir(), "nightswatch-convert-"));
    const emptyKnowledgeDir = path.join(runDir, "empty-knowledge");
    await mkdir(emptyKnowledgeDir, { recursive: true });

    const preparingStep: OnboardingAgentStep = {
      id: "conv-read-upload",
      label: "Reading uploaded resume",
      status: "done",
      detail: null,
      timestamp: new Date().toISOString(),
    };
    const draftingStep: OnboardingAgentStep = {
      id: "conv-drafting",
      label: "Structuring resume sections into canonical JSON",
      status: "running",
      detail: null,
      timestamp: new Date().toISOString(),
    };
    publish({
      stepNumber: 2,
      currentStepLabel: draftingStep.label,
      steps: [preparingStep, draftingStep],
    });

    const customPrompt = getCustomStagePrompt(input.db, "onboarding_conversion");
    const systemPrompt =
      customPrompt && customPrompt.trim().length > 0
        ? customPrompt
        : buildConvertResumeSystemPrompt();
    const userPrompt = buildConvertResumeUserPrompt({
      title: resumeSource.title,
      rawText: resumeSource.rawText,
      links: resumeSource.links,
      hasUploadedPdf: Boolean(resumeSource.storedPath?.toLowerCase().endsWith(".pdf")),
    });

    const mcpLaunch = resolveEditMcpLaunchSpec();
    const runner =
      input.agenticRunner ??
      createCliAgenticRunner({ onUsage: usageRecorder(input.db, "onboarding_conversion") });

    const agentResult = await runner.runAgentic({
      provider: selected.provider,
      model: onboardingCliModel(selected, input.thinkingLevel),
      thinkingLevel: input.thinkingLevel,
      systemPrompt,
      userPrompt,
      runDir,
      knowledgeDir: emptyKnowledgeDir,
      strippedHarness: true,
      timeoutMs: input.timeoutMs ?? DEFAULT_AGENTIC_TIMEOUT_MS,
      traceContext: {
        runId,
        applicationId: "onboarding-base-resume",
        startedAt,
        startedAtPerfMs: startedMs,
      },
      onTraceUpdate: (snapshot) => {
        const mapped = mapTraceSpansToConversionSteps(
          snapshot,
          [preparingStep],
          new Date().toISOString(),
        );
        publish({
          model: snapshot.model ?? currentRun.model,
          stepNumber: mapped.stepNumber,
          currentStepLabel: mapped.currentLabel,
          steps: mapped.steps,
        });
      },
      mcpServer: {
        name: "resume",
        command: mcpLaunch.command,
        args: [...mcpLaunch.args, "--conversion"],
        approvedTools: ["apply_resume_document"],
        env: {
          NIGHTSWATCH_RUN_DIR: runDir,
          NIGHTSWATCH_DATA_DIR: resolvedDataDir,
          NIGHTSWATCH_TECTONIC_CACHE_DIR: cacheDir,
          NIGHTSWATCH_TECTONIC_BIN: tectonicBin,
        },
      },
    });

    const lastPassing = await readLastPassingConversionSnapshot(runDir);
    const workingJsonPath = path.join(runDir, WORKING_RESUME_JSON_FILENAME);
    let winningDoc: ResumeDocument | null = null;
    let winningPdfPath: string | null = null;
    let winningMetrics: ResumeValidationMetrics | null = null;

    if (lastPassing) {
      winningDoc = lastPassing.doc;
      winningPdfPath = lastPassing.pdfPath;
      winningMetrics = lastPassing.metrics;
    } else if (fs.existsSync(workingJsonPath)) {
      const parsedDoc = ResumeDocumentSchema.parse(
        JSON.parse(await readFile(workingJsonPath, "utf8")),
      );
      const finalCheck = input.validateFinalTex
        ? await input.validateFinalTex({
            runDir,
            dataDir: resolvedDataDir,
            cacheDir,
            tectonicBin,
          })
        : await executeResumeDocumentCompile({
            runDir,
            doc: parsedDoc,
            conversion: true,
            dataDir: resolvedDataDir,
            cacheDir,
            tectonicBin,
          });
      const finalPdfPath = path.join(runDir, "resume.pdf");
      if (finalCheck.metrics.ok && fs.existsSync(finalPdfPath)) {
        winningDoc = parsedDoc;
        winningPdfPath = finalPdfPath;
        winningMetrics = finalCheck.metrics;
      } else {
        throw new Error(`Converted resume failed Tectonic validation: ${finalCheck.metrics.hint}`);
      }
    } else {
      throw new Error(
        "Conversion agent did not produce a verified ResumeDocument via apply_resume_document.",
      );
    }

    const resumesDir = path.join(resolvedDataDir, "resumes");
    await mkdir(resumesDir, { recursive: true });
    const persistedPdfPath = path.join(resumesDir, "base-resume.pdf");
    await copyFile(winningPdfPath, persistedPdfPath);
    const relativePdfPath = path.relative(resolvedDataDir, persistedPdfPath);

    saveBaseResumeDoc(input.db, {
      title: toPdfResumeTitle(resumeSource.title),
      content: JSON.stringify(winningDoc, null, 2),
      sourceUrl: relativePdfPath,
    });
    setOnboardingConvertedPdfPath(input.db, relativePdfPath);
    ensureCandidateEvidenceBank(input.db);

    const finishedAt = new Date().toISOString();
    const fillLabel = `${Math.round(winningMetrics.fillPct)}% fill`;
    const completedSteps: OnboardingAgentStep[] = currentRun.steps.map((step) =>
      step.status === "running" ? { ...step, status: "done" } : step,
    );
    completedSteps.push({
      id: "conv-saved-base",
      label: `Saved verified base resume (1 page · ${fillLabel})`,
      status: "done",
      detail: null,
      timestamp: finishedAt,
    });

    return publish({
      status: "succeeded",
      model: agentResult.model || currentRun.model,
      stepNumber: TOTAL_CONVERSION_STEPS,
      currentStepLabel: "Converted resume to LaTeX",
      steps: completedSteps.slice(-8),
      doneLabel: `Converted to LaTeX · 1 page · ${fillLabel}`,
      warning: null,
      error: null,
      pdfAvailable: true,
      finishedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const finishedAt = new Date().toISOString();
    const failedSteps: OnboardingAgentStep[] = currentRun.steps.map((step) =>
      step.status === "running" ? { ...step, status: "failed", detail: message } : step,
    );
    if (!failedSteps.some((step) => step.status === "failed")) {
      failedSteps.push({
        id: "conv-error",
        label: "Resume conversion failed",
        status: "failed",
        detail: message,
        timestamp: finishedAt,
      });
    }
    return publish({
      status: "failed",
      error: message,
      steps: failedSteps.slice(-8),
      finishedAt,
    });
  } finally {
    if (runDir) {
      await rm(runDir, { recursive: true, force: true });
    }
  }
}
