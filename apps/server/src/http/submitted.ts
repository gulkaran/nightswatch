import type { FillReport } from "@nightswatch/shared";
import type { Context } from "hono";
import { type PrepareDependencies, publishApplicationState } from "../prepare/run.js";
import { recordSubmission, unsubmitApplication } from "../submit/record.js";

export function markSubmitted(
  c: Context,
  deps: PrepareDependencies,
  applicationId: string,
  reports: readonly FillReport[],
  confirmationUrl?: string,
) {
  const result = recordSubmission(deps.db, applicationId, reports, {
    from: "needs_input",
    confirmationUrl,
  });
  switch (result.kind) {
    case "not_found":
      return c.json({ error: "Application not found" }, 404);
    case "not_prepared":
      return c.json(
        {
          error: `Application in status "${result.status}" can't be marked submitted`,
          status: result.status,
        },
        409,
      );
    case "submitted":
      publishApplicationState(deps, applicationId);
      if (result.restoredPostingId !== null) {
        deps.eventBus?.publish({
          type: "postings.dismissal_changed",
          postingIds: [result.restoredPostingId],
          dismissedAt: null,
        });
      }
      return null;
    case "already_submitted":
      return null;
  }
}

export function unsubmit(c: Context, deps: PrepareDependencies, applicationId: string) {
  const result = unsubmitApplication(deps.db, applicationId);
  switch (result.kind) {
    case "not_found":
      return c.json({ error: "Application not found" }, 404);
    case "not_submitted":
      return c.json(
        {
          error: `Application in status "${result.status}" is not submitted`,
          status: result.status,
        },
        409,
      );
    case "unsubmitted":
      publishApplicationState(deps, applicationId);
      return null;
  }
}
