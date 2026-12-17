import { expect, it } from "vitest";
import { z } from "zod";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { ActionSchema, executeTool } from "./tools.js";
it("limits Raven to read-only actions and returns application, posting, resume and activity data", () => {
  const handle = openTestDatabase();
  try {
    const { db, sqlite } = handle;
    seedTestScenario(db, sqlite, "manual-review");
    const query = (raw: unknown) => {
      const action = ActionSchema.parse(raw);
      if (action.tool === "reply") throw new Error("Expected query");
      return executeTool(db, action);
    };
    expect(ActionSchema.safeParse({ tool: "submit" }).success).toBe(false);
    expect(ActionSchema.safeParse({ tool: "getApplications", limit: 100 }).success).toBe(false);
    const apps = query({ tool: "getApplications", q: "Vercel", limit: 1 });
    expect(apps).toMatchObject([{ company: "Vercel" }]);
    const [{ jobPostingId }] = z.tuple([z.object({ jobPostingId: z.string() })]).parse(apps);
    expect(query({ tool: "getJob", postingId: jobPostingId })).toMatchObject({ company: "Vercel" });
    expect(query({ tool: "getApplicationStats" })).toMatchObject({ submitted: expect.any(Number) });
    expect(query({ tool: "getResume" })).toEqual(expect.any(String));
    expect(query({ tool: "getRecentActivity", limit: 2 })).toHaveLength(2);
    expect(query({ tool: "getGmailUpdates" })).toEqual([]);
  } finally {
    handle.close();
  }
});
