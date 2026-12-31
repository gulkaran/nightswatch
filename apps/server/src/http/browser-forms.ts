import {
  ApplicationStatusSchema,
  BrowserApplicationContextSchema,
  DraftPageFieldsRequestSchema,
  DraftPageFieldsResponseSchema,
  ExtensionProfileSchema,
  FieldChatResponseSchema,
  MarkSubmittedRequestSchema,
  MarkSubmittedResponseSchema,
  ResolveProfileResponseSchema,
  ReviseFieldRequestSchema,
  ReviseFieldResponseSchema,
  SourceIdSchema,
  UnsubmitExtensionApplicationResponseSchema,
  isApplicationReadOnly,
  resumeFileName,
  tryParseResumeDocumentJson,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import type { Context, Hono } from "hono";
import type { z } from "zod";
import type { ServerConfig } from "../config.js";
import type { AppDatabase } from "../db/client.js";
import { getBaseResumeDoc, getCandidateProfile } from "../db/knowledge-repo.js";
import { applications, jobPostings, tailoredResumes } from "../db/schema.js";
import { fieldChat, reviseField } from "../extension/field-chat.js";
import { loadExtensionApplication } from "../extension/match.js";
import { DraftProfileMissingError } from "../prepare/draft-answers.js";
import { type PrepareDependencies, draftPageFields, resolvePageProfile } from "../prepare/run.js";
import {
  ProviderExecutionError,
  ProviderNotInstalledError,
  ProviderOutputParseError,
  ProviderTimeoutError,
} from "../providers/index.js";
import { tailoredResumePdfFile } from "../resume/pdf-file.js";
import { readJsonBody } from "./json-body.js";
import { markSubmitted, unsubmit } from "./submitted.js";

export interface BrowserFormApiDependencies {
  db: AppDatabase;
  config: ServerConfig;
  prepareDeps: PrepareDependencies;
}

export function applicationResumePath(applicationId: string): string {
  return `/api/applications/${encodeURIComponent(applicationId)}/resume.pdf`;
}

export async function parseJsonBody<T>(
  c: Context,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  const body = await readJsonBody(c);
  if (!body.ok) {
    return { ok: false, response: c.json({ error: "Invalid JSON body" }, 400) };
  }
  const parsed = schema.safeParse(body.data);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json({ error: "Invalid request payload", issues: parsed.error.issues }, 400),
    };
  }
  return { ok: true, data: parsed.data };
}

function applicationStatus(db: AppDatabase, applicationId: string) {
  const row = db
    .select({ status: applications.status })
    .from(applications)
    .where(eq(applications.id, applicationId))
    .get();
  return row ? ApplicationStatusSchema.parse(row.status) : null;
}

function answerError(c: Context, error: unknown) {
  if (error instanceof DraftProfileMissingError) {
    return c.json({ error: error.message }, 409);
  }
  if (error instanceof ProviderNotInstalledError) {
    return c.json({ error: error.message }, 503);
  }
  if (error instanceof ProviderTimeoutError) {
    return c.json({ error: error.message }, 504);
  }
  if (error instanceof ProviderExecutionError || error instanceof ProviderOutputParseError) {
    return c.json({ error: error.message }, 502);
  }
  throw error;
}

function checkWritable(c: Context, db: AppDatabase, applicationId: string) {
  const status = applicationStatus(db, applicationId);
  if (status === null) {
    return c.json({ error: "Application not found" }, 404);
  }
  if (isApplicationReadOnly(status)) {
    return c.json({ error: `Application in status "${status}" is read-only`, status }, 409);
  }
  return null;
}

export function mountApplicationFormRoutes(
  app: Hono,
  basePath: string,
  deps: BrowserFormApiDependencies,
  resumePathFor?: (applicationId: string) => string,
): void {
  const { db, config, prepareDeps } = deps;

  for (const action of ["resolve-profile", "draft"] as const) {
    app.post(`${basePath}/${action}`, async (c) => {
      const applicationId = c.req.param("id") ?? "";
      const body = await parseJsonBody(c, DraftPageFieldsRequestSchema);
      if (!body.ok) return body.response;
      const blocked = checkWritable(c, db, applicationId);
      if (blocked) return blocked;
      try {
        if (action === "resolve-profile") {
          const result = resolvePageProfile(prepareDeps, applicationId, body.data.fields);
          return c.json(ResolveProfileResponseSchema.parse(result));
        }
        const fields = await draftPageFields(prepareDeps, applicationId, body.data.fields);
        return c.json(DraftPageFieldsResponseSchema.parse({ fields }));
      } catch (error) {
        return answerError(c, error);
      }
    });
  }

  const fieldPath = `${basePath}/fields/:fieldKey`;
  app.get(`${fieldPath}/chat`, (c) => {
    const id = c.req.param("id") ?? "";
    const fieldKey = c.req.param("fieldKey") ?? "";
    if (applicationStatus(db, id) === null) return c.json({ error: "Application not found" }, 404);
    return c.json(FieldChatResponseSchema.parse({ messages: fieldChat(db, id, fieldKey) }));
  });

  app.post(`${fieldPath}/revise`, async (c) => {
    const id = c.req.param("id") ?? "";
    const fieldKey = c.req.param("fieldKey") ?? "";
    const body = await parseJsonBody(c, ReviseFieldRequestSchema);
    if (!body.ok) return body.response;
    const blocked = checkWritable(c, db, id);
    if (blocked) return blocked;
    try {
      const result = await reviseField(prepareDeps, id, fieldKey, body.data);
      if ("error" in result) return c.json({ error: result.error }, result.status);
      return c.json(ReviseFieldResponseSchema.parse(result));
    } catch (error) {
      return answerError(c, error);
    }
  });

  app.post(`${basePath}/submitted`, async (c) => {
    const applicationId = c.req.param("id") ?? "";
    const body = await parseJsonBody(c, MarkSubmittedRequestSchema);
    if (!body.ok) {
      return body.response;
    }
    const error = markSubmitted(
      c,
      prepareDeps,
      applicationId,
      body.data.reports,
      body.data.confirmationUrl,
    );
    if (error) return error;
    return c.json(
      MarkSubmittedResponseSchema.parse({
        application: loadExtensionApplication(db, config.dataDir, applicationId, resumePathFor),
      }),
      200,
    );
  });

  app.post(`${basePath}/unsubmit`, (c) => {
    const applicationId = c.req.param("id") ?? "";
    const error = unsubmit(c, prepareDeps, applicationId);
    if (error) return error;
    return c.json(
      UnsubmitExtensionApplicationResponseSchema.parse({
        application: loadExtensionApplication(db, config.dataDir, applicationId, resumePathFor),
      }),
      200,
    );
  });
}

export function mountBrowserApi(app: Hono, deps: BrowserFormApiDependencies): void {
  const { db, config } = deps;
  const basePath = "/api/applications/:id/browser";

  app.get(`${basePath}/context`, (c) => {
    const applicationId = c.req.param("id");
    const row = db
      .select({
        postingUrl: jobPostings.url,
        source: jobPostings.source,
        company: jobPostings.company,
        title: jobPostings.title,
      })
      .from(applications)
      .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
      .where(eq(applications.id, applicationId))
      .get();
    if (!row) {
      return c.json({ error: "Application not found" }, 404);
    }
    const application = loadExtensionApplication(
      db,
      config.dataDir,
      applicationId,
      applicationResumePath,
    );
    if (!application) {
      return c.json({ error: "Application not found" }, 404);
    }
    const profile = getCandidateProfile(db);
    const hasResume = tailoredResumePdfFile(db, config.dataDir, applicationId) !== null;
    const tailored = db
      .select({ resumeJson: tailoredResumes.resumeJson })
      .from(tailoredResumes)
      .where(eq(tailoredResumes.applicationId, applicationId))
      .get();
    const resumeDoc =
      (tailored?.resumeJson ? tryParseResumeDocumentJson(tailored.resumeJson) : null) ??
      (() => {
        const base = getBaseResumeDoc(db);
        return base ? tryParseResumeDocumentJson(base.content) : null;
      })();
    const employmentCount = resumeDoc
      ? resumeDoc.experience.reduce((sum, exp) => sum + exp.roles.length, 0)
      : 0;
    const educationCount = Math.max(
      profile?.education?.length ?? 0,
      resumeDoc?.education.length ?? 0,
    );
    return c.json(
      BrowserApplicationContextSchema.parse({
        application,
        postingUrl: row.postingUrl,
        source: SourceIdSchema.parse(row.source),
        company: row.company,
        title: row.title,
        profile: profile ? ExtensionProfileSchema.parse(profile) : null,
        resumeFileName: hasResume ? resumeFileName(profile?.fullName) : null,
        resumeUrl: hasResume ? applicationResumePath(applicationId) : null,
        employmentCount,
        educationCount,
      }),
      200,
    );
  });

  mountApplicationFormRoutes(app, basePath, deps, applicationResumePath);
}
