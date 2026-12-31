import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  AnswersChatRequestSchema,
  AnswersChatResponseSchema,
  ApplicationBucketSchema,
  ApplicationFieldSchema,
  ApplicationStatusSchema,
  AtsSourceIdSchema,
  BoardCatalogSummarySchema,
  BoardHarvestResponseSchema,
  BoardListQuerySchema,
  BoardListResponseSchema,
  BoardResponseSchema,
  CliProviderSchema,
  CompleteOnboardingRequestSchema,
  ConnectionSecretIdSchema,
  ConnectionSecretsResponseSchema,
  CreateBoardRequestSchema,
  CreateKnowledgeStoryRequestSchema,
  DeleteKnowledgeDocResponseSchema,
  DismissCompanyRequestSchema,
  ExtensionPairingCodeSchema,
  GmailReviewSchema,
  HealthResponseSchema,
  IngestJobUrlRequestSchema,
  IngestJobUrlResponseSchema,
  type KnowledgeDoc,
  KnowledgeDocResponseSchema,
  LinqPairingCodeResponseSchema,
  LinqSendTestResponseSchema,
  LinqTestResponseSchema,
  type LogoTheme,
  LogoThemeSchema,
  MOBILE_API_VERSION,
  MobilePairingCodeSchema,
  MobileStatusResponseSchema,
  OnboardingAgentsResponseSchema,
  OnboardingStateResponseSchema,
  type OpenFindingResponse,
  PairMobileRequestSchema,
  PairMobileResponseSchema,
  PairedExtensionsResponseSchema,
  PairedMobileDevicesResponseSchema,
  PostingDismissalSchema,
  PrepareCompanyRequestSchema,
  PrepareCompanyResponseSchema,
  PreparePostingResponseSchema,
  ProviderStatusResponseSchema,
  ProvidersHealthResponseSchema,
  ReplaceBaseResumeResponseSchema,
  RestorePostingsRequestSchema,
  RestorePostingsResponseSchema,
  ResumeChatRequestSchema,
  ResumeChatResponseSchema,
  RoutableStageParamSchema,
  ScanNowResponseSchema,
  SetConnectionSecretRequestSchema,
  SettingsResponseSchema,
  SourceIdSchema,
  type SseEvent,
  StartBoardHarvestRequestSchema,
  StartOnboardingAgentsRequestSchema,
  SubmitApplicationResponseSchema,
  SubmitOutcomesResponseSchema,
  SubmitVerificationCodeRequestSchema,
  SubmitVerificationCodeResponseSchema,
  TailorResumeRequestSchema,
  TailorResumeResponseSchema,
  TailorTraceResponseSchema,
  TestGmailConnectionResponseSchema,
  ThinkingLevelSchema,
  UpdateAppSettingsRequestSchema,
  UpdateBoardRequestSchema,
  UpdateDaemonStateRequestSchema,
  UpdateFieldAnswerRequestSchema,
  UpdateProfileSettingsRequestSchema,
  UpdateProfileSettingsResponseSchema,
  UpdateProviderPreferenceRequestSchema,
  UpdateStageModelRouteRequestSchema,
  UpdateStageModelRouteResponseSchema,
  UpdateStagePromptRequestSchema,
  UpdateStagePromptResponseSchema,
  UsagePlansResponseSchema,
  UsageRangeSchema,
  UsageResponseSchema,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { type Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { AtsJobNotFoundError, AtsRequestError, UnsupportedJobUrlError } from "../ats/index.js";
import {
  type HarvestOptions,
  createHarvestRun,
  executeHarvestRun,
  failInterruptedHarvestRuns,
  getLatestHarvestRun,
} from "../boards/harvest.js";
import { BoardNotFoundError, boardFromRequest, resolveBoardCompany } from "../boards/manual.js";
import {
  BoardConflictError,
  addBoard,
  findBoard,
  searchBoards,
  setBoardStatus,
  summarizeBoards,
} from "../boards/repo.js";
import type { ServerConfig } from "../config.js";
import { type AppDatabase, type SqliteDatabase, getSchemaVersion } from "../db/client.js";
import { updateFieldAnswerByUser } from "../db/fields-repo.js";
import { getBaseResumeDoc, getCandidateProfile, listKnowledgeDocs } from "../db/knowledge-repo.js";
import { searchKnowledgeDocs } from "../db/knowledge-search.js";
import {
  applicationExists,
  clearOnboardingAgentRuns,
  completeOnboarding,
  createSupportingDoc,
  deleteBaseResumeDoc,
  deleteOnboardingResumeSource,
  deleteSupportingDoc,
  getApplicationDetail,
  getMissionControl,
  getOnboardingResumeSource,
  getProviderPreferences,
  getRuntimeState,
  getTailorTrace,
  hashResumeContent,
  listApplications,
  markRuntimeVisited,
  onboardingResumeSourceAsDoc,
  saveBaseResumeDoc,
  saveOnboardingResumeSource,
  updateRuntimeState,
  upsertProviderPreference,
} from "../db/queries.js";
import { failInterruptedEvalWork, waitForActiveEvalTasks } from "../evals/index.js";
import type { EventBus } from "../events/bus.js";
import { createPairingCode, listPairedExtensions, revokeExtension } from "../extension/pairing.js";
import { gmailFeed, reviewMessage } from "../gmail/feed.js";
import { type pollGmailVerificationCode, testGmailConnection } from "../gmail/service.js";
import { createGmailSync } from "../gmail/sync.js";
import { type JobQueue, createJobQueue } from "../jobs/queue.js";
import { createLinqService } from "../linq/service.js";
import { ravenVCard } from "../linq/vcard.js";
import { LogoDomainSchema, createLogoService } from "../logos/index.js";
import {
  authenticateMobileDevice,
  createMobilePairingCode,
  listPairedMobileDevices,
  pairMobileDevice,
  pairedMobileDeviceForToken,
  revokeMobileDevice,
} from "../mobile/pairing.js";
import { createNotificationService, recentNotifications } from "../notifications/service.js";
import { createOnboardingAgentsManager, type readResearchPage } from "../onboarding/index.js";
import { discoveryRulesEqual } from "../pipeline/filter.js";
import {
  ensureApplicationForPosting,
  ensurePostingDescription,
  ingestJobByUrl,
  runKeywordExtractionForApplication,
  runResumeTailoringForApplication,
} from "../pipeline/orchestrator.js";
import { refilterActiveOpenPostings, startBaselinedRefilter } from "../pipeline/refilter.js";
import { type PollScheduler, createPollScheduler } from "../pipeline/scheduler.js";
import { dismissCompany, dismissPosting, restorePostings } from "../postings/dismissal.js";
import {
  AnswersChatConflictError,
  AnswersChatFieldError,
  runAnswersChatTurn,
} from "../prepare/answers-chat.js";
import {
  claimNextPrepareJob,
  finishPrepareJob,
  requeueInterruptedPrepareJobs,
} from "../prepare/jobs.js";
import {
  prepareCompany,
  preparePosting,
  publishApplicationState,
  refreshPreparedNeedsInput,
  runPrepare,
} from "../prepare/run.js";
import {
  type AgenticProviderRunner,
  type CliExecutor,
  ProviderExecutionError,
  ProviderNotInstalledError,
  ProviderTimeoutError,
  type StructuredProviderRunner,
  type WhichResolver,
  inspectProvider,
  inspectProviders,
  logoutCliProvider,
} from "../providers/index.js";
import { ensureCandidateEvidenceBank } from "../resume/evidence-matcher.js";
import {
  ApplicationNotFoundError,
  type FinalResumeValidator,
  MissingBaseResumeError,
  ResumeChatConflictError,
  TailorValidationFailedError,
  TectonicUnavailableError,
  runResumeChatTurn,
} from "../resume/index.js";
import { tailoredResumePdfFile } from "../resume/pdf-file.js";
import {
  createKnowledgeStory,
  deleteKnowledgeStory,
  getAppSettings,
  getCustomStagePrompt,
  getStageModelRoute,
  listStageModelRoutes,
  listStagePrompts,
  patchAppSettings,
  resetStagePrompt,
  resolveStageTarget,
  updateCandidateProfileSettings,
  updateGmailConnectionStatus,
  upsertStageModelRoute,
  upsertStagePrompt,
} from "../settings/index.js";
import { getConnectionSecretsStatus, setConnectionSecret } from "../settings/secrets.js";
import { type OpenSubmitPage, openChromeSubmitPage } from "../submit/page.js";
import { type SubmitTiming, runSubmitJob } from "../submit/run.js";
import {
  claimNextSubmitRun,
  enqueueSubmit,
  getSubmitRunRow,
  listBoardSubmitOutcomes,
  recoverInterruptedSubmitRuns,
} from "../submit/runs.js";
import { VerificationCodeBroker } from "../submit/verification-codes.js";
import { readPlans } from "../usage/plans.js";
import { usageReport } from "../usage/report.js";
import { createAuthMiddleware, extractBearerToken, handleAuthLogin } from "./auth.js";
import { mountBrowserApi } from "./browser-forms.js";
import { mountEvalsApi } from "./evals.js";
import { directEngineUrl, mountExtensionApi } from "./extension.js";
import { type JsonParseResult, readJsonBody } from "./json-body.js";
import { mountPrepApi } from "./prep.js";
import { tailoredResumePdfResponse } from "./resume-pdf.js";
import {
  type RevealFile,
  canRevealFiles,
  isLoopbackAddress,
  peerAddress,
  revealInFinder,
} from "./reveal.js";
import { markSubmitted, unsubmit } from "./submitted.js";
import { UploadValidationError, processUploadedDocument } from "./uploads.js";

const SERVER_VERSION = "0.1.0";
/** Prepare jobs run at once. */
const DEFAULT_PREPARE_CONCURRENCY = 2;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 25_000;

const SearchLimitSchema = z.coerce.number().int().min(1).max(100);

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

export interface CreateAppDependencies {
  db: AppDatabase;
  sqlite: SqliteDatabase;
  config: ServerConfig;
  eventBus: EventBus;
  startedAtMs?: number;
  heartbeatIntervalMs?: number;
  shutdownSignal?: AbortSignal;
  fetchImpl?: typeof fetch;
  agenticRunner?: AgenticProviderRunner;
  structuredRunner?: StructuredProviderRunner;
  readResearchPage?: typeof readResearchPage;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
  providerWhichImpl?: WhichResolver;
  providerExecutor?: CliExecutor;
  /** Pacing and retry overrides for Settings-triggered harvests. */
  harvestOptions?: Pick<HarvestOptions, "probeIntervalMs" | "probeLimit" | "crawl" | "log">;
  /** Prepare jobs run at once. */
  prepareConcurrency?: number;
  /** Opens a posting's page for the Submit Runner. Defaults to headless Google Chrome. */
  openSubmitPage?: OpenSubmitPage;
  submitTiming?: Partial<SubmitTiming>;
  pollVerificationCode?: typeof pollGmailVerificationCode;
  /** Start the background per-source polling scheduler on app creation. Defaults to false. */
  startScheduler?: boolean;
  /** Override the background scheduler check interval in milliseconds. */
  schedulerCheckIntervalMs?: number;
  /** The host OS that decides whether files can be revealed. Defaults to `process.platform`. */
  platform?: NodeJS.Platform;
  /** Shows a file in Finder. Defaults to `open -R`. */
  revealFile?: RevealFile;
}

export type NightswatchApp = Hono & {
  scheduler: PollScheduler;
  drainQueues: () => Promise<void>;
};

async function readOptionalJsonBody(c: Context): Promise<JsonParseResult> {
  const raw = await c.req.text();
  if (raw.trim().length === 0) {
    return { ok: true, data: {} };
  }
  try {
    return { ok: true, data: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

function getContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

const COMPRESS_MIN_BYTES = 1024;
const COMPRESSIBLE_CONTENT_TYPE = /^(?:application\/json|text\/|application\/javascript)/i;

function selectCompression(acceptEncoding: string | undefined): "br" | "gzip" | null {
  if (!acceptEncoding) {
    return null;
  }
  if (/\bbr\b/i.test(acceptEncoding)) {
    return "br";
  }
  if (/\bgzip\b/i.test(acceptEncoding)) {
    return "gzip";
  }
  return null;
}

function serveStaticOrSpa(webDistDir: string, requestPathname: string): Response | null {
  const resolvedRoot = path.resolve(webDistDir);
  const indexHtmlPath = path.join(resolvedRoot, "index.html");
  if (!fs.existsSync(indexHtmlPath)) {
    return null;
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(requestPathname);
  } catch {
    return null;
  }

  const relativePath = decodedPathname.replace(/^\/+/, "");
  if (relativePath.length > 0) {
    const candidatePath = path.resolve(resolvedRoot, relativePath);
    if (candidatePath.startsWith(`${resolvedRoot}${path.sep}`) && fs.existsSync(candidatePath)) {
      const stat = fs.statSync(candidatePath);
      if (stat.isFile()) {
        const body = fs.readFileSync(candidatePath);
        const headers: Record<string, string> = { "Content-Type": getContentType(candidatePath) };
        if (relativePath.startsWith("assets/")) {
          headers["Cache-Control"] = "public, max-age=31536000, immutable";
        } else if (relativePath === "index.html") {
          headers["Cache-Control"] = "no-cache";
        }
        return new Response(body, { status: 200, headers });
      }
    }
  }

  const indexHtml = fs.readFileSync(indexHtmlPath);
  return new Response(indexHtml, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}

/** Maps a failed tailor or Resume Composer run to its HTTP response, or rethrows. */
function resumeRunErrorResponse(c: Context, error: unknown): Response {
  if (error instanceof ApplicationNotFoundError) {
    return c.json({ error: error.message }, 404);
  }
  if (error instanceof MissingBaseResumeError) {
    return c.json({ error: error.message }, 400);
  }
  if (error instanceof TailorValidationFailedError) {
    return c.json(
      {
        error: error.message,
        metrics: error.metrics,
        validationAttempts: error.validationAttempts,
      },
      422,
    );
  }
  if (error instanceof ProviderNotInstalledError || error instanceof TectonicUnavailableError) {
    return c.json({ error: error.message }, 503);
  }
  if (error instanceof ProviderTimeoutError) {
    return c.json({ error: error.message }, 504);
  }
  if (error instanceof ProviderExecutionError) {
    return c.json({ error: error.message }, 502);
  }
  throw error;
}

export function createApp(deps: CreateAppDependencies): NightswatchApp {
  const { db, sqlite, config, eventBus } = deps;
  const startedAtMs = deps.startedAtMs ?? Date.now();
  const heartbeatIntervalMs = deps.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const platform = deps.platform ?? process.platform;
  const revealFile = deps.revealFile ?? revealInFinder;
  const revealsFiles = (c: Context) => canRevealFiles(platform, peerAddress(c));

  const app = new Hono();
  let harvestInFlight: Promise<unknown> | null = null;
  let baselinedRefilterAbort: AbortController | null = null;
  let baselinedRefilterPromise: Promise<unknown> | null = null;
  failInterruptedHarvestRuns(db, "settings");
  failInterruptedEvalWork(db);

  const prepareDeps = {
    db,
    dataDir: config.dataDir,
    eventBus,
    fetchImpl: deps.fetchImpl,
    structuredRunner: deps.structuredRunner,
    agenticRunner: deps.agenticRunner,
    tectonicBin: deps.tectonicBin,
    validateFinalTex: deps.validateFinalTex,
  };
  const verificationCodes = new VerificationCodeBroker();
  // One browser profile, so one Submit Runner run at a time.
  const submitQueue: JobQueue = createJobQueue({
    name: "submit",
    concurrency: 1,
    claim: () => claimNextSubmitRun(db),
    run: (runId) =>
      runSubmitJob(
        {
          prepare: prepareDeps,
          openPage: deps.openSubmitPage ?? openChromeSubmitPage,
          rewrites: config.submitUrlRewrites,
          timing: deps.submitTiming,
          verificationCodes,
          pollVerificationCode: deps.pollVerificationCode,
        },
        runId,
      ),
  });
  const prepareQueue: JobQueue = createJobQueue({
    name: "prepare",
    concurrency: deps.prepareConcurrency ?? DEFAULT_PREPARE_CONCURRENCY,
    claim: () => claimNextPrepareJob(db)?.applicationId ?? null,
    run: async (applicationId) => {
      try {
        await runPrepare(prepareDeps, applicationId);
        finishPrepareJob(db, applicationId, { status: "succeeded" });
      } catch (error) {
        finishPrepareJob(db, applicationId, {
          status: "failed",
          error: error instanceof Error ? error.message : String(error),
        });
      }
      publishApplicationState(prepareDeps, applicationId);
      // Prepare may have handed the application to Auto Submit.
      submitQueue.kick();
    },
  });
  // Jobs queued or interrupted before a restart pick up where they were. A Submit Runner run
  // stopped after its click is never run again.
  requeueInterruptedPrepareJobs(db);
  recoverInterruptedSubmitRuns(db);
  prepareQueue.kick();
  submitQueue.kick();

  const linq = createLinqService(db, eventBus, {
    request: deps.fetchImpl,
    runner: deps.structuredRunner,
  });
  const alerts = createNotificationService(db, linq.delivery);
  const gmail = createGmailSync(db, eventBus);
  const rawScheduler = createPollScheduler({
    db,
    sqlite,
    eventBus,
    fetchImpl: deps.fetchImpl,
    dataDir: deps.startScheduler ? deps.config.dataDir : undefined,
    onPollComplete: () => prepareQueue.kick(),
    checkIntervalMs: deps.schedulerCheckIntervalMs,
  });
  const scheduler: PollScheduler = {
    ...rawScheduler,
    stop: async () => {
      baselinedRefilterAbort?.abort();
      baselinedRefilterAbort = null;
      await Promise.allSettled([
        rawScheduler.stop(),
        gmail.stop(),
        linq.stop(),
        alerts.stop(),
        baselinedRefilterPromise ?? Promise.resolve(),
      ]);
      baselinedRefilterPromise = null;
    },
  };
  if (deps.startScheduler) {
    scheduler.start();
    linq.start();
    alerts.start();
    gmail.start();
  }
  const PROVIDER_CACHE_TTL_MS = 60_000;
  let cachedProviders: {
    data: z.infer<typeof ProvidersHealthResponseSchema>["providers"];
    fetchedAt: number;
  } | null = null;

  const getCachedProviders = async (forceRefresh = false) => {
    const now = Date.now();
    if (
      !forceRefresh &&
      cachedProviders &&
      now - cachedProviders.fetchedAt < PROVIDER_CACHE_TTL_MS
    ) {
      const preferences = getProviderPreferences(db);
      return cachedProviders.data.map((item) => {
        const pref = preferences.get(item.provider);
        const favoriteSet = new Set(pref?.favoriteModels ?? []);
        return {
          ...item,
          enabled: pref?.enabled ?? item.enabled,
          models: item.models.map((m) => ({
            ...m,
            favorite: favoriteSet.has(m.id),
          })),
        };
      });
    }
    const preferences = getProviderPreferences(db);
    const fresh = await inspectProviders({
      whichImpl: deps.providerWhichImpl,
      executor: deps.providerExecutor,
      preferences,
    });
    cachedProviders = { data: fresh, fetchedAt: Date.now() };
    return fresh;
  };
  const logos = createLogoService({ db, fetchImpl: deps.fetchImpl });
  let cachedLogoVersion: string | undefined;
  const getLogoVersion = (): string => {
    if (cachedLogoVersion === undefined) {
      cachedLogoVersion = getConnectionSecretsStatus(db).logoVersion;
    }
    return cachedLogoVersion;
  };
  const onboardingAgents = createOnboardingAgentsManager({
    db,
    dataDir: config.dataDir,
    eventBus,
    agenticRunner: deps.agenticRunner,
    structuredRunner: deps.structuredRunner,
    tectonicBin: deps.tectonicBin,
    validateFinalTex: deps.validateFinalTex,
    readResearchPage: deps.readResearchPage,
    providerWhichImpl: deps.providerWhichImpl,
    providerExecutor: deps.providerExecutor,
  });

  // Skip loopback where CPU cost outweighs localhost transfer time, and never buffer SSE.
  app.use("/api/*", async (c, next) => {
    await next();
    if (c.req.path === "/api/events") {
      return;
    }
    const peer = peerAddress(c);
    if (peer === undefined || isLoopbackAddress(peer)) {
      return;
    }
    const encoding = selectCompression(c.req.header("accept-encoding"));
    if (!encoding) {
      return;
    }
    const res = c.res;
    if (res.headers.has("content-encoding")) {
      return;
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (!COMPRESSIBLE_CONTENT_TYPE.test(contentType)) {
      return;
    }
    const raw = Buffer.from(await res.arrayBuffer());
    if (raw.byteLength < COMPRESS_MIN_BYTES) {
      c.res = new Response(raw, { status: res.status, headers: res.headers });
      return;
    }
    const compressed =
      encoding === "br"
        ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })
        : zlib.gzipSync(raw);
    const headers = new Headers(res.headers);
    headers.set("Content-Encoding", encoding);
    headers.set("Vary", "Accept-Encoding");
    headers.delete("Content-Length");
    c.res = new Response(compressed, { status: res.status, headers });
  });

  app.use(
    "/api/*",
    createAuthMiddleware(config.auth, {
      authenticateMobile: (token) => authenticateMobileDevice(db, token),
    }),
  );
  mountExtensionApi(app, { db, config, prepareDeps, eventBus, fetchImpl: deps.fetchImpl });
  mountBrowserApi(app, { db, config, prepareDeps });
  mountEvalsApi(app, {
    db,
    config,
    eventBus,
    agenticRunner: deps.agenticRunner,
    structuredRunner: deps.structuredRunner,
    tectonicBin: deps.tectonicBin,
    validateFinalTex: deps.validateFinalTex,
  });
  mountPrepApi(app, { db, eventBus, fetchImpl: deps.fetchImpl });

  app.post("/api/auth/login", (c) => handleAuthLogin(c, config.auth));

  app.get("/api/health", (c) => {
    const payload = HealthResponseSchema.parse({
      status: "ok",
      service: "nightswatch-server",
      version: SERVER_VERSION,
      authMode: config.auth.mode,
      schemaVersion: getSchemaVersion(sqlite),
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)),
      revealFiles: revealsFiles(c),
      mobileApiVersion: MOBILE_API_VERSION,
    });
    return c.json(payload, 200);
  });

  app.get("/api/mission-control", (c) => {
    return c.json(getMissionControl(db), 200);
  });

  app.patch("/api/runtime", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = UpdateDaemonStateRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid runtime update payload", issues: parsed.error.issues }, 400);
    }

    const updated = updateRuntimeState(db, parsed.data);
    eventBus.publish({
      type: "daemon.state_changed",
      daemonState: updated.daemonState,
      updatedAt: updated.updatedAt,
    });
    if (updated.daemonState === "running") {
      scheduler.kick();
    }

    return c.json(getMissionControl(db), 200);
  });

  app.post("/api/runtime/visit", (c) => {
    const updated = markRuntimeVisited(db);
    eventBus.publish({
      type: "daemon.state_changed",
      daemonState: updated.daemonState,
      updatedAt: updated.updatedAt,
    });
    return c.json(getMissionControl(db), 200);
  });

  const TextDocInputSchema = z.object({
    title: z.string().trim().min(1),
    content: z.string().trim().min(1),
  });

  const resolveCurrentBaseResume = (): KnowledgeDoc | null => {
    const resumeSource = getOnboardingResumeSource(db);
    return resumeSource && resumeSource.convertedPdfPath === null
      ? onboardingResumeSourceAsDoc(db)
      : (getBaseResumeDoc(db) ?? onboardingResumeSourceAsDoc(db));
  };

  const resolveBaseResumePdfPath = (): string | null => {
    const source = getOnboardingResumeSource(db);
    if (source && !source.convertedPdfPath) {
      return null;
    }
    const candidatePath = source?.convertedPdfPath
      ? path.isAbsolute(source.convertedPdfPath)
        ? source.convertedPdfPath
        : path.resolve(config.dataDir, source.convertedPdfPath)
      : path.resolve(config.dataDir, "resumes", "base-resume.pdf");
    return fs.existsSync(candidatePath) ? candidatePath : null;
  };

  app.get("/api/onboarding", async (c) => {
    const runtime = getRuntimeState(db);
    const preferences = getProviderPreferences(db);
    const providers = await inspectProviders({
      whichImpl: deps.providerWhichImpl,
      executor: deps.providerExecutor,
      preferences,
    });
    const profile = getCandidateProfile(db);
    const baseResume = resolveCurrentBaseResume();
    const supportingDocs = listKnowledgeDocs(db, "uploaded_doc");
    const agents = onboardingAgents.getState();
    return c.json(
      OnboardingStateResponseSchema.parse({
        onboarded: runtime.onboarded,
        providers,
        profile,
        baseResume,
        supportingDocs,
        agents,
      }),
      200,
    );
  });

  app.post("/api/onboarding/resume", async (c) => {
    const previousHash = getOnboardingResumeSource(db)?.resumeHash ?? null;
    const contentType = c.req.header("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return c.json({ error: "Expected a file upload in the 'file' field" }, 400);
      }
      try {
        const extracted = await processUploadedDocument({
          file,
          dataDir: config.dataDir,
          subdir: "resumes",
        });
        const resumeHash = hashResumeContent(extracted.content);
        if (previousHash && previousHash !== resumeHash) {
          clearOnboardingAgentRuns(db);
        }
        saveOnboardingResumeSource(db, {
          title: extracted.title,
          rawText: extracted.content,
          links: extracted.links,
          storedPath: extracted.storedPath,
          resumeHash,
        });
        const doc = tryParseResumeDocumentJson(extracted.content)
          ? saveBaseResumeDoc(db, {
              title: extracted.title,
              content: extracted.content,
              sourceUrl: extracted.storedPath,
            })
          : onboardingResumeSourceAsDoc(db);
        if (!doc) {
          return c.json({ error: "Failed to persist uploaded resume source" }, 500);
        }
        return c.json(KnowledgeDocResponseSchema.parse({ doc }), 200);
      } catch (error) {
        if (error instanceof UploadValidationError) {
          return c.json({ error: error.message }, 400);
        }
        throw error;
      }
    }

    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = TextDocInputSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid resume payload", issues: parsed.error.issues }, 400);
    }
    const resumeHash = hashResumeContent(parsed.data.content);
    if (previousHash && previousHash !== resumeHash) {
      clearOnboardingAgentRuns(db);
    }
    saveOnboardingResumeSource(db, {
      title: parsed.data.title,
      rawText: parsed.data.content,
      resumeHash,
    });
    const doc = tryParseResumeDocumentJson(parsed.data.content)
      ? saveBaseResumeDoc(db, parsed.data)
      : onboardingResumeSourceAsDoc(db);
    if (!doc) {
      return c.json({ error: "Failed to persist uploaded resume source" }, 500);
    }
    return c.json(KnowledgeDocResponseSchema.parse({ doc }), 200);
  });

  app.get("/api/onboarding/agents", (c) => {
    return c.json(OnboardingAgentsResponseSchema.parse(onboardingAgents.getState()), 200);
  });

  app.post("/api/onboarding/agents/start", async (c) => {
    const bodyResult = await readOptionalJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = StartOnboardingAgentsRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid onboarding agents request", issues: parsed.error.issues },
        400,
      );
    }

    if (!getOnboardingResumeSource(db)) {
      const existingBase = getBaseResumeDoc(db);
      if (!existingBase) {
        return c.json({ error: "Upload a base resume before starting onboarding agents." }, 400);
      }
      saveOnboardingResumeSource(db, {
        title: existingBase.title,
        rawText: existingBase.content,
        storedPath: existingBase.sourceUrl,
      });
    }

    const { state } = onboardingAgents.start({
      kinds: parsed.data.kinds,
      force: parsed.data.force,
      provider: parsed.data.provider,
      model: parsed.data.model,
      thinkingLevel: parsed.data.thinkingLevel,
    });
    return c.json(OnboardingAgentsResponseSchema.parse(state), 202);
  });

  app.delete("/api/onboarding/resume", (c) => {
    const deletedSource = deleteOnboardingResumeSource(db);
    const deletedId = deleteBaseResumeDoc(db);
    if (!deletedId && !deletedSource) {
      return c.json({ error: "Base resume not found" }, 404);
    }
    clearOnboardingAgentRuns(db);
    return c.json(
      DeleteKnowledgeDocResponseSchema.parse({
        deleted: true,
        id: deletedId ?? "onboarding-resume-source",
      }),
      200,
    );
  });

  app.get("/api/onboarding/resume.pdf", (c) => {
    const candidatePath = resolveBaseResumePdfPath();
    if (!candidatePath) {
      return c.json({ error: "Converted base resume PDF not found" }, 404);
    }

    const pdfBytes = fs.readFileSync(candidatePath);
    return new Response(pdfBytes, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="base-resume.pdf"',
        "Cache-Control": "no-store",
      },
    });
  });

  app.post("/api/onboarding/supporting-docs", async (c) => {
    const contentType = c.req.header("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return c.json({ error: "Expected a file upload in the 'file' field" }, 400);
      }
      try {
        const extracted = await processUploadedDocument({
          file,
          dataDir: config.dataDir,
          subdir: "supporting-docs",
        });
        const doc = createSupportingDoc(db, {
          title: extracted.title,
          content: extracted.content,
          sourceUrl: extracted.storedPath,
        });
        ensureCandidateEvidenceBank(db);
        return c.json(KnowledgeDocResponseSchema.parse({ doc }), 201);
      } catch (error) {
        if (error instanceof UploadValidationError) {
          return c.json({ error: error.message }, 400);
        }
        throw error;
      }
    }

    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = TextDocInputSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid supporting document payload", issues: parsed.error.issues },
        400,
      );
    }
    const doc = createSupportingDoc(db, parsed.data);
    ensureCandidateEvidenceBank(db);
    return c.json(KnowledgeDocResponseSchema.parse({ doc }), 201);
  });

  app.delete("/api/onboarding/supporting-docs/:id", (c) => {
    const id = c.req.param("id");
    const deleted = deleteSupportingDoc(db, id);
    if (!deleted) {
      return c.json({ error: "Supporting document not found" }, 404);
    }
    ensureCandidateEvidenceBank(db);
    return c.json(DeleteKnowledgeDocResponseSchema.parse({ deleted: true, id }), 200);
  });

  app.post("/api/onboarding/complete", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = CompleteOnboardingRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid onboarding payload", issues: parsed.error.issues }, 400);
    }

    if (!parsed.data.baseResume && !getBaseResumeDoc(db) && !getOnboardingResumeSource(db)) {
      return c.json({ error: "Upload a base resume before completing onboarding." }, 400);
    }

    const { runtime, missionControl } = completeOnboarding(db, parsed.data);
    eventBus.publish({
      type: "daemon.state_changed",
      daemonState: runtime.daemonState,
      updatedAt: runtime.updatedAt,
    });
    scheduler.kick();
    return c.json(missionControl, 200);
  });

  app.post("/api/scan", async (c) => {
    const result = await scheduler.scanNow();
    if (result === null) {
      return c.json({ error: "A board scan is already in progress" }, 409);
    }
    return c.json(ScanNowResponseSchema.parse(result), 200);
  });

  app.get("/api/boards", (c) => {
    const parsedQuery = BoardListQuerySchema.safeParse(c.req.query());
    if (!parsedQuery.success) {
      return c.json({ error: "Invalid board query", issues: parsedQuery.error.issues }, 400);
    }
    return c.json(BoardListResponseSchema.parse(searchBoards(db, parsedQuery.data)), 200);
  });

  app.get("/api/boards/summary", (c) => {
    return c.json(
      BoardCatalogSummarySchema.parse({
        sources: summarizeBoards(db, new Date()),
        latestHarvest: getLatestHarvestRun(db),
      }),
      200,
    );
  });

  app.post("/api/boards/harvest", async (c) => {
    // An empty body harvests every source.
    const rawBody = await c.req.text();
    let body: unknown = {};
    if (rawBody.trim() !== "") {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return c.json({ error: "Invalid JSON body" }, 400);
      }
    }
    const parsedBody = StartBoardHarvestRequestSchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json({ error: "Invalid harvest request", issues: parsedBody.error.issues }, 400);
    }
    if (harvestInFlight) {
      return c.json({ error: "A board harvest is already running" }, 409);
    }
    const run = createHarvestRun(db, {
      trigger: "settings",
      sources: parsedBody.data.sources ?? AtsSourceIdSchema.options,
      dryRun: false,
    });
    harvestInFlight = executeHarvestRun(db, run, {
      log: (message) =>
        process.stdout.write(
          `${JSON.stringify({ event: "boards.harvest", runId: run.id, message })}\n`,
        ),
      ...deps.harvestOptions,
      fetchImpl: deps.fetchImpl,
    }).finally(() => {
      harvestInFlight = null;
    });
    return c.json(BoardHarvestResponseSchema.parse({ run }), 202);
  });

  app.post("/api/boards", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsedBody = CreateBoardRequestSchema.safeParse(bodyResult.data);
    if (!parsedBody.success) {
      return c.json({ error: "Invalid board payload", issues: parsedBody.error.issues }, 400);
    }
    const request = parsedBody.data;
    try {
      const options = { fetchImpl: deps.fetchImpl, signal: AbortSignal.timeout(15_000) };
      const ref = await boardFromRequest(request, options);
      if (!ref) {
        return c.json({ error: "Unsupported board URL or token" }, 400);
      }
      if (findBoard(db, ref.source, ref.boardToken)) {
        return c.json({ error: new BoardConflictError(ref.source, ref.boardToken).message }, 409);
      }
      const company = request.company ?? (await resolveBoardCompany(ref, options));
      const board = addBoard(db, {
        ...ref,
        company,
        companyLogoUrl: request.companyLogoUrl ?? null,
      });
      return c.json(BoardResponseSchema.parse({ board }), 201);
    } catch (error) {
      if (error instanceof AtsRequestError) {
        return c.json({ error: error.message }, 502);
      }
      if (error instanceof BoardNotFoundError || error instanceof AtsJobNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      if (error instanceof BoardConflictError) {
        return c.json({ error: error.message }, 409);
      }
      throw error;
    }
  });

  app.patch("/api/boards/:id", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsedBody = UpdateBoardRequestSchema.safeParse(bodyResult.data);
    if (!parsedBody.success) {
      return c.json({ error: "Invalid board update", issues: parsedBody.error.issues }, 400);
    }
    const board = setBoardStatus(db, c.req.param("id"), parsedBody.data.status);
    if (!board) {
      return c.json({ error: "Board not found" }, 404);
    }
    return c.json(BoardResponseSchema.parse({ board }), 200);
  });

  app.get("/api/applications", (c) => {
    const rawBucket = c.req.query("bucket");
    const rawStatus = c.req.query("status");
    const rawSource = c.req.query("source");
    const company = c.req.query("company");
    const queryText = c.req.query("q");

    let bucket: z.infer<typeof ApplicationBucketSchema> | undefined;
    if (rawBucket !== undefined && rawBucket.length > 0) {
      const parsedBucket = ApplicationBucketSchema.safeParse(rawBucket);
      if (!parsedBucket.success) {
        return c.json({ error: `Invalid bucket filter: ${rawBucket}` }, 400);
      }
      bucket = parsedBucket.data;
    }

    let status: z.infer<typeof ApplicationStatusSchema> | undefined;
    if (rawStatus !== undefined && rawStatus.length > 0) {
      const parsedStatus = ApplicationStatusSchema.safeParse(rawStatus);
      if (!parsedStatus.success) {
        return c.json({ error: `Invalid status filter: ${rawStatus}` }, 400);
      }
      status = parsedStatus.data;
    }

    let source: z.infer<typeof SourceIdSchema> | undefined;
    if (rawSource !== undefined && rawSource.length > 0) {
      const parsedSource = SourceIdSchema.safeParse(rawSource);
      if (!parsedSource.success) {
        return c.json({ error: `Invalid source filter: ${rawSource}` }, 400);
      }
      source = parsedSource.data;
    }

    const results = listApplications(db, {
      bucket,
      status,
      source,
      company,
      q: queryText,
    });
    return c.json(results, 200);
  });

  app.get("/api/applications/:id", (c) => {
    const id = c.req.param("id");
    const detail = getApplicationDetail(db, id);
    if (!detail) {
      return c.json({ error: "Application not found" }, 404);
    }
    return c.json(detail, 200);
  });

  app.post("/api/postings/:id/application", async (c) => {
    const postingId = c.req.param("id");
    const ensured = ensureApplicationForPosting({
      db,
      postingId,
    });
    if (!ensured) {
      return c.json({ error: "Posting not found" }, 404);
    }
    try {
      await ensurePostingDescription({ db, postingId, fetchImpl: deps.fetchImpl });
    } catch {
      // Closed or unreachable ATS postings still open with their saved metadata.
    }
    const detail = getApplicationDetail(db, ensured.applicationId);
    if (!detail) {
      return c.json({ error: "Application not found" }, 404);
    }
    const body: OpenFindingResponse = { applicationId: ensured.applicationId, detail };
    return c.json(body, ensured.created ? 201 : 200);
  });

  app.on("POST", ["/api/postings/:id/prepare", "/api/extension/postings/:id/prepare"], (c) => {
    const result = preparePosting({ db, eventBus, postingId: c.req.param("id") });
    switch (result.kind) {
      case "not_found":
        return c.json({ error: "Posting not found" }, 404);
      case "closed":
        return c.json({ error: "This posting is closed and can't be prepared" }, 409);
      case "dismissed":
        return c.json({ error: "Restore the posting before preparing it" }, 409);
      case "read_only":
        return c.json({ error: "A submitted or closed application can't be prepared" }, 409);
      case "unchanged":
      case "enqueued": {
        if (result.kind === "enqueued") {
          publishApplicationState(prepareDeps, result.applicationId);
          prepareQueue.kick();
        }
        return c.json(
          PreparePostingResponseSchema.parse({
            applicationId: result.applicationId,
            prepare: result.job,
          }),
          result.kind === "enqueued" ? 202 : 200,
        );
      }
      default: {
        const _exhaustive: never = result;
        return _exhaustive;
      }
    }
  });

  const publishDismissalChange = (postingIds: string[], dismissedAt: string | null) => {
    if (postingIds.length > 0) {
      eventBus.publish({ type: "postings.dismissal_changed", postingIds, dismissedAt });
    }
  };

  app.post("/api/postings/:id/dismiss", (c) => {
    const result = dismissPosting(db, c.req.param("id"));
    switch (result.kind) {
      case "not_found":
        return c.json({ error: "Posting not found" }, 404);
      case "submitted":
        return c.json(
          {
            error: `The application on this posting is "${result.status}" and can't be dismissed`,
            status: result.status,
          },
          409,
        );
      case "dismissed":
        publishDismissalChange(result.dismissal.postingIds, result.dismissal.dismissedAt);
        return c.json(PostingDismissalSchema.parse(result.dismissal), 200);
      default: {
        const _exhaustive: never = result;
        return _exhaustive;
      }
    }
  });

  app.post("/api/companies/prepare", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = PrepareCompanyRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid prepare company payload", issues: parsed.error.issues }, 400);
    }
    const applicationIds = prepareCompany({
      db,
      eventBus,
      company: parsed.data.company,
    });
    for (const applicationId of applicationIds) {
      publishApplicationState(prepareDeps, applicationId);
    }
    if (applicationIds.length > 0) {
      prepareQueue.kick();
    }
    return c.json(
      PrepareCompanyResponseSchema.parse({ applicationIds }),
      applicationIds.length > 0 ? 202 : 200,
    );
  });

  app.post("/api/companies/dismiss", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = DismissCompanyRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid dismiss company payload", issues: parsed.error.issues }, 400);
    }
    const dismissal = dismissCompany(db, parsed.data.company);
    publishDismissalChange(dismissal.postingIds, dismissal.dismissedAt);
    return c.json(PostingDismissalSchema.parse(dismissal), 200);
  });

  app.post("/api/postings/restore", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = RestorePostingsRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid restore payload", issues: parsed.error.issues }, 400);
    }
    const postingIds = restorePostings(db, parsed.data.postingIds);
    publishDismissalChange(postingIds, null);
    // Prepare jobs and Submit Runner runs paused by the dismissal resume.
    prepareQueue.kick();
    submitQueue.kick();
    return c.json(RestorePostingsResponseSchema.parse({ postingIds }), 200);
  });

  app.get("/api/applications/:id/tailor/trace", (c) => {
    const applicationId = c.req.param("id");
    if (!applicationExists(db, applicationId)) {
      return c.json({ error: "Application not found" }, 404);
    }
    return c.json(
      TailorTraceResponseSchema.parse({
        trace: getTailorTrace(db, applicationId),
      }),
      200,
    );
  });

  app.post("/api/applications/:id/tailor", async (c) => {
    const applicationId = c.req.param("id");
    const detail = getApplicationDetail(db, applicationId);
    if (!detail) {
      return c.json({ error: "Application not found" }, 404);
    }
    if (detail.readOnly) {
      return c.json(
        {
          error: `Application in status "${detail.application.status}" is read-only`,
          status: detail.application.status,
        },
        409,
      );
    }

    const bodyResult = await readOptionalJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = TailorResumeRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid tailor request payload", issues: parsed.error.issues }, 400);
    }

    try {
      if (detail.jobPosting.description.length === 0) {
        try {
          await ensurePostingDescription({
            db,
            postingId: detail.jobPosting.id,
            fetchImpl: deps.fetchImpl,
          });
        } catch {
          // Proceed with existing metadata if the live posting is no longer reachable.
        }
      }
      const hasExtractedKeywords = detail.jobPosting.keywordSpans.some(
        (span) => span.kind === "extracted",
      );
      if (!hasExtractedKeywords) {
        await runKeywordExtractionForApplication({
          db,
          eventBus,
          applicationId,
          runner: deps.structuredRunner,
        });
      }

      const target = resolveStageTarget(db, "tailor_resume", parsed.data);
      const customPrompt = getCustomStagePrompt(db, "tailor_resume");
      const result = await runResumeTailoringForApplication({
        db,
        dataDir: config.dataDir,
        eventBus,
        applicationId,
        provider: target.provider,
        model: target.model,
        thinkingLevel: target.thinkingLevel,
        promptOverride: customPrompt,
        agenticRunner: deps.agenticRunner,
        tectonicBin: deps.tectonicBin,
        validateFinalTex: deps.validateFinalTex,
      });
      return c.json(TailorResumeResponseSchema.parse(result), 200);
    } catch (error) {
      return resumeRunErrorResponse(c, error);
    }
  });

  // One Resume Composer turn: a stateless agent edit of the current tailored resume.
  app.post("/api/applications/:id/resume/chat", async (c) => {
    const applicationId = c.req.param("id");
    const detail = getApplicationDetail(db, applicationId);
    if (!detail) {
      return c.json({ error: "Application not found" }, 404);
    }
    if (detail.readOnly) {
      return c.json(
        {
          error: `Application in status "${detail.application.status}" is read-only`,
          status: detail.application.status,
        },
        409,
      );
    }

    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = ResumeChatRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid resume chat request payload", issues: parsed.error.issues },
        400,
      );
    }

    try {
      const target = resolveStageTarget(db, "tailor_resume", parsed.data);
      const result = await runResumeChatTurn({
        db,
        dataDir: config.dataDir,
        eventBus,
        applicationId,
        instruction: parsed.data.instruction,
        attachments: parsed.data.attachments,
        expectedUpdatedAt: parsed.data.expectedUpdatedAt,
        provider: target.provider,
        model: target.model,
        thinkingLevel: target.thinkingLevel,
        agenticRunner: deps.agenticRunner,
        tectonicBin: deps.tectonicBin,
        validateFinalTex: deps.validateFinalTex,
      });
      return c.json(ResumeChatResponseSchema.parse(result), 200);
    } catch (error) {
      if (error instanceof ResumeChatConflictError) {
        return c.json({ error: error.message, code: error.code }, 409);
      }
      return resumeRunErrorResponse(c, error);
    }
  });

  app.post("/api/applications/:id/answers/chat", async (c) => {
    const applicationId = c.req.param("id");
    const detail = getApplicationDetail(db, applicationId);
    if (!detail) {
      return c.json({ error: "Application not found" }, 404);
    }
    if (detail.readOnly) {
      return c.json(
        {
          error: `Application in status "${detail.application.status}" is read-only`,
          status: detail.application.status,
        },
        409,
      );
    }

    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = AnswersChatRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid answers chat request payload", issues: parsed.error.issues },
        400,
      );
    }

    try {
      const target = resolveStageTarget(db, "draft_answers", parsed.data);
      const result = await runAnswersChatTurn({
        db,
        eventBus,
        applicationId,
        instruction: parsed.data.instruction,
        targetFieldKey: parsed.data.targetFieldKey,
        attachments: parsed.data.attachments,
        expectedUpdatedAt: parsed.data.expectedUpdatedAt,
        provider: target.provider,
        model: target.model,
        thinkingLevel: target.thinkingLevel,
        structuredRunner: deps.structuredRunner,
      });
      return c.json(AnswersChatResponseSchema.parse(result), 200);
    } catch (error) {
      if (error instanceof AnswersChatConflictError) {
        return c.json({ error: error.message, code: error.code }, 409);
      }
      if (error instanceof AnswersChatFieldError) {
        return c.json({ error: error.message }, error.status);
      }
      return resumeRunErrorResponse(c, error);
    }
  });

  app.get("/api/applications/:id/resume.pdf", (c) => {
    return (
      tailoredResumePdfResponse(db, config.dataDir, c.req.param("id"), {
        cacheable: Boolean(c.req.query("v")),
      }) ?? c.json({ error: "Tailored resume PDF not found" }, 404)
    );
  });

  app.post("/api/applications/:id/resume/reveal", async (c) => {
    if (!revealsFiles(c)) {
      return c.json({ error: "Files can only be revealed on the server's Mac" }, 403);
    }
    const file = tailoredResumePdfFile(db, config.dataDir, c.req.param("id"));
    if (!file) {
      return c.json({ error: "Tailored resume PDF not found" }, 404);
    }
    await revealFile(file);
    return c.body(null, 204);
  });

  app.post("/api/applications/:id/submitted", (c) => {
    const id = c.req.param("id");
    return markSubmitted(c, prepareDeps, id, []) ?? c.json(getApplicationDetail(db, id));
  });

  app.post("/api/applications/:id/unsubmit", (c) => {
    const id = c.req.param("id");
    return unsubmit(c, prepareDeps, id) ?? c.json(getApplicationDetail(db, id));
  });

  // The Submit button on an automatic board: queues a Submit Runner run.
  app.post("/api/applications/:id/submit", (c) => {
    const applicationId = c.req.param("id");
    const result = enqueueSubmit(db, applicationId, "user");
    switch (result.kind) {
      case "not_found":
        return c.json({ error: "Application not found" }, 404);
      case "refused":
        return c.json({ error: result.message }, 409);
      case "enqueued":
        publishApplicationState(prepareDeps, applicationId);
        submitQueue.kick();
        return c.json(SubmitApplicationResponseSchema.parse({ run: result.run }), 202);
      case "unchanged":
        return c.json(SubmitApplicationResponseSchema.parse({ run: result.run }), 200);
      default: {
        const _exhaustive: never = result;
        return _exhaustive;
      }
    }
  });

  app.post("/api/applications/:id/submit-code", async (c) => {
    const applicationId = c.req.param("id");
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = SubmitVerificationCodeRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid security code payload", issues: parsed.error.issues }, 400);
    }
    const accepted = verificationCodes.submitCode(applicationId, parsed.data.code);
    if (!accepted) {
      return c.json({ error: "No submission is waiting for a security code" }, 409);
    }
    return c.json(SubmitVerificationCodeResponseSchema.parse({ accepted: true }), 200);
  });

  app.get("/api/applications/:id/submit-runs/:runId/screenshot.png", (c) => {
    const row = getSubmitRunRow(db, c.req.param("runId"));
    if (!row || row.applicationId !== c.req.param("id") || row.screenshotPath === null) {
      return c.json({ error: "Screenshot not found" }, 404);
    }
    const file = path.resolve(config.dataDir, row.screenshotPath);
    if (!fs.existsSync(file)) {
      return c.json({ error: "Screenshot not found" }, 404);
    }
    return new Response(fs.readFileSync(file), {
      status: 200,
      headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
    });
  });

  // Submit Runner outcomes per board, for deciding whether a board stays automatic.
  app.get("/api/submit/outcomes", (c) => {
    return c.json(SubmitOutcomesResponseSchema.parse({ boards: listBoardSubmitOutcomes(db) }), 200);
  });

  app.patch("/api/applications/:id/fields/:fieldKey", async (c) => {
    const applicationId = c.req.param("id");
    const fieldKey = c.req.param("fieldKey");

    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = UpdateFieldAnswerRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid answer payload", issues: parsed.error.issues }, 400);
    }

    const result = updateFieldAnswerByUser(db, {
      applicationId,
      fieldKey,
      value: parsed.data.value,
    });

    switch (result.kind) {
      case "not_found":
        return c.json({ error: "Application or field not found" }, 404);
      case "read_only":
        return c.json(
          { error: `Application in status "${result.status}" is read-only`, status: result.status },
          409,
        );
      case "invalid":
        return c.json({ error: result.message }, 400);
      case "updated":
        refreshPreparedNeedsInput(db, applicationId);
        publishApplicationState(prepareDeps, applicationId);
        return c.json(ApplicationFieldSchema.parse(result.field), 200);
      default: {
        const _exhaustive: never = result;
        return _exhaustive;
      }
    }
  });

  app.get("/api/knowledge/search", (c) => {
    const queryText = c.req.query("q") ?? "";
    const rawLimit = c.req.query("limit");

    let limit = 20;
    if (rawLimit !== undefined && rawLimit.length > 0) {
      const parsedLimit = SearchLimitSchema.safeParse(rawLimit);
      if (!parsedLimit.success) {
        return c.json({ error: "Invalid limit parameter" }, 400);
      }
      limit = parsedLimit.data;
    }

    const results = searchKnowledgeDocs(sqlite, queryText, limit);
    return c.json({ results }, 200);
  });

  app.get("/api/providers", async (c) => {
    const refresh = c.req.query("refresh") === "true" || c.req.query("refresh") === "1";
    const providers = await getCachedProviders(refresh);
    const payload = ProvidersHealthResponseSchema.parse({ providers });
    return c.json(payload, 200);
  });

  app.patch("/api/providers/:provider", async (c) => {
    const parsedProvider = CliProviderSchema.safeParse(c.req.param("provider"));
    if (!parsedProvider.success) {
      return c.json({ error: "Unknown CLI provider" }, 404);
    }

    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsedBody = UpdateProviderPreferenceRequestSchema.safeParse(bodyResult.data);
    if (!parsedBody.success) {
      return c.json(
        { error: "Invalid provider preference payload", issues: parsedBody.error.issues },
        400,
      );
    }

    upsertProviderPreference(db, parsedProvider.data, parsedBody.data);
    if (cachedProviders) {
      const updatedList = await getCachedProviders(false);
      const found = updatedList.find((p) => p.provider === parsedProvider.data);
      if (found) {
        return c.json(ProviderStatusResponseSchema.parse({ provider: found }), 200);
      }
    }
    const preferences = getProviderPreferences(db);
    const provider = await inspectProvider(parsedProvider.data, {
      whichImpl: deps.providerWhichImpl,
      executor: deps.providerExecutor,
      preferences,
    });
    return c.json(ProviderStatusResponseSchema.parse({ provider }), 200);
  });

  app.post("/api/providers/:provider/logout", async (c) => {
    const parsedProvider = CliProviderSchema.safeParse(c.req.param("provider"));
    if (!parsedProvider.success) {
      return c.json({ error: "Unknown CLI provider" }, 404);
    }

    const logoutResult = await logoutCliProvider(parsedProvider.data, deps.providerExecutor);
    if (!logoutResult.ok) {
      return c.json({ error: logoutResult.message }, 400);
    }

    cachedProviders = null;
    const preferences = getProviderPreferences(db);
    const provider = await inspectProvider(parsedProvider.data, {
      whichImpl: deps.providerWhichImpl,
      executor: deps.providerExecutor,
      preferences,
    });
    return c.json(ProviderStatusResponseSchema.parse({ provider }), 200);
  });

  app.get("/api/usage", (c) => {
    const range = UsageRangeSchema.safeParse(c.req.query("range") ?? "7d");
    if (!range.success) return c.json({ error: "Invalid usage range" }, 400);
    return c.json(UsageResponseSchema.parse(usageReport(db, range.data)));
  });

  app.get("/api/usage/plans", async (c) => {
    const preferences = getProviderPreferences(db);
    const enabled = CliProviderSchema.options.filter(
      (provider) => preferences.get(provider)?.enabled ?? true,
    );
    return c.json(UsagePlansResponseSchema.parse({ plans: await readPlans(enabled) }));
  });

  app.get("/api/settings", (c) => {
    const runtime = getRuntimeState(db);
    const settings = getAppSettings(db);
    const profile = getCandidateProfile(db);
    const baseResume = resolveCurrentBaseResume();
    const baseResumePdfAvailable = resolveBaseResumePdfPath() !== null;
    const resumeConversion = onboardingAgents.getState().conversion;
    const supportingDocs = listKnowledgeDocs(db, "uploaded_doc");
    const stories = listKnowledgeDocs(db, "story");
    const modelRoutes = listStageModelRoutes(db);
    const prompts = listStagePrompts(db);

    return c.json(
      SettingsResponseSchema.parse({
        settings,
        daemonState: runtime.daemonState,
        profile,
        baseResume,
        baseResumePdfAvailable,
        resumeConversion,
        supportingDocs,
        stories,
        modelRoutes,
        prompts,
        ...getConnectionSecretsStatus(db),
      }),
      200,
    );
  });

  app.post("/api/settings/base-resume", async (c) => {
    const contentType = c.req.header("content-type") ?? "";
    if (!contentType.includes("multipart/form-data")) {
      return c.json({ error: "Expected a multipart PDF upload" }, 400);
    }

    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return c.json({ error: "Expected a PDF file upload in the 'file' field" }, 400);
    }
    if (path.extname(file.name).toLowerCase() !== ".pdf") {
      return c.json({ error: "Upload a PDF file for your base resume." }, 400);
    }
    if (onboardingAgents.isRunning("resume_conversion")) {
      return c.json({ error: "Resume conversion is already in progress." }, 409);
    }

    const rawProvider = formData.get("provider");
    const rawModel = formData.get("model");
    const rawThinkingLevel = formData.get("thinkingLevel");
    const explicitProvider =
      typeof rawProvider === "string" && rawProvider.trim().length > 0
        ? CliProviderSchema.safeParse(rawProvider.trim())
        : null;
    if (explicitProvider && !explicitProvider.success) {
      return c.json({ error: "Invalid provider override" }, 400);
    }
    const explicitThinkingLevel =
      typeof rawThinkingLevel === "string" && rawThinkingLevel.trim().length > 0
        ? ThinkingLevelSchema.safeParse(rawThinkingLevel.trim())
        : null;
    if (explicitThinkingLevel && !explicitThinkingLevel.success) {
      return c.json({ error: "Invalid thinkingLevel override" }, 400);
    }

    try {
      const extracted = await processUploadedDocument({
        file,
        dataDir: config.dataDir,
        subdir: "resumes",
      });
      const resumeHash = hashResumeContent(extracted.content);
      saveOnboardingResumeSource(db, {
        title: extracted.title,
        rawText: extracted.content,
        links: extracted.links,
        storedPath: extracted.storedPath,
        resumeHash,
      });

      let target: {
        provider?: z.infer<typeof CliProviderSchema>;
        model?: string;
        thinkingLevel?: z.infer<typeof ThinkingLevelSchema>;
      } = {};
      if (explicitProvider?.success) {
        target = {
          provider: explicitProvider.data,
          model:
            typeof rawModel === "string" && rawModel.trim().length > 0
              ? rawModel.trim()
              : undefined,
          thinkingLevel: explicitThinkingLevel?.success ? explicitThinkingLevel.data : undefined,
        };
      } else {
        const route = getStageModelRoute(db, "onboarding_conversion");
        const providers = await getCachedProviders(false);
        const routeReady = providers.some(
          (item) =>
            item.provider === route.provider &&
            item.enabled &&
            item.installed &&
            item.authenticated,
        );
        if (routeReady) {
          target = {
            provider: route.provider,
            model: route.model,
            thinkingLevel: route.thinkingLevel,
          };
        }
      }

      const { state } = onboardingAgents.start({
        kinds: ["resume_conversion"],
        force: true,
        ...target,
      });
      const doc = onboardingResumeSourceAsDoc(db);
      if (!doc || !state.conversion) {
        return c.json({ error: "Failed to start base resume conversion" }, 500);
      }

      return c.json(
        ReplaceBaseResumeResponseSchema.parse({
          doc,
          conversion: state.conversion,
        }),
        202,
      );
    } catch (error) {
      if (error instanceof UploadValidationError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  app.patch("/api/settings", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = UpdateAppSettingsRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid settings payload", issues: parsed.error.issues }, 400);
    }
    const updated = patchAppSettings(db, parsed.data);
    if (parsed.data.connections?.linq) linq.refresh();
    return c.json(updated, 200);
  });

  app.patch("/api/settings/profile", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = UpdateProfileSettingsRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid profile payload", issues: parsed.error.issues }, 400);
    }
    const { profile, refiltered, rulesChanged } = db.transaction(() => {
      const previousRules = getCandidateProfile(db)?.discoveryRules ?? null;
      const savedProfile = updateCandidateProfileSettings(db, parsed.data);
      ensureCandidateEvidenceBank(db);
      const changed =
        savedProfile !== null &&
        (previousRules === null ||
          !discoveryRulesEqual(previousRules, savedProfile.discoveryRules));
      const summary = changed ? refilterActiveOpenPostings(db, savedProfile.discoveryRules) : null;
      return { profile: savedProfile, refiltered: summary, rulesChanged: changed };
    });

    if (rulesChanged && profile !== null) {
      if (refiltered && (refiltered.newlyPassedCount > 0 || refiltered.newlySkippedCount > 0)) {
        eventBus.publish({
          type: "postings.updated",
          discoveredCount: refiltered.newlyPassedCount,
          reopenedCount: 0,
          closedCount: refiltered.newlySkippedCount,
          deletedCount: 0,
          updatedAt: new Date().toISOString(),
        });
      }
      baselinedRefilterAbort?.abort();
      const controller = new AbortController();
      baselinedRefilterAbort = controller;
      const run = startBaselinedRefilter({
        db,
        sqlite,
        rules: profile.discoveryRules,
        signal: controller.signal,
      })
        .catch((error) => {
          if (!controller.signal.aborted && sqlite.open) {
            process.stderr.write(
              `${JSON.stringify({
                level: "error",
                event: "refilter.baselined_failed",
                error: error instanceof Error ? error.message : String(error),
              })}\n`,
            );
          }
        })
        .finally(() => {
          if (baselinedRefilterAbort === controller) {
            baselinedRefilterAbort = null;
          }
          if (baselinedRefilterPromise === run) {
            baselinedRefilterPromise = null;
          }
        });
      baselinedRefilterPromise = run;
    }

    return c.json(UpdateProfileSettingsResponseSchema.parse({ profile, refiltered }), 200);
  });

  app.put("/api/settings/model-routes/:stage", async (c) => {
    const stageParsed = RoutableStageParamSchema.safeParse(c.req.param("stage"));
    if (!stageParsed.success) {
      return c.json({ error: "Unknown pipeline stage" }, 404);
    }
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = UpdateStageModelRouteRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid model route payload", issues: parsed.error.issues }, 400);
    }
    const route = upsertStageModelRoute(db, stageParsed.data, parsed.data);
    return c.json(UpdateStageModelRouteResponseSchema.parse({ route }), 200);
  });

  app.put("/api/settings/prompts/:stage", async (c) => {
    const stageParsed = RoutableStageParamSchema.safeParse(c.req.param("stage"));
    if (!stageParsed.success) {
      return c.json({ error: "Unknown pipeline stage" }, 404);
    }
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = UpdateStagePromptRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid stage prompt payload", issues: parsed.error.issues }, 400);
    }
    const entry = upsertStagePrompt(db, stageParsed.data, parsed.data.prompt);
    return c.json(UpdateStagePromptResponseSchema.parse({ entry }), 200);
  });

  app.delete("/api/settings/prompts/:stage", (c) => {
    const stageParsed = RoutableStageParamSchema.safeParse(c.req.param("stage"));
    if (!stageParsed.success) {
      return c.json({ error: "Unknown pipeline stage" }, 404);
    }
    const entry = resetStagePrompt(db, stageParsed.data);
    return c.json(UpdateStagePromptResponseSchema.parse({ entry }), 200);
  });

  app.put("/api/connections/secrets/:id", async (c) => {
    const idParsed = ConnectionSecretIdSchema.safeParse(c.req.param("id"));
    if (!idParsed.success) {
      return c.json({ error: "Unknown connection secret" }, 404);
    }
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = SetConnectionSecretRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid connection secret payload", issues: parsed.error.issues },
        400,
      );
    }
    if (idParsed.data === "linq_api_key") linq.saveKey(parsed.data.value);
    else setConnectionSecret(db, idParsed.data, parsed.data.value);
    if (idParsed.data === "logo_dev") {
      logos.clearCache();
      cachedLogoVersion = undefined;
    }
    if (idParsed.data === "gmail_app_password") {
      updateGmailConnectionStatus(db, {
        hasAppPassword: parsed.data.value !== null,
        status: "disconnected",
        error: null,
      });
    }
    return c.json(ConnectionSecretsResponseSchema.parse(getConnectionSecretsStatus(db)), 200);
  });

  app.get("/api/notifications", (c) => c.json(recentNotifications(db)));
  app.post("/api/connections/linq/test", async (c) => {
    const result = await linq.test();
    if (!result) return c.json({ error: "Save a Linq API key first." }, 409);
    return c.json(
      LinqTestResponseSchema.parse({ ok: result.status === "connected", linq: result }),
    );
  });
  app.post("/api/connections/linq/pairing-code", (c) => {
    const code = linq.pairingCode();
    if (!code) return c.json({ error: "Enable and test an unpaired Linq line first." }, 409);
    c.header("Cache-Control", "no-store");
    return c.json(LinqPairingCodeResponseSchema.parse(code), 201);
  });
  app.post("/api/connections/linq/send-test", async (c) => {
    const channel = linq.delivery("linq");
    if (!channel) return c.json({ error: "Pair Linq first." }, 409);
    try {
      await channel.send("Hi, it’s Raven. Your Nightswatch alerts are connected.", randomUUID());
    } catch {
      return c.json({ error: "Linq delivery failed." }, 502);
    }
    return c.json(LinqSendTestResponseSchema.parse({ ok: true }));
  });
  app.get("/api/connections/linq/raven.vcf", (c) => {
    const number = getAppSettings(db).connections.linq.senderPhoneNumber;
    if (!number) return c.json({ error: "Test Linq first." }, 409);
    return c.body(ravenVCard(number), 200, {
      "Content-Type": "text/vcard; charset=utf-8",
      "Content-Disposition": 'attachment; filename="Raven.vcf"',
      "Cache-Control": "no-store",
    });
  });

  app.get("/api/gmail", (c) => c.json(gmailFeed(db)));

  app.post("/api/gmail/sync", async (c) => {
    const error = await gmail.sync();
    if (error) return c.json({ error }, 409);
    return c.json(gmailFeed(db));
  });

  app.post("/api/gmail/:id/review", async (c) => {
    const body = await readJsonBody(c);
    const review = GmailReviewSchema.safeParse(body.ok ? body.data : null);
    if (!review.success) return c.json({ error: "Invalid Gmail review" }, 400);
    if (!reviewMessage(db, eventBus, c.req.param("id"), review.data))
      return c.json({ error: "Message or application not found" }, 404);
    return c.json(gmailFeed(db));
  });

  app.post("/api/connections/gmail/test", async (c) => {
    const result = await testGmailConnection(db);
    return c.json(TestGmailConnectionResponseSchema.parse(result), 200);
  });

  app.get("/api/connections/extensions", (c) => {
    return c.json(
      PairedExtensionsResponseSchema.parse({ extensions: listPairedExtensions(db) }),
      200,
    );
  });

  app.post("/api/connections/extensions/pairing-code", (c) => {
    return c.json(
      ExtensionPairingCodeSchema.parse({
        ...createPairingCode(db),
        engineUrl: directEngineUrl(c, config),
      }),
      201,
    );
  });

  app.delete("/api/connections/extensions/:id", (c) => {
    if (!revokeExtension(db, c.req.param("id"))) {
      return c.json({ error: "Paired extension not found" }, 404);
    }
    return c.json(
      PairedExtensionsResponseSchema.parse({ extensions: listPairedExtensions(db) }),
      200,
    );
  });

  app.post("/api/mobile/pair", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = PairMobileRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid pairing payload", issues: parsed.error.issues }, 400);
    }
    const paired = pairMobileDevice(db, parsed.data);
    if (!paired) {
      return c.json({ error: "This pairing code is wrong, used, or expired" }, 401);
    }
    c.header("Cache-Control", "no-store");
    return c.json(
      PairMobileResponseSchema.parse({ ...paired, engineUrl: directEngineUrl(c, config) }),
      201,
    );
  });

  app.get("/api/mobile/status", (c) => {
    const token = extractBearerToken(c.req.header("Authorization"));
    const device = token ? pairedMobileDeviceForToken(db, token) : null;
    if (!device) {
      return c.json({ error: "This mobile token isn't paired" }, 401);
    }
    return c.json(
      MobileStatusResponseSchema.parse({ device, engineUrl: directEngineUrl(c, config) }),
      200,
    );
  });

  app.get("/api/connections/mobile", (c) => {
    return c.json(
      PairedMobileDevicesResponseSchema.parse({ devices: listPairedMobileDevices(db) }),
      200,
    );
  });

  app.post("/api/connections/mobile/pairing-code", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      MobilePairingCodeSchema.parse({
        ...createMobilePairingCode(db),
        engineUrl: directEngineUrl(c, config),
      }),
      201,
    );
  });

  app.delete("/api/connections/mobile/:id", (c) => {
    if (!revokeMobileDevice(db, c.req.param("id"))) {
      return c.json({ error: "Paired mobile device not found" }, 404);
    }
    return c.json(
      PairedMobileDevicesResponseSchema.parse({ devices: listPairedMobileDevices(db) }),
      200,
    );
  });

  app.on("GET", ["/api/logos/:domain", "/api/extension/logos/:domain"], async (c) => {
    const domain = LogoDomainSchema.safeParse(c.req.param("domain"));
    if (!domain.success) {
      return c.json({ error: "Invalid logo domain" }, 400);
    }
    const rawTheme = c.req.query("theme");
    let theme: LogoTheme = "light";
    if (rawTheme !== undefined) {
      const parsedTheme = LogoThemeSchema.safeParse(rawTheme);
      if (!parsedTheme.success) {
        return c.json({ error: "Invalid logo theme" }, 400);
      }
      theme = parsedTheme.data;
    }
    const version = c.req.query("v");
    const cacheable = version === undefined || version === getLogoVersion();
    const lookup = await logos.lookup(domain.data, theme);
    if (lookup.kind !== "found") {
      c.header(
        "Cache-Control",
        cacheable && lookup.kind === "missing" ? "private, max-age=86400" : "no-store",
      );
      return c.json({ error: "Logo not found" }, 404);
    }
    return new Response(new Uint8Array(lookup.image.bytes), {
      status: 200,
      headers: {
        "Content-Type": lookup.image.contentType,
        "Cache-Control": cacheable ? "private, max-age=2592000" : "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  app.post("/api/settings/stories", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = CreateKnowledgeStoryRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid story payload", issues: parsed.error.issues }, 400);
    }
    const doc = createKnowledgeStory(db, parsed.data);
    ensureCandidateEvidenceBank(db);
    return c.json(KnowledgeDocResponseSchema.parse({ doc }), 201);
  });

  app.delete("/api/settings/stories/:id", (c) => {
    const id = c.req.param("id");
    const deleted = deleteKnowledgeStory(db, id);
    if (!deleted) {
      return c.json({ error: "Story not found" }, 404);
    }
    ensureCandidateEvidenceBank(db);
    return c.json(DeleteKnowledgeDocResponseSchema.parse({ deleted: true, id }), 200);
  });

  app.post("/api/jobs/ingest-url", async (c) => {
    const bodyResult = await readJsonBody(c);
    if (!bodyResult.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const parsed = IngestJobUrlRequestSchema.safeParse(bodyResult.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid job URL payload", issues: parsed.error.issues }, 400);
    }

    try {
      const result = await ingestJobByUrl({
        db,
        sqlite,
        eventBus,
        url: parsed.data.url,
        fetchImpl: deps.fetchImpl,
      });
      const payload = IngestJobUrlResponseSchema.parse(result);
      return c.json(payload, payload.created ? 201 : 200);
    } catch (error) {
      if (error instanceof UnsupportedJobUrlError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof AtsJobNotFoundError) {
        return c.json({ error: error.message }, 404);
      }
      if (error instanceof AtsRequestError) {
        return c.json({ error: error.message }, 502);
      }
      throw error;
    }
  });

  app.get("/api/events", (c) => {
    c.header("Cache-Control", "no-cache");
    c.header("X-Accel-Buffering", "no");

    const response = streamSSE(c, async (stream) => {
      let writeQueue = Promise.resolve();
      const enqueueEvent = (event: SseEvent) => {
        if (stream.aborted || stream.closed) {
          return;
        }
        const data = JSON.stringify(event);
        writeQueue = writeQueue.then(async () => {
          if (stream.aborted || stream.closed) {
            return;
          }
          try {
            await stream.writeSSE({
              event: event.type,
              data,
            });
          } catch (error) {
            if (!stream.aborted && !stream.closed) {
              const message = error instanceof Error ? error.message : String(error);
              process.stderr.write(
                `${JSON.stringify({ level: "error", event: "sse.write_failed", eventType: event.type, error: message })}\n`,
              );
            }
          }
        });
      };

      const runtime = getRuntimeState(db);
      enqueueEvent({
        type: "connected",
        timestamp: new Date().toISOString(),
        daemonState: runtime.daemonState,
      });

      const unsubscribe = eventBus.subscribe((event) => {
        enqueueEvent(event);
      });

      const heartbeatTimer = setInterval(() => {
        enqueueEvent({
          type: "heartbeat",
          timestamp: new Date().toISOString(),
        });
      }, heartbeatIntervalMs);
      heartbeatTimer.unref();

      try {
        await writeQueue;
        await new Promise<void>((resolve) => {
          const signal = deps.shutdownSignal;
          if (signal?.aborted || stream.aborted) return resolve();
          const finish = () => {
            signal?.removeEventListener("abort", finish);
            resolve();
          };
          signal?.addEventListener("abort", finish);
          stream.onAbort(finish);
        });
      } finally {
        clearInterval(heartbeatTimer);
        unsubscribe();
      }
    });
    // Once SSE ends, release the socket immediately so shutdown can finish.
    response.headers.set("Connection", "close");
    return response;
  });

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

  app.get("*", (c) => {
    const response = serveStaticOrSpa(config.webDistDir, c.req.path);
    if (response) {
      return response;
    }
    return c.json({ error: "Not found" }, 404);
  });

  const drainQueues = async (): Promise<void> => {
    await prepareQueue.idle();
    await submitQueue.idle();
    await waitForActiveEvalTasks();
  };
  return Object.assign(app, { scheduler, drainQueues });
}
