import { ApplicationStatusSchema } from "@nightswatch/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "../db/client.js";
import { getBaseResumeDoc } from "../db/knowledge-repo.js";
import { JobSearchSchema, getJob, listApplications, searchJobs } from "../db/queries.js";
import { tailoredResumes } from "../db/schema.js";
import { getGmailUpdates } from "../gmail/feed.js";

const limit = z.number().int().min(1).max(20).default(5);
export const ActionSchema = z.discriminatedUnion("tool", [
  JobSearchSchema.extend({ tool: z.literal("searchJobs") }),
  z.object({ tool: z.literal("getJob"), postingId: z.string() }),
  z.object({
    tool: z.literal("getApplications"),
    status: ApplicationStatusSchema.optional(),
    q: z.string().optional(),
    limit,
  }),
  z.object({ tool: z.literal("getApplicationStats") }),
  z.object({ tool: z.literal("getGmailUpdates"), limit }),
  z.object({ tool: z.literal("getResume"), applicationId: z.string().optional() }),
  z.object({ tool: z.literal("getRecentActivity"), limit }),
  z.object({ tool: z.literal("reply"), text: z.string().trim().min(1).max(2000) }),
]);
export function executeTool(
  db: AppDatabase,
  action: Exclude<z.infer<typeof ActionSchema>, { tool: "reply" }>,
) {
  switch (action.tool) {
    case "searchJobs":
      return searchJobs(db, action);
    case "getJob":
      return getJob(db, action.postingId);
    case "getApplications":
      return listApplications(db, action)
        .slice(0, action.limit)
        .map(
          ({
            id,
            company,
            title,
            status,
            needsInputReason,
            jobPostingId,
            postingUrl,
            submittedAt,
          }) => ({
            id,
            company,
            title,
            status,
            needsInputReason,
            jobPostingId,
            postingUrl,
            submittedAt,
          }),
        );
    case "getApplicationStats": {
      const counts: Record<string, number> = {};
      for (const { status } of listApplications(db)) counts[status] = (counts[status] ?? 0) + 1;
      return counts;
    }
    case "getGmailUpdates":
      return getGmailUpdates(db, action.limit);
    case "getResume": {
      const text = action.applicationId
        ? db
            .select({ text: tailoredResumes.latexSource })
            .from(tailoredResumes)
            .where(eq(tailoredResumes.applicationId, action.applicationId))
            .get()?.text
        : getBaseResumeDoc(db)?.content;
      return text?.slice(0, 12000) ?? null;
    }
    case "getRecentActivity":
      return [
        ...listApplications(db)
          .slice(0, action.limit)
          .map(({ id, company, title, status, updatedAt }) => ({
            id,
            company,
            title,
            status,
            at: updatedAt,
          })),
        ...getGmailUpdates(db, action.limit).map(({ subject, category, receivedAt }) => ({
          subject,
          category,
          at: receivedAt,
        })),
      ]
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, action.limit);
  }
}
