import {
  markSubmitted,
  queryKeys,
  submitApplication,
  submitVerificationCode,
  unsubmitApplication,
} from "@/lib/api";
import type { SubmitOutcome, SubmitRunStatus } from "@nightswatch/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/** Short copy for a Submit Runner run that hasn't finished. Null once it has, or before one. */
export function describeSubmitProgress(status: SubmitRunStatus | null): string | null {
  switch (status) {
    case "queued":
      return "Queued to submit";
    case "running":
    case "submitting":
      return "Submitting";
    case "awaiting_verification_code":
      return "Waiting for security code...";
    default:
      return null;
  }
}

/** How a finished Submit Runner run ended, in a word or two for a narrow row. */
export function describeSubmitOutcome(outcome: SubmitOutcome): string {
  switch (outcome) {
    case "submitted":
      return "Confirmed";
    case "captcha":
      return "CAPTCHA";
    case "login_wall":
      return "Sign-in wall";
    case "verification_code_timeout":
      return "Security code timed out";
    case "unconfirmed":
      return "Unconfirmed";
    case "gate_failed":
      return "Held back";
    case "error":
      return "Failed";
    default: {
      const _exhaustive: never = outcome;
      return _exhaustive;
    }
  }
}

export function useSubmitApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (applicationId: string) => submitApplication(applicationId),
    onSuccess: ({ run }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(run.applicationId) });
    },
  });
}

export function useSubmitVerificationCode() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ applicationId, code }: { applicationId: string; code: string }) =>
      submitVerificationCode(applicationId, code),
    onSuccess: (_data, { applicationId }) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
      void queryClient.invalidateQueries({ queryKey: queryKeys.application(applicationId) });
    },
  });
}

export function useMarkSubmitted() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: markSubmitted,
    onSuccess: (detail) => {
      queryClient.setQueryData(queryKeys.application(detail.application.id), detail);
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
  });
}

export function useUnsubmitApplication() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: unsubmitApplication,
    onSuccess: (detail) => {
      queryClient.setQueryData(queryKeys.application(detail.application.id), detail);
      void queryClient.invalidateQueries({ queryKey: queryKeys.missionControl });
    },
  });
}
