import crypto from "node:crypto";
import {
  type CreatePrepDiagramRequest,
  type CreatePrepPageRequest,
  type ExtensionPrepCaptureRequest,
  type ExtensionPrepCaptureResponse,
  ExtensionPrepCaptureResponseSchema,
  type ExtensionPrepLookupRequest,
  type ExtensionPrepLookupResponse,
  ExtensionPrepLookupResponseSchema,
  type ImportLeetCodeRequest,
  type ImportLeetCodeResponse,
  ImportLeetCodeResponseSchema,
  PREP_ROOT_PAGE_IDS,
  type PrepAncestor,
  type PrepDiagram,
  PrepDiagramSchema,
  type PrepDifficulty,
  type PrepDocJson,
  PrepDocJsonSchema,
  type PrepDsaMeta,
  type PrepDsaMetaInput,
  PrepDsaMetaSchema,
  type PrepPageDetail,
  PrepPageDetailSchema,
  type PrepPageSummary,
  PrepPageSummarySchema,
  type PrepProblemSource,
  type PrepStatus,
  type PrepTrack,
  type PrepTrackIndexResponse,
  PrepTrackIndexResponseSchema,
  type UpdatePrepDiagramRequest,
  type UpdatePrepPageRequest,
  appendCaptureNotesToPrepDoc,
  appendChildPageNode,
  buildDsaProblemDoc,
  buildSystemDesignStarterDoc,
  createEmptyPrepDoc,
  dedupePrepTags,
  extractPlainTextFromPrepDoc,
  normalizePrepSlug,
  parsePrepProblemUrl,
  prepRootPageId,
  removeChildPageNode,
} from "@nightswatch/shared";
import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import type { AppDatabase, SqliteDatabase } from "../db/client.js";
import { prepDiagrams, prepDsaMeta, prepPages } from "../db/schema.js";
import { ALL_CATALOG_COMPANIES, ALL_CATALOG_PATTERNS, lookupCatalogProblem } from "./catalog.js";
import { PrepConflictError, PrepNotFoundError, PrepValidationError } from "./errors.js";
import { type LeetCodeQuestion, fetchLeetCodeQuestion, sanitizeProblemHtml } from "./leetcode.js";

type PrepPageRow = typeof prepPages.$inferSelect;
type PrepDsaMetaRow = typeof prepDsaMeta.$inferSelect;
type PrepDiagramRow = typeof prepDiagrams.$inferSelect;

export const EMPTY_EXCALIDRAW_SCENE_JSON = JSON.stringify({
  type: "excalidraw",
  version: 2,
  source: "nightswatch",
  elements: [],
  appState: {
    viewBackgroundColor: "#ffffff",
  },
  files: {},
});

export interface PrepTrackFilters {
  q?: string;
  pattern?: string;
  company?: string;
  difficulty?: PrepDifficulty;
  status?: PrepStatus;
  list?: string;
}

function getSqliteClient(db: AppDatabase): SqliteDatabase | null {
  return (db as unknown as { $client?: SqliteDatabase }).$client ?? null;
}

function parseStringArrayJson(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
  } catch {
    return [];
  }
}

function parseDocJson(raw: string): PrepDocJson {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = PrepDocJsonSchema.safeParse(parsed);
    if (result.success) {
      return result.data;
    }
  } catch {
    // Fall back to empty doc if persisted JSON is malformed.
  }
  return createEmptyPrepDoc();
}

function mapDsaMetaRow(row: PrepDsaMetaRow | undefined | null): PrepDsaMeta | null {
  if (!row) return null;
  return PrepDsaMetaSchema.parse({
    source: row.source,
    externalSlug: row.externalSlug,
    leetcodeNumber: row.leetcodeNumber,
    difficulty: row.difficulty,
    url: row.url,
    lists: parseStringArrayJson(row.listsJson),
    timeComplexity: row.timeComplexity,
    spaceComplexity: row.spaceComplexity,
    language: row.language,
    problemHtml: row.problemHtml,
    solutionCode: row.solutionCode,
    videoUrl: row.videoUrl,
  });
}

function mapPageSummary(
  row: PrepPageRow,
  meta: PrepDsaMetaRow | undefined | null,
  childCount: number,
): PrepPageSummary {
  return PrepPageSummarySchema.parse({
    id: row.id,
    parentId: row.parentId,
    track: row.track,
    isRoot: row.isRoot,
    title: row.title,
    icon: row.icon ?? null,
    status: row.status,
    patterns: parseStringArrayJson(row.patternsJson),
    companies: parseStringArrayJson(row.companiesJson),
    difficulty: meta?.difficulty ?? null,
    leetcodeNumber: meta?.leetcodeNumber ?? null,
    source: meta?.source ?? null,
    externalSlug: meta?.externalSlug ?? null,
    lists: meta ? parseStringArrayJson(meta.listsJson) : [],
    childCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

function mapDiagramRow(row: PrepDiagramRow): PrepDiagram {
  return PrepDiagramSchema.parse({
    id: row.id,
    pageId: row.pageId,
    title: row.title,
    sceneJson: row.sceneJson,
    svgPreview: row.svgPreview,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

function titleCaseFromSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function buildFtsMatchQuery(rawQuery: string): string | null {
  const tokens = rawQuery.match(/[\p{L}\p{N}_]+/gu);
  if (!tokens || tokens.length === 0) {
    return null;
  }
  return tokens.map((token) => `"${token.replaceAll('"', '""')}"*`).join(" ");
}

function validateSceneJson(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new PrepValidationError("Diagram sceneJson must be a JSON object");
    }
    return raw;
  } catch (error) {
    if (error instanceof PrepValidationError) throw error;
    throw new PrepValidationError("Diagram sceneJson must be valid JSON");
  }
}

function loadChildCounts(db: AppDatabase, parentIds: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  if (parentIds.length === 0) return counts;
  const rows = db
    .select({
      parentId: prepPages.parentId,
      count: sql<number>`count(*)`,
    })
    .from(prepPages)
    .where(and(isNotNull(prepPages.parentId), inArray(prepPages.parentId, [...parentIds])))
    .groupBy(prepPages.parentId)
    .all();
  for (const row of rows) {
    if (row.parentId) {
      counts.set(row.parentId, row.count);
    }
  }
  return counts;
}

function loadMetaByPageIds(
  db: AppDatabase,
  pageIds: readonly string[],
): Map<string, PrepDsaMetaRow> {
  const map = new Map<string, PrepDsaMetaRow>();
  if (pageIds.length === 0) return map;
  const rows = db
    .select()
    .from(prepDsaMeta)
    .where(inArray(prepDsaMeta.pageId, [...pageIds]))
    .all();
  for (const row of rows) {
    map.set(row.pageId, row);
  }
  return map;
}

/** Idempotently ensures the two root prep pages (`DSA` and `System Design`) exist. */
export function ensurePrepRootPages(db: AppDatabase, now: Date = new Date()): void {
  const nowIso = now.toISOString();
  const emptyDocJson = JSON.stringify(createEmptyPrepDoc());
  db.insert(prepPages)
    .values([
      {
        id: PREP_ROOT_PAGE_IDS.dsa,
        parentId: null,
        track: "dsa",
        isRoot: true,
        title: "DSA",
        docJson: emptyDocJson,
        searchText: "",
        status: null,
        patternsJson: "[]",
        companiesJson: "[]",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: PREP_ROOT_PAGE_IDS.system_design,
        parentId: null,
        track: "system_design",
        isRoot: true,
        title: "System Design",
        docJson: emptyDocJson,
        searchText: "",
        status: null,
        patternsJson: "[]",
        companiesJson: "[]",
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ])
    .onConflictDoNothing()
    .run();
}

export function getPrepPageDetail(db: AppDatabase, pageId: string): PrepPageDetail | null {
  const row = db.select().from(prepPages).where(eq(prepPages.id, pageId)).get();
  if (!row) {
    return null;
  }

  const metaRow = db.select().from(prepDsaMeta).where(eq(prepDsaMeta.pageId, pageId)).get();

  const ancestors: PrepAncestor[] = [];
  const visited = new Set<string>([row.id]);
  let cursorParentId = row.parentId;
  while (cursorParentId && !visited.has(cursorParentId)) {
    visited.add(cursorParentId);
    const parentRow = db
      .select({
        id: prepPages.id,
        parentId: prepPages.parentId,
        title: prepPages.title,
        icon: prepPages.icon,
        track: prepPages.track,
        isRoot: prepPages.isRoot,
      })
      .from(prepPages)
      .where(eq(prepPages.id, cursorParentId))
      .get();
    if (!parentRow) break;
    ancestors.push({
      id: parentRow.id,
      title: parentRow.title,
      icon: parentRow.icon ?? null,
      track: parentRow.track,
      isRoot: parentRow.isRoot,
    });
    cursorParentId = parentRow.parentId;
  }
  ancestors.reverse();

  const childRows = db
    .select()
    .from(prepPages)
    .where(eq(prepPages.parentId, pageId))
    .orderBy(desc(prepPages.updatedAt), asc(prepPages.title))
    .all();

  const childIds = childRows.map((child) => child.id);
  const childMetaById = loadMetaByPageIds(db, childIds);
  const grandChildCounts = loadChildCounts(db, childIds);

  const children = childRows.map((child) =>
    mapPageSummary(child, childMetaById.get(child.id), grandChildCounts.get(child.id) ?? 0),
  );

  const diagramRows = db
    .select()
    .from(prepDiagrams)
    .where(eq(prepDiagrams.pageId, pageId))
    .orderBy(asc(prepDiagrams.createdAt), asc(prepDiagrams.id))
    .all();

  return PrepPageDetailSchema.parse({
    page: mapPageSummary(row, metaRow, children.length),
    doc: parseDocJson(row.docJson),
    dsaMeta: mapDsaMetaRow(metaRow),
    ancestors,
    children,
    diagrams: diagramRows.map(mapDiagramRow),
  });
}

function searchPrepPageIdsByFts(db: AppDatabase, rawQuery: string): Map<string, number> | null {
  const ftsQuery = buildFtsMatchQuery(rawQuery);
  if (!ftsQuery) {
    return new Map();
  }
  const sqlite = getSqliteClient(db);
  if (!sqlite) {
    return null;
  }
  const rows = sqlite
    .prepare<[string], { page_id: string }>(
      `
      SELECT page_id
      FROM prep_pages_fts
      WHERE prep_pages_fts MATCH ?
      ORDER BY bm25(prep_pages_fts) ASC
      `,
    )
    .all(ftsQuery);
  const rankById = new Map<string, number>();
  rows.forEach((row, index) => {
    rankById.set(row.page_id, index);
  });
  return rankById;
}

export function getTrackIndex(
  db: AppDatabase,
  track: PrepTrack,
  filters: PrepTrackFilters = {},
): PrepTrackIndexResponse {
  const rootId = prepRootPageId(track);
  let root = getPrepPageDetail(db, rootId);
  if (!root) {
    ensurePrepRootPages(db);
    root = getPrepPageDetail(db, rootId);
  }
  if (!root) {
    throw new PrepNotFoundError(`Prep root page for track "${track}" not found`);
  }

  const nonRootRows = db
    .select()
    .from(prepPages)
    .where(and(eq(prepPages.track, track), eq(prepPages.isRoot, false)))
    .orderBy(desc(prepPages.updatedAt), asc(prepPages.title))
    .all();

  const pageIds = nonRootRows.map((row) => row.id);
  const metaById = loadMetaByPageIds(db, pageIds);
  const childCounts = loadChildCounts(db, pageIds);

  const allSummaries = nonRootRows.map((row) =>
    mapPageSummary(row, metaById.get(row.id), childCounts.get(row.id) ?? 0),
  );

  // Facets are computed across all non-root pages in the track before applying active filters.
  const facets = {
    patterns: dedupePrepTags(allSummaries.flatMap((page) => page.patterns)).sort((a, b) =>
      a.localeCompare(b),
    ),
    companies: dedupePrepTags(allSummaries.flatMap((page) => page.companies)).sort((a, b) =>
      a.localeCompare(b),
    ),
    lists: dedupePrepTags(allSummaries.flatMap((page) => page.lists)).sort((a, b) =>
      a.localeCompare(b),
    ),
  };

  const trimmedQuery = filters.q?.trim() ?? "";
  let ftsRanks: Map<string, number> | null = null;
  if (trimmedQuery) {
    ftsRanks = searchPrepPageIdsByFts(db, trimmedQuery);
  }

  const normalizedQuerySlug = trimmedQuery ? normalizePrepSlug(trimmedQuery) : "";
  const numericQuery = /^\d+$/.test(trimmedQuery) ? Number.parseInt(trimmedQuery, 10) : null;
  const patternFilter = filters.pattern?.trim().toLowerCase() ?? "";
  const companyFilter = filters.company?.trim().toLowerCase() ?? "";
  const listFilter = filters.list?.trim().toLowerCase() ?? "";
  const difficultyFilter = filters.difficulty ?? null;
  const statusFilter = filters.status ?? null;

  let filtered = allSummaries.filter((page) => {
    if (trimmedQuery) {
      const ftsHit = ftsRanks?.has(page.id) ?? false;
      const numberHit = numericQuery !== null && page.leetcodeNumber === numericQuery;
      const slugHit =
        normalizedQuerySlug.length > 0 &&
        page.externalSlug !== null &&
        page.externalSlug.includes(normalizedQuerySlug);
      if (!ftsHit && !numberHit && !slugHit) {
        return false;
      }
    }
    if (patternFilter && !page.patterns.some((p) => p.toLowerCase() === patternFilter)) {
      return false;
    }
    if (companyFilter && !page.companies.some((c) => c.toLowerCase() === companyFilter)) {
      return false;
    }
    if (listFilter && !page.lists.some((l) => l.toLowerCase() === listFilter)) {
      return false;
    }
    if (difficultyFilter && page.difficulty !== difficultyFilter) {
      return false;
    }
    if (statusFilter && page.status !== statusFilter) {
      return false;
    }
    return true;
  });

  if (trimmedQuery && ftsRanks) {
    const ranks = ftsRanks;
    filtered = [...filtered].sort((a, b) => {
      const rankA = ranks.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rankB = ranks.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      if (rankA !== rankB) return rankA - rankB;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }

  return PrepTrackIndexResponseSchema.parse({
    root,
    pages: filtered,
    facets,
  });
}

function normalizeNullableString(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function sanitizeOptionalHtml(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = sanitizeProblemHtml(value);
  return cleaned.length > 0 ? cleaned : null;
}

function buildDsaMetaInsertValues(
  pageId: string,
  input: PrepDsaMetaInput,
  existing?: PrepDsaMetaRow,
): typeof prepDsaMeta.$inferInsert {
  const source: PrepProblemSource = input.source ?? existing?.source ?? "custom";
  const externalSlug =
    input.externalSlug !== undefined
      ? input.externalSlug
        ? normalizePrepSlug(input.externalSlug) || null
        : null
      : (existing?.externalSlug ?? null);
  const leetcodeNumber =
    input.leetcodeNumber !== undefined ? input.leetcodeNumber : (existing?.leetcodeNumber ?? null);
  const difficulty =
    input.difficulty !== undefined ? input.difficulty : (existing?.difficulty ?? null);
  const url =
    input.url !== undefined ? normalizeNullableString(input.url) : (existing?.url ?? null);
  const listsJson =
    input.lists !== undefined
      ? JSON.stringify(dedupePrepTags(input.lists))
      : (existing?.listsJson ?? "[]");
  const timeComplexity =
    input.timeComplexity !== undefined
      ? normalizeNullableString(input.timeComplexity)
      : (existing?.timeComplexity ?? null);
  const spaceComplexity =
    input.spaceComplexity !== undefined
      ? normalizeNullableString(input.spaceComplexity)
      : (existing?.spaceComplexity ?? null);
  const language =
    input.language !== undefined
      ? normalizeNullableString(input.language)
      : (existing?.language ?? null);
  const problemHtml =
    input.problemHtml !== undefined
      ? sanitizeOptionalHtml(input.problemHtml)
      : (existing?.problemHtml ?? null);
  const solutionCode =
    input.solutionCode !== undefined
      ? input.solutionCode === null || input.solutionCode.length === 0
        ? null
        : input.solutionCode
      : (existing?.solutionCode ?? null);
  const videoUrl =
    input.videoUrl !== undefined
      ? normalizeNullableString(input.videoUrl)
      : (existing?.videoUrl ?? null);

  return {
    pageId,
    source,
    externalSlug,
    leetcodeNumber,
    difficulty,
    url,
    listsJson,
    timeComplexity,
    spaceComplexity,
    language,
    problemHtml,
    solutionCode,
    videoUrl,
  };
}

export function createPrepPage(
  db: AppDatabase,
  input: CreatePrepPageRequest,
  now: Date = new Date(),
): PrepPageDetail {
  const nowIso = now.toISOString();
  const pageId = `prep-${crypto.randomUUID()}`;

  db.transaction((tx) => {
    const parentRow = tx.select().from(prepPages).where(eq(prepPages.id, input.parentId)).get();
    if (!parentRow) {
      throw new PrepNotFoundError(`Parent prep page "${input.parentId}" not found`);
    }

    const track = parentRow.track;
    const shouldSeedDiagram = Boolean(input.withStarterTemplate && track === "system_design");
    const starterDiagramId = shouldSeedDiagram ? `diag-${crypto.randomUUID()}` : undefined;

    const doc: PrepDocJson =
      input.doc ??
      (shouldSeedDiagram ? buildSystemDesignStarterDoc(starterDiagramId) : createEmptyPrepDoc());
    const searchText = extractPlainTextFromPrepDoc(doc);

    tx.insert(prepPages)
      .values({
        id: pageId,
        parentId: parentRow.id,
        track,
        isRoot: false,
        title: input.title.trim(),
        icon: track === "dsa" ? null : normalizeNullableString(input.icon),
        docJson: JSON.stringify(doc),
        searchText,
        status: input.status ?? null,
        patternsJson: JSON.stringify(dedupePrepTags(input.patterns ?? [])),
        companiesJson: JSON.stringify(dedupePrepTags(input.companies ?? [])),
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    if (starterDiagramId) {
      tx.insert(prepDiagrams)
        .values({
          id: starterDiagramId,
          pageId,
          title: "High-Level Architecture",
          sceneJson: EMPTY_EXCALIDRAW_SCENE_JSON,
          svgPreview: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
        .run();
    }

    if (input.dsaMeta) {
      const metaValues = buildDsaMetaInsertValues(pageId, input.dsaMeta);
      if (metaValues.externalSlug) {
        const conflict = tx
          .select({ pageId: prepDsaMeta.pageId })
          .from(prepDsaMeta)
          .where(eq(prepDsaMeta.externalSlug, metaValues.externalSlug))
          .get();
        if (conflict) {
          throw new PrepConflictError(
            `A prep page already exists for problem slug "${metaValues.externalSlug}"`,
          );
        }
      }
      tx.insert(prepDsaMeta).values(metaValues).run();
    }

    if (input.linkInParent !== false) {
      const parentDoc = parseDocJson(parentRow.docJson);
      const nextParentDoc = appendChildPageNode(parentDoc, pageId);
      tx.update(prepPages)
        .set({
          docJson: JSON.stringify(nextParentDoc),
          searchText: extractPlainTextFromPrepDoc(nextParentDoc),
          updatedAt: nowIso,
        })
        .where(eq(prepPages.id, parentRow.id))
        .run();
    }
  });

  const detail = getPrepPageDetail(db, pageId);
  if (!detail) {
    throw new PrepNotFoundError(`Failed to load newly created prep page "${pageId}"`);
  }
  return detail;
}

export function updatePrepPage(
  db: AppDatabase,
  pageId: string,
  patch: UpdatePrepPageRequest,
  now: Date = new Date(),
): PrepPageDetail | null {
  const nowIso = now.toISOString();
  let found = false;

  db.transaction((tx) => {
    const existing = tx.select().from(prepPages).where(eq(prepPages.id, pageId)).get();
    if (!existing) {
      return;
    }
    found = true;

    const updates: Partial<typeof prepPages.$inferInsert> = {
      updatedAt: nowIso,
    };

    if (patch.title !== undefined) {
      updates.title = patch.title.trim();
    }
    if (patch.icon !== undefined && existing.track !== "dsa") {
      updates.icon = normalizeNullableString(patch.icon);
    }
    if (patch.doc !== undefined) {
      updates.docJson = JSON.stringify(patch.doc);
      updates.searchText = extractPlainTextFromPrepDoc(patch.doc);
    }
    if (patch.status !== undefined) {
      updates.status = patch.status;
    }
    if (patch.patterns !== undefined) {
      updates.patternsJson = JSON.stringify(dedupePrepTags(patch.patterns));
    }
    if (patch.companies !== undefined) {
      updates.companiesJson = JSON.stringify(dedupePrepTags(patch.companies));
    }

    tx.update(prepPages).set(updates).where(eq(prepPages.id, pageId)).run();

    if (patch.dsaMeta !== undefined) {
      const existingMeta = tx
        .select()
        .from(prepDsaMeta)
        .where(eq(prepDsaMeta.pageId, pageId))
        .get();
      const nextMeta = buildDsaMetaInsertValues(pageId, patch.dsaMeta, existingMeta);
      if (nextMeta.externalSlug) {
        const conflict = tx
          .select({ pageId: prepDsaMeta.pageId })
          .from(prepDsaMeta)
          .where(
            and(
              eq(prepDsaMeta.externalSlug, nextMeta.externalSlug),
              ne(prepDsaMeta.pageId, pageId),
            ),
          )
          .get();
        if (conflict) {
          throw new PrepConflictError(
            `A prep page already exists for problem slug "${nextMeta.externalSlug}"`,
          );
        }
      }
      if (existingMeta) {
        tx.update(prepDsaMeta).set(nextMeta).where(eq(prepDsaMeta.pageId, pageId)).run();
      } else {
        tx.insert(prepDsaMeta).values(nextMeta).run();
      }
    }
  });

  if (!found) {
    return null;
  }
  return getPrepPageDetail(db, pageId);
}

export interface DeletePrepPageResult {
  deleted: boolean;
  track?: PrepTrack;
  parentId?: string | null;
}

export function deletePrepPage(
  db: AppDatabase,
  pageId: string,
  now: Date = new Date(),
): DeletePrepPageResult {
  const nowIso = now.toISOString();

  return db.transaction((tx): DeletePrepPageResult => {
    const existing = tx.select().from(prepPages).where(eq(prepPages.id, pageId)).get();
    if (!existing) {
      return { deleted: false };
    }
    if (existing.isRoot) {
      throw new PrepValidationError("Root prep pages cannot be deleted");
    }

    if (existing.parentId) {
      const parentRow = tx
        .select()
        .from(prepPages)
        .where(eq(prepPages.id, existing.parentId))
        .get();
      if (parentRow) {
        const parentDoc = parseDocJson(parentRow.docJson);
        const nextParentDoc = removeChildPageNode(parentDoc, pageId);
        tx.update(prepPages)
          .set({
            docJson: JSON.stringify(nextParentDoc),
            searchText: extractPlainTextFromPrepDoc(nextParentDoc),
            updatedAt: nowIso,
          })
          .where(eq(prepPages.id, parentRow.id))
          .run();
      }
    }

    tx.delete(prepPages).where(eq(prepPages.id, pageId)).run();
    return {
      deleted: true,
      track: existing.track,
      parentId: existing.parentId,
    };
  });
}

function findExistingPageIdBySlugs(db: AppDatabase, slugs: readonly string[]): string | null {
  const normalized = [...new Set(slugs.map((s) => normalizePrepSlug(s)).filter(Boolean))];
  if (normalized.length === 0) return null;
  const row = db
    .select({ pageId: prepDsaMeta.pageId })
    .from(prepDsaMeta)
    .where(inArray(prepDsaMeta.externalSlug, normalized))
    .get();
  return row?.pageId ?? null;
}

export async function importLeetCodeProblem(
  db: AppDatabase,
  input: ImportLeetCodeRequest,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<ImportLeetCodeResponse> {
  ensurePrepRootPages(db, now);

  const trimmed = input.urlOrSlug.trim();
  const parsedUrl = parsePrepProblemUrl(trimmed);
  let rawSource: PrepProblemSource = "leetcode";
  let rawSlug = "";

  if (parsedUrl) {
    rawSource = parsedUrl.source;
    rawSlug = parsedUrl.slug;
  } else if (/^https?:\/\//i.test(trimmed)) {
    throw new PrepValidationError(
      "Unsupported URL. Provide a LeetCode or NeetCode problem URL or slug.",
    );
  } else {
    rawSlug = normalizePrepSlug(trimmed);
  }

  if (!rawSlug) {
    throw new PrepValidationError("Provide a valid LeetCode or NeetCode problem URL or slug.");
  }

  const catalogEntry = lookupCatalogProblem(rawSlug);
  const canonicalSlug = catalogEntry?.slug ?? rawSlug;

  const existingPageId = findExistingPageIdBySlugs(db, [canonicalSlug, rawSlug]);
  if (existingPageId) {
    const existingDetail = getPrepPageDetail(db, existingPageId);
    if (existingDetail) {
      return ImportLeetCodeResponseSchema.parse({
        page: existingDetail,
        created: false,
      });
    }
  }

  const targetParentId = input.parentId ?? PREP_ROOT_PAGE_IDS.dsa;
  const parentRow = db.select().from(prepPages).where(eq(prepPages.id, targetParentId)).get();
  if (!parentRow) {
    throw new PrepNotFoundError(`Parent prep page "${targetParentId}" not found`);
  }
  if (parentRow.track !== "dsa") {
    throw new PrepValidationError("LeetCode problems can only be imported into the DSA track");
  }

  let leetcodeQuestion: LeetCodeQuestion | null = null;
  try {
    leetcodeQuestion = await fetchLeetCodeQuestion(canonicalSlug, fetchImpl);
  } catch (error) {
    if (!catalogEntry) {
      throw error;
    }
    // Fall back to catalog metadata if LeetCode is rate-limited, unreachable, or rejects the slug.
  }

  if (leetcodeQuestion && leetcodeQuestion.slug !== canonicalSlug) {
    const existingByCanonical = findExistingPageIdBySlugs(db, [leetcodeQuestion.slug]);
    if (existingByCanonical) {
      const existingDetail = getPrepPageDetail(db, existingByCanonical);
      if (existingDetail) {
        return ImportLeetCodeResponseSchema.parse({
          page: existingDetail,
          created: false,
        });
      }
    }
  }

  const finalSlug = leetcodeQuestion?.slug ?? catalogEntry?.slug ?? canonicalSlug;
  const title = leetcodeQuestion?.title ?? catalogEntry?.title ?? titleCaseFromSlug(finalSlug);
  const leetcodeNumber = leetcodeQuestion?.leetcodeNumber ?? catalogEntry?.leetcodeNumber ?? null;
  const difficulty = leetcodeQuestion?.difficulty ?? catalogEntry?.difficulty ?? null;
  const problemHtml = leetcodeQuestion?.problemHtml ?? null;
  const videoUrl = catalogEntry?.videoUrl ?? null;
  const lists = catalogEntry ? [...catalogEntry.lists] : [];
  const patterns = dedupePrepTags([
    ...(catalogEntry ? [catalogEntry.pattern] : []),
    ...(leetcodeQuestion?.topicTags ?? []),
  ]);
  const companies = dedupePrepTags(catalogEntry?.companies ?? []);
  const url =
    rawSource === "neetcode"
      ? (parsedUrl?.canonicalUrl ??
        catalogEntry?.neetcodeUrl ??
        `https://neetcode.io/problems/${finalSlug}`)
      : `https://leetcode.com/problems/${finalSlug}/`;

  const doc = buildDsaProblemDoc({
    title,
    source: rawSource,
    url,
    leetcodeNumber,
    difficulty,
    problemHtml,
    videoUrl,
  });

  const page = createPrepPage(
    db,
    {
      parentId: targetParentId,
      title,
      status: "todo",
      patterns,
      companies,
      dsaMeta: {
        source: rawSource,
        externalSlug: finalSlug,
        leetcodeNumber,
        difficulty,
        url,
        lists,
        timeComplexity: null,
        spaceComplexity: null,
        language: null,
        problemHtml,
        solutionCode: null,
        videoUrl,
      },
      doc,
      linkInParent: true,
    },
    now,
  );

  return ImportLeetCodeResponseSchema.parse({
    page,
    created: true,
  });
}

export interface PrepDiagramMutationResult {
  diagram: PrepDiagram;
  track: PrepTrack;
}

export function createPrepDiagram(
  db: AppDatabase,
  pageId: string,
  input: CreatePrepDiagramRequest = {},
  now: Date = new Date(),
): PrepDiagramMutationResult {
  const nowIso = now.toISOString();
  const diagramId = `diag-${crypto.randomUUID()}`;
  const sceneJson = validateSceneJson(input.sceneJson ?? EMPTY_EXCALIDRAW_SCENE_JSON);
  const title = input.title?.trim() || "System Diagram";

  return db.transaction((tx) => {
    const pageRow = tx
      .select({ id: prepPages.id, track: prepPages.track })
      .from(prepPages)
      .where(eq(prepPages.id, pageId))
      .get();
    if (!pageRow) {
      throw new PrepNotFoundError(`Prep page "${pageId}" not found`);
    }

    const values: typeof prepDiagrams.$inferInsert = {
      id: diagramId,
      pageId,
      title,
      sceneJson,
      svgPreview: input.svgPreview ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    tx.insert(prepDiagrams).values(values).run();
    tx.update(prepPages).set({ updatedAt: nowIso }).where(eq(prepPages.id, pageId)).run();

    const row = tx.select().from(prepDiagrams).where(eq(prepDiagrams.id, diagramId)).get();
    if (!row) {
      throw new PrepNotFoundError(`Failed to load newly created diagram "${diagramId}"`);
    }
    return {
      diagram: mapDiagramRow(row),
      track: pageRow.track,
    };
  });
}

export function updatePrepDiagram(
  db: AppDatabase,
  diagramId: string,
  patch: UpdatePrepDiagramRequest,
  now: Date = new Date(),
): PrepDiagramMutationResult | null {
  const nowIso = now.toISOString();

  return db.transaction((tx) => {
    const existing = tx
      .select({
        diagram: prepDiagrams,
        track: prepPages.track,
      })
      .from(prepDiagrams)
      .innerJoin(prepPages, eq(prepDiagrams.pageId, prepPages.id))
      .where(eq(prepDiagrams.id, diagramId))
      .get();

    if (!existing) {
      return null;
    }

    const updates: Partial<typeof prepDiagrams.$inferInsert> = {
      updatedAt: nowIso,
    };
    if (patch.title !== undefined) {
      updates.title = patch.title.trim();
    }
    if (patch.sceneJson !== undefined) {
      updates.sceneJson = validateSceneJson(patch.sceneJson);
    }
    if (patch.svgPreview !== undefined) {
      updates.svgPreview = patch.svgPreview;
    }

    tx.update(prepDiagrams).set(updates).where(eq(prepDiagrams.id, diagramId)).run();
    tx.update(prepPages)
      .set({ updatedAt: nowIso })
      .where(eq(prepPages.id, existing.diagram.pageId))
      .run();

    const updated = tx.select().from(prepDiagrams).where(eq(prepDiagrams.id, diagramId)).get();
    if (!updated) {
      return null;
    }
    return {
      diagram: mapDiagramRow(updated),
      track: existing.track,
    };
  });
}

export interface DeletePrepDiagramResult {
  deleted: boolean;
  pageId?: string;
  track?: PrepTrack;
}

export function deletePrepDiagram(
  db: AppDatabase,
  diagramId: string,
  now: Date = new Date(),
): DeletePrepDiagramResult {
  const nowIso = now.toISOString();

  return db.transaction((tx): DeletePrepDiagramResult => {
    const existing = tx
      .select({
        id: prepDiagrams.id,
        pageId: prepDiagrams.pageId,
        track: prepPages.track,
      })
      .from(prepDiagrams)
      .innerJoin(prepPages, eq(prepDiagrams.pageId, prepPages.id))
      .where(eq(prepDiagrams.id, diagramId))
      .get();

    if (!existing) {
      return { deleted: false };
    }

    tx.delete(prepDiagrams).where(eq(prepDiagrams.id, diagramId)).run();
    tx.update(prepPages).set({ updatedAt: nowIso }).where(eq(prepPages.id, existing.pageId)).run();

    return {
      deleted: true,
      pageId: existing.pageId,
      track: existing.track,
    };
  });
}

function collectKnownTags(db: AppDatabase): { knownPatterns: string[]; knownCompanies: string[] } {
  const rows = db
    .select({
      patternsJson: prepPages.patternsJson,
      companiesJson: prepPages.companiesJson,
    })
    .from(prepPages)
    .where(eq(prepPages.isRoot, false))
    .all();

  const patterns = dedupePrepTags([
    ...ALL_CATALOG_PATTERNS,
    ...rows.flatMap((row) => parseStringArrayJson(row.patternsJson)),
  ]).sort((a, b) => a.localeCompare(b));

  const companies = dedupePrepTags([
    ...ALL_CATALOG_COMPANIES,
    ...rows.flatMap((row) => parseStringArrayJson(row.companiesJson)),
  ]).sort((a, b) => a.localeCompare(b));

  return { knownPatterns: patterns, knownCompanies: companies };
}

export function lookupExtensionPrepProblem(
  db: AppDatabase,
  req: ExtensionPrepLookupRequest,
): ExtensionPrepLookupResponse {
  const rawSlug = normalizePrepSlug(req.slug);
  const catalogEntry = lookupCatalogProblem(rawSlug, req.title);
  const canonicalSlug = catalogEntry?.slug ?? rawSlug;

  const existingPageId = findExistingPageIdBySlugs(db, [canonicalSlug, rawSlug]);
  const existingPage = existingPageId
    ? db.select().from(prepPages).where(eq(prepPages.id, existingPageId)).get()
    : undefined;
  const existingMeta = existingPageId
    ? db.select().from(prepDsaMeta).where(eq(prepDsaMeta.pageId, existingPageId)).get()
    : undefined;

  const existingPatterns = existingPage ? parseStringArrayJson(existingPage.patternsJson) : [];
  const existingCompanies = existingPage ? parseStringArrayJson(existingPage.companiesJson) : [];
  const existingLists = existingMeta ? parseStringArrayJson(existingMeta.listsJson) : [];

  const { knownPatterns, knownCompanies } = collectKnownTags(db);

  return ExtensionPrepLookupResponseSchema.parse({
    existingPageId: existingPage?.id ?? null,
    existingTitle: existingPage?.title ?? null,
    existingPatterns,
    existingCompanies,
    existingTimeComplexity: existingMeta?.timeComplexity ?? null,
    existingSpaceComplexity: existingMeta?.spaceComplexity ?? null,
    suggestedTitle:
      existingPage?.title ??
      catalogEntry?.title ??
      req.title?.trim() ??
      titleCaseFromSlug(canonicalSlug || "problem"),
    suggestedDifficulty:
      existingMeta?.difficulty ?? catalogEntry?.difficulty ?? req.difficulty ?? null,
    suggestedPatterns: dedupePrepTags([
      ...existingPatterns,
      ...(catalogEntry ? [catalogEntry.pattern] : []),
    ]),
    suggestedCompanies: dedupePrepTags([...existingCompanies, ...(catalogEntry?.companies ?? [])]),
    suggestedLists: dedupePrepTags([...existingLists, ...(catalogEntry?.lists ?? [])]),
    leetcodeNumber: existingMeta?.leetcodeNumber ?? catalogEntry?.leetcodeNumber ?? null,
    videoUrl: existingMeta?.videoUrl ?? catalogEntry?.videoUrl ?? null,
    knownPatterns,
    knownCompanies,
  });
}

export interface CaptureExtensionPrepResult {
  response: ExtensionPrepCaptureResponse;
  track: PrepTrack;
  updatedAt: string;
}

export async function captureExtensionPrepProblem(
  db: AppDatabase,
  req: ExtensionPrepCaptureRequest,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<CaptureExtensionPrepResult> {
  ensurePrepRootPages(db, now);

  const rawSlug = normalizePrepSlug(req.slug);
  if (!rawSlug) {
    throw new PrepValidationError("Invalid problem slug");
  }
  const catalogEntry = lookupCatalogProblem(rawSlug, req.title);
  const canonicalSlug = catalogEntry?.slug ?? rawSlug;
  const nowIso = now.toISOString();

  const existingPageId = findExistingPageIdBySlugs(db, [canonicalSlug, rawSlug]);
  if (existingPageId) {
    const existingPage = db.select().from(prepPages).where(eq(prepPages.id, existingPageId)).get();
    const existingMeta = db
      .select()
      .from(prepDsaMeta)
      .where(eq(prepDsaMeta.pageId, existingPageId))
      .get();

    if (existingPage) {
      const existingDoc = parseDocJson(existingPage.docJson);
      const nextTimeComplexity =
        req.timeComplexity !== undefined
          ? normalizeNullableString(req.timeComplexity)
          : (existingMeta?.timeComplexity ?? null);
      const nextSpaceComplexity =
        req.spaceComplexity !== undefined
          ? normalizeNullableString(req.spaceComplexity)
          : (existingMeta?.spaceComplexity ?? null);

      const nextDoc = appendCaptureNotesToPrepDoc(existingDoc, {
        notesMarkdown: req.notesMarkdown,
        solutionCode: req.solutionCode ?? undefined,
        language: req.language ?? undefined,
        timeComplexity: req.timeComplexity !== undefined ? nextTimeComplexity : undefined,
        spaceComplexity: req.spaceComplexity !== undefined ? nextSpaceComplexity : undefined,
        runtime: req.runtime ?? undefined,
        memory: req.memory ?? undefined,
        dateLabel: nowIso.slice(0, 10),
      });

      const submittedPatterns = dedupePrepTags(req.patterns);
      const submittedCompanies = dedupePrepTags(req.companies);
      const mergedLists = dedupePrepTags([
        ...(existingMeta ? parseStringArrayJson(existingMeta.listsJson) : []),
        ...(catalogEntry?.lists ?? []),
      ]);

      const sanitizedIncomingHtml = sanitizeOptionalHtml(req.problemHtml);
      const nextProblemHtml = existingMeta?.problemHtml ?? sanitizedIncomingHtml;
      const nextSolutionCode =
        req.solutionCode && req.solutionCode.length > 0
          ? req.solutionCode
          : (existingMeta?.solutionCode ?? null);

      const updated = updatePrepPage(
        db,
        existingPage.id,
        {
          doc: nextDoc,
          status: req.status ?? existingPage.status ?? "solved",
          patterns: submittedPatterns,
          companies: submittedCompanies,
          dsaMeta: {
            source: existingMeta?.source ?? req.source,
            externalSlug: existingMeta?.externalSlug ?? canonicalSlug,
            leetcodeNumber:
              existingMeta?.leetcodeNumber ??
              req.leetcodeNumber ??
              catalogEntry?.leetcodeNumber ??
              null,
            difficulty:
              existingMeta?.difficulty ?? req.difficulty ?? catalogEntry?.difficulty ?? null,
            url: existingMeta?.url ?? req.url,
            lists: mergedLists,
            timeComplexity: nextTimeComplexity,
            spaceComplexity: nextSpaceComplexity,
            language: normalizeNullableString(req.language) ?? existingMeta?.language ?? null,
            problemHtml: nextProblemHtml,
            solutionCode: nextSolutionCode,
            videoUrl: existingMeta?.videoUrl ?? catalogEntry?.videoUrl ?? null,
          },
        },
        now,
      );

      const finalPage = updated?.page;
      return {
        response: ExtensionPrepCaptureResponseSchema.parse({
          pageId: existingPage.id,
          title: finalPage?.title ?? existingPage.title,
          created: false,
          pagePath: `/prep/${existingPage.id}`,
        }),
        track: existingPage.track,
        updatedAt: finalPage?.updatedAt ?? nowIso,
      };
    }
  }

  let problemHtml = sanitizeOptionalHtml(req.problemHtml);
  let fetched: LeetCodeQuestion | null = null;
  if (!problemHtml) {
    try {
      fetched = await fetchLeetCodeQuestion(canonicalSlug, fetchImpl);
      problemHtml = fetched.problemHtml;
    } catch {
      // Best-effort enrichment; capture still succeeds with DOM/request metadata.
    }
  }

  const title =
    req.title.trim() || catalogEntry?.title || fetched?.title || titleCaseFromSlug(canonicalSlug);
  const leetcodeNumber =
    req.leetcodeNumber ?? catalogEntry?.leetcodeNumber ?? fetched?.leetcodeNumber ?? null;
  const difficulty = req.difficulty ?? catalogEntry?.difficulty ?? fetched?.difficulty ?? null;
  const patterns = dedupePrepTags(req.patterns);
  const companies = dedupePrepTags(req.companies);
  const lists = dedupePrepTags(catalogEntry?.lists ?? []);
  const videoUrl = catalogEntry?.videoUrl ?? null;

  const doc = buildDsaProblemDoc({
    title,
    source: req.source,
    url: req.url,
    leetcodeNumber,
    difficulty,
    problemHtml,
    notesMarkdown: req.notesMarkdown,
    solutionCode: req.solutionCode ?? null,
    language: req.language ?? null,
    timeComplexity: req.timeComplexity ?? null,
    spaceComplexity: req.spaceComplexity ?? null,
    runtime: req.runtime ?? null,
    memory: req.memory ?? null,
    videoUrl,
  });

  const detail = createPrepPage(
    db,
    {
      parentId: PREP_ROOT_PAGE_IDS.dsa,
      title,
      status: req.status ?? "solved",
      patterns,
      companies,
      dsaMeta: {
        source: req.source,
        externalSlug: canonicalSlug,
        leetcodeNumber,
        difficulty,
        url: req.url,
        lists,
        timeComplexity: normalizeNullableString(req.timeComplexity),
        spaceComplexity: normalizeNullableString(req.spaceComplexity),
        language: normalizeNullableString(req.language),
        problemHtml,
        solutionCode: req.solutionCode && req.solutionCode.length > 0 ? req.solutionCode : null,
        videoUrl,
      },
      doc,
      linkInParent: true,
    },
    now,
  );

  return {
    response: ExtensionPrepCaptureResponseSchema.parse({
      pageId: detail.page.id,
      title: detail.page.title,
      created: true,
      pagePath: `/prep/${detail.page.id}`,
    }),
    track: detail.page.track,
    updatedAt: detail.page.updatedAt,
  };
}
