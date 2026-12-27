import { ApiError, type FetchLike, type ResponseSchema, parseApiResponse } from "@/lib/api";
import {
  type CreatePrepDiagramRequest,
  type CreatePrepPageRequest,
  type ImportLeetCodeRequest,
  type ImportLeetCodeResponse,
  ImportLeetCodeResponseSchema,
  type PrepCatalogResponse,
  PrepCatalogResponseSchema,
  type PrepDiagram,
  PrepDiagramResponseSchema,
  type PrepDifficulty,
  type PrepPageDetail,
  PrepPageDetailSchema,
  type PrepPageSummary,
  type PrepStatus,
  type PrepTrack,
  type PrepTrackIndexResponse,
  PrepTrackIndexResponseSchema,
  type UpdatePrepDiagramRequest,
  type UpdatePrepPageRequest,
  removeChildPageNode,
} from "@nightswatch/shared";
import type { QueryClient } from "@tanstack/react-query";

export interface PrepTrackFilters {
  q?: string;
  pattern?: string;
  company?: string;
  difficulty?: PrepDifficulty;
  status?: PrepStatus;
  list?: string;
}

export interface PrepCatalogParams {
  q?: string;
  pattern?: string;
  difficulty?: PrepDifficulty;
  list?: string;
  limit?: number;
}

/** The first element of each key is the prefix that `prep.updated` events invalidate. */
export const prepQueryKeys = {
  track: (track: PrepTrack, filters: PrepTrackFilters = {}) =>
    ["prep-track", track, filters] as const,
  page: (pageId: string) => ["prep-page", pageId] as const,
  catalog: (params: PrepCatalogParams) => ["prep-catalog", params] as const,
};

function withQuery(path: string, params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

const pageUrl = (id: string) => `/api/prep/pages/${encodeURIComponent(id)}`;
const diagramUrl = (id: string) => `/api/prep/diagrams/${encodeURIComponent(id)}`;

interface PrepRequest {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  keepalive?: boolean;
  fetchImpl?: FetchLike;
}

async function send(url: string, options: PrepRequest): Promise<Response> {
  const response = await (options.fetchImpl ?? globalThis.fetch)(url, {
    method: options.method ?? "GET",
    credentials: "same-origin",
    keepalive: options.keepalive,
    headers: {
      Accept: "application/json",
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (response.ok) return response;

  const payload: unknown = await response.json().catch(() => null);
  const field = (key: "message" | "error") => {
    const value = payload && typeof payload === "object" ? Reflect.get(payload, key) : null;
    return typeof value === "string" && value ? value : null;
  };
  throw new ApiError({
    message:
      field("message") ??
      field("error") ??
      `Request to ${url} failed with status ${response.status}`,
    status: response.status,
    code: "HTTP_ERROR",
    payload,
  });
}

async function requestPrep<T>(
  url: string,
  schema: ResponseSchema<T>,
  label: string,
  options: PrepRequest = {},
): Promise<T> {
  const response = await send(url, options);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError({
      message: `Expected JSON body from ${url}`,
      status: 502,
      code: "INVALID_JSON",
    });
  }
  return parseApiResponse(schema, payload, label);
}

export function fetchPrepTrack(
  track: PrepTrack,
  filters: PrepTrackFilters = {},
  fetchImpl?: FetchLike,
): Promise<PrepTrackIndexResponse> {
  return requestPrep<PrepTrackIndexResponse>(
    withQuery(`/api/prep/tracks/${track}`, { ...filters }),
    PrepTrackIndexResponseSchema,
    "prep track",
    { fetchImpl },
  );
}

export function fetchPrepPage(pageId: string, fetchImpl?: FetchLike): Promise<PrepPageDetail> {
  return requestPrep<PrepPageDetail>(pageUrl(pageId), PrepPageDetailSchema, "prep page", {
    fetchImpl,
  });
}

export function createPrepPage(
  input: CreatePrepPageRequest,
  fetchImpl?: FetchLike,
): Promise<PrepPageDetail> {
  return requestPrep<PrepPageDetail>("/api/prep/pages", PrepPageDetailSchema, "prep page", {
    method: "POST",
    body: input,
    fetchImpl,
  });
}

export function updatePrepPage(
  pageId: string,
  patch: UpdatePrepPageRequest,
  options: { keepalive?: boolean; fetchImpl?: FetchLike } = {},
): Promise<PrepPageDetail> {
  return requestPrep<PrepPageDetail>(pageUrl(pageId), PrepPageDetailSchema, "prep page", {
    method: "PATCH",
    body: patch,
    ...options,
  });
}

export async function deletePrepPage(pageId: string, fetchImpl?: FetchLike): Promise<void> {
  await send(pageUrl(pageId), { method: "DELETE", fetchImpl });
}

export function fetchPrepCatalog(
  params: PrepCatalogParams,
  fetchImpl?: FetchLike,
): Promise<PrepCatalogResponse> {
  return requestPrep<PrepCatalogResponse>(
    withQuery("/api/prep/catalog", { ...params }),
    PrepCatalogResponseSchema,
    "prep catalog",
    { fetchImpl },
  );
}

export function importLeetCodeProblem(
  input: ImportLeetCodeRequest,
  fetchImpl?: FetchLike,
): Promise<ImportLeetCodeResponse> {
  return requestPrep<ImportLeetCodeResponse>(
    "/api/prep/import/leetcode",
    ImportLeetCodeResponseSchema,
    "LeetCode import",
    { method: "POST", body: input, fetchImpl },
  );
}

export async function createPrepDiagram(
  pageId: string,
  input: CreatePrepDiagramRequest = {},
  fetchImpl?: FetchLike,
): Promise<PrepDiagram> {
  const { diagram } = await requestPrep(
    `${pageUrl(pageId)}/diagrams`,
    PrepDiagramResponseSchema,
    "prep diagram",
    { method: "POST", body: input, fetchImpl },
  );
  return diagram;
}

export async function updatePrepDiagram(
  diagramId: string,
  patch: UpdatePrepDiagramRequest,
  fetchImpl?: FetchLike,
): Promise<PrepDiagram> {
  const { diagram } = await requestPrep(
    diagramUrl(diagramId),
    PrepDiagramResponseSchema,
    "prep diagram",
    { method: "PATCH", body: patch, fetchImpl },
  );
  return diagram;
}

export async function deletePrepDiagram(diagramId: string, fetchImpl?: FetchLike): Promise<void> {
  await send(diagramUrl(diagramId), { method: "DELETE", fetchImpl });
}

/** Layers unsaved edits over the server's copy of a page. */
export function applyPrepPatch(
  detail: PrepPageDetail,
  patch: UpdatePrepPageRequest,
): PrepPageDetail {
  const { doc, dsaMeta: metaPatch, ...fields } = patch;
  const page = { ...detail.page, ...fields };
  if (metaPatch?.difficulty !== undefined) page.difficulty = metaPatch.difficulty;
  return {
    ...detail,
    page,
    doc: doc ?? detail.doc,
    dsaMeta: metaPatch
      ? {
          source: "custom",
          externalSlug: null,
          leetcodeNumber: null,
          difficulty: null,
          url: null,
          lists: [],
          timeComplexity: null,
          spaceComplexity: null,
          language: null,
          problemHtml: null,
          solutionCode: null,
          videoUrl: null,
          ...detail.dsaMeta,
          ...metaPatch,
        }
      : detail.dsaMeta,
  };
}

/** Rewrites a cached page wherever it lives: its own entry, or as the root of a track index. */
export function updateCachedPrepPage(
  queryClient: QueryClient,
  pageId: string,
  update: (detail: PrepPageDetail) => PrepPageDetail,
): void {
  queryClient.setQueryData<PrepPageDetail>(
    prepQueryKeys.page(pageId),
    (detail) => detail && update(detail),
  );
  const indexes = queryClient.getQueriesData<PrepTrackIndexResponse>({ queryKey: ["prep-track"] });
  for (const [key, index] of indexes) {
    // Writing an unchanged entry would clear its invalidation, so only touch the matching ones.
    if (index?.root.page.id === pageId) {
      queryClient.setQueryData(key, { ...index, root: update(index.root) });
    }
  }
}

/** Marks the lists that show a page as stale, so they refetch the next time they open. */
export function markPrepListsStale(queryClient: QueryClient, page: PrepPageSummary): void {
  const stale = (queryKey: readonly unknown[]) =>
    void queryClient.invalidateQueries({ queryKey, refetchType: "none" });
  stale(["prep-track", page.track]);
  if (page.parentId) stale(prepQueryKeys.page(page.parentId));
}

/** Takes a deleted page out of its cached parent so the parent never renders a dead row. */
export function unlinkCachedPrepPage(queryClient: QueryClient, detail: PrepPageDetail): void {
  const { id, parentId, track } = detail.page;
  if (parentId) {
    updateCachedPrepPage(queryClient, parentId, (parent) => ({
      ...parent,
      doc: removeChildPageNode(parent.doc, id),
      children: parent.children.filter((child) => child.id !== id),
    }));
  }
  void queryClient.invalidateQueries({ queryKey: ["prep-track", track] });
  void queryClient.invalidateQueries({ queryKey: ["prep-catalog"] });
}
