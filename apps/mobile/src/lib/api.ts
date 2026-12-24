import {
  type AnswerValue,
  type AppSettings,
  AppSettingsSchema,
  type ApplicationDetail,
  ApplicationDetailSchema,
  type ApplicationField,
  ApplicationFieldSchema,
  type BrowserApplicationContext,
  BrowserApplicationContextSchema,
  type DaemonState,
  DismissCompanyRequestSchema,
  DraftPageFieldsRequestSchema,
  type DraftPageFieldsResponse,
  DraftPageFieldsResponseSchema,
  type FillReport,
  type FormField,
  type GmailFeed,
  GmailFeedSchema,
  type GmailReview,
  GmailReviewSchema,
  type HealthResponse,
  HealthResponseSchema,
  IngestJobUrlRequestSchema,
  type IngestJobUrlResponse,
  IngestJobUrlResponseSchema,
  type LogoTheme,
  MOBILE_API_VERSION,
  MarkSubmittedRequestSchema,
  type MarkSubmittedResponse,
  MarkSubmittedResponseSchema,
  type MissionControlResponse,
  MissionControlResponseSchema,
  type MobileStatusResponse,
  MobileStatusResponseSchema,
  type OpenFindingResponse,
  OpenFindingResponseSchema,
  type PairMobileRequest,
  PairMobileRequestSchema,
  type PairMobileResponse,
  PairMobileResponseSchema,
  type PostingDismissal,
  PostingDismissalSchema,
  type PreparePostingResponse,
  PreparePostingResponseSchema,
  type ResolveProfileResponse,
  ResolveProfileResponseSchema,
  RestorePostingsRequestSchema,
  type RestorePostingsResponse,
  RestorePostingsResponseSchema,
  type ResumeChatRequest,
  ResumeChatRequestSchema,
  type ResumeChatResponse,
  ResumeChatResponseSchema,
  type ScanNowResponse,
  ScanNowResponseSchema,
  type SettingsResponse,
  SettingsResponseSchema,
  type SubmitApplicationResponse,
  SubmitApplicationResponseSchema,
  type UpdateAppSettingsRequest,
  UpdateAppSettingsRequestSchema,
  UpdateDaemonStateRequestSchema,
  UpdateFieldAnswerRequestSchema,
  normalizeMobileServerOrigin,
} from "@nightswatch/shared";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type MobileApiErrorKind =
  | "unauthorized"
  | "version_mismatch"
  | "http"
  | "network"
  | "invalid_response";

export class MobileApiError extends Error {
  readonly kind: MobileApiErrorKind;
  readonly status: number | null;
  readonly payload: unknown;
  readonly serverVersion?: number;
  readonly expectedVersion?: number;

  constructor(options: {
    kind: MobileApiErrorKind;
    message: string;
    status?: number | null;
    payload?: unknown;
    serverVersion?: number;
    expectedVersion?: number;
  }) {
    super(options.message);
    this.name = "MobileApiError";
    this.kind = options.kind;
    this.status = options.status ?? null;
    this.payload = options.payload ?? null;
    this.serverVersion = options.serverVersion;
    this.expectedVersion = options.expectedVersion;
  }
}

interface ResponseSchema<T> {
  safeParse(
    data: unknown,
  ): { success: true; data: T } | { success: false; error: { message: string } };
}

function requireServerOrigin(raw: string): string {
  const origin = normalizeMobileServerOrigin(raw);
  if (!origin) {
    throw new MobileApiError({
      kind: "http",
      status: 400,
      message: "Enter a valid http:// or https:// Nightswatch server URL.",
    });
  }
  return origin;
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (typeof payload !== "object" || payload === null) {
    return fallback;
  }
  if ("error" in payload && typeof payload.error === "string" && payload.error.trim().length > 0) {
    return payload.error;
  }
  if (
    "message" in payload &&
    typeof payload.message === "string" &&
    payload.message.trim().length > 0
  ) {
    return payload.message;
  }
  return fallback;
}

async function tryReadJson(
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
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  headers?: Record<string, string>;
  body?: unknown;
  schema: ResponseSchema<T>;
  label: string;
  fetchImpl?: FetchLike;
}): Promise<T> {
  const fetchFn = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...options.headers,
  };

  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    serializedBody = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetchFn(options.url, {
      method: options.method ?? "GET",
      headers,
      body: serializedBody,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Network request failed";
    throw new MobileApiError({
      kind: "network",
      status: null,
      message: `Unable to reach Nightswatch server: ${detail}`,
    });
  }

  const parsedJson = await tryReadJson(response);

  if (response.status === 401) {
    const fallback = "This device is no longer authorized. Pair it again to continue.";
    throw new MobileApiError({
      kind: "unauthorized",
      status: 401,
      message: parsedJson.ok ? extractErrorMessage(parsedJson.data, fallback) : fallback,
      payload: parsedJson.ok ? parsedJson.data : null,
    });
  }

  if (!response.ok) {
    const fallback = `Request failed with status ${response.status}`;
    throw new MobileApiError({
      kind: "http",
      status: response.status,
      message: parsedJson.ok ? extractErrorMessage(parsedJson.data, fallback) : fallback,
      payload: parsedJson.ok ? parsedJson.data : null,
    });
  }

  if (!parsedJson.ok) {
    throw new MobileApiError({
      kind: "invalid_response",
      status: response.status,
      message: `Expected JSON response for ${options.label}`,
    });
  }

  const validated = options.schema.safeParse(parsedJson.data);
  if (!validated.success) {
    throw new MobileApiError({
      kind: "invalid_response",
      status: response.status,
      message: `Invalid ${options.label} response: ${validated.error.message}`,
      payload: parsedJson.data,
    });
  }

  return validated.data;
}

export async function checkServerHealth(
  serverUrl: string,
  fetchImpl?: FetchLike,
): Promise<HealthResponse> {
  const origin = requireServerOrigin(serverUrl);
  const health = await requestJson({
    url: `${origin}/api/health`,
    schema: HealthResponseSchema,
    label: "health",
    fetchImpl,
  });

  if (health.mobileApiVersion !== MOBILE_API_VERSION) {
    throw new MobileApiError({
      kind: "version_mismatch",
      status: 200,
      message: `This server uses mobile API v${health.mobileApiVersion}, but this app expects v${MOBILE_API_VERSION}. Update Nightswatch on your Mac or iPhone.`,
      serverVersion: health.mobileApiVersion,
      expectedVersion: MOBILE_API_VERSION,
      payload: health,
    });
  }

  return health;
}

export async function pairMobileServer(
  serverUrl: string,
  request: PairMobileRequest,
  fetchImpl?: FetchLike,
): Promise<PairMobileResponse> {
  const origin = requireServerOrigin(serverUrl);
  const validated = PairMobileRequestSchema.safeParse(request);
  if (!validated.success) {
    throw new MobileApiError({
      kind: "http",
      status: 400,
      message: validated.error.issues[0]?.message ?? "Invalid pairing details.",
    });
  }

  return requestJson({
    url: `${origin}/api/mobile/pair`,
    method: "POST",
    body: validated.data,
    schema: PairMobileResponseSchema,
    label: "mobile pair",
    fetchImpl,
  });
}

export interface MobileApiClientOptions {
  serverUrl: string;
  token: string;
  fetchImpl?: FetchLike;
}

export class MobileApiClient {
  readonly serverUrl: string;
  private readonly token: string;
  private readonly fetchImpl?: FetchLike;

  constructor(options: MobileApiClientOptions) {
    this.serverUrl = requireServerOrigin(options.serverUrl);
    this.token = options.token;
    this.fetchImpl = options.fetchImpl;
  }

  static pairMobile(
    serverUrl: string,
    request: PairMobileRequest,
    fetchImpl?: FetchLike,
  ): Promise<PairMobileResponse> {
    return pairMobileServer(serverUrl, request, fetchImpl);
  }

  buildAuthorizedHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      ...extra,
    };
  }

  resumePdfUrl(applicationId: string, version?: string): string {
    const base = `${this.serverUrl}/api/applications/${encodeURIComponent(applicationId)}/resume.pdf`;
    if (version && version.trim().length > 0) {
      return `${base}?v=${encodeURIComponent(version)}`;
    }
    return base;
  }

  logoUrl(domain: string, version: string, theme: LogoTheme = "light"): string {
    return `${this.serverUrl}/api/logos/${encodeURIComponent(domain)}?theme=${theme}&v=${encodeURIComponent(version)}`;
  }

  getHealth(): Promise<HealthResponse> {
    return checkServerHealth(this.serverUrl, this.fetchImpl);
  }

  pairMobile(serverUrl: string, request: PairMobileRequest): Promise<PairMobileResponse> {
    return pairMobileServer(serverUrl, request, this.fetchImpl);
  }

  getMobileStatus(): Promise<MobileStatusResponse> {
    return this.authorizedRequest({
      path: "/api/mobile/status",
      schema: MobileStatusResponseSchema,
      label: "mobile status",
    });
  }

  getMissionControl(): Promise<MissionControlResponse> {
    return this.authorizedRequest({
      path: "/api/mission-control",
      schema: MissionControlResponseSchema,
      label: "mission control",
    });
  }

  getApplication(id: string): Promise<ApplicationDetail> {
    return this.authorizedRequest({
      path: `/api/applications/${encodeURIComponent(id)}`,
      schema: ApplicationDetailSchema,
      label: "application detail",
    });
  }

  openFinding(postingId: string): Promise<OpenFindingResponse> {
    return this.authorizedRequest({
      path: `/api/postings/${encodeURIComponent(postingId)}/application`,
      method: "POST",
      schema: OpenFindingResponseSchema,
      label: "open finding",
    });
  }

  preparePosting(postingId: string): Promise<PreparePostingResponse> {
    return this.authorizedRequest({
      path: `/api/postings/${encodeURIComponent(postingId)}/prepare`,
      method: "POST",
      schema: PreparePostingResponseSchema,
      label: "prepare posting",
    });
  }

  dismissPosting(postingId: string): Promise<PostingDismissal> {
    return this.authorizedRequest({
      path: `/api/postings/${encodeURIComponent(postingId)}/dismiss`,
      method: "POST",
      schema: PostingDismissalSchema,
      label: "dismiss posting",
    });
  }

  dismissCompany(company: string): Promise<PostingDismissal> {
    const body = DismissCompanyRequestSchema.parse({ company });
    return this.authorizedRequest({
      path: "/api/companies/dismiss",
      method: "POST",
      body,
      schema: PostingDismissalSchema,
      label: "dismiss company",
    });
  }

  restorePostings(postingIds: string[]): Promise<RestorePostingsResponse> {
    const body = RestorePostingsRequestSchema.parse({ postingIds });
    return this.authorizedRequest({
      path: "/api/postings/restore",
      method: "POST",
      body,
      schema: RestorePostingsResponseSchema,
      label: "restore postings",
    });
  }

  ingestJobUrl(url: string): Promise<IngestJobUrlResponse> {
    const body = IngestJobUrlRequestSchema.parse({ url });
    return this.authorizedRequest({
      path: "/api/jobs/ingest-url",
      method: "POST",
      body,
      schema: IngestJobUrlResponseSchema,
      label: "ingest job url",
    });
  }

  submitApplication(id: string): Promise<SubmitApplicationResponse> {
    return this.authorizedRequest({
      path: `/api/applications/${encodeURIComponent(id)}/submit`,
      method: "POST",
      schema: SubmitApplicationResponseSchema,
      label: "submit application",
    });
  }

  updateFieldAnswer(
    applicationId: string,
    fieldKey: string,
    value: AnswerValue | null,
  ): Promise<ApplicationField> {
    const body = UpdateFieldAnswerRequestSchema.parse({ value });
    return this.authorizedRequest({
      path: `/api/applications/${encodeURIComponent(applicationId)}/fields/${encodeURIComponent(fieldKey)}`,
      method: "PATCH",
      body,
      schema: ApplicationFieldSchema,
      label: "update field answer",
    });
  }

  sendResumeChat(
    applicationId: string,
    body: Omit<ResumeChatRequest, "attachments"> & {
      attachments?: ResumeChatRequest["attachments"];
    },
  ): Promise<ResumeChatResponse> {
    const validated = ResumeChatRequestSchema.parse(body);
    return this.authorizedRequest({
      path: `/api/applications/${encodeURIComponent(applicationId)}/resume/chat`,
      method: "POST",
      body: validated,
      schema: ResumeChatResponseSchema,
      label: "resume chat",
    });
  }

  getGmail(): Promise<GmailFeed> {
    return this.authorizedRequest({
      path: "/api/gmail",
      schema: GmailFeedSchema,
      label: "gmail feed",
    });
  }

  syncGmail(): Promise<GmailFeed> {
    return this.authorizedRequest({
      path: "/api/gmail/sync",
      method: "POST",
      schema: GmailFeedSchema,
      label: "gmail sync",
    });
  }

  reviewGmailMessage(id: string, body: GmailReview): Promise<GmailFeed> {
    const validated = GmailReviewSchema.parse(body);
    return this.authorizedRequest({
      path: `/api/gmail/${encodeURIComponent(id)}/review`,
      method: "POST",
      body: validated,
      schema: GmailFeedSchema,
      label: "gmail review",
    });
  }

  getSettings(): Promise<SettingsResponse> {
    return this.authorizedRequest({
      path: "/api/settings",
      schema: SettingsResponseSchema,
      label: "settings",
    });
  }

  updateSettings(patch: UpdateAppSettingsRequest): Promise<AppSettings> {
    const validated = UpdateAppSettingsRequestSchema.parse(patch);
    return this.authorizedRequest({
      path: "/api/settings",
      method: "PATCH",
      body: validated,
      schema: AppSettingsSchema,
      label: "update settings",
    });
  }

  updateDaemonState(daemonState: DaemonState): Promise<MissionControlResponse> {
    const body = UpdateDaemonStateRequestSchema.parse({ daemonState });
    return this.authorizedRequest({
      path: "/api/runtime",
      method: "PATCH",
      body,
      schema: MissionControlResponseSchema,
      label: "update daemon state",
    });
  }

  scanNow(): Promise<ScanNowResponse> {
    return this.authorizedRequest({
      path: "/api/scan",
      method: "POST",
      schema: ScanNowResponseSchema,
      label: "scan now",
    });
  }

  getBrowserContext(applicationId: string): Promise<BrowserApplicationContext> {
    return this.authorizedRequest({
      path: `/api/applications/${encodeURIComponent(applicationId)}/browser/context`,
      schema: BrowserApplicationContextSchema,
      label: "browser context",
    });
  }

  resolveBrowserProfile(
    applicationId: string,
    fields: readonly FormField[],
  ): Promise<ResolveProfileResponse> {
    const body = DraftPageFieldsRequestSchema.parse({ fields });
    return this.authorizedRequest({
      path: `/api/applications/${encodeURIComponent(applicationId)}/browser/resolve-profile`,
      method: "POST",
      body,
      schema: ResolveProfileResponseSchema,
      label: "resolve browser profile",
    });
  }

  draftBrowserFields(
    applicationId: string,
    fields: readonly FormField[],
  ): Promise<DraftPageFieldsResponse> {
    const body = DraftPageFieldsRequestSchema.parse({ fields });
    return this.authorizedRequest({
      path: `/api/applications/${encodeURIComponent(applicationId)}/browser/draft`,
      method: "POST",
      body,
      schema: DraftPageFieldsResponseSchema,
      label: "draft browser fields",
    });
  }

  markBrowserSubmitted(
    applicationId: string,
    reports: readonly FillReport[],
    confirmationUrl?: string,
  ): Promise<MarkSubmittedResponse> {
    const body = MarkSubmittedRequestSchema.parse({ reports, confirmationUrl });
    return this.authorizedRequest({
      path: `/api/applications/${encodeURIComponent(applicationId)}/browser/submitted`,
      method: "POST",
      body,
      schema: MarkSubmittedResponseSchema,
      label: "mark browser submitted",
    });
  }

  async fetchResumeBase64(resumeUrl: string): Promise<string | null> {
    const url = resumeUrl.startsWith("http") ? resumeUrl : `${this.serverUrl}${resumeUrl}`;
    const fetchFn = this.fetchImpl ?? fetch;
    const res = await fetchFn(url, { headers: this.buildAuthorizedHeaders() });
    if (!res.ok) return null;
    const buffer = await res.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  private authorizedRequest<T>(options: {
    path: string;
    method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
    body?: unknown;
    schema: ResponseSchema<T>;
    label: string;
  }): Promise<T> {
    return requestJson({
      url: `${this.serverUrl}${options.path}`,
      method: options.method,
      headers: this.buildAuthorizedHeaders(),
      body: options.body,
      schema: options.schema,
      label: options.label,
      fetchImpl: this.fetchImpl,
    });
  }
}
