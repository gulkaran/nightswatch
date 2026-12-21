import crypto from "node:crypto";
import fs from "node:fs";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  ApplicationStatusSchema,
  type CliProvider,
  KeywordSpanSchema,
  type ResumeChatAttachment,
  type ResumeChatConflictCode,
  type ResumeChatResponse,
  ResumeChatResponseSchema,
  type ResumeChatTurn,
  ResumeDiffHunkSchema,
  ResumeDocumentSchema,
  type ThinkingLevel,
  carryResumeDiffReasons,
  diffResumeDocuments,
} from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { getCandidateProfile } from "../db/knowledge-repo.js";
import { getPostingDescription } from "../db/posting-storage.js";
import { insertResumeChatTurn, listResumeChatTurns } from "../db/resume-chat-repo.js";
import { applications, jobPostings, tailorTraces, tailoredResumes } from "../db/schema.js";
import type { EventBus } from "../events/bus.js";
import { type AgenticProviderRunner, createCliAgenticRunner } from "../providers/agentic-runner.js";
import { parseSkillTagsJson } from "../skills/match.js";
import { usageRecorder } from "../usage/record.js";
import { ensureCandidateEvidenceBank, matchEvidenceForJob } from "./evidence-matcher.js";
import { removeReplacedResumePdf, tailoredResumePdfPath } from "./pdf-file.js";
import { buildResumeEditSystemPrompt, buildResumeEditUserPrompt } from "./tailor-prompt.js";
import {
  ApplicationNotFoundError,
  type FinalResumeValidator,
  runValidatedResumeAgent,
} from "./tailor-resume.js";

/** A turn that cannot run or commit against the resume the client is looking at. */
export class ResumeChatConflictError extends Error {
  readonly code: ResumeChatConflictCode;

  constructor(code: ResumeChatConflictCode, message: string) {
    super(message);
    this.name = "ResumeChatConflictError";
    this.code = code;
  }
}

export interface RunResumeChatTurnInput {
  db: AppDatabase;
  dataDir: string;
  eventBus?: EventBus;
  applicationId: string;
  instruction: string;
  attachments: ResumeChatAttachment[];
  expectedUpdatedAt: string;
  provider: CliProvider;
  model?: string;
  thinkingLevel?: ThinkingLevel;
  timeoutMs?: number;
  keepTmp?: boolean;
  agenticRunner?: AgenticProviderRunner;
  tectonicBin?: string;
  validateFinalTex?: FinalResumeValidator;
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function staleError(): ResumeChatConflictError {
  return new ResumeChatConflictError(
    "stale",
    "The tailored resume changed since it was loaded. Reload and try again.",
  );
}

/**
 * Runs one Resume Composer turn: a stateless agent run that edits the current tailored resume,
 * validates it like a full tailor, and commits the resume and the turn in one transaction.
 */
export async function runResumeChatTurn(
  input: RunResumeChatTurnInput,
): Promise<ResumeChatResponse> {
  const { db, applicationId } = input;
  const row = db
    .select({ application: applications, posting: jobPostings })
    .from(applications)
    .innerJoin(jobPostings, eq(applications.jobPostingId, jobPostings.id))
    .where(eq(applications.id, applicationId))
    .get();
  if (!row) {
    throw new ApplicationNotFoundError(applicationId);
  }

  const resumeRow = db
    .select()
    .from(tailoredResumes)
    .where(eq(tailoredResumes.applicationId, applicationId))
    .get();
  if (!resumeRow?.resumeJson || !resumeRow.baseResumeJson) {
    throw new ResumeChatConflictError(
      "no_tailored_resume",
      "Tailor the resume before editing it in the composer.",
    );
  }
  const trace = db
    .select({ status: tailorTraces.status })
    .from(tailorTraces)
    .where(eq(tailorTraces.applicationId, applicationId))
    .get();
  if (trace?.status === "running") {
    throw new ResumeChatConflictError(
      "tailor_running",
      "A full tailor is running for this application.",
    );
  }
  if (resumeRow.updatedAt !== input.expectedUpdatedAt) {
    throw staleError();
  }

  const currentDoc = ResumeDocumentSchema.parse(JSON.parse(resumeRow.resumeJson));
  const baseDoc = ResumeDocumentSchema.parse(JSON.parse(resumeRow.baseResumeJson));
  const priorTurns = listResumeChatTurns(db, applicationId);

  const keywords = z
    .array(KeywordSpanSchema)
    .parse(JSON.parse(row.posting.keywordSpansJson))
    .map((span) => ({ keyword: span.text, category: span.category, importance: span.importance }));
  const description = getPostingDescription(db, row.posting.id);
  const evidenceBank = ensureCandidateEvidenceBank(db);
  const evidenceMatch = matchEvidenceForJob({
    job: {
      company: row.posting.company,
      title: row.posting.title,
      description,
      extractedKeywords: keywords.map((k) => k.keyword),
      hardKeywords: keywords.filter((k) => k.category === "technology").map((k) => k.keyword),
      dictionarySkills: parseSkillTagsJson(row.posting.skillTagsJson),
    },
    baseResume: baseDoc,
    bank: evidenceBank,
    maxCards: 10,
  });
  const userPrompt = buildResumeEditUserPrompt({
    company: row.posting.company,
    title: row.posting.title,
    location: row.posting.location,
    remotePolicy: row.posting.remotePolicy,
    url: row.posting.url,
    description,
    keywords,
    baseResume: baseDoc,
    verifiedHardSkills: evidenceBank.verifiedHardSkills,
    missingSkills: evidenceMatch.missingSkills,
    presentSkills: evidenceMatch.presentSkills,
    matchedCards: evidenceMatch.topCards,
    initialTailoredResume: priorTurns[0]?.beforeResumeJson ?? currentDoc,
    currentResume: currentDoc,
    priorTurns,
    instruction: input.instruction,
    attachments: input.attachments,
  });

  const resolvedDataDir = path.resolve(input.dataDir);
  const runDir = await mkdtemp(path.join(os.tmpdir(), "nightswatch-resume-chat-"));
  let tempPdfPath: string | null = null;
  try {
    const run = await runValidatedResumeAgent({
      runner:
        input.agenticRunner ??
        createCliAgenticRunner({ onUsage: usageRecorder(db, "tailor_resume") }),
      provider: input.provider,
      model: input.model,
      thinkingLevel: input.thinkingLevel,
      systemPrompt: buildResumeEditSystemPrompt(),
      userPrompt,
      startDoc: currentDoc,
      startDocValidated: true,
      lockedHeader: baseDoc.header,
      runDir,
      dataDir: resolvedDataDir,
      tectonicBin: input.tectonicBin,
      validateFinalTex: input.validateFinalTex,
      timeoutMs: input.timeoutMs,
      traceContext: {
        runId: makeId("chat"),
        applicationId,
        startedAt: new Date().toISOString(),
        startedAtPerfMs: performance.now(),
      },
      onTraceUpdate: (snapshot) => {
        input.eventBus?.publish({ type: "resume_chat.progress", applicationId, trace: snapshot });
      },
    });

    const persistedPdfPath = tailoredResumePdfPath(
      resolvedDataDir,
      applicationId,
      getCandidateProfile(db)?.fullName,
    );
    if (run.winner !== "unchanged") {
      await mkdir(path.dirname(persistedPdfPath), { recursive: true });
      tempPdfPath = `${persistedPdfPath}.${crypto.randomUUID().slice(0, 8)}.tmp`;
      await copyFile(run.winner.pdfPath, tempPdfPath);
    }

    const committedAt = new Date().toISOString();
    const winner = run.winner === "unchanged" ? null : run.winner;
    const turn: ResumeChatTurn = {
      id: makeId("turn"),
      applicationId,
      instruction: input.instruction,
      attachments: input.attachments,
      reply: run.agentResult.finalText.trim(),
      changes: winner ? diffResumeDocuments(currentDoc, winner.doc) : [],
      beforeResumeJson: currentDoc,
      provider: run.agentResult.provider,
      model: run.agentResult.model,
      createdAt: committedAt,
    };
    const previousHunks = z.array(ResumeDiffHunkSchema).parse(JSON.parse(resumeRow.diffHunksJson));
    const diffHunks = winner
      ? carryResumeDiffReasons(previousHunks, diffResumeDocuments(baseDoc, winner.doc))
      : previousHunks;

    const committedStatus = db.transaction(() => {
      const latest = db
        .select({ updatedAt: tailoredResumes.updatedAt })
        .from(tailoredResumes)
        .where(eq(tailoredResumes.applicationId, applicationId))
        .get();
      if (latest?.updatedAt !== input.expectedUpdatedAt) {
        throw staleError();
      }
      if (winner && tempPdfPath) {
        fs.renameSync(tempPdfPath, persistedPdfPath);
        tempPdfPath = null;
        db.update(tailoredResumes)
          .set({
            resumeJson: JSON.stringify(winner.doc),
            latexSource: winner.tex,
            pdfPath: persistedPdfPath,
            diffHunksJson: JSON.stringify(diffHunks),
            updatedAt: committedAt,
          })
          .where(eq(tailoredResumes.id, resumeRow.id))
          .run();
      }
      insertResumeChatTurn(db, turn);
      const updated = db
        .update(applications)
        .set({ updatedAt: committedAt })
        .where(eq(applications.id, applicationId))
        .returning({ status: applications.status })
        .get();
      return ApplicationStatusSchema.parse(updated?.status);
    });

    if (winner) {
      await removeReplacedResumePdf(resolvedDataDir, resumeRow.pdfPath, persistedPdfPath);
    }

    input.eventBus?.publish({
      type: "application.updated",
      applicationId,
      status: committedStatus,
      updatedAt: committedAt,
    });

    return ResumeChatResponseSchema.parse({
      turn,
      tailoredResume: {
        id: resumeRow.id,
        applicationId,
        latexSource: winner ? winner.tex : resumeRow.latexSource,
        pdfPath: winner ? persistedPdfPath : resumeRow.pdfPath,
        resumeJson: winner ? winner.doc : currentDoc,
        baseResumeJson: baseDoc,
        diffHunks,
        updatedAt: winner ? committedAt : resumeRow.updatedAt,
      },
    });
  } finally {
    if (tempPdfPath) {
      await rm(tempPdfPath, { force: true });
    }
    if (!input.keepTmp) {
      await rm(runDir, { recursive: true, force: true });
    }
  }
}
