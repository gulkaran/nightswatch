import crypto from "node:crypto";
import {
  type AppSettings,
  AppSettingsSchema,
  CandidateProfileDetailsSchema,
  type CliProvider,
  CliProviderSchema,
  ConnectionsConfigSchema,
  DiscoveryFilterRulesSchema,
  type GmailConnectionConfig,
  type KnowledgeDoc,
  KnowledgeDocSchema,
  type ProviderUsageMetric,
  ProviderUsageMetricSchema,
  type RoutableStage,
  RoutableStageSchema,
  ScheduleWindowSchema,
  type StageModelRoute,
  StageModelRouteSchema,
  type StagePromptEntry,
  StagePromptEntrySchema,
  type ThinkingLevel,
  type UpdateAppSettingsRequest,
  type UpdateProfileSettingsRequest,
  type UpdateStageModelRouteRequest,
} from "@nightswatch/shared";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import {
  appSettings,
  candidateProfiles,
  knowledgeDocs,
  stageModelRoutes,
  stagePrompts,
  tailorTraces,
  traceSteps,
} from "../db/schema.js";
import { buildConvertResumeSystemPrompt } from "../onboarding/convert-prompt.js";
import { ONBOARDING_RESEARCH_SYSTEM_PROMPT } from "../onboarding/research-prompt.js";
import { DEFAULT_EXTRACT_KEYWORDS_PROMPT } from "../pipeline/prompts.js";
import { DEFAULT_DRAFT_ANSWERS_PROMPT } from "../prepare/draft-prompt.js";
import { resolveAgyModelId } from "../providers/inspect.js";
import { buildTailorSystemPrompt } from "../resume/tailor-prompt.js";
import { getConnectionSecretsStatus } from "./secrets.js";

export interface StagePromptMetadata {
  readonly stage: RoutableStage;
  readonly label: string;
  readonly description: string;
  getDefaultPrompt(): string;
}

export const STAGE_PROMPT_METADATA: readonly StagePromptMetadata[] = [
  {
    stage: "extract_keywords",
    label: "Keyword Extraction",
    description: "Extracts exact ATS keywords and skill spans from each job posting.",
    getDefaultPrompt: () => DEFAULT_EXTRACT_KEYWORDS_PROMPT,
  },
  {
    stage: "tailor_resume",
    label: "Resume Tailoring",
    description: "Agentic LaTeX tailoring loop with Tectonic layout and fill validation.",
    getDefaultPrompt: () => buildTailorSystemPrompt(),
  },
  {
    stage: "draft_answers",
    label: "Answer Drafting",
    description:
      "Drafts answers to the form questions the candidate profile can't answer on its own.",
    getDefaultPrompt: () => DEFAULT_DRAFT_ANSWERS_PROMPT,
  },
  {
    stage: "onboarding_conversion",
    label: "Resume LaTeX Conversion",
    description: "Converts an uploaded resume into the canonical LaTeX template.",
    getDefaultPrompt: () => buildConvertResumeSystemPrompt(),
  },
  {
    stage: "onboarding_research",
    label: "Profile Research",
    description: "Extracts verified candidate facts and contact links from public sources.",
    getDefaultPrompt: () => ONBOARDING_RESEARCH_SYSTEM_PROMPT,
  },
];

export const DEFAULT_STAGE_MODEL_ROUTES: Readonly<
  Record<RoutableStage, { provider: CliProvider; model: string; thinkingLevel: ThinkingLevel }>
> = {
  extract_keywords: {
    provider: "agy",
    model: "gemini-4-hydrogen",
    thinkingLevel: "low",
  },
  tailor_resume: {
    provider: "agy",
    model: "gemini-4-neon",
    thinkingLevel: "medium",
  },
  draft_answers: {
    provider: "codex",
    model: "gpt-6.2-sol",
    thinkingLevel: "medium",
  },
  onboarding_conversion: {
    provider: "agy",
    model: "gemini-4-neon",
    thinkingLevel: "medium",
  },
  onboarding_research: {
    provider: "agy",
    model: "gemini-4-hydrogen",
    thinkingLevel: "low",
  },
};

export function getAppSettings(db: AppDatabase): AppSettings {
  const row = db.select().from(appSettings).where(eq(appSettings.id, 1)).get();
  if (row) {
    const connections = ConnectionsConfigSchema.parse(JSON.parse(row.connectionsJson || "{}"));
    const secrets = getConnectionSecretsStatus(db);
    return AppSettingsSchema.parse({
      timezone: row.timezone,
      language: row.language,
      theme: row.theme,
      font: row.font,
      glassOpacity: row.glassOpacity,
      pollingIntervalMinutes: row.pollingIntervalMinutes,
      dailySubmissionCap: row.dailySubmissionCap,
      deleteClosedPostingsAfterDays: row.deleteClosedPostingsAfterDays,
      notificationsLinqNeedsInput: row.notificationsLinqNeedsInput,
      autoPrepare: row.autoPrepare,
      autoSubmit: row.autoSubmit,
      schedulesEnabled: row.schedulesEnabled,
      schedules: z.array(ScheduleWindowSchema).parse(JSON.parse(row.schedulesJson || "[]")),
      connections: {
        ...connections,
        gmail: {
          ...connections.gmail,
          hasAppPassword: secrets.gmail_app_password,
        },
      },
      updatedAt: row.updatedAt,
    });
  }

  const now = new Date().toISOString();
  const defaults = AppSettingsSchema.parse({
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    language: "en-US",
    theme: "system",
    font: "sf-pro",
    glassOpacity: 75,
    pollingIntervalMinutes: 15,
    dailySubmissionCap: null,
    deleteClosedPostingsAfterDays: 7,
    notificationsLinqNeedsInput: true,
    autoPrepare: false,
    autoSubmit: false,
    schedulesEnabled: false,
    schedules: [],
    connections: {},
    updatedAt: now,
  });

  db.insert(appSettings)
    .values({
      id: 1,
      timezone: defaults.timezone,
      language: defaults.language,
      theme: defaults.theme,
      font: defaults.font,
      glassOpacity: defaults.glassOpacity,
      pollingIntervalMinutes: defaults.pollingIntervalMinutes,
      dailySubmissionCap: defaults.dailySubmissionCap,
      deleteClosedPostingsAfterDays: defaults.deleteClosedPostingsAfterDays,
      notificationsLinqNeedsInput: defaults.notificationsLinqNeedsInput,
      autoPrepare: defaults.autoPrepare,
      autoSubmit: defaults.autoSubmit,
      schedulesEnabled: defaults.schedulesEnabled,
      schedulesJson: JSON.stringify(defaults.schedules),
      connectionsJson: JSON.stringify(defaults.connections),
      updatedAt: defaults.updatedAt,
    })
    .run();

  return defaults;
}

export function updateAppSettings(db: AppDatabase, input: UpdateAppSettingsRequest): AppSettings {
  const current = getAppSettings(db);
  const now = new Date().toISOString();
  const secrets = getConnectionSecretsStatus(db);
  const next = AppSettingsSchema.parse({
    timezone: input.timezone ?? current.timezone,
    language: input.language ?? current.language,
    theme: input.theme ?? current.theme,
    font: input.font ?? current.font,
    glassOpacity: input.glassOpacity ?? current.glassOpacity,
    pollingIntervalMinutes: input.pollingIntervalMinutes ?? current.pollingIntervalMinutes,
    dailySubmissionCap:
      input.dailySubmissionCap !== undefined
        ? input.dailySubmissionCap
        : current.dailySubmissionCap,
    deleteClosedPostingsAfterDays:
      input.deleteClosedPostingsAfterDays ?? current.deleteClosedPostingsAfterDays,
    notificationsLinqNeedsInput:
      input.notificationsLinqNeedsInput ?? current.notificationsLinqNeedsInput,
    autoPrepare: input.autoPrepare ?? current.autoPrepare,
    autoSubmit: input.autoSubmit ?? current.autoSubmit,
    schedulesEnabled: input.schedulesEnabled ?? current.schedulesEnabled,
    schedules: input.schedules ?? current.schedules,
    connections: {
      ...(input.connections ?? current.connections),
      gmail: {
        ...(input.connections?.gmail ?? current.connections.gmail),
        hasAppPassword: secrets.gmail_app_password,
      },
    },
    updatedAt: now,
  });

  db.update(appSettings)
    .set({
      timezone: next.timezone,
      language: next.language,
      theme: next.theme,
      font: next.font,
      glassOpacity: next.glassOpacity,
      pollingIntervalMinutes: next.pollingIntervalMinutes,
      dailySubmissionCap: next.dailySubmissionCap,
      deleteClosedPostingsAfterDays: next.deleteClosedPostingsAfterDays,
      notificationsLinqNeedsInput: next.notificationsLinqNeedsInput,
      autoPrepare: next.autoPrepare,
      autoSubmit: next.autoSubmit,
      schedulesEnabled: next.schedulesEnabled,
      schedulesJson: JSON.stringify(next.schedules),
      connectionsJson: JSON.stringify(next.connections),
      updatedAt: next.updatedAt,
    })
    .where(eq(appSettings.id, 1))
    .run();

  return next;
}

export function updateGmailConnectionStatus(
  db: AppDatabase,
  patch: Partial<Pick<GmailConnectionConfig, "status" | "lastSyncAt" | "error" | "hasAppPassword">>,
): AppSettings {
  const current = getAppSettings(db);
  return updateAppSettings(db, {
    connections: {
      ...current.connections,
      gmail: {
        ...current.connections.gmail,
        ...patch,
      },
    },
  });
}

export function listStageModelRoutes(db: AppDatabase): StageModelRoute[] {
  const rows = db.select().from(stageModelRoutes).all();
  const byStage = new Map(rows.map((row) => [row.stage, row]));

  return RoutableStageSchema.options.map((stage) => {
    const saved = byStage.get(stage);
    const fallback = DEFAULT_STAGE_MODEL_ROUTES[stage];
    return StageModelRouteSchema.parse({
      stage,
      provider: saved?.provider ?? fallback.provider,
      model: saved?.model ?? fallback.model,
      thinkingLevel: saved?.thinkingLevel ?? fallback.thinkingLevel,
      updatedAt: saved?.updatedAt ?? null,
    });
  });
}

export function getStageModelRoute(db: AppDatabase, stage: RoutableStage): StageModelRoute {
  const saved = db.select().from(stageModelRoutes).where(eq(stageModelRoutes.stage, stage)).get();
  const fallback = DEFAULT_STAGE_MODEL_ROUTES[stage];
  return StageModelRouteSchema.parse({
    stage,
    provider: saved?.provider ?? fallback.provider,
    model: saved?.model ?? fallback.model,
    thinkingLevel: saved?.thinkingLevel ?? fallback.thinkingLevel,
    updatedAt: saved?.updatedAt ?? null,
  });
}

/** The configured provider for a stage and the model id that provider's CLI expects. */
export function resolveStageTarget(
  db: AppDatabase,
  stage: RoutableStage,
): { provider: CliProvider; model: string } {
  const route = getStageModelRoute(db, stage);
  return {
    provider: route.provider,
    model:
      route.provider === "agy" ? resolveAgyModelId(route.model, route.thinkingLevel) : route.model,
  };
}

export function upsertStageModelRoute(
  db: AppDatabase,
  stage: RoutableStage,
  input: UpdateStageModelRouteRequest,
): StageModelRoute {
  const now = new Date().toISOString();
  const parsed = StageModelRouteSchema.parse({
    stage,
    provider: input.provider,
    model: input.model,
    thinkingLevel: input.thinkingLevel,
    updatedAt: now,
  });

  db.insert(stageModelRoutes)
    .values({
      stage: parsed.stage,
      provider: parsed.provider,
      model: parsed.model,
      thinkingLevel: parsed.thinkingLevel,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: stageModelRoutes.stage,
      set: {
        provider: parsed.provider,
        model: parsed.model,
        thinkingLevel: parsed.thinkingLevel,
        updatedAt: now,
      },
    })
    .run();

  return parsed;
}

export function listStagePrompts(db: AppDatabase): StagePromptEntry[] {
  const rows = db.select().from(stagePrompts).all();
  const byStage = new Map(rows.map((row) => [row.stage, row]));

  return STAGE_PROMPT_METADATA.map((meta) => {
    const saved = byStage.get(meta.stage);
    const defaultPrompt = meta.getDefaultPrompt();
    return StagePromptEntrySchema.parse({
      stage: meta.stage,
      label: meta.label,
      description: meta.description,
      prompt: saved ? saved.prompt : defaultPrompt,
      defaultPrompt,
      isCustom: Boolean(saved),
      updatedAt: saved?.updatedAt ?? null,
    });
  });
}

export function getCustomStagePrompt(db: AppDatabase, stage: RoutableStage): string | undefined {
  const saved = db.select().from(stagePrompts).where(eq(stagePrompts.stage, stage)).get();
  const trimmed = saved?.prompt.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function upsertStagePrompt(
  db: AppDatabase,
  stage: RoutableStage,
  prompt: string,
): StagePromptEntry {
  const meta = STAGE_PROMPT_METADATA.find((item) => item.stage === stage);
  if (!meta) {
    throw new Error(`Unknown stage: ${stage}`);
  }
  const defaultPrompt = meta.getDefaultPrompt();
  const trimmed = prompt.trim();
  const now = new Date().toISOString();

  if (trimmed === defaultPrompt.trim()) {
    db.delete(stagePrompts).where(eq(stagePrompts.stage, stage)).run();
    return StagePromptEntrySchema.parse({
      stage,
      label: meta.label,
      description: meta.description,
      prompt: defaultPrompt,
      defaultPrompt,
      isCustom: false,
      updatedAt: null,
    });
  }

  db.insert(stagePrompts)
    .values({
      stage,
      prompt: trimmed,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: stagePrompts.stage,
      set: {
        prompt: trimmed,
        updatedAt: now,
      },
    })
    .run();

  return StagePromptEntrySchema.parse({
    stage,
    label: meta.label,
    description: meta.description,
    prompt: trimmed,
    defaultPrompt,
    isCustom: true,
    updatedAt: now,
  });
}

export function resetStagePrompt(db: AppDatabase, stage: RoutableStage): StagePromptEntry {
  const meta = STAGE_PROMPT_METADATA.find((item) => item.stage === stage);
  if (!meta) {
    throw new Error(`Unknown stage: ${stage}`);
  }
  db.delete(stagePrompts).where(eq(stagePrompts.stage, stage)).run();
  const defaultPrompt = meta.getDefaultPrompt();
  return StagePromptEntrySchema.parse({
    stage,
    label: meta.label,
    description: meta.description,
    prompt: defaultPrompt,
    defaultPrompt,
    isCustom: false,
    updatedAt: null,
  });
}

export function getProviderUsageMetrics(db: AppDatabase): ProviderUsageMetric[] {
  const totals = new Map<
    CliProvider,
    { runs: number; inputTokens: number; outputTokens: number; totalTokens: number }
  >();
  for (const provider of CliProviderSchema.options) {
    totals.set(provider, { runs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 });
  }

  const steps = db.select({ provider: traceSteps.provider }).from(traceSteps).all();
  for (const step of steps) {
    const parsed = CliProviderSchema.safeParse(step.provider);
    if (parsed.success) {
      const bucket = totals.get(parsed.data);
      if (bucket) {
        bucket.runs += 1;
      }
    }
  }

  const traces = db.select({ snapshotJson: tailorTraces.snapshotJson }).from(tailorTraces).all();
  for (const row of traces) {
    try {
      const snap = JSON.parse(row.snapshotJson) as {
        provider?: string;
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
      };
      const parsed = CliProviderSchema.safeParse(snap.provider);
      if (parsed.success) {
        const bucket = totals.get(parsed.data);
        if (bucket) {
          bucket.inputTokens += Math.max(0, Number(snap.inputTokens ?? 0));
          bucket.outputTokens += Math.max(0, Number(snap.outputTokens ?? 0));
          bucket.totalTokens += Math.max(0, Number(snap.totalTokens ?? 0));
        }
      }
    } catch {
      // Skip malformed trace JSON.
    }
  }

  return CliProviderSchema.options.map((provider) => {
    const bucket = totals.get(provider) ?? {
      runs: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    };
    return ProviderUsageMetricSchema.parse({
      provider,
      ...bucket,
    });
  });
}

export function updateCandidateProfileSettings(
  db: AppDatabase,
  input: UpdateProfileSettingsRequest,
) {
  const now = new Date().toISOString();
  const existing = db
    .select({ id: candidateProfiles.id })
    .from(candidateProfiles)
    .orderBy(desc(candidateProfiles.updatedAt))
    .limit(1)
    .get();
  const profileId = existing?.id ?? "profile-primary";

  const targetRoles =
    input.targetRoles.length > 0 ? input.targetRoles : input.discoveryRules.targetRoles;
  const discoveryRules = DiscoveryFilterRulesSchema.parse({
    ...input.discoveryRules,
    targetRoles:
      input.discoveryRules.targetRoles.length > 0 ? input.discoveryRules.targetRoles : targetRoles,
  });
  const details = CandidateProfileDetailsSchema.parse({
    phone: input.phone,
    linkedin: input.linkedin,
    github: input.github,
    website: input.website,
    yearsExperience: input.yearsExperience,
    experienceMinYears: input.experienceMinYears,
    experienceMaxYears: input.experienceMaxYears,
    salaryCurrency: input.salaryCurrency,
    authorizedCountries: input.authorizedCountries,
    sponsorshipNow: input.sponsorshipNow,
    sponsorshipLater: input.sponsorshipLater,
    willingToRelocate: input.willingToRelocate,
    noticePeriod: input.noticePeriod,
    education: input.education,
    skills: input.skills,
  });

  if (existing) {
    db.update(candidateProfiles)
      .set({
        fullName: input.fullName,
        email: input.email,
        location: input.location,
        summary: input.summary,
        workAuthorization: input.workAuthorization,
        targetRolesJson: JSON.stringify(targetRoles),
        discoveryRulesJson: JSON.stringify(discoveryRules),
        detailsJson: JSON.stringify(details),
        updatedAt: now,
      })
      .where(eq(candidateProfiles.id, profileId))
      .run();
  } else {
    db.insert(candidateProfiles)
      .values({
        id: profileId,
        fullName: input.fullName,
        email: input.email,
        location: input.location,
        summary: input.summary,
        workAuthorization: input.workAuthorization,
        targetRolesJson: JSON.stringify(targetRoles),
        discoveryRulesJson: JSON.stringify(discoveryRules),
        detailsJson: JSON.stringify(details),
        updatedAt: now,
      })
      .run();
  }

  return getCandidateProfile(db);
}

export function createKnowledgeStory(
  db: AppDatabase,
  input: { title: string; content: string },
): KnowledgeDoc {
  const now = new Date().toISOString();
  const id = `story-${crypto.randomUUID().slice(0, 12)}`;
  db.insert(knowledgeDocs)
    .values({
      id,
      kind: "story",
      title: input.title,
      content: input.content,
      sourceUrl: null,
      updatedAt: now,
    })
    .run();

  return KnowledgeDocSchema.parse({
    id,
    kind: "story",
    title: input.title,
    content: input.content,
    sourceUrl: null,
    updatedAt: now,
  });
}

export function deleteKnowledgeStory(db: AppDatabase, id: string): boolean {
  const existing = db
    .select({ id: knowledgeDocs.id, kind: knowledgeDocs.kind })
    .from(knowledgeDocs)
    .where(eq(knowledgeDocs.id, id))
    .get();
  if (!existing || existing.kind !== "story") {
    return false;
  }
  db.delete(knowledgeDocs).where(eq(knowledgeDocs.id, id)).run();
  return true;
}
