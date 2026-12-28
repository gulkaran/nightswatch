import {
  CreatePrepDiagramRequestSchema,
  CreatePrepPageRequestSchema,
  ImportLeetCodeRequestSchema,
  ImportLeetCodeResponseSchema,
  PrepCatalogResponseSchema,
  PrepDiagramResponseSchema,
  PrepDifficultySchema,
  PrepPageDetailSchema,
  PrepStatusSchema,
  PrepTrackIndexResponseSchema,
  PrepTrackSchema,
  UpdatePrepDiagramRequestSchema,
  UpdatePrepPageRequestSchema,
} from "@nightswatch/shared";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import type { EventBus } from "../events/bus.js";
import {
  PrepConflictError,
  PrepNotFoundError,
  PrepUpstreamError,
  PrepValidationError,
  createPrepDiagram,
  createPrepPage,
  deletePrepDiagram,
  deletePrepPage,
  getPrepPageDetail,
  getTrackIndex,
  importLeetCodeProblem,
  searchCatalog,
  updatePrepDiagram,
  updatePrepPage,
} from "../prep/index.js";
import { readJsonBody } from "./json-body.js";

export interface PrepApiDependencies {
  db: AppDatabase;
  eventBus: EventBus;
  fetchImpl?: typeof fetch;
}

async function readOptionalJson(c: Context): Promise<{ ok: true; data: unknown } | { ok: false }> {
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

function mapPrepError(c: Context, error: unknown): Response {
  if (error instanceof PrepNotFoundError) {
    return c.json({ error: error.message }, 404);
  }
  if (error instanceof PrepValidationError) {
    return c.json({ error: error.message }, 400);
  }
  if (error instanceof PrepConflictError) {
    return c.json({ error: error.message }, 409);
  }
  if (error instanceof PrepUpstreamError) {
    return c.json({ error: error.message }, 502);
  }
  throw error;
}

export function mountPrepApi(app: Hono, deps: PrepApiDependencies): void {
  const { db, eventBus } = deps;

  app.get("/api/prep/tracks/:track", (c) => {
    const parsedTrack = PrepTrackSchema.safeParse(c.req.param("track"));
    if (!parsedTrack.success) {
      return c.json({ error: "Invalid prep track" }, 400);
    }

    const rawDifficulty = c.req.query("difficulty");
    let difficulty: ReturnType<typeof PrepDifficultySchema.parse> | undefined;
    if (rawDifficulty) {
      const parsedDifficulty = PrepDifficultySchema.safeParse(rawDifficulty);
      if (!parsedDifficulty.success) {
        return c.json({ error: "Invalid difficulty filter" }, 400);
      }
      difficulty = parsedDifficulty.data;
    }

    const rawStatus = c.req.query("status");
    let status: ReturnType<typeof PrepStatusSchema.parse> | undefined;
    if (rawStatus) {
      const parsedStatus = PrepStatusSchema.safeParse(rawStatus);
      if (!parsedStatus.success) {
        return c.json({ error: "Invalid status filter" }, 400);
      }
      status = parsedStatus.data;
    }

    const payload = PrepTrackIndexResponseSchema.parse(
      getTrackIndex(db, parsedTrack.data, {
        q: c.req.query("q") || undefined,
        pattern: c.req.query("pattern") || undefined,
        company: c.req.query("company") || undefined,
        list: c.req.query("list") || undefined,
        difficulty,
        status,
      }),
    );
    return c.json(payload, 200);
  });

  app.get("/api/prep/catalog", (c) => {
    const rawDifficulty = c.req.query("difficulty");
    let difficulty: ReturnType<typeof PrepDifficultySchema.parse> | undefined;
    if (rawDifficulty) {
      const parsedDifficulty = PrepDifficultySchema.safeParse(rawDifficulty);
      if (!parsedDifficulty.success) {
        return c.json({ error: "Invalid difficulty filter" }, 400);
      }
      difficulty = parsedDifficulty.data;
    }

    const rawLimit = c.req.query("limit");
    let limit: number | undefined;
    if (rawLimit) {
      const parsedLimit = z.coerce.number().int().min(1).max(1000).safeParse(rawLimit);
      if (!parsedLimit.success) {
        return c.json({ error: "Invalid limit filter" }, 400);
      }
      limit = parsedLimit.data;
    }

    const payload = PrepCatalogResponseSchema.parse(
      searchCatalog(db, {
        q: c.req.query("q") || undefined,
        pattern: c.req.query("pattern") || undefined,
        list: c.req.query("list") || undefined,
        company: c.req.query("company") || undefined,
        difficulty,
        limit,
      }),
    );
    return c.json(payload, 200);
  });

  app.get("/api/prep/pages/:id", (c) => {
    const detail = getPrepPageDetail(db, c.req.param("id"));
    if (!detail) {
      return c.json({ error: "Prep page not found" }, 404);
    }
    return c.json(PrepPageDetailSchema.parse(detail), 200);
  });

  app.post("/api/prep/pages", async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = CreatePrepPageRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid prep page payload", issues: parsed.error.issues }, 400);
    }
    try {
      const detail = PrepPageDetailSchema.parse(createPrepPage(db, parsed.data));
      eventBus.publish({
        type: "prep.updated",
        pageId: detail.page.id,
        track: detail.page.track,
        updatedAt: detail.page.updatedAt,
      });
      return c.json(detail, 201);
    } catch (error) {
      return mapPrepError(c, error);
    }
  });

  app.patch("/api/prep/pages/:id", async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = UpdatePrepPageRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json(
        { error: "Invalid prep page update payload", issues: parsed.error.issues },
        400,
      );
    }
    try {
      const detail = updatePrepPage(db, c.req.param("id"), parsed.data);
      if (!detail) {
        return c.json({ error: "Prep page not found" }, 404);
      }
      const validated = PrepPageDetailSchema.parse(detail);
      eventBus.publish({
        type: "prep.updated",
        pageId: validated.page.id,
        track: validated.page.track,
        updatedAt: validated.page.updatedAt,
      });
      return c.json(validated, 200);
    } catch (error) {
      return mapPrepError(c, error);
    }
  });

  app.delete("/api/prep/pages/:id", (c) => {
    const id = c.req.param("id");
    try {
      const result = deletePrepPage(db, id);
      if (!result.deleted || !result.track) {
        return c.json({ error: "Prep page not found" }, 404);
      }
      eventBus.publish({
        type: "prep.updated",
        pageId: id,
        track: result.track,
        updatedAt: new Date().toISOString(),
      });
      return c.body(null, 204);
    } catch (error) {
      return mapPrepError(c, error);
    }
  });

  app.post("/api/prep/import/leetcode", async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = ImportLeetCodeRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid LeetCode import payload", issues: parsed.error.issues }, 400);
    }
    try {
      const result = ImportLeetCodeResponseSchema.parse(
        await importLeetCodeProblem(db, parsed.data, deps.fetchImpl),
      );
      if (result.created) {
        eventBus.publish({
          type: "prep.updated",
          pageId: result.page.page.id,
          track: result.page.page.track,
          updatedAt: result.page.page.updatedAt,
        });
      }
      return c.json(result, result.created ? 201 : 200);
    } catch (error) {
      return mapPrepError(c, error);
    }
  });

  app.post("/api/prep/pages/:id/diagrams", async (c) => {
    const body = await readOptionalJson(c);
    if (!body.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = CreatePrepDiagramRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid diagram payload", issues: parsed.error.issues }, 400);
    }
    try {
      const result = createPrepDiagram(db, c.req.param("id"), parsed.data);
      const payload = PrepDiagramResponseSchema.parse({ diagram: result.diagram });
      eventBus.publish({
        type: "prep.updated",
        pageId: payload.diagram.pageId,
        track: result.track,
        updatedAt: payload.diagram.updatedAt,
      });
      return c.json(payload, 201);
    } catch (error) {
      return mapPrepError(c, error);
    }
  });

  app.patch("/api/prep/diagrams/:diagramId", async (c) => {
    const body = await readJsonBody(c);
    if (!body.ok) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }
    const parsed = UpdatePrepDiagramRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return c.json({ error: "Invalid diagram update payload", issues: parsed.error.issues }, 400);
    }
    try {
      const result = updatePrepDiagram(db, c.req.param("diagramId"), parsed.data);
      if (!result) {
        return c.json({ error: "Prep diagram not found" }, 404);
      }
      const payload = PrepDiagramResponseSchema.parse({ diagram: result.diagram });
      eventBus.publish({
        type: "prep.updated",
        pageId: payload.diagram.pageId,
        track: result.track,
        updatedAt: payload.diagram.updatedAt,
      });
      return c.json(payload, 200);
    } catch (error) {
      return mapPrepError(c, error);
    }
  });

  app.delete("/api/prep/diagrams/:diagramId", (c) => {
    const result = deletePrepDiagram(db, c.req.param("diagramId"));
    if (!result.deleted || !result.pageId || !result.track) {
      return c.json({ error: "Prep diagram not found" }, 404);
    }
    eventBus.publish({
      type: "prep.updated",
      pageId: result.pageId,
      track: result.track,
      updatedAt: new Date().toISOString(),
    });
    return c.body(null, 204);
  });
}
