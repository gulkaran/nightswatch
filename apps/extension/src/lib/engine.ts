import {
  type ApplicationField,
  DraftPageFieldsResponseSchema,
  type ExtensionApplication,
  type ExtensionPrepCaptureRequest,
  type ExtensionPrepCaptureResponse,
  ExtensionPrepCaptureResponseSchema,
  type ExtensionPrepLookupRequest,
  type ExtensionPrepLookupResponse,
  ExtensionPrepLookupResponseSchema,
  type ExtensionProfileSnapshot,
  ExtensionProfileSnapshotSchema,
  type ExtensionStatusResponse,
  ExtensionStatusResponseSchema,
  FieldChatResponseSchema,
  type FillReport,
  type FormField,
  MarkSubmittedResponseSchema,
  type MatchTabResponse,
  MatchTabResponseSchema,
  type PairExtensionResponse,
  PairExtensionResponseSchema,
  type PreparePostingResponse,
  PreparePostingResponseSchema,
  ResolveProfileResponseSchema,
  type ReviseFieldRequest,
  ReviseFieldResponseSchema,
  UnsubmitExtensionApplicationResponseSchema,
} from "@nightswatch/shared";
import type { TabUrls } from "./messages.js";

/** The slice of a Zod schema this client parses replies with. */
interface ReplySchema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
}

/** A paired engine: where it runs and the token this browser holds for it. */
export interface Connection {
  engineUrl: string;
  token: string;
}

/** A failed engine call. `status` is the HTTP status, or null when the engine couldn't be reached. */
export class EngineError extends Error {
  constructor(
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = "EngineError";
  }
}

/**
 * The engine URL a person typed, as an origin with no trailing slash. Null when it isn't an
 * http or https address. A bare host such as `127.0.0.1:3000` gets `http://`.
 */
export function normalizeEngineUrl(input: string): string | null {
  const trimmed = input.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const url = URL.parse(withScheme);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    return null;
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

async function call(
  engineUrl: string,
  path: string,
  init: { token?: string; body?: unknown; method?: string; signal?: AbortSignal } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (init.token) {
    headers.Authorization = `Bearer ${init.token}`;
  }
  if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  let response: Response;
  try {
    response = await fetch(`${engineUrl}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "omit",
      cache: "no-store",
      signal: init.signal,
    });
  } catch {
    throw new EngineError(null, `Can't reach Nightswatch at ${engineUrl}`);
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const error =
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : `Nightswatch answered HTTP ${response.status}`;
    throw new EngineError(response.status, error);
  }
  return response;
}

async function json<T>(response: Promise<Response>, schema: ReplySchema<T>): Promise<T> {
  const parsed = schema.safeParse(await (await response).json());
  if (!parsed.success) {
    throw new EngineError(null, "Nightswatch sent a reply this extension doesn't understand");
  }
  return parsed.data;
}

/** Trades a pairing code from Settings for this browser's own token. */
export function pair(
  engineUrl: string,
  code: string,
  deviceName: string,
): Promise<PairExtensionResponse> {
  return json(
    call(engineUrl, "/api/extension/pair", { body: { code, deviceName } }),
    PairExtensionResponseSchema,
  );
}

export function status(connection: Connection): Promise<ExtensionStatusResponse> {
  return json(
    call(connection.engineUrl, "/api/extension/status", {
      token: connection.token,
      signal: AbortSignal.timeout(5000),
    }),
    ExtensionStatusResponseSchema,
  );
}

export function fetchProfile(connection: Connection): Promise<ExtensionProfileSnapshot> {
  return json(
    call(connection.engineUrl, "/api/extension/profile", { token: connection.token }),
    ExtensionProfileSnapshotSchema,
  );
}

export function matchTab(connection: Connection, urls: TabUrls): Promise<MatchTabResponse> {
  return json(
    call(connection.engineUrl, "/api/extension/match", { token: connection.token, body: urls }),
    MatchTabResponseSchema,
  );
}

export function preparePosting(
  connection: Connection,
  postingId: string,
): Promise<PreparePostingResponse> {
  return json(
    call(connection.engineUrl, `/api/extension/postings/${encodeURIComponent(postingId)}/prepare`, {
      token: connection.token,
      method: "POST",
    }),
    PreparePostingResponseSchema,
  );
}

function applicationPath(applicationId: string) {
  return `/api/extension/applications/${encodeURIComponent(applicationId)}`;
}

export function resolveProfileFields(
  connection: Connection,
  applicationId: string,
  fields: FormField[],
) {
  return json(
    call(connection.engineUrl, `${applicationPath(applicationId)}/resolve-profile`, {
      token: connection.token,
      body: { fields },
    }),
    ResolveProfileResponseSchema,
  );
}

export function reviseField(
  connection: Connection,
  applicationId: string,
  fieldKey: string,
  body: ReviseFieldRequest,
) {
  return json(
    call(
      connection.engineUrl,
      `${applicationPath(applicationId)}/fields/${encodeURIComponent(fieldKey)}/revise`,
      {
        token: connection.token,
        body,
      },
    ),
    ReviseFieldResponseSchema,
  );
}

export function getFieldChat(connection: Connection, applicationId: string, fieldKey: string) {
  return json(
    call(
      connection.engineUrl,
      `${applicationPath(applicationId)}/fields/${encodeURIComponent(fieldKey)}/chat`,
      {
        token: connection.token,
      },
    ),
    FieldChatResponseSchema,
  );
}

/** Drafts answers for fields the page shows that Prepare never saw, and stores them. */
export async function draftFields(
  connection: Connection,
  applicationId: string,
  fields: FormField[],
): Promise<ApplicationField[]> {
  const reply = await json(
    call(connection.engineUrl, `${applicationPath(applicationId)}/draft`, {
      token: connection.token,
      body: { fields },
    }),
    DraftPageFieldsResponseSchema,
  );
  return reply.fields;
}

/** The tailored resume PDF at the engine path a match named. */
export async function resumePdf(
  connection: Connection,
  resumePath: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const response = await call(connection.engineUrl, resumePath, { token: connection.token });
  return new Uint8Array(await response.arrayBuffer());
}

/** Records the application as submitted with what each field held when it was sent. */
export async function markSubmitted(
  connection: Connection,
  applicationId: string,
  reports: FillReport[],
  confirmationUrl: string,
): Promise<ExtensionApplication> {
  const reply = await json(
    call(connection.engineUrl, `${applicationPath(applicationId)}/submitted`, {
      token: connection.token,
      body: { reports, confirmationUrl },
    }),
    MarkSubmittedResponseSchema,
  );
  return reply.application;
}

export async function unsubmitApplication(
  connection: Connection,
  applicationId: string,
): Promise<ExtensionApplication> {
  const reply = await json(
    call(connection.engineUrl, `${applicationPath(applicationId)}/unsubmit`, {
      token: connection.token,
      method: "POST",
    }),
    UnsubmitExtensionApplicationResponseSchema,
  );
  return reply.application;
}

export function lookupPrepProblem(
  connection: Connection,
  body: ExtensionPrepLookupRequest,
): Promise<ExtensionPrepLookupResponse> {
  return json(
    call(connection.engineUrl, "/api/extension/prep/lookup", {
      token: connection.token,
      body,
    }),
    ExtensionPrepLookupResponseSchema,
  );
}

export function capturePrepProblem(
  connection: Connection,
  body: ExtensionPrepCaptureRequest,
): Promise<ExtensionPrepCaptureResponse> {
  return json(
    call(connection.engineUrl, "/api/extension/prep/capture", {
      token: connection.token,
      body,
    }),
    ExtensionPrepCaptureResponseSchema,
  );
}

export async function companyLogo(connection: Connection, path: string): Promise<string> {
  if (path.startsWith("/api/extension/logos/")) {
    const response = await call(connection.engineUrl, path, { token: connection.token });
    return URL.createObjectURL(await response.blob());
  }
  const url = new URL(path);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Invalid logo URL");
  return url.href;
}
