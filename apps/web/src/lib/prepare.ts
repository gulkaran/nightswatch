import { prepareCompany, preparePosting, queryKeys } from "@/lib/api";
import type { ApplicationStatus, PrepareJobStatus } from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/**
 * Whether Prepare can start for a posting: it has no application yet, or one that is still
 * working with no Prepare queued, running, or done. A failed Prepare can run again.
 */
export function canPrepare(input: {
  applicationStatus: ApplicationStatus | null;
  prepareStatus: PrepareJobStatus | null;
}): boolean {
  if (input.prepareStatus !== null && input.prepareStatus !== "failed") {
    return false;
  }
  return input.applicationStatus === null || input.applicationStatus === "working";
}

/** Short copy for a Prepare job that hasn't finished well. Null once it succeeded or never ran. */
export function describePrepareStatus(status: PrepareJobStatus | null): string | null {
  switch (status) {
    case "queued":
      return "Queued";
    case "running":
      return "Preparing";
    case "failed":
      return "Prepare failed";
    default:
      return null;
  }
}

export function usePreparePosting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (postingId: string) => preparePosting(postingId),
    onSuccess: ({ applicationId }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationId) });
    },
  });
}

export function usePrepareCompany() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (company: string) => prepareCompany(company),
    onSuccess: ({ applicationIds }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      for (const applicationId of applicationIds) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationId) });
      }
    },
  });
}
