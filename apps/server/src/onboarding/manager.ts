import crypto from "node:crypto";
import {
  type CliProvider,
  type OnboardingAgentKind,
  type OnboardingAgentRun,
  OnboardingAgentRunSchema,
  type OnboardingAgentsState,
  OnboardingAgentsStateSchema,
  type ThinkingLevel,
} from "@nightswatch/shared";
import type { AppDatabase } from "../db/client.js";
import {
  getOnboardingAgentRun,
  getOnboardingAgentsState,
  getOnboardingResumeSource,
  upsertOnboardingAgentRun,
} from "../db/queries.js";
import type { EventBus } from "../events/bus.js";
import type {
  AgenticProviderRunner,
  CliExecutor,
  StructuredProviderRunner,
  WhichResolver,
} from "../providers/index.js";
import type { FinalResumeValidator } from "../resume/index.js";
import { runOnboardingResumeConversion } from "./convert-resume.js";
import { runOnboardingProfileResearch } from "./research-profile.js";
import type { readResearchPage } from "./research-web.js";

export interface OnboardingAgentsManagerOptions {
  db: AppDatabase;
  dataDir: string;
  eventBus?: EventBus;
  agenticRunner?: AgenticProviderRunner;
  structuredRunner?: StructuredProviderRunner;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
  readResearchPage?: typeof readResearchPage;
  providerWhichImpl?: WhichResolver;
  providerExecutor?: CliExecutor;
}

export interface StartOnboardingAgentsOptions {
  kinds?: OnboardingAgentKind[];
  force?: boolean;
  provider?: CliProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
}

export interface OnboardingAgentsManager {
  getState(): OnboardingAgentsState;
  isRunning(kind: OnboardingAgentKind): boolean;
  start(options?: StartOnboardingAgentsOptions): {
    state: OnboardingAgentsState;
    promises: Partial<Record<OnboardingAgentKind, Promise<OnboardingAgentRun>>>;
  };
  waitForIdle(): Promise<void>;
}

function buildQueuedRun(
  kind: OnboardingAgentKind,
  resumeHash: string,
  provider?: CliProvider,
  model?: string,
): OnboardingAgentRun {
  const now = new Date().toISOString();
  return OnboardingAgentRunSchema.parse({
    id: `${kind === "resume_conversion" ? "conv" : "res"}-${crypto.randomUUID().slice(0, 12)}`,
    kind,
    title: kind === "resume_conversion" ? "Convert resume to LaTeX" : "Research online profiles",
    status: "queued",
    provider: provider ?? null,
    model: model ?? null,
    modelLabel: model ?? null,
    stepNumber: 0,
    totalSteps: kind === "resume_conversion" ? 5 : 4,
    currentStepLabel:
      kind === "resume_conversion"
        ? "Preparing LaTeX template conversion"
        : "Preparing online profile research",
    sources: [],
    steps: [
      {
        id: `${kind}-queued`,
        label:
          kind === "resume_conversion"
            ? "Queued LaTeX resume conversion"
            : "Queued online profile research",
        status: "running",
        detail: null,
        timestamp: now,
      },
    ],
    doneLabel: null,
    warning: null,
    error: null,
    pdfAvailable: false,
    contactSuggestions: null,
    factsCount: 0,
    resumeHash,
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    durationMs: 0,
  });
}

/** Runs live in this process, so a run still active in the database died with the last one. */
function failInterruptedRuns(db: AppDatabase): void {
  const { conversion, research } = getOnboardingAgentsState(db);
  const now = new Date().toISOString();
  for (const run of [conversion, research]) {
    if (run?.status !== "queued" && run?.status !== "running") {
      continue;
    }
    upsertOnboardingAgentRun(db, {
      ...run,
      status: "failed",
      error: "Nightswatch restarted before this agent finished. Retry to run it again.",
      steps: run.steps.map((step) =>
        step.status === "running" ? { ...step, status: "failed" } : step,
      ),
      updatedAt: now,
      finishedAt: now,
    });
  }
}

export function createOnboardingAgentsManager(
  deps: OnboardingAgentsManagerOptions,
): OnboardingAgentsManager {
  failInterruptedRuns(deps.db);
  const inFlight = new Map<OnboardingAgentKind, Promise<OnboardingAgentRun>>();

  const shouldStart = (kind: OnboardingAgentKind, resumeHash: string, force: boolean): boolean => {
    if (inFlight.has(kind)) {
      return false;
    }
    if (force) {
      return true;
    }
    const existing = getOnboardingAgentRun(deps.db, kind);
    if (!existing) {
      return true;
    }
    if (existing.resumeHash !== resumeHash) {
      return true;
    }
    // Re-run only if not already succeeded or running for this resume.
    return existing.status === "failed";
  };

  return {
    getState(): OnboardingAgentsState {
      return getOnboardingAgentsState(deps.db);
    },

    isRunning(kind: OnboardingAgentKind): boolean {
      return inFlight.has(kind);
    },

    start(options: StartOnboardingAgentsOptions = {}) {
      const resumeSource = getOnboardingResumeSource(deps.db);
      if (!resumeSource) {
        throw new Error("Upload a base resume before starting onboarding agents.");
      }

      const kinds: OnboardingAgentKind[] = options.kinds ?? [
        "resume_conversion",
        "resume_research",
      ];
      const force = options.force ?? false;
      const promises: Partial<Record<OnboardingAgentKind, Promise<OnboardingAgentRun>>> = {};

      for (const kind of kinds) {
        if (!shouldStart(kind, resumeSource.resumeHash, force)) {
          const active = inFlight.get(kind);
          if (active) {
            promises[kind] = active;
          }
          continue;
        }

        const queued = buildQueuedRun(
          kind,
          resumeSource.resumeHash,
          options.provider,
          options.model,
        );
        upsertOnboardingAgentRun(deps.db, queued);
        deps.eventBus?.publish({
          type: "onboarding.agent_updated",
          kind,
          run: queued,
        });

        const task = (async () => {
          try {
            if (kind === "resume_conversion") {
              return await runOnboardingResumeConversion({
                db: deps.db,
                dataDir: deps.dataDir,
                eventBus: deps.eventBus,
                provider: options.provider,
                model: options.model,
                thinkingLevel: options.thinkingLevel,
                agenticRunner: deps.agenticRunner,
                tectonicBin: deps.tectonicBin,
                validateFinalTex: deps.validateFinalTex,
                providerWhichImpl: deps.providerWhichImpl,
                providerExecutor: deps.providerExecutor,
                resumeSourceOverride: resumeSource,
              });
            }
            return await runOnboardingProfileResearch({
              db: deps.db,
              eventBus: deps.eventBus,
              provider: options.provider,
              model: options.model,
              thinkingLevel: options.thinkingLevel,
              readPage: deps.readResearchPage,
              structuredRunner: deps.structuredRunner,
              providerWhichImpl: deps.providerWhichImpl,
              providerExecutor: deps.providerExecutor,
              resumeSourceOverride: resumeSource,
            });
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            const now = new Date().toISOString();
            const failed = OnboardingAgentRunSchema.parse({
              ...queued,
              status: "failed",
              error: message,
              updatedAt: now,
              finishedAt: now,
            });
            upsertOnboardingAgentRun(deps.db, failed);
            deps.eventBus?.publish({
              type: "onboarding.agent_updated",
              kind,
              run: failed,
            });
            return failed;
          } finally {
            inFlight.delete(kind);
          }
        })();

        inFlight.set(kind, task);
        promises[kind] = task;
      }

      return {
        state: OnboardingAgentsStateSchema.parse(getOnboardingAgentsState(deps.db)),
        promises,
      };
    },

    async waitForIdle(): Promise<void> {
      const active = [...inFlight.values()];
      if (active.length > 0) {
        await Promise.allSettled(active);
      }
    },
  };
}
