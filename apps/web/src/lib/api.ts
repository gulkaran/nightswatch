import {
  type AnswerValue,
  type AnswersChatConflictCode,
  AnswersChatConflictCodeSchema,
  type AnswersChatRequest,
  AnswersChatRequestSchema,
  type AnswersChatResponse,
  AnswersChatResponseSchema,
  type AppSettings,
  AppSettingsSchema,
  type ApplicationDetail,
  ApplicationDetailSchema,
  type ApplicationField,
  ApplicationFieldSchema,
  ApplyEvalComparisonResponseSchema,
  type AuthLoginRequest,
  AuthLoginRequestSchema,
  type AuthLoginResponse,
  AuthLoginResponseSchema,
  type BoardCatalogSummary,
  BoardCatalogSummarySchema,
  type BoardHarvestResponse,
  BoardHarvestResponseSchema,
  type BoardListQuery,
  type BoardListResponse,
  BoardListResponseSchema,
  type BoardResponse,
  BoardResponseSchema,
  type BoardStatus,
  type CliProvider,
  type CompleteOnboardingInput,
  CompleteOnboardingRequestSchema,
  type ConnectionSecretId,
  type ConnectionSecretsResponse,
  ConnectionSecretsResponseSchema,
  type CreateBoardRequest,
  CreateBoardRequestSchema,
  type CreateEvalComparisonRequest,
  CreateEvalComparisonRequestSchema,
  type CreateEvalDatasetRequest,
  CreateEvalDatasetRequestSchema,
  type CreateKnowledgeStoryRequest,
  CreateKnowledgeStoryRequestSchema,
  type DeleteKnowledgeDocResponse,
  DeleteKnowledgeDocResponseSchema,
  EvalComparisonDetailSchema,
  EvalDashboardResponseSchema,
  EvalDatasetDetailResponseSchema,
  EvalDatasetSummarySchema,
  EvalRunDetailResponseSchema,
  EvalRunSummarySchema,
  type ExtensionPairingCode,
  ExtensionPairingCodeSchema,
  GmailFeedSchema,
  type GmailReview,
  type HealthResponse,
  HealthResponseSchema,
  type IngestJobUrlResponse,
  IngestJobUrlResponseSchema,
  type KnowledgeDocResponse,
  KnowledgeDocResponseSchema,
  LinqPairingCodeResponseSchema,
  LinqSendTestResponseSchema,
  LinqTestResponseSchema,
  type LogoTheme,
  type MissionControlResponse,
  MissionControlResponseSchema,
  type MobilePairingCode,
  MobilePairingCodeSchema,
  NotificationsResponseSchema,
  type OnboardingAgentsResponse,
  OnboardingAgentsResponseSchema,
  type OnboardingStateResponse,
  OnboardingStateResponseSchema,
  type OpenFindingResponse,
  OpenFindingResponseSchema,
  type PairedExtensionsResponse,
  PairedExtensionsResponseSchema,
  type PairedMobileDevicesResponse,
  PairedMobileDevicesResponseSchema,
  type PostingDismissal,
  PostingDismissalSchema,
  PrepareCompanyRequestSchema,
  type PrepareCompanyResponse,
  PrepareCompanyResponseSchema,
  type PreparePostingResponse,
  PreparePostingResponseSchema,
  type ProviderStatusResponse,
  ProviderStatusResponseSchema,
  type ProvidersHealthResponse,
  ProvidersHealthResponseSchema,
  type ReplaceBaseResumeResponse,
  ReplaceBaseResumeResponseSchema,
  RestorePostingsRequestSchema,
  type RestorePostingsResponse,
  RestorePostingsResponseSchema,
  type ResumeChatConflictCode,
  ResumeChatConflictCodeSchema,
  type ResumeChatRequest,
  ResumeChatRequestSchema,
  type ResumeChatResponse,
  ResumeChatResponseSchema,
  type RoutableStage,
  type RunEvalDatasetRequest,
  RunEvalDatasetRequestSchema,
  SetConnectionSecretRequestSchema,
  type SettingsResponse,
  SettingsResponseSchema,
  type SseAnswersChatProgressEvent,
  type SseEvent,
  SseEventSchema,
  type SseResumeChatProgressEvent,
  type StartBoardHarvestRequest,
  type StartOnboardingAgentsRequest,
  StartOnboardingAgentsRequestSchema,
  type SubmitApplicationResponse,
  SubmitApplicationResponseSchema,
  SubmitVerificationCodeRequestSchema,
  type SubmitVerificationCodeResponse,
  SubmitVerificationCodeResponseSchema,
  type TailorResumeRequest,
  TailorResumeRequestSchema,
  type TailorResumeResponse,
  TailorResumeResponseSchema,
  type TailorTraceResponse,
  TailorTraceResponseSchema,
  type TestGmailConnectionResponse,
  TestGmailConnectionResponseSchema,
  type UpdateAppSettingsRequest,
  UpdateAppSettingsRequestSchema,
  type UpdateDaemonStateRequest,
  UpdateDaemonStateRequestSchema,
  UpdateFieldAnswerRequestSchema,
  type UpdateProfileSettingsInput,
  UpdateProfileSettingsRequestSchema,
  type UpdateProfileSettingsResponse,
  UpdateProfileSettingsResponseSchema,
  type UpdateProviderPreferenceRequest,
  UpdateProviderPreferenceRequestSchema,
  type UpdateStageModelRouteRequest,
  UpdateStageModelRouteRequestSchema,
  type UpdateStageModelRouteResponse,
  UpdateStageModelRouteResponseSchema,
  type UpdateStagePromptRequest,
  UpdateStagePromptRequestSchema,
  type UpdateStagePromptResponse,
  UpdateStagePromptResponseSchema,
  UsagePlansResponseSchema,
  type UsageRange,
  UsageResponseSchema,
  type VoteEvalComparisonRequest,
  VoteEvalComparisonRequestSchema,
} from "@nightswatch/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

export const API_ENDPOINTS = {
  authLogin: "/api/auth/login",
  health: "/api/health",
  missionControl: "/api/mission-control",
  usage: (range: UsageRange) => `/api/usage?range=${range}`,
  usagePlans: "/api/usage/plans",
  runtime: "/api/runtime",
  onboarding: "/api/onboarding",
  onboardingResume: "/api/onboarding/resume",
  onboardingResumePdf: "/api/onboarding/resume.pdf",
  onboardingAgents: "/api/onboarding/agents",
  onboardingAgentsStart: "/api/onboarding/agents/start",
  onboardingSupportingDocs: "/api/onboarding/supporting-docs",
  onboardingSupportingDoc: (id: string) =>
    `/api/onboarding/supporting-docs/${encodeURIComponent(id)}`,
  onboardingComplete: "/api/onboarding/complete",
  providers: "/api/providers",
  providerPreference: (provider: CliProvider) => `/api/providers/${encodeURIComponent(provider)}`,
  providerLogout: (provider: CliProvider) =>
    `/api/providers/${encodeURIComponent(provider)}/logout`,
  settings: "/api/settings",
  settingsProfile: "/api/settings/profile",
  settingsBaseResume: "/api/settings/base-resume",
  settingsModelRoute: (stage: RoutableStage) =>
    `/api/settings/model-routes/${encodeURIComponent(stage)}`,
  settingsPrompt: (stage: RoutableStage) => `/api/settings/prompts/${encodeURIComponent(stage)}`,
  settingsStories: "/api/settings/stories",
  settingsStory: (id: string) => `/api/settings/stories/${encodeURIComponent(id)}`,
  connectionSecret: (id: ConnectionSecretId) =>
    `/api/connections/secrets/${encodeURIComponent(id)}`,
  gmail: "/api/gmail",
  gmailSync: "/api/gmail/sync",
  gmailReview: (id: string) => `/api/gmail/${encodeURIComponent(id)}/review`,
  gmailTest: "/api/connections/gmail/test",
  linqTest: "/api/connections/linq/test",
  linqPairingCode: "/api/connections/linq/pairing-code",
  linqSendTest: "/api/connections/linq/send-test",
  ravenVCard: "/api/connections/linq/raven.vcf",
  notifications: "/api/notifications",
  pairedExtensions: "/api/connections/extensions",
  pairedExtension: (id: string) => `/api/connections/extensions/${encodeURIComponent(id)}`,
  extensionPairingCode: "/api/connections/extensions/pairing-code",
  pairedMobileDevices: "/api/connections/mobile",
  pairedMobileDevice: (id: string) => `/api/connections/mobile/${encodeURIComponent(id)}`,
  mobilePairingCode: "/api/connections/mobile/pairing-code",
  companyLogo: (domain: string, version: string, theme: LogoTheme = "light") =>
    `/api/logos/${encodeURIComponent(domain)}?theme=${theme}&v=${encodeURIComponent(version)}`,
  boards: "/api/boards",
  board: (id: string) => `/api/boards/${encodeURIComponent(id)}`,
  boardsSummary: "/api/boards/summary",
  boardsHarvest: "/api/boards/harvest",
  ingestJobUrl: "/api/jobs/ingest-url",
  application: (id: string) => `/api/applications/${encodeURIComponent(id)}`,
  postingApplication: (postingId: string) =>
    `/api/postings/${encodeURIComponent(postingId)}/application`,
  postingPrepare: (postingId: string) => `/api/postings/${encodeURIComponent(postingId)}/prepare`,
  postingDismiss: (postingId: string) => `/api/postings/${encodeURIComponent(postingId)}/dismiss`,
  postingsRestore: "/api/postings/restore",
  companyPrepare: "/api/companies/prepare",
  applicationTailor: (id: string) => `/api/applications/${encodeURIComponent(id)}/tailor`,
  applicationTailorTrace: (id: string) =>
    `/api/applications/${encodeURIComponent(id)}/tailor/trace`,
  applicationResumeChat: (id: string) => `/api/applications/${encodeURIComponent(id)}/resume/chat`,
  applicationAnswersChat: (id: string) =>
    `/api/applications/${encodeURIComponent(id)}/answers/chat`,
  applicationResumePdf: (id: string) => `/api/applications/${encodeURIComponent(id)}/resume.pdf`,
  applicationResumeReveal: (id: string) =>
    `/api/applications/${encodeURIComponent(id)}/resume/reveal`,
  applicationSubmit: (id: string) => `/api/applications/${encodeURIComponent(id)}/submit`,
  applicationSubmitCode: (id: string) => `/api/applications/${encodeURIComponent(id)}/submit-code`,
  submitRunScreenshot: (applicationId: string, runId: string) =>
    `/api/applications/${encodeURIComponent(applicationId)}/submit-runs/${encodeURIComponent(runId)}/screenshot.png`,
  applicationField: (applicationId: string, fieldKey: string) =>
    `/api/applications/${encodeURIComponent(applicationId)}/fields/${encodeURIComponent(fieldKey)}`,
  evalDashboard: "/api/evals/dashboard",
  evalDatasets: "/api/evals/datasets",
  evalDataset: (id: string) => `/api/evals/datasets/${encodeURIComponent(id)}`,
  evalDatasetRun: (id: string) => `/api/evals/datasets/${encodeURIComponent(id)}/run`,
  evalRun: (id: string) => `/api/evals/runs/${encodeURIComponent(id)}`,
  evalComparisons: "/api/evals/comparisons",
  evalComparison: (id: string) => `/api/evals/comparisons/${encodeURIComponent(id)}`,
  evalComparisonEntryPdf: (id: string, entryId: string) =>
    `/api/evals/comparisons/${encodeURIComponent(id)}/entries/${encodeURIComponent(entryId)}/resume.pdf`,
  evalComparisonVote: (id: string) => `/api/evals/comparisons/${encodeURIComponent(id)}/vote`,
  evalComparisonReveal: (id: string) => `/api/evals/comparisons/${encodeURIComponent(id)}/reveal`,
  evalComparisonApply: (id: string) => `/api/evals/comparisons/${encodeURIComponent(id)}/apply`,
  events: "/api/events",
} as const;

export const queryKeys = {
  health: ["health"] as const,
  missionControl: ["mission-control"] as const,
  usage: (range: UsageRange) => ["usage", range] as const,
  usagePlans: ["usage-plans"] as const,
  onboarding: ["onboarding"] as const,
  providers: ["providers"] as const,
  settings: ["settings"] as const,
  gmail: ["gmail"] as const,
  notifications: ["notifications"] as const,
  pairedExtensions: ["paired-extensions"] as const,
  pairedMobileDevices: ["paired-mobile-devices"] as const,
  boardsSummary: ["boards-summary"] as const,
  boards: (filters: { q: string; status?: BoardStatus; limit: number }) =>
    ["boards", filters] as const,
  application: (id: string) => ["application", id] as const,
  tailorTrace: (id: string) => ["tailor-trace", id] as const,
  evalDashboard: ["eval-dashboard"] as const,
  evalDataset: (id: string) => ["eval-dataset", id] as const,
  evalRun: (id: string) => ["eval-run", id] as const,
  evalComparison: (id: string) => ["eval-comparison", id] as const,
};

export interface ResponseSchema<T> {
  safeParse(
    data: unknown,
  ): { success: true; data: T } | { success: false; error: { message: string } };
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type ApiErrorCode = "HTTP_ERROR" | "INVALID_JSON" | "INVALID_RESPONSE" | "INVALID_REQUEST";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  /** The parsed JSON body of a failed response, when it had one. */
  readonly payload: unknown;

  constructor(options: {
    message: string;
    status: number;
    code: ApiErrorCode;
    payload?: unknown;
  }) {
    super(options.message);
    this.name = "ApiError";
    this.status = options.status;
    this.code = options.code;
    this.payload = options.payload ?? null;
  }
}

export function parseApiResponse<T>(schema: ResponseSchema<T>, payload: unknown, label: string): T {
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw new ApiError({
      message: `Invalid ${label} response: ${result.error.message}`,
      status: 502,
      code: "INVALID_RESPONSE",
    });
  }
  return result.data;
}

function extractServerErrorMessage(payload: unknown, fallback: string): string {
  if (typeof payload !== "object" || payload === null) {
    return fallback;
  }
  if ("message" in payload && typeof payload.message === "string" && payload.message.length > 0) {
    return payload.message;
  }
  if ("error" in payload && typeof payload.error === "string" && payload.error.length > 0) {
    return payload.error;
  }
  return fallback;
}

async function readJsonSafely(
  response: Response,
): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const data: unknown = await response.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

async function requestJson<T>(options: {
  url: string;
  method?: "GET" | "PATCH" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  parse: (payload: unknown) => T;
  fetchImpl?: FetchLike;
}): Promise<T> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  let serializedBody: string | undefined;

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    serializedBody = JSON.stringify(options.body);
  }

  const response = await fetchFn(options.url, {
    method: options.method ?? "GET",
    headers,
    body: serializedBody,
  });

  const parsedBody = await readJsonSafely(response);

  if (!response.ok) {
    const fallback = `Request to ${options.url} failed with status ${response.status}`;
    const message = parsedBody.ok ? extractServerErrorMessage(parsedBody.data, fallback) : fallback;
    throw new ApiError({
      message,
      status: response.status,
      code: "HTTP_ERROR",
      payload: parsedBody.ok ? parsedBody.data : null,
    });
  }

  if (!parsedBody.ok) {
    throw new ApiError({
      message: `Expected JSON body from ${options.url}`,
      status: 502,
      code: "INVALID_JSON",
    });
  }

  return options.parse(parsedBody.data);
}

export function fetchHealth(fetchImpl?: FetchLike): Promise<HealthResponse> {
  return requestJson({
    url: API_ENDPOINTS.health,
    parse: (payload) => parseApiResponse(HealthResponseSchema, payload, "health"),
    fetchImpl,
  });
}

/** Asks the server to show the application's tailored resume PDF in Finder on its Mac. */
export async function revealApplicationResume(id: string, fetchImpl?: FetchLike): Promise<void> {
  const url = API_ENDPOINTS.applicationResumeReveal(id);
  const response = await (fetchImpl ?? globalThis.fetch)(url, { method: "POST" });
  if (!response.ok) {
    throw new ApiError({
      message: `Request to ${url} failed with status ${response.status}`,
      status: response.status,
      code: "HTTP_ERROR",
    });
  }
}

export function fetchMissionControl(fetchImpl?: FetchLike): Promise<MissionControlResponse> {
  return requestJson({
    url: API_ENDPOINTS.missionControl,
    parse: (payload) => parseApiResponse(MissionControlResponseSchema, payload, "mission control"),
    fetchImpl,
  });
}

export function fetchUsage(range: UsageRange, fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.usage(range),
    parse: (payload) => parseApiResponse(UsageResponseSchema, payload, "usage"),
    fetchImpl,
  });
}

export function fetchUsagePlans(fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.usagePlans,
    parse: (payload) => parseApiResponse(UsagePlansResponseSchema, payload, "usage plans"),
    fetchImpl,
  });
}

export function fetchApplicationDetail(
  id: string,
  fetchImpl?: FetchLike,
): Promise<ApplicationDetail> {
  return requestJson({
    url: API_ENDPOINTS.application(id),
    parse: (payload) => parseApiResponse(ApplicationDetailSchema, payload, "application detail"),
    fetchImpl,
  });
}

export function fetchTailorTrace(
  applicationId: string,
  fetchImpl?: FetchLike,
): Promise<TailorTraceResponse> {
  return requestJson({
    url: API_ENDPOINTS.applicationTailorTrace(applicationId),
    parse: (payload) => parseApiResponse(TailorTraceResponseSchema, payload, "tailor trace"),
    fetchImpl,
  });
}

export function tailorApplicationResume(
  applicationId: string,
  input: TailorResumeRequest = {},
  fetchImpl?: FetchLike,
): Promise<TailorResumeResponse> {
  const validated = TailorResumeRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid tailor resume request: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }

  return requestJson({
    url: API_ENDPOINTS.applicationTailor(applicationId),
    method: "POST",
    body: validated.data,
    parse: (payload) => parseApiResponse(TailorResumeResponseSchema, payload, "tailor resume"),
    fetchImpl,
  });
}

/** Runs one Resume Composer turn against the tailored resume the client is looking at. */
export function sendResumeChat(
  applicationId: string,
  input: ResumeChatRequest,
  fetchImpl?: FetchLike,
): Promise<ResumeChatResponse> {
  return requestJson({
    url: API_ENDPOINTS.applicationResumeChat(applicationId),
    method: "POST",
    body: ResumeChatRequestSchema.parse(input),
    parse: (payload) => parseApiResponse(ResumeChatResponseSchema, payload, "resume chat"),
    fetchImpl,
  });
}

/** The 409 `code` of a refused Resume Composer turn, or null for any other error. */
export function resumeChatConflictCode(error: unknown): ResumeChatConflictCode | null {
  if (!(error instanceof ApiError) || error.status !== 409) {
    return null;
  }
  const payload = error.payload;
  const code =
    typeof payload === "object" && payload !== null && "code" in payload ? payload.code : null;
  const parsed = ResumeChatConflictCodeSchema.safeParse(code);
  return parsed.success ? parsed.data : null;
}

type ResumeChatProgressListener = (event: SseResumeChatProgressEvent) => void;
const resumeChatProgressListeners = new Set<ResumeChatProgressListener>();

/** Live traces of Resume Composer turns. They are never cached, so only open composers see them. */
export function subscribeResumeChatProgress(listener: ResumeChatProgressListener): () => void {
  resumeChatProgressListeners.add(listener);
  return () => {
    resumeChatProgressListeners.delete(listener);
  };
}

/** Runs one Answers Composer turn against the application answers the client is looking at. */
export function sendAnswersChat(
  applicationId: string,
  input: AnswersChatRequest,
  fetchImpl?: FetchLike,
): Promise<AnswersChatResponse> {
  return requestJson({
    url: API_ENDPOINTS.applicationAnswersChat(applicationId),
    method: "POST",
    body: AnswersChatRequestSchema.parse(input),
    parse: (payload) => parseApiResponse(AnswersChatResponseSchema, payload, "answers chat"),
    fetchImpl,
  });
}

/** The 409 `code` of a refused Answers Composer turn, or null for any other error. */
export function answersChatConflictCode(error: unknown): AnswersChatConflictCode | null {
  if (!(error instanceof ApiError) || error.status !== 409) {
    return null;
  }
  const payload = error.payload;
  const code =
    typeof payload === "object" && payload !== null && "code" in payload ? payload.code : null;
  const parsed = AnswersChatConflictCodeSchema.safeParse(code);
  return parsed.success ? parsed.data : null;
}

type AnswersChatProgressListener = (event: SseAnswersChatProgressEvent) => void;
const answersChatProgressListeners = new Set<AnswersChatProgressListener>();

/** Live progress of Answers Composer turns. Never cached, so only open composers see them. */
export function subscribeAnswersChatProgress(listener: AnswersChatProgressListener): () => void {
  answersChatProgressListeners.add(listener);
  return () => {
    answersChatProgressListeners.delete(listener);
  };
}

export function updateDaemonState(
  input: UpdateDaemonStateRequest,
  fetchImpl?: FetchLike,
): Promise<MissionControlResponse> {
  const validated = UpdateDaemonStateRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid daemon state request: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }

  return requestJson({
    url: API_ENDPOINTS.runtime,
    method: "PATCH",
    body: validated.data,
    parse: (payload) => parseApiResponse(MissionControlResponseSchema, payload, "mission control"),
    fetchImpl,
  });
}

/** Saves the user's answer for one field. Null clears it. */
export function updateApplicationField(
  params: { applicationId: string; fieldKey: string; value: AnswerValue | null },
  fetchImpl?: FetchLike,
): Promise<ApplicationField> {
  const validated = UpdateFieldAnswerRequestSchema.safeParse({ value: params.value });
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid answer: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }

  return requestJson({
    url: API_ENDPOINTS.applicationField(params.applicationId, params.fieldKey),
    method: "PATCH",
    body: validated.data,
    parse: (payload) => parseApiResponse(ApplicationFieldSchema, payload, "updated field"),
    fetchImpl,
  });
}

export function ingestJobUrl(url: string, fetchImpl?: FetchLike): Promise<IngestJobUrlResponse> {
  return requestJson({
    url: API_ENDPOINTS.ingestJobUrl,
    method: "POST",
    body: { url },
    parse: (payload) => parseApiResponse(IngestJobUrlResponseSchema, payload, "ingest job URL"),
    fetchImpl,
  });
}

export function fetchBoardsSummary(fetchImpl?: FetchLike): Promise<BoardCatalogSummary> {
  return requestJson({
    url: API_ENDPOINTS.boardsSummary,
    parse: (payload) => parseApiResponse(BoardCatalogSummarySchema, payload, "board summary"),
    fetchImpl,
  });
}

export function fetchBoards(
  query: BoardListQuery,
  fetchImpl?: FetchLike,
): Promise<BoardListResponse> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") {
      params.set(key, String(value));
    }
  }
  const search = params.toString();
  return requestJson({
    url: search ? `${API_ENDPOINTS.boards}?${search}` : API_ENDPOINTS.boards,
    parse: (payload) => parseApiResponse(BoardListResponseSchema, payload, "boards"),
    fetchImpl,
  });
}

export function createBoard(
  input: CreateBoardRequest,
  fetchImpl?: FetchLike,
): Promise<BoardResponse> {
  return requestJson({
    url: API_ENDPOINTS.boards,
    method: "POST",
    body: CreateBoardRequestSchema.parse(input),
    parse: (payload) => parseApiResponse(BoardResponseSchema, payload, "board"),
    fetchImpl,
  });
}

export function updateBoardStatus(
  id: string,
  status: BoardStatus,
  fetchImpl?: FetchLike,
): Promise<BoardResponse> {
  return requestJson({
    url: API_ENDPOINTS.board(id),
    method: "PATCH",
    body: { status },
    parse: (payload) => parseApiResponse(BoardResponseSchema, payload, "board"),
    fetchImpl,
  });
}

export function startBoardHarvest(
  input: StartBoardHarvestRequest = {},
  fetchImpl?: FetchLike,
): Promise<BoardHarvestResponse> {
  return requestJson({
    url: API_ENDPOINTS.boardsHarvest,
    method: "POST",
    body: input,
    parse: (payload) => parseApiResponse(BoardHarvestResponseSchema, payload, "board harvest"),
    fetchImpl,
  });
}

/** Returns the posting's application, creating it the first time a finding is opened. */
export function openFinding(
  postingId: string,
  fetchImpl?: FetchLike,
): Promise<OpenFindingResponse> {
  return requestJson({
    url: API_ENDPOINTS.postingApplication(postingId),
    method: "POST",
    parse: (payload) => parseApiResponse(OpenFindingResponseSchema, payload, "open finding"),
    fetchImpl,
  });
}

/** Queues Prepare for a finding, opening its application first if needed. */
export function preparePosting(
  postingId: string,
  fetchImpl?: FetchLike,
): Promise<PreparePostingResponse> {
  return requestJson({
    url: API_ENDPOINTS.postingPrepare(postingId),
    method: "POST",
    parse: (payload) => parseApiResponse(PreparePostingResponseSchema, payload, "prepare posting"),
    fetchImpl,
  });
}

export function markSubmitted(applicationId: string): Promise<ApplicationDetail> {
  return requestJson({
    url: `${API_ENDPOINTS.application(applicationId)}/submitted`,
    method: "POST",
    parse: (payload) => parseApiResponse(ApplicationDetailSchema, payload, "mark submitted"),
  });
}

export function unsubmitApplication(applicationId: string): Promise<ApplicationDetail> {
  return requestJson({
    url: `${API_ENDPOINTS.application(applicationId)}/unsubmit`,
    method: "POST",
    parse: (payload) => parseApiResponse(ApplicationDetailSchema, payload, "unsubmit application"),
  });
}

/** Queues the Submit Runner for a prepared application on an automatic board. */
export function submitApplication(
  applicationId: string,
  fetchImpl?: FetchLike,
): Promise<SubmitApplicationResponse> {
  return requestJson({
    url: API_ENDPOINTS.applicationSubmit(applicationId),
    method: "POST",
    parse: (payload) =>
      parseApiResponse(SubmitApplicationResponseSchema, payload, "submit application"),
    fetchImpl,
  });
}

/** Delivers a manual verification code to an in-flight Submit Runner run. */
export function submitVerificationCode(
  applicationId: string,
  code: string,
  fetchImpl?: FetchLike,
): Promise<SubmitVerificationCodeResponse> {
  const validated = SubmitVerificationCodeRequestSchema.safeParse({ code });
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid verification code: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }
  return requestJson({
    url: API_ENDPOINTS.applicationSubmitCode(applicationId),
    method: "POST",
    body: validated.data,
    parse: (payload) =>
      parseApiResponse(SubmitVerificationCodeResponseSchema, payload, "submit verification code"),
    fetchImpl,
  });
}

export function dismissPosting(
  postingId: string,
  fetchImpl?: FetchLike,
): Promise<PostingDismissal> {
  return requestJson({
    url: API_ENDPOINTS.postingDismiss(postingId),
    method: "POST",
    parse: (payload) => parseApiResponse(PostingDismissalSchema, payload, "dismiss posting"),
    fetchImpl,
  });
}

export function prepareCompany(
  company: string,
  fetchImpl?: FetchLike,
): Promise<PrepareCompanyResponse> {
  return requestJson({
    url: API_ENDPOINTS.companyPrepare,
    method: "POST",
    body: PrepareCompanyRequestSchema.parse({ company }),
    parse: (payload) => parseApiResponse(PrepareCompanyResponseSchema, payload, "prepare company"),
    fetchImpl,
  });
}

export function restorePostings(
  postingIds: readonly string[],
  fetchImpl?: FetchLike,
): Promise<RestorePostingsResponse> {
  return requestJson({
    url: API_ENDPOINTS.postingsRestore,
    method: "POST",
    body: RestorePostingsRequestSchema.parse({ postingIds }),
    parse: (payload) =>
      parseApiResponse(RestorePostingsResponseSchema, payload, "restore postings"),
    fetchImpl,
  });
}

export function fetchProvidersHealth(
  options?: { refresh?: boolean },
  fetchImpl?: FetchLike,
): Promise<ProvidersHealthResponse> {
  const url = options?.refresh ? `${API_ENDPOINTS.providers}?refresh=1` : API_ENDPOINTS.providers;
  return requestJson({
    url,
    parse: (payload) => parseApiResponse(ProvidersHealthResponseSchema, payload, "providers"),
    fetchImpl,
  });
}

export function updateProviderPreference(
  provider: CliProvider,
  input: UpdateProviderPreferenceRequest,
  fetchImpl?: FetchLike,
): Promise<ProviderStatusResponse> {
  const validated = UpdateProviderPreferenceRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid provider preference request: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }
  return requestJson({
    url: API_ENDPOINTS.providerPreference(provider),
    method: "PATCH",
    body: validated.data,
    parse: (payload) =>
      parseApiResponse(ProviderStatusResponseSchema, payload, "provider preference"),
    fetchImpl,
  });
}

export function logoutProvider(
  provider: CliProvider,
  fetchImpl?: FetchLike,
): Promise<ProviderStatusResponse> {
  return requestJson({
    url: API_ENDPOINTS.providerLogout(provider),
    method: "POST",
    parse: (payload) => parseApiResponse(ProviderStatusResponseSchema, payload, "provider logout"),
    fetchImpl,
  });
}

export function fetchSettings(fetchImpl?: FetchLike): Promise<SettingsResponse> {
  return requestJson({
    url: API_ENDPOINTS.settings,
    parse: (payload) => parseApiResponse(SettingsResponseSchema, payload, "settings"),
    fetchImpl,
  });
}

export function updateAppSettings(
  input: UpdateAppSettingsRequest,
  fetchImpl?: FetchLike,
): Promise<AppSettings> {
  const validated = UpdateAppSettingsRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid settings update: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }
  return requestJson({
    url: API_ENDPOINTS.settings,
    method: "PATCH",
    body: validated.data,
    parse: (payload) => parseApiResponse(AppSettingsSchema, payload, "updated settings"),
    fetchImpl,
  });
}

/** Saves a write-only connection secret, or deletes it when `value` is null. */
export function setConnectionSecret(
  id: ConnectionSecretId,
  value: string | null,
  fetchImpl?: FetchLike,
): Promise<ConnectionSecretsResponse> {
  const validated = SetConnectionSecretRequestSchema.safeParse({ value });
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid connection secret: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }
  return requestJson({
    url: API_ENDPOINTS.connectionSecret(id),
    method: "PUT",
    body: validated.data,
    parse: (payload) =>
      parseApiResponse(ConnectionSecretsResponseSchema, payload, "connection secrets"),
    fetchImpl,
  });
}

/** Verifies the saved Gmail IMAP credentials and persists the connection status. */
export function testGmailConnection(fetchImpl?: FetchLike): Promise<TestGmailConnectionResponse> {
  return requestJson({
    url: API_ENDPOINTS.gmailTest,
    method: "POST",
    parse: (payload) =>
      parseApiResponse(TestGmailConnectionResponseSchema, payload, "gmail connection test"),
    fetchImpl,
  });
}

export function testLinqConnection(fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.linqTest,
    method: "POST",
    parse: (payload) => parseApiResponse(LinqTestResponseSchema, payload, "Linq connection test"),
    fetchImpl,
  });
}

export function createLinqPairingCode(fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.linqPairingCode,
    method: "POST",
    parse: (payload) =>
      parseApiResponse(LinqPairingCodeResponseSchema, payload, "Linq pairing code"),
    fetchImpl,
  });
}

export function sendLinqTestMessage(fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.linqSendTest,
    method: "POST",
    parse: (payload) => parseApiResponse(LinqSendTestResponseSchema, payload, "Linq test message"),
    fetchImpl,
  });
}

export function fetchNotifications(fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.notifications,
    parse: (payload) => parseApiResponse(NotificationsResponseSchema, payload, "notifications"),
    fetchImpl,
  });
}

function parseGmailFeed(payload: unknown) {
  return parseApiResponse(GmailFeedSchema, payload, "Gmail feed");
}

export function fetchGmail(fetchImpl?: FetchLike) {
  return requestJson({ url: API_ENDPOINTS.gmail, parse: parseGmailFeed, fetchImpl });
}

export function syncGmail(fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.gmailSync,
    method: "POST",
    parse: parseGmailFeed,
    fetchImpl,
  });
}

export function reviewGmail(id: string, review: GmailReview, fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.gmailReview(id),
    method: "POST",
    body: review,
    parse: parseGmailFeed,
    fetchImpl,
  });
}

export function fetchPairedExtensions(fetchImpl?: FetchLike): Promise<PairedExtensionsResponse> {
  return requestJson({
    url: API_ENDPOINTS.pairedExtensions,
    parse: (payload) =>
      parseApiResponse(PairedExtensionsResponseSchema, payload, "paired extensions"),
    fetchImpl,
  });
}

/** Issues a one-time code the extension trades for its token. A new code replaces the last. */
export function createExtensionPairingCode(fetchImpl?: FetchLike): Promise<ExtensionPairingCode> {
  return requestJson({
    url: API_ENDPOINTS.extensionPairingCode,
    method: "POST",
    parse: (payload) => parseApiResponse(ExtensionPairingCodeSchema, payload, "pairing code"),
    fetchImpl,
  });
}

export function revokePairedExtension(
  id: string,
  fetchImpl?: FetchLike,
): Promise<PairedExtensionsResponse> {
  return requestJson({
    url: API_ENDPOINTS.pairedExtension(id),
    method: "DELETE",
    parse: (payload) =>
      parseApiResponse(PairedExtensionsResponseSchema, payload, "paired extensions"),
    fetchImpl,
  });
}

export function fetchPairedMobileDevices(
  fetchImpl?: FetchLike,
): Promise<PairedMobileDevicesResponse> {
  return requestJson({
    url: API_ENDPOINTS.pairedMobileDevices,
    parse: (payload) =>
      parseApiResponse(PairedMobileDevicesResponseSchema, payload, "paired mobile devices"),
    fetchImpl,
  });
}

export function createMobilePairingCode(fetchImpl?: FetchLike): Promise<MobilePairingCode> {
  return requestJson({
    url: API_ENDPOINTS.mobilePairingCode,
    method: "POST",
    parse: (payload) => parseApiResponse(MobilePairingCodeSchema, payload, "mobile pairing code"),
    fetchImpl,
  });
}

export function revokePairedMobileDevice(
  id: string,
  fetchImpl?: FetchLike,
): Promise<PairedMobileDevicesResponse> {
  return requestJson({
    url: API_ENDPOINTS.pairedMobileDevice(id),
    method: "DELETE",
    parse: (payload) =>
      parseApiResponse(PairedMobileDevicesResponseSchema, payload, "paired mobile devices"),
    fetchImpl,
  });
}

export function updateProfileSettings(
  input: UpdateProfileSettingsInput,
  fetchImpl?: FetchLike,
): Promise<UpdateProfileSettingsResponse> {
  const validated = UpdateProfileSettingsRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid profile update: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }
  return requestJson({
    url: API_ENDPOINTS.settingsProfile,
    method: "PATCH",
    body: validated.data,
    parse: (payload) =>
      parseApiResponse(UpdateProfileSettingsResponseSchema, payload, "updated profile"),
    fetchImpl,
  });
}

export function updateStageModelRoute(
  stage: RoutableStage,
  input: UpdateStageModelRouteRequest,
  fetchImpl?: FetchLike,
): Promise<UpdateStageModelRouteResponse> {
  const validated = UpdateStageModelRouteRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid model route update: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }
  return requestJson({
    url: API_ENDPOINTS.settingsModelRoute(stage),
    method: "PUT",
    body: validated.data,
    parse: (payload) =>
      parseApiResponse(UpdateStageModelRouteResponseSchema, payload, "updated model route"),
    fetchImpl,
  });
}

function validated<T>(schema: ResponseSchema<T>, input: unknown, label: string): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ApiError({
      message: `Invalid ${label} request: ${result.error.message}`,
      status: 400,
      code: "INVALID_REQUEST",
    });
  }
  return result.data;
}

export function fetchEvalDashboard(fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.evalDashboard,
    parse: (payload) => parseApiResponse(EvalDashboardResponseSchema, payload, "eval dashboard"),
    fetchImpl,
  });
}

export function fetchEvalDataset(id: string, fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.evalDataset(id),
    parse: (payload) => parseApiResponse(EvalDatasetDetailResponseSchema, payload, "eval dataset"),
    fetchImpl,
  });
}

function envelope<K extends string, T>(
  key: K,
  schema: ResponseSchema<T>,
): ResponseSchema<Record<K, T>> {
  return {
    safeParse(data) {
      if (typeof data !== "object" || data === null || !(key in data)) {
        return { success: false, error: { message: `missing ${key}` } };
      }
      const inner = schema.safeParse((data as Record<string, unknown>)[key]);
      return inner.success ? { success: true, data: { [key]: inner.data } as Record<K, T> } : inner;
    },
  };
}

const EvalDatasetResponseSchema = envelope("dataset", EvalDatasetSummarySchema);
const EvalRunResponseSchema = envelope("run", EvalRunSummarySchema);
const EvalComparisonResponseSchema = envelope("comparison", EvalComparisonDetailSchema);

export async function createEvalDataset(input: CreateEvalDatasetRequest, fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.evalDatasets,
    method: "POST",
    body: validated(CreateEvalDatasetRequestSchema, input, "create eval dataset"),
    parse: (payload) => parseApiResponse(EvalDatasetResponseSchema, payload, "eval dataset"),
    fetchImpl,
  });
}

export async function deleteEvalDataset(id: string, fetchImpl?: FetchLike): Promise<void> {
  const url = API_ENDPOINTS.evalDataset(id);
  const response = await (fetchImpl ?? globalThis.fetch)(url, { method: "DELETE" });
  if (!response.ok) {
    throw new ApiError({
      message: `Request to ${url} failed with status ${response.status}`,
      status: response.status,
      code: "HTTP_ERROR",
    });
  }
}

export async function runEvalDataset(
  id: string,
  input: RunEvalDatasetRequest,
  fetchImpl?: FetchLike,
) {
  return requestJson({
    url: API_ENDPOINTS.evalDatasetRun(id),
    method: "POST",
    body: validated(RunEvalDatasetRequestSchema, input, "run eval dataset"),
    parse: (payload) => parseApiResponse(EvalRunResponseSchema, payload, "eval run"),
    fetchImpl,
  });
}

export function fetchEvalRun(id: string, fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.evalRun(id),
    parse: (payload) => parseApiResponse(EvalRunDetailResponseSchema, payload, "eval run"),
    fetchImpl,
  });
}

export async function createEvalComparison(
  input: CreateEvalComparisonRequest,
  fetchImpl?: FetchLike,
) {
  return requestJson({
    url: API_ENDPOINTS.evalComparisons,
    method: "POST",
    body: validated(CreateEvalComparisonRequestSchema, input, "create comparison"),
    parse: (payload) => parseApiResponse(EvalComparisonResponseSchema, payload, "comparison"),
    fetchImpl,
  });
}

export function fetchEvalComparison(id: string, fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.evalComparison(id),
    parse: (payload) => parseApiResponse(EvalComparisonResponseSchema, payload, "comparison"),
    fetchImpl,
  });
}

export async function voteEvalComparison(
  id: string,
  input: VoteEvalComparisonRequest,
  fetchImpl?: FetchLike,
) {
  return requestJson({
    url: API_ENDPOINTS.evalComparisonVote(id),
    method: "POST",
    body: validated(VoteEvalComparisonRequestSchema, input, "comparison vote"),
    parse: (payload) => parseApiResponse(EvalComparisonResponseSchema, payload, "comparison"),
    fetchImpl,
  });
}

export function revealEvalComparison(id: string, fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.evalComparisonReveal(id),
    method: "POST",
    parse: (payload) => parseApiResponse(EvalComparisonResponseSchema, payload, "comparison"),
    fetchImpl,
  });
}

export function applyEvalComparison(id: string, fetchImpl?: FetchLike) {
  return requestJson({
    url: API_ENDPOINTS.evalComparisonApply(id),
    method: "POST",
    parse: (payload) =>
      parseApiResponse(ApplyEvalComparisonResponseSchema, payload, "applied comparison"),
    fetchImpl,
  });
}

export function updateStagePrompt(
  stage: RoutableStage,
  input: UpdateStagePromptRequest,
  fetchImpl?: FetchLike,
): Promise<UpdateStagePromptResponse> {
  const validated = UpdateStagePromptRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid stage prompt update: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }
  return requestJson({
    url: API_ENDPOINTS.settingsPrompt(stage),
    method: "PUT",
    body: validated.data,
    parse: (payload) =>
      parseApiResponse(UpdateStagePromptResponseSchema, payload, "updated stage prompt"),
    fetchImpl,
  });
}

export function resetStagePrompt(
  stage: RoutableStage,
  fetchImpl?: FetchLike,
): Promise<UpdateStagePromptResponse> {
  return requestJson({
    url: API_ENDPOINTS.settingsPrompt(stage),
    method: "DELETE",
    parse: (payload) =>
      parseApiResponse(UpdateStagePromptResponseSchema, payload, "reset stage prompt"),
    fetchImpl,
  });
}

export function createKnowledgeStory(
  input: CreateKnowledgeStoryRequest,
  fetchImpl?: FetchLike,
): Promise<KnowledgeDocResponse> {
  const validated = CreateKnowledgeStoryRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid story payload: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }
  return requestJson({
    url: API_ENDPOINTS.settingsStories,
    method: "POST",
    body: validated.data,
    parse: (payload) => parseApiResponse(KnowledgeDocResponseSchema, payload, "created story"),
    fetchImpl,
  });
}

export function deleteKnowledgeStory(
  id: string,
  fetchImpl?: FetchLike,
): Promise<DeleteKnowledgeDocResponse> {
  return requestJson({
    url: API_ENDPOINTS.settingsStory(id),
    method: "DELETE",
    parse: (payload) =>
      parseApiResponse(DeleteKnowledgeDocResponseSchema, payload, "deleted story"),
    fetchImpl,
  });
}

async function uploadMultipartFile<T>(options: {
  url: string;
  file: File;
  parse: (payload: unknown) => T;
  fetchImpl?: FetchLike;
}): Promise<T> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const formData = new FormData();
  formData.append("file", options.file);
  const response = await fetchFn(options.url, {
    method: "POST",
    headers: { Accept: "application/json" },
    body: formData,
  });
  const parsedBody = await readJsonSafely(response);
  if (!response.ok) {
    const fallback = `Upload to ${options.url} failed with status ${response.status}`;
    const message = parsedBody.ok ? extractServerErrorMessage(parsedBody.data, fallback) : fallback;
    throw new ApiError({
      message,
      status: response.status,
      code: "HTTP_ERROR",
    });
  }
  if (!parsedBody.ok) {
    throw new ApiError({
      message: `Expected JSON body from ${options.url}`,
      status: 502,
      code: "INVALID_JSON",
    });
  }
  return options.parse(parsedBody.data);
}

export function uploadOnboardingResume(
  file: File,
  fetchImpl?: FetchLike,
): Promise<KnowledgeDocResponse> {
  return uploadMultipartFile({
    url: API_ENDPOINTS.onboardingResume,
    file,
    parse: (payload) => parseApiResponse(KnowledgeDocResponseSchema, payload, "uploaded resume"),
    fetchImpl,
  });
}

/** Replaces the saved base resume and starts converting the new PDF to LaTeX. */
export function replaceBaseResume(
  file: File,
  fetchImpl?: FetchLike,
): Promise<ReplaceBaseResumeResponse> {
  return uploadMultipartFile({
    url: API_ENDPOINTS.settingsBaseResume,
    file,
    parse: (payload) =>
      parseApiResponse(ReplaceBaseResumeResponseSchema, payload, "replaced base resume"),
    fetchImpl,
  });
}

export function deleteOnboardingResume(fetchImpl?: FetchLike): Promise<DeleteKnowledgeDocResponse> {
  return requestJson({
    url: API_ENDPOINTS.onboardingResume,
    method: "DELETE",
    parse: (payload) =>
      parseApiResponse(DeleteKnowledgeDocResponseSchema, payload, "deleted resume"),
    fetchImpl,
  });
}

export function saveOnboardingResumeText(
  input: { title: string; content: string },
  fetchImpl?: FetchLike,
): Promise<KnowledgeDocResponse> {
  return requestJson({
    url: API_ENDPOINTS.onboardingResume,
    method: "POST",
    body: input,
    parse: (payload) => parseApiResponse(KnowledgeDocResponseSchema, payload, "saved resume"),
    fetchImpl,
  });
}

export function uploadSupportingDoc(
  file: File,
  fetchImpl?: FetchLike,
): Promise<KnowledgeDocResponse> {
  return uploadMultipartFile({
    url: API_ENDPOINTS.onboardingSupportingDocs,
    file,
    parse: (payload) =>
      parseApiResponse(KnowledgeDocResponseSchema, payload, "uploaded supporting doc"),
    fetchImpl,
  });
}

export function saveSupportingDocText(
  input: { title: string; content: string },
  fetchImpl?: FetchLike,
): Promise<KnowledgeDocResponse> {
  return requestJson({
    url: API_ENDPOINTS.onboardingSupportingDocs,
    method: "POST",
    body: input,
    parse: (payload) =>
      parseApiResponse(KnowledgeDocResponseSchema, payload, "saved supporting doc"),
    fetchImpl,
  });
}

export function deleteSupportingDoc(
  id: string,
  fetchImpl?: FetchLike,
): Promise<DeleteKnowledgeDocResponse> {
  return requestJson({
    url: API_ENDPOINTS.onboardingSupportingDoc(id),
    method: "DELETE",
    parse: (payload) =>
      parseApiResponse(DeleteKnowledgeDocResponseSchema, payload, "deleted supporting doc"),
    fetchImpl,
  });
}

export function fetchOnboardingState(fetchImpl?: FetchLike): Promise<OnboardingStateResponse> {
  return requestJson({
    url: API_ENDPOINTS.onboarding,
    parse: (payload) => parseApiResponse(OnboardingStateResponseSchema, payload, "onboarding"),
    fetchImpl,
  });
}

export function fetchOnboardingAgents(fetchImpl?: FetchLike): Promise<OnboardingAgentsResponse> {
  return requestJson({
    url: API_ENDPOINTS.onboardingAgents,
    parse: (payload) =>
      parseApiResponse(OnboardingAgentsResponseSchema, payload, "onboarding agents"),
    fetchImpl,
  });
}

export function startOnboardingAgents(
  input: StartOnboardingAgentsRequest = {},
  fetchImpl?: FetchLike,
): Promise<OnboardingAgentsResponse> {
  const validated = StartOnboardingAgentsRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid onboarding agents request: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }
  return requestJson({
    url: API_ENDPOINTS.onboardingAgentsStart,
    method: "POST",
    body: validated.data,
    parse: (payload) =>
      parseApiResponse(OnboardingAgentsResponseSchema, payload, "onboarding agents"),
    fetchImpl,
  });
}

export function completeOnboarding(
  input: CompleteOnboardingInput,
  fetchImpl?: FetchLike,
): Promise<MissionControlResponse> {
  const validated = CompleteOnboardingRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: `Invalid onboarding request: ${validated.error.message}`,
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }

  return requestJson({
    url: API_ENDPOINTS.onboardingComplete,
    method: "POST",
    body: validated.data,
    parse: (payload) => parseApiResponse(MissionControlResponseSchema, payload, "mission control"),
    fetchImpl,
  });
}

export function loginWithToken(
  input: AuthLoginRequest,
  fetchImpl?: FetchLike,
): Promise<AuthLoginResponse> {
  const validated = AuthLoginRequestSchema.safeParse(input);
  if (!validated.success) {
    return Promise.reject(
      new ApiError({
        message: "Please enter an access token.",
        status: 400,
        code: "INVALID_REQUEST",
      }),
    );
  }

  return requestJson({
    url: API_ENDPOINTS.authLogin,
    method: "POST",
    body: validated.data,
    parse: (payload) => parseApiResponse(AuthLoginResponseSchema, payload, "auth login"),
    fetchImpl,
  });
}

export function parseSseEvent(rawData: string): SseEvent | null {
  try {
    const parsed: unknown = JSON.parse(rawData);
    const result = SseEventSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export type SseConnectionStatus = "connecting" | "connected" | "disconnected";

// The server sends each event under its type name, so every type needs a listener.
const SSE_EVENT_TYPES: Record<SseEvent["type"], true> = {
  connected: true,
  heartbeat: true,
  "application.updated": true,
  "linq.updated": true,
  "gmail.updated": true,
  "postings.dismissal_changed": true,
  "postings.updated": true,
  "daemon.state_changed": true,
  "tailor.trace_updated": true,
  "resume_chat.progress": true,
  "answers_chat.progress": true,
  "onboarding.agent_updated": true,
  "eval.updated": true,
  "prep.updated": true,
};
const SSE_EVENT_NAMES = ["message", ...Object.keys(SSE_EVENT_TYPES)];

const POSTINGS_UPDATED_COALESCE_MS = 2_000;

export function useNightswatchEvents(): SseConnectionStatus {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<SseConnectionStatus>("connecting");

  useEffect(() => {
    if (typeof EventSource === "undefined") {
      setStatus("disconnected");
      return;
    }

    const source = new EventSource(API_ENDPOINTS.events);
    let postingsCooldownTimer: ReturnType<typeof setTimeout> | null = null;
    let postingsPending = false;
    let postingsPendingApplications = false;

    const flushPostingsInvalidation = (invalidateApplications: boolean) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      void queryClient.invalidateQueries({ queryKey: queryKeys.boardsSummary });
      void queryClient.invalidateQueries({ queryKey: ["boards"] });
      if (invalidateApplications) {
        void queryClient.invalidateQueries({ queryKey: ["application"] });
      }
    };

    const startPostingsCooldown = () => {
      postingsCooldownTimer = setTimeout(() => {
        postingsCooldownTimer = null;
        if (postingsPending) {
          const invalidateApps = postingsPendingApplications;
          postingsPending = false;
          postingsPendingApplications = false;
          flushPostingsInvalidation(invalidateApps);
          startPostingsCooldown();
        }
      }, POSTINGS_UPDATED_COALESCE_MS);
    };

    const schedulePostingsInvalidation = (invalidateApplications: boolean) => {
      if (postingsCooldownTimer === null) {
        flushPostingsInvalidation(invalidateApplications);
        startPostingsCooldown();
        return;
      }
      postingsPending = true;
      if (invalidateApplications) {
        postingsPendingApplications = true;
      }
    };

    const handleMessage = (event: Event) => {
      if (!(event instanceof MessageEvent) || typeof event.data !== "string") {
        return;
      }

      const parsed = parseSseEvent(event.data);
      if (!parsed) {
        return;
      }

      switch (parsed.type) {
        case "connected":
          setStatus("connected");
          break;
        case "heartbeat":
          setStatus("connected");
          break;
        case "daemon.state_changed":
          setStatus("connected");
          void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
          break;
        case "linq.updated":
          setStatus("connected");
          void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
          break;
        case "gmail.updated":
          setStatus("connected");
          void queryClient.invalidateQueries({ queryKey: queryKeys.gmail });
          void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
          break;
        case "application.updated":
          setStatus("connected");
          void queryClient.invalidateQueries({ queryKey: ["usage"] });
          void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
          void queryClient.invalidateQueries({
            queryKey: queryKeys.application(parsed.applicationId),
          });
          break;
        case "postings.dismissal_changed":
          setStatus("connected");
          void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
          // Any open canvas may show one of these postings, and the event names no application.
          void queryClient.invalidateQueries({ queryKey: ["application"] });
          break;
        case "postings.updated":
          setStatus("connected");
          schedulePostingsInvalidation(parsed.closedCount > 0 || parsed.reopenedCount > 0);
          break;
        case "tailor.trace_updated":
          setStatus("connected");
          queryClient.setQueryData<TailorTraceResponse>(
            queryKeys.tailorTrace(parsed.applicationId),
            { trace: parsed.trace },
          );
          if (parsed.trace.status === "succeeded") {
            void queryClient.invalidateQueries({
              queryKey: queryKeys.application(parsed.applicationId),
            });
            void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
          }
          break;
        case "resume_chat.progress":
          setStatus("connected");
          for (const listener of resumeChatProgressListeners) {
            listener(parsed);
          }
          break;
        case "answers_chat.progress":
          setStatus("connected");
          for (const listener of answersChatProgressListeners) {
            listener(parsed);
          }
          break;
        case "onboarding.agent_updated":
          setStatus("connected");
          queryClient.setQueryData<OnboardingStateResponse>(queryKeys.onboarding, (prev) => {
            if (!prev) {
              return prev;
            }
            return {
              ...prev,
              agents: {
                ...prev.agents,
                ...(parsed.kind === "resume_conversion"
                  ? { conversion: parsed.run }
                  : { research: parsed.run }),
              },
            };
          });
          if (parsed.run.status === "succeeded") {
            void queryClient.invalidateQueries({ queryKey: queryKeys.onboarding });
          }
          if (parsed.kind === "resume_conversion") {
            const { run } = parsed;
            queryClient.setQueryData<SettingsResponse>(queryKeys.settings, (prev) =>
              prev
                ? {
                    ...prev,
                    resumeConversion: run,
                    baseResumePdfAvailable:
                      run.status === "succeeded" ? run.pdfAvailable : prev.baseResumePdfAvailable,
                  }
                : prev,
            );
            if (run.status === "succeeded" || run.status === "failed") {
              void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
            }
            if (run.status === "succeeded") {
              void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
            }
          }
          break;
        case "eval.updated":
          setStatus("connected");
          void queryClient.invalidateQueries({ queryKey: queryKeys.evalDashboard });
          void queryClient.invalidateQueries({ queryKey: ["eval-dataset"] });
          void queryClient.invalidateQueries({ queryKey: ["eval-run"] });
          void queryClient.invalidateQueries({ queryKey: ["eval-comparison"] });
          break;
        case "prep.updated":
          setStatus("connected");
          void queryClient.invalidateQueries({ queryKey: ["prep-track", parsed.track] });
          void queryClient.invalidateQueries({ queryKey: ["prep-page", parsed.pageId] });
          void queryClient.invalidateQueries({ queryKey: ["prep-page"] });
          void queryClient.invalidateQueries({ queryKey: ["prep-catalog"] });
          break;
        default: {
          const _exhaustive: never = parsed;
          void _exhaustive;
        }
      }
    };

    let reconnecting = false;
    const handleOpen = () => {
      if (reconnecting) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
        void queryClient.invalidateQueries({ queryKey: ["application"] });
        void queryClient.invalidateQueries({ queryKey: ["tailor-trace"] });
      }
      reconnecting = false;
      setStatus("connected");
    };

    const handleError = () => {
      reconnecting = true;
      setStatus("disconnected");
    };

    source.addEventListener("open", handleOpen);
    source.addEventListener("error", handleError);
    for (const eventName of SSE_EVENT_NAMES) {
      source.addEventListener(eventName, handleMessage);
    }

    return () => {
      if (postingsCooldownTimer !== null) {
        clearTimeout(postingsCooldownTimer);
        postingsCooldownTimer = null;
      }
      source.removeEventListener("open", handleOpen);
      source.removeEventListener("error", handleError);
      for (const eventName of SSE_EVENT_NAMES) {
        source.removeEventListener(eventName, handleMessage);
      }
      source.close();
    };
  }, [queryClient]);

  return status;
}
