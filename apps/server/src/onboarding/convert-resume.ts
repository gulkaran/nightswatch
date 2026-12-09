import crypto from "node:crypto";
import fs from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  type CliProvider,
  type OnboardingAgentRun,
  OnboardingAgentRunSchema,
  type OnboardingAgentSource,
  type OnboardingAgentStep,
  type ResumeValidationMetrics,
  ResumeValidationMetricsSchema,
  type TailorTraceSnapshot,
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
import type { FinalResumeValidator } from "../resume/index.js";
import { syncKnowledgeToDisk } from "../resume/knowledge-sync.js";
import { resolveTectonicBinary } from "../resume/tectonic.js";
import { RESUME_LATEX_TEMPLATE } from "../resume/template.js";
import {
  LAST_PASSING_METRICS_FILENAME,
  LAST_PASSING_PDF_FILENAME,
  LAST_PASSING_TEX_FILENAME,
  executeResumeValidate,
  resolveValidateMcpLaunchSpec,
} from "../resume/validate-mcp.js";
import { getCustomStagePrompt } from "../settings/index.js";
import { buildConvertResumeSystemPrompt, buildConvertResumeUserPrompt } from "./convert-prompt.js";
import { selectOnboardingProvider } from "./provider-select.js";

const TOTAL_CONVERSION_STEPS = 5;

export interface RunOnboardingConversionInput {
  db: AppDatabase;
  dataDir: string;
  eventBus?: EventBus;
  provider?: CliProvider;
  model?: string;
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

function mapTraceSpansToConversionSteps(
  trace: TailorTraceSnapshot,
  baseSteps: OnboardingAgentStep[],
  nowIso: string,
): { steps: OnboardingAgentStep[]; stepNumber: number; currentLabel: string } {
  const steps: OnboardingAgentStep[] = baseSteps.map((s) => ({ ...s, status: "done" }));
  let editCount = 0;
  let validateCount = 0;
  let hasEdit = false;
  let hasValidate = false;

  for (const span of trace.spans) {
    const lowerName = span.name.toLowerCase();
    const status: OnboardingAgentStep["status"] =
      span.status === "failed" ? "failed" : span.status === "running" ? "running" : "done";

    if (span.kind === "validate") {
      validateCount += 1;
      hasValidate = true;
      const label =
        status === "running"
          ? `Compiling & validating PDF (pass ${validateCount})`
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

    if (
      span.kind === "tool" &&
      (lowerName.includes("write") || lowerName.includes("edit") || lowerName.includes("file"))
    ) {
      editCount += 1;
      hasEdit = true;
      steps.push({
        id: `conv-span-${span.id}`,
        label:
          editCount === 1
            ? "Generating LaTeX document from template"
            : `Refining LaTeX layout & spacing (edit ${editCount})`,
        status,
        detail: span.detail ?? null,
        timestamp: nowIso,
      });
      continue;
    }

    if (span.kind === "llm" && span.status === "running") {
      steps.push({
        id: `conv-span-${span.id}`,
        label: hasValidate
          ? "Reviewing Tectonic layout feedback"
          : hasEdit
            ? "Checking template formatting & links"
            : "Mapping resume sections to template.tex",
        status: "running",
        detail: null,
        timestamp: nowIso,
      });
    }
  }

  // Ensure only the final active step shows as running.
  const deduped: OnboardingAgentStep[] = [];
  for (const step of steps) {
    const prev = deduped.at(-1);
    if (prev && prev.label === step.label && prev.status === step.status) {
      continue;
    }
    deduped.push(step);
  }

  let stepNumber = 2;
  if (hasEdit) {
    stepNumber = 3;
  }
  if (hasValidate) {
    stepNumber = 4;
  }

  const currentStep = [...deduped].reverse().find((s) => s.status === "running") ?? deduped.at(-1);
  return {
    steps: deduped.slice(-8),
    stepNumber,
    currentLabel: currentStep?.label ?? "Converting resume to LaTeX",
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
      label: "template.tex",
      url: null,
      status: "done",
    },
  ];

  const baseStep: OnboardingAgentStep = {
    id: "conv-read-upload",
    label: "Reading uploaded resume and LaTeX template",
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
    const errMsg =
      "Connect and sign in to Claude, Codex, or Antigravity in Step 1 to run resume conversion.";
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

    runDir = await mkdtemp(path.join(os.tmpdir(), "nightswatch-convert-"));
    const templateTexPath = path.join(runDir, "template.tex");
    const resumeTexPath = path.join(runDir, "resume.tex");
    const uploadedTxtPath = path.join(runDir, "uploaded-resume.txt");

    await Promise.all([
      writeFile(templateTexPath, RESUME_LATEX_TEMPLATE, "utf8"),
      writeFile(resumeTexPath, RESUME_LATEX_TEMPLATE, "utf8"),
      writeFile(uploadedTxtPath, resumeSource.rawText, "utf8"),
    ]);

    let hasUploadedPdf = false;
    if (resumeSource.storedPath) {
      const fullStoredPath = path.isAbsolute(resumeSource.storedPath)
        ? resumeSource.storedPath
        : path.resolve(resolvedDataDir, resumeSource.storedPath);
      if (fullStoredPath.toLowerCase().endsWith(".pdf") && fs.existsSync(fullStoredPath)) {
        await copyFile(fullStoredPath, path.join(runDir, "uploaded-resume.pdf"));
        hasUploadedPdf = true;
      }
    }

    const preparingStep: OnboardingAgentStep = {
      id: "conv-read-upload",
      label: "Reading uploaded resume and LaTeX template",
      status: "done",
      detail: null,
      timestamp: new Date().toISOString(),
    };
    const draftingStep: OnboardingAgentStep = {
      id: "conv-drafting",
      label: "Mapping resume sections to template.tex",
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
      hasUploadedPdf,
    });

    const mcpLaunch = resolveValidateMcpLaunchSpec();
    const runner = input.agenticRunner ?? createCliAgenticRunner();

    const agentResult = await runner.runAgentic({
      provider: selected.provider,
      model: selected.model ?? undefined,
      systemPrompt,
      userPrompt,
      runDir,
      knowledgeDir: knowledge.knowledgeDir,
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

    const currentTex = await readFile(resumeTexPath, "utf8");
    const lastPassing = await readLastPassingSnapshot(runDir);

    let winningTex: string | null = null;
    let winningPdfPath: string | null = null;
    let winningMetrics: ResumeValidationMetrics | null = null;
    let warning: string | null = null;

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

      const finalPdfPath = path.join(runDir, "resume.pdf");
      if (finalCheck.metrics.ok && fs.existsSync(finalPdfPath)) {
        winningTex = currentTex;
        winningPdfPath = finalPdfPath;
        winningMetrics = finalCheck.metrics;
      } else if (lastPassing) {
        winningTex = lastPassing.tex;
        winningPdfPath = lastPassing.pdfPath;
        winningMetrics = lastPassing.metrics;
      } else if (
        fs.existsSync(finalPdfPath) &&
        finalCheck.metrics.pageCount === 1 &&
        finalCheck.metrics.errors.length === 0 &&
        !finalCheck.metrics.overlappingText &&
        finalCheck.metrics.marginIssues.length === 0
      ) {
        winningTex = currentTex;
        winningPdfPath = finalPdfPath;
        winningMetrics = finalCheck.metrics;
        warning = `Compiled cleanly to 1 page (${Math.round(finalCheck.metrics.fillPct)}% fill). Add more details later to reach 95%+ fill.`;
      } else {
        throw new Error(`Converted resume failed Tectonic validation: ${finalCheck.metrics.hint}`);
      }
    }

    const resumesDir = path.join(resolvedDataDir, "resumes");
    await mkdir(resumesDir, { recursive: true });
    const persistedPdfPath = path.join(resumesDir, "base-resume.pdf");
    await copyFile(winningPdfPath, persistedPdfPath);
    const relativePdfPath = path.relative(resolvedDataDir, persistedPdfPath);

    saveBaseResumeDoc(input.db, {
      title: `${resumeSource.title.replace(/\.[^.]+$/, "")}.tex`,
      content: winningTex,
      sourceUrl: relativePdfPath,
    });
    setOnboardingConvertedPdfPath(input.db, relativePdfPath);

    const finishedAt = new Date().toISOString();
    const fillLabel = `${Math.round(winningMetrics.fillPct)}% fill`;
    const completedSteps: OnboardingAgentStep[] = currentRun.steps.map((step) =>
      step.status === "running" ? { ...step, status: "done" } : step,
    );
    completedSteps.push({
      id: "conv-saved-base",
      label: `Saved verified LaTeX base resume (1 page · ${fillLabel})`,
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
      warning,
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
